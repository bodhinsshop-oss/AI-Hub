import { lookup } from 'node:dns/promises'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'

const maxBytes = 512 * 1024
const textualTypes = /^(?:text\/(?:plain|html|markdown|csv)|application\/(?:xhtml\+xml|json))$/i

function validateDestination(url) {
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw new Error('Enter an HTTP or HTTPS URL without credentials.')
}

async function addresses(hostname, resolve, signal) {
  const family = isIP(hostname)
  if (family) return [{ address: hostname, family }]
  return new Promise((pass, fail) => {
    const cancel = () => fail(signal.reason)
    signal.addEventListener('abort', cancel, { once: true })
    if (signal.aborted) cancel()
    Promise.resolve()
      .then(() => resolve(hostname, { all: true }))
      .then(pass, fail)
      .finally(() => signal.removeEventListener('abort', cancel))
  })
}

function getPage(url, ip, signal, requests) {
  const request = url.protocol === 'https:' ? requests.https : requests.http
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        agent: false,
        signal,
        autoSelectFamily: false,
        family: ip.family,
        lookup: (_host, _options, callback) => callback(null, ip.address, ip.family),
        headers: {
          Accept: 'text/html, text/plain, text/markdown, application/json',
          'Accept-Encoding': 'identity',
          'User-Agent': 'AI Hub Web Reader',
        },
      },
      resolve,
    )
    req.on('error', reject)
    req.end()
  })
}

function pageText(buffer, mime, contentType) {
  const charset = contentType.match(/charset\s*=\s*["']?([\w-]+)/i)?.[1] || 'utf-8'
  let text
  try {
    text = new TextDecoder(charset).decode(buffer)
  } catch {
    throw new Error('This page uses an unsupported text encoding.')
  }
  if (/html/i.test(mime)) {
    let omitted
    text = text
      .split('<')
      .flatMap((segment, index) => {
        if (!index) return segment
        if (segment.startsWith('!--')) omitted = 'comment'
        if (omitted === 'comment') {
          const end = segment.indexOf('-->')
          if (end < 0) return []
          omitted = undefined
          return segment.slice(end + 3)
        }
        const end = segment.indexOf('>')
        if (end < 0) return omitted ? [] : '<' + segment
        const match = segment.match(/^(\/?)([\w:-]+)(?:[\s/>]|$)/)
        const tag = match?.[2].toLowerCase()
        if (omitted) {
          if (tag !== omitted || match[1] !== '/') return []
          omitted = undefined
        } else if (match?.[1] === '' && /^(script|style|template|noscript|svg|head)$/.test(tag)) {
          omitted = tag
          return []
        }
        return (/^(p|div|li|h[1-6]|br|section|article|tr)$/.test(tag) ? '\n' : '') + segment.slice(end + 1)
      })
      .join('')
    text = text.replace(/&(?:nbsp|amp|lt|gt|quot|apos|#\d{1,7}|#x[\da-f]{1,6});/gi, (entity) => {
      const name = entity.slice(1, -1).toLowerCase()
      if (name[0] !== '#') return { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[name]
      const value = name[1] === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1))
      return value <= 0x10ffff ? String.fromCodePoint(value) : entity
    })
  }
  return text
    .replace(/\r/g, '')
    .replace(/[\t ]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export async function readWebPage(
  rawUrl,
  signal,
  {
    resolve = lookup,
    requests = { http: httpRequest, https: httpsRequest },
    authorize,
    noRedirect = false,
    jsonOnly = false,
  } = {},
) {
  const deadline = AbortSignal.timeout(12000)
  const combined = signal ? AbortSignal.any([signal, deadline]) : deadline
  let url = new URL(rawUrl)
  try {
    const pinned = new Map()
    const visited = new Set()
    while (!visited.has(url.href)) {
      visited.add(url.href)
      validateDestination(url)
      combined.throwIfAborted()
      const hostname = url.hostname.replace(/^\[|\]$/g, '')
      // Keep an approved origin on the same address across redirects.
      let ip = pinned.get(url.origin)
      if (!ip) {
        const ips = await addresses(hostname, resolve, combined)
        ip = ips.find((entry) => entry.family === 4) || ips[0]
        if (!ip) throw new Error('Could not resolve this web address.')
        pinned.set(url.origin, ip)
      }
      const response = await getPage(url, ip, combined, requests)
      try {
        if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
          if (noRedirect) throw new Error('This page redirects. Enter the final HTTPS address to preview it.')
          const next = new URL(response.headers.location, url)
          validateDestination(next)
          next.hash = ''
          if (next.origin !== url.origin) {
            if ((await authorize?.(Object.freeze({ type: 'web', url: next.href }))) !== true)
              throw new Error('Reading the redirected page was not approved. ' + next.href)
          }
          url = next
          continue
        }
        if (response.statusCode < 200 || response.statusCode >= 300)
          throw new Error('The website returned HTTP ' + response.statusCode + '.')
        const contentType = String(response.headers['content-type'] || '')
        const mime = contentType.split(';')[0].trim()
        if (jsonOnly ? mime !== 'application/json' : !textualTypes.test(mime))
          throw new Error('This page did not return readable web text.')
        if (response.headers['content-encoding'] && response.headers['content-encoding'] !== 'identity')
          throw new Error('The website returned compressed data. Open it in the browser to view it.')
        const chunks = []
        let size = 0
        for await (const chunk of response) {
          const bytes = Buffer.from(chunk)
          size += bytes.length
          if (size > maxBytes) {
            chunks.push(bytes.subarray(0, maxBytes - (size - bytes.length)))
            break
          }
          chunks.push(bytes)
        }
        if (jsonOnly) return Buffer.concat(chunks).toString('utf8')
        const text = pageText(Buffer.concat(chunks), mime, contentType)
        if (!text) throw new Error('No readable text was found. The site may require JavaScript or sign-in.')
        return (
          'Source: ' +
          url.href +
          '\n\n' +
          text.slice(0, 14000) +
          (text.length > 14000 || size > maxBytes ? '\n\n[Page excerpt shortened.]' : '')
        )
      } finally {
        response.destroy()
      }
    }
    throw new Error('This page redirects back to itself.')
  } catch (error) {
    if (deadline.aborted && !signal?.aborted) throw new Error('Reading the web page timed out.')
    throw error
  }
}
