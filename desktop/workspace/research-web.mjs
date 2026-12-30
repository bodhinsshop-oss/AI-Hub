import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'
import { XMLParser } from 'fast-xml-parser'
import { readWebPage } from '../web.mjs'

const blocked = new BlockList()
for (const [base, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
])
  blocked.addSubnet(base, bits, 'ipv4')
for (const [base, bits] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
])
  blocked.addSubnet(base, bits, 'ipv6')
const globalV6 = new BlockList()
globalV6.addSubnet('2000::', 3, 'ipv6')

function hostName(url) {
  return url.hostname
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '')
    .toLowerCase()
}

export function publicAddress(address) {
  const version = isIP(address)
  return version === 4
    ? !blocked.check(address, 'ipv4')
    : version === 6 && globalV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6')
}

function httpUrl(input) {
  const url = new URL(input)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw new Error('Use an HTTP or HTTPS address without credentials.')
  url.hash = ''
  return url
}

export function publicUrl(input) {
  const url = httpUrl(input)
  const host = hostName(url)
  const publicHost = isIP(host)
    ? publicAddress(host)
    : host.includes('.') && !/\.(local|localhost|internal|home|lan|onion|invalid|test|example)$/.test(host)
  if (!publicHost || url.port)
    throw new Error('Only public websites on standard HTTP or HTTPS ports are supported.')
  return url
}

export function configuredEndpoint(input) {
  if (!input) return ''
  const url = httpUrl(input)
  if (url.search) throw new Error('Use the SearXNG server address without a query string.')
  url.pathname = url.pathname.replace(/\/+$/, '').replace(/\/search$/, '') + '/search'
  return url.href
}

export async function resolvePublic(hostname, resolver = lookup) {
  const addresses = await resolver(hostname, { all: true })
  if (!addresses.length || addresses.some(({ address }) => !publicAddress(address))) {
    throw new Error('This website resolves to an address outside the public internet.')
  }
  return addresses
}

const entityMap = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
function cleanText(value, limit = 1600) {
  return String(value ?? '')
    .slice(0, limit * 3)
    .replace(/<[^>]{0,512}>/g, ' ')
    .replace(/&(amp|lt|gt|quot|apos|nbsp|#\d{1,7}|#x[\da-f]{1,6});/gi, (match, entity) => {
      if (entity[0] !== '#') return entityMap[entity.toLowerCase()]
      const code = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1))
      return code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : match
    })
    .replace(/[\s\u0000-\u001f]+/g, ' ')
    .trim()
    .slice(0, limit)
}

export function sourceResult(raw, provider) {
  try {
    const url = publicUrl(raw.url)
    for (const key of [...url.searchParams.keys()]) {
      if (/^utm_|^(fbclid|gclid|msclkid)$/i.test(key)) url.searchParams.delete(key)
    }
    return {
      url: url.href,
      host: hostName(url),
      provider,
      title: cleanText(raw.title, 220) || hostName(url),
      snippet: cleanText(raw.snippet),
      ...(raw.date ? { date: cleanText(raw.date, 40) } : {}),
    }
  } catch {
    return null
  }
}

async function downloadPublic(url, signal, fetcher) {
  const response = await fetcher(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(9000)]),
    redirect: 'error',
    headers: { 'User-Agent': 'AI-Hub/0.4 (https://ai.bodhin.org/hub/; search workspace)' },
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error('Search server returned HTTP ' + response.status + '.')
  }
  const chunks = []
  let length = 0
  for await (const chunk of response.body) {
    length += chunk.length
    if (length > 700000) throw new Error('Search response exceeds the size limit.')
    chunks.push(Buffer.from(chunk))
  }
  return Buffer.concat(chunks).toString('utf8')
}

async function bingSearch(query, signal, fetcher) {
  const url = new URL('https://www.bing.com/search')
  url.search = new URLSearchParams({ q: query, format: 'rss' })
  const rss = await downloadPublic(url, signal, fetcher)
  if (/<!DOCTYPE|<!ENTITY/i.test(rss)) throw new Error('Bing returned an unreadable RSS response.')
  const feed = new XMLParser({ parseTagValue: false, isArray: (name) => name === 'item' }).parse(rss)
  const items = feed.rss?.channel?.item
  if (!Array.isArray(items)) return []
  return items
    .slice(0, 15)
    .map((item) =>
      sourceResult(
        {
          url: item.link,
          title: item.title,
          snippet: item.description,
          date: item.pubDate,
        },
        'Bing RSS',
      ),
    )
    .filter(Boolean)
}

async function wikipediaSearch(query, signal, fetcher) {
  const url = new URL('https://en.wikipedia.org/w/rest.php/v1/search/page')
  url.search = new URLSearchParams({ q: query, limit: '8' })
  const result = JSON.parse(await downloadPublic(url, signal, fetcher))
  return (result.pages || [])
    .slice(0, 8)
    .map((page) =>
      sourceResult(
        {
          url: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(page.key || page.title),
          title: page.title,
          snippet: page.excerpt || page.description,
        },
        'Wikipedia',
      ),
    )
    .filter(Boolean)
}

export async function searchSources(query, endpoint, signal, { fetcher = fetch, reader = readWebPage } = {}) {
  if (endpoint) {
    const url = new URL(endpoint)
    url.search = new URLSearchParams({ q: query, format: 'json', categories: 'general' })
    const response = JSON.parse(await reader(url.href, signal, { noRedirect: true, jsonOnly: true }))
    if (!Array.isArray(response.results)) throw new Error('The SearXNG server did not return a results list.')
    return {
      provider: 'SearXNG',
      sources: response.results
        .slice(0, 20)
        .map((item) =>
          sourceResult(
            {
              url: item.url,
              title: item.title,
              snippet: item.content,
              date: item.publishedDate,
            },
            'SearXNG',
          ),
        )
        .filter(Boolean),
    }
  }
  try {
    const sources = await bingSearch(query, signal, fetcher)
    if (sources.length) return { provider: 'Bing RSS', sources }
  } catch {
    signal.throwIfAborted()
  }
  const sources = await wikipediaSearch(query, signal, fetcher)
  return { provider: 'Wikipedia fallback', sources }
}

export async function readPublicSource(source, signal, reader = readWebPage) {
  const target = publicUrl(source.url)
  const response = await reader(target.href, signal, {
    resolve: (hostname) => resolvePublic(hostname),
    authorize: ({ url }) => {
      publicUrl(url)
      return true
    },
  })
  const [heading, ...body] = response.split('\n\n')
  const resolved = heading.startsWith('Source: ') ? heading.slice(8) : target.href
  const text = (body.length ? body.join('\n\n') : response).trim().slice(0, 9500)
  return { ...source, ...(sourceResult({ ...source, url: resolved }, source.provider) || {}), text }
}
