import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { setTimeout } from 'node:timers/promises'
import { createResearch, makeResearchPlan } from '../desktop/workspace/research.mjs'
import {
  configuredEndpoint,
  publicAddress,
  publicUrl,
  readPublicSource,
  resolvePublic,
  searchSources,
} from '../desktop/workspace/research-web.mjs'

const live = process.env.AI_HUB_RESEARCH_LIVE === '1'

test('Pages must use a public destination and DNS is checked before fetching', async () => {
  for (const address of [
    '127.0.0.1',
    '10.1.2.3',
    '100.64.1.1',
    '192.168.9.1',
    '169.254.169.254',
    '::1',
    '::ffff:127.0.0.1',
    '2001:db8::1',
    '2002:7f00:1::1',
  ]) {
    assert.equal(publicAddress(address), false, address)
  }
  assert.equal(publicAddress('1.1.1.1'), true)
  assert.equal(publicAddress('2606:4700:4700::1111'), true)
  assert.throws(() => publicUrl('http://localhost./'), /Only public/)
  assert.throws(() => publicUrl('https://example.com:1234/'), /Only public/)
  assert.throws(() => publicUrl('https://user:password@example.com/'), /without credentials/)
  await assert.rejects(
    resolvePublic('example.com', async () => [
      { address: '1.1.1.1', family: 4 },
      { address: '192.168.1.100', family: 4 },
    ]),
    /outside the public internet/,
  )
  await assert.rejects(
    readPublicSource({ url: 'https://example.com/' }, AbortSignal.timeout(1000), async (_, __, options) => {
      options.authorize({ url: 'http://[::1]/' })
    }),
    /Only public/,
  )
})

test('Bing RSS parses sources, removes trackers, and falls back to Wikipedia', async () => {
  const signal = AbortSignal.timeout(3000)
  const result = await searchSources('example words', '', signal, {
    fetcher: async (url) => {
      assert.equal(url.host, 'www.bing.com')
      assert.equal(url.searchParams.get('q'), 'example words')
      return new Response(
        '<rss><channel><item><title>Example</title><link>https://example.com/page?utm_source=rss</link>' +
          '<description>Useful &amp; public text</description></item></channel></rss>',
      )
    },
  })
  assert.equal(result.provider, 'Bing RSS')
  assert.equal(result.sources[0].url, 'https://example.com/page')
  assert.equal(result.sources[0].snippet, 'Useful & public text')
  const fallback = await searchSources('example words', '', signal, {
    fetcher: async (url) =>
      url.host === 'www.bing.com'
        ? new Response('', { status: 503 })
        : new Response(
            JSON.stringify({
              pages: [{ key: 'Example', title: 'Example', excerpt: '<span>Excerpt</span>' }],
            }),
          ),
  })
  assert.equal(fallback.provider, 'Wikipedia fallback')
  assert.equal(fallback.sources[0].url, 'https://en.wikipedia.org/wiki/Example')
})

test('SearXNG can use an explicitly configured loopback server and filters returned sources', async (t) => {
  let received
  const server = createServer((request, response) => {
    received = request.url
    response.setHeader('content-type', 'application/json')
    response.end(
      JSON.stringify({
        results: [
          { url: 'http://192.168.0.5/', title: 'Private source' },
          { url: 'https://example.com/public', title: 'Public source', content: 'Result' },
        ],
      }),
    )
  })
  t.after(() => new Promise((done) => server.close(done)))
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  const endpoint = configuredEndpoint('http://127.0.0.1:' + server.address().port + '/nested')
  const signal = AbortSignal.timeout(5000)
  const result = await searchSources('sample query', endpoint, signal)
  assert.match(received, /^\/nested\/search\?q=sample\+query&format=json/)
  assert.equal(result.provider, 'SearXNG')
  assert.equal(result.sources.length, 1)
  assert.equal(result.sources[0].title, 'Public source')
})

function fixture(options = {}) {
  const state = {
    current: 'thread',
    threads: [{ id: 'thread' }],
    projects: [],
    settings: { permissions: { web: 'allow' } },
  }
  const calls = []
  const research = createResearch({
    store: { state },
    commit() {},
    sendResearch: (data) => {
      calls.push(data)
      return { threadId: data.id, turnId: 'turn' }
    },
    search: async () => ({
      provider: 'Fixture',
      sources: [
        {
          url: 'https://example.com/doc',
          host: 'example.com',
          title: 'Document',
          snippet: 'Excerpt',
          provider: 'Fixture',
        },
      ],
    }),
    reader: async (source) => ({ ...source, text: 'Read excerpt' }),
    ...options,
  })
  return { research, state, calls }
}

async function waitStatus(research, jobId, expected) {
  for (let tries = 0; tries < 80; tries++) {
    const state = await research.handle('status', { jobId })
    if (state.status === expected) return state
    await setTimeout(10)
  }
  assert.fail('Research did not reach ' + expected)
}

test('Deep research uses the multi-query plan, reads sources, and sends checked evidence', async () => {
  const { research, calls } = fixture()
  const query = 'What is example documentation?'
  const plan = makeResearchPlan(query)
  assert.equal(plan.length, 3)
  const result = await research.handle('start', { mode: 'deep', query, queries: plan })
  const done = await waitStatus(research, result.id, 'complete')
  assert.equal(done.steps.length, 3)
  assert.ok(done.steps.every((step) => step.provider === 'Fixture' && step.status === 'done'))
  assert.equal(done.sources.length, 1)
  assert.equal(done.sources[0].readState, 'read')
  const response = await research.handle('send', { jobId: done.id, ids: [done.sources[0].id] })
  assert.equal(response.turnId, 'turn')
  assert.equal(calls[0].sources[0].text, 'Read excerpt')
  assert.equal(calls[0].sources[0].kind, 'page')
  await research.handle('forget', { jobId: done.id })
  await assert.rejects(research.handle('status', { jobId: done.id }), /no longer available/)
})

test('Research cancellation, global denial, project denial and explicit ask work before sending queries', async () => {
  let queries = 0
  const { research, state } = fixture({
    dialog: { showMessageBox: async () => ({ response: 0 }) },
    search: async (_, __, signal) => {
      queries++
      await setTimeout(5000, null, { signal })
    },
  })
  state.settings.permissions.web = 'deny'
  await assert.rejects(research.handle('start', { query: 'Denial test' }), /Web access is off/)
  state.settings.permissions.web = 'ask'
  assert.equal(await research.handle('start', { query: 'Ask test' }), null)
  state.settings.permissions.web = 'allow'
  state.projects = [{ id: 'project', permissions: { web: 'deny' } }]
  state.threads[0].projectId = 'project'
  await assert.rejects(research.handle('start', { query: 'Project deny test' }), /Web access is off/)
  assert.equal(queries, 0)
  delete state.threads[0].projectId
  state.threads[0].localOnly = true
  await assert.rejects(research.handle('start', { query: 'Local chat test' }), /web access enabled/)
  delete state.threads[0].localOnly
  const result = await research.handle('start', { query: 'Cancel test' })
  assert.equal(queries, 1)
  await research.handle('cancel', { jobId: result.id })
  const canceled = await waitStatus(research, result.id, 'canceled')
  assert.equal(canceled.steps[0].status, 'canceled')
})

test('Live default public search and public-page reader', { skip: !live }, async () => {
  const signal = AbortSignal.timeout(20000)
  const result = await searchSources('Hubble Space Telescope NASA history', '', signal)
  assert.ok(result.sources.length > 0)
  assert.ok(['Bing RSS', 'Wikipedia fallback'].includes(result.provider))
  const source = await readPublicSource(
    {
      url: 'https://en.wikipedia.org/wiki/Hubble_Space_Telescope',
      title: 'Hubble Space Telescope',
      provider: 'Wikipedia',
    },
    signal,
  )
  assert.match(source.text, /Hubble Space Telescope/i)
  console.log('Live search:', result.provider, result.sources.length, 'results; Wikipedia article fetched')
})
