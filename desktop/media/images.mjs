import { normalizeImage } from './extract.mjs'

const responseLimit = 32 * 1024 * 1024

export function imageEndpoint(endpoint) {
  const url = new URL(endpoint)
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    !['127.0.0.1', '[::1]'].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.hash ||
    url.search
  )
    throw new Error('Use a local image endpoint on 127.0.0.1 or [::1].')
  return url.href.replace(/\/+$/, '')
}

async function limited(response) {
  if (!response.body) throw new Error('The image server returned an empty response.')
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > responseLimit) throw new Error('The image server response was too large.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size)
}

export async function createImage(config, { prompt, size, reference, mask }, fetcher = fetch) {
  if (!config.endpoint) throw new Error('Set a local image server in Media settings.')
  const url = imageEndpoint(config.endpoint)
  const controller = AbortSignal.timeout(300000)
  let body
  const options = { model: config.imageModel, prompt, size, n: 1, response_format: 'b64_json' }
  if (reference) {
    body = new FormData()
    for (const [key, value] of Object.entries(options)) if (value) body.append(key, String(value))
    body.append('image', new Blob([reference], { type: 'image/png' }), 'reference.png')
    if (mask) body.append('mask', new Blob([mask], { type: 'image/png' }), 'mask.png')
  } else {
    body = JSON.stringify(options)
  }
  const res = await fetcher(url + '/images/' + (reference ? 'edits' : 'generations'), {
    method: 'POST',
    body,
    headers: reference ? undefined : { 'Content-Type': 'application/json' },
    signal: controller,
    redirect: 'error',
  })
  if (!res.ok) throw new Error('The local image server returned HTTP ' + res.status + '.')
  const response = JSON.parse((await limited(res)).toString('utf8'))
  const result = response.data?.[0]
  let bytes
  if (typeof result?.b64_json === 'string') {
    bytes = Buffer.from(result.b64_json, 'base64')
  } else if (typeof result?.url === 'string') {
    const download = new URL(result.url, url + '/')
    if (download.origin !== new URL(url).origin || download.username || download.password) {
      throw new Error('The image server must return image data or a download on the same local address.')
    }
    const retrieved = await fetcher(download.href, { signal: controller, redirect: 'error' })
    if (!retrieved.ok) throw new Error('The local image download failed.')
    bytes = await limited(retrieved)
  } else {
    throw new Error('The local image server returned no image.')
  }
  return normalizeImage(bytes, 4096)
}
