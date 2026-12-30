import { BlockList, isIP } from 'node:net'
import { lookup } from 'node:dns/promises'
import { readWebPage } from './web.mjs'

const blocked = new BlockList()
for (const [net, bits] of [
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
  blocked.addSubnet(net, bits)
export async function publicLookup(host, options, resolve = lookup) {
  // Restrict explicitly approved pages to pinned, publicly routed IPv4 addresses.
  const entries = await resolve(host, { ...options, family: 4, all: true })
  if (!entries.length || entries.some((x) => x.family !== 4 || blocked.check(x.address)))
    throw Error('Choose a public HTTPS page.')
  return entries
}
export function destination(raw) {
  const query = String(raw ?? '').trim()
  if (!query || query.length > 600) throw Error('Enter a short search or a public HTTPS link.')
  if (/^[a-z][\w+.-]*:\/\//i.test(query)) {
    const u = new URL(query)
    if (
      u.protocol !== 'https:' ||
      u.username ||
      u.password ||
      u.port ||
      isIP(u.hostname.replace(/^\[|\]$/g, '')) ||
      !u.hostname.includes('.') ||
      /\.(?:local|internal|localhost|lan|home)\.?$/i.test(u.hostname)
    )
      throw Error('Enter a public HTTPS address without credentials or a port.')
    u.hash = ''
    return { url: u.href, search: false }
  }
  const url = new URL('https://en.wikipedia.org/w/api.php')
  url.search = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    generator: 'search',
    gsrsearch: query,
    gsrlimit: '3',
    prop: 'extracts',
    exintro: '1',
    explaintext: '1',
    exlimit: '3',
  }).toString()
  return { url: url.href, search: true }
}
export async function requestSources(raw, signal, approve, read = readWebPage) {
  const { url, search } = destination(raw)
  if (!(await approve(url))) throw Error('Verification cancelled. Nothing was sent.')
  signal.throwIfAborted()
  const text = await read(url, signal, { resolve: publicLookup, noRedirect: true, jsonOnly: search })
  if (!search) return [{ url, title: new URL(url).hostname, text: text.replace(/^Source: [^\n]+\n+/, '') }]
  let data
  try {
    data = JSON.parse(text)
  } catch {
    throw Error('Search did not return readable results. Try a public page URL.')
  }
  return (data.query?.pages || [])
    .filter((p) => p.extract && p.title && Number.isInteger(p.pageid))
    .slice(0, 3)
    .map((p) => ({
      title: p.title,
      url: 'https://en.wikipedia.org/?curid=' + p.pageid,
      text: p.extract.slice(0, 6000),
    }))
}
