import test from 'node:test'
import assert from 'node:assert/strict'
import { freshState, recover } from '../desktop/store.mjs'
import { createPhantom, phantomInput } from '../desktop/phantom.mjs'
import { requestSources, publicLookup, destination } from '../desktop/phantom-web.mjs'
import { analyze } from '../phantom/core.mjs'
import { hasGuard, supportScores } from '../desktop/phantom-nli/guard.mjs'

const reply = (id, text, key = 'local-a') => ({ id, key, purpose: 'answer', text, status: 'done' })
function setup(t, options = {}) {
  const state = freshState(),
    thread = state.threads[0]
  const r = reply('answer', 'The budget is $72.')
  const turn = {
    id: 'turn',
    kind: 'main',
    text: 'The budget is $36.',
    replies: [r],
    files: [],
    actions: [],
    status: 'done',
  }
  thread.turns.push(turn)
  const engine = { project: () => state.projects[0], local: () => thread.localOnly, all: () => [] }
  const monitor = createPhantom({
    store: { state, later: () => {} },
    publish: () => {},
    getEngine: () => engine,
    approve: () => false,
    ...options,
  })
  t.after(() => monitor.cancel())
  return {
    state,
    thread,
    turn,
    r,
    monitor,
    send: (action, extra) => monitor.handle({ action, id: thread.id, turn: turn.id, reply: r.id, ...extra }),
  }
}
test('source comparisons explain the difference between low memory and a disabled model', async (t) => {
  const { state, turn, send, r } = setup(t, { freeMemory: () => 350 * 1024 * 1024 })
  turn.files = [{ name: 'notes.txt', text: 'A source for the budget.' }]
  await send('recheck')
  assert.equal(r.phantom.grounding, 'unavailable')
  assert.equal(r.phantom.groundingReason, hasGuard() ? 'memory' : 'missing')
  state.settings.phantomSources = false
  await send('recheck')
  assert.equal(r.phantom.groundingReason, 'disabled')
})
test('Windows command exit codes are not lost when the process itself completed', (t) => {
  const { state, thread, turn, r } = setup(t)
  turn.actions = [
    {
      type: 'terminal',
      command: 'npm test',
      status: 'done',
      result: 'Command ended with exit code 3\n2 failed',
    },
  ]
  r.text = 'All tests passed.'
  const input = phantomInput(thread, turn, r, state.settings)
  assert.equal(input.tools[0].ok, false)
  assert.equal(input.tools[0].exitCode, 3)
  assert.equal(analyze(input).score, 92)
})
test('history isolates parallel models, skipped retries, helpers and hidden tool instructions', (t) => {
  const { state, thread, turn, r } = setup(t)
  const a = reply('a', 'Matching'),
    b = reply('b', 'Other', 'local-b')
  a.purpose = b.purpose = 'comparison'
  thread.turns.unshift(
    { ...turn, id: 'c', replies: [a, b] },
    { ...turn, id: 'first', replies: [reply('f', 'Failed')] },
    { ...turn, id: 'hint', kind: 'helper', replies: [reply('h', 'Side question')] },
  )
  turn.retryOf = 'first'
  assert.deepEqual(
    phantomInput(thread, turn, r, state.settings).history.map((h) => h.text),
    ['Matching'],
  )
  assert.deepEqual(phantomInput(thread, turn, r, { phantomHistory: false }).history, [])
  turn.kind = 'helper'
  assert.deepEqual(phantomInput(thread, turn, r, state.settings).history, [])
})
test('local-only and denied permissions prevent even the verification preview, recheck stays offline', async (t) => {
  let requests = 0
  const { state, thread, send, r } = setup(t, {
    readSources: async () => {
      requests++
      return []
    },
  })
  thread.localOnly = true
  await assert.rejects(send('verify', { query: 'test' }), /off/)
  thread.localOnly = false
  state.settings.permissions.web = 'deny'
  await assert.rejects(send('verify', { query: 'test' }), /off/)
  state.settings.permissions.web = 'allow'
  state.projects = [{ permissions: { web: 'deny' } }]
  await assert.rejects(send('verify', { query: 'test' }), /off/)
  await send('recheck')
  assert.equal(requests, 0)
  assert.equal(r.phantom.score, 86)
  assert.equal(r.phantom.mode, 'recheck')
  assert.equal(r.phantom.claims[0].quote, undefined)
  await assert.rejects(send('recheck', { reviewer: 'not-local' }), /unavailable/)
})
test('verification only requests the exact address approved, blocks private or ambiguous destinations', async () => {
  const signal = new AbortController().signal
  const requests = []
  const fake = async (url, signal, opts) => {
    requests.push(url)
    assert.equal(opts.noRedirect, true)
    assert.equal(opts.resolve, publicLookup)
    return opts.jsonOnly
      ? JSON.stringify({ query: { pages: [{ pageid: 17, title: 'Earth', extract: 'One planet.' }] } })
      : 'Source: ' + url + '\n\nPublic excerpt.'
  }
  const preview = []
  await assert.rejects(
    requestSources(
      'sample text',
      signal,
      (url) => {
        preview.push(url)
        return false
      },
      fake,
    ),
    /cancelled/,
  )
  assert.equal(requests.length, 0)
  const docs = await requestSources('sample text', signal, () => true, fake)
  assert.deepEqual(requests, preview)
  assert.equal(new URL(requests[0]).searchParams.get('gsrsearch'), 'sample text')
  assert.equal(docs[0].title, 'Earth')
  const url = 'https://www.example.org/check'
  const result = await requestSources(url + '#private', signal, (x) => x === url, fake)
  assert.equal(result[0].text, 'Public excerpt.')
  for (const value of [
    'https://127.1/',
    'https://[::1]/',
    'https://user:pass@public.org/',
    'http://public.org/',
    'https://example.org:1234/',
    'https://printer.local/',
    'https://localhost/',
  ])
    assert.throws(() => destination(value))
  for (const address of [
    '192.168.0.1',
    '127.0.0.2',
    '10.1.2.3',
    '169.254.1.1',
    '100.70.1.1',
    '172.31.0.1',
    '::ffff:127.0.0.1',
  ])
    await assert.rejects(
      publicLookup('example.org', {}, async () => [{ family: address.includes(':') ? 6 : 4, address }]),
      /public/,
    )
})
test('verification records source links and feedback with the answer, cancelling suppresses late results', async (t) => {
  let resume
  const { send, r, monitor, thread } = setup(t, {
    readSources: async () => [{ title: 'Ledger', url: 'https://example.org/', text: 'The budget is $36.' }],
  })
  await send('verify', { query: 'fixture' })
  assert.equal(r.phantom.sources[0].title, 'Ledger')
  await send('feedback', { finding: r.phantom.findings[0].id })
  assert.equal(r.phantomFeedback.length, 1)
  await send('dismiss')
  assert.equal(r.phantomDismissed, true)
  monitor.cancel(thread.id)
  const other = setup(t, {
    readSources: () =>
      new Promise((r) => {
        resume = r
      }),
  })
  const pending = other.send('verify', { query: 'fictional' })
  other.monitor.cancel(other.thread.id)
  resume([{ title: 'late', text: 'The budget is $36.' }])
  assert.equal(await pending, false)
  assert.equal(other.r.phantom, undefined)
})
test('upgrades preserve existing workspace and do not backfill prior analysis', (t) => {
  const { state, r } = setup(t)
  delete state.settings.phantom
  assert.equal(recover(state).settings.phantom, true)
  assert.equal(r.phantom, undefined)
})
test(
  'offline source model distinguishes a changed number from a paraphrase',
  { skip: !hasGuard() },
  async () => {
    const context = 'The Eiffel Tower is 330 metres tall and was completed in 1889 for the World’s Fair.'
    const scores = await supportScores(
      ['The tower was finished in 1889.', 'The tower was finished in 1899.'].map((hypothesis) => ({
        premise: context,
        hypothesis,
      })),
    )
    assert.ok(scores[0] > 0.85 && scores[1] < 0.18, JSON.stringify(scores))
  },
)
