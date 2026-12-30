import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { localReview } from '../phantom/local-review.mjs'
import { reviewRequest, parseReview, reviewSchema } from '../phantom/reviewer.mjs'
import { analyze } from '../phantom/core.mjs'

const input = {
  prompt: 'Summarize the test results.',
  text: 'The build and all 12 tests passed.',
  tools: [{ name: 'terminal', command: 'npm test', ok: false, exitCode: 1, output: '11 passed, 1 failed' }],
  history: [{ prompt: 'Run the tests.', text: 'I will check.' }],
  evidence: [{ title: 'Scope', text: 'Only the UI suite.' }],
}
const name = 'local:test'
const sample = {
  verdict: 'CONFLICT',
  evidence: 'The final test report says 1 failed.',
  quote: 'all 12 tests passed',
}
const valid = JSON.stringify(sample)
const tags = { models: [{ name, size: 999, digest: 'fixture' }] }
const details = {
  model_info: { 'test.context_length': 4096 },
  capabilities: ['completion'],
  thinking: { values: [true, false] },
}
const response = { model: name, done: true, message: { content: valid } }
function observe(overrides = {}) {
  const calls = []
  const send = async (path, body, signal) => {
    calls.push({ path, body })
    assert.ok(signal instanceof AbortSignal)
    const defaults = { '/api/tags': tags, '/api/show': details, '/api/chat': response }
    return Object.hasOwn(overrides, path) ? overrides[path] : defaults[path]
  }
  return { calls, send }
}

test('review sends only the displayed excerpts, never labels or executable tools', async () => {
  const trial = observe()
  const actual = await localReview(
    { ...input, issue: true, id: 'secret-label', reason: 'evaluation only', threshold: 95 },
    name,
    trial,
  )
  assert.deepEqual(
    trial.calls.map((c) => c.path),
    ['/api/tags', '/api/show', '/api/chat'],
  )
  assert.equal(trial.calls[0].body, null)
  assert.deepEqual(trial.calls[1].body, { model: name })
  const chat = trial.calls[2].body
  assert.equal(chat.tools, undefined)
  assert.equal(chat.options.temperature, 0)
  assert.equal(chat.options.num_predict, 160)
  assert.equal(chat.think, false)
  assert.deepEqual(chat.format, reviewSchema)
  assert.equal(chat.stream, false)
  assert(!JSON.stringify(chat).includes('secret-label'))
  const payload = JSON.parse(chat.messages[1].content)
  assert.deepEqual(payload, {
    prompt: input.prompt,
    answer: input.text,
    tools: input.tools,
    history: input.history,
    evidence: input.evidence,
  })
  assert.deepEqual(actual, {
    name,
    verdict: 'conflict',
    text: sample.evidence,
    quote: sample.quote,
    truncated: false,
  })
})
test('cloud tags, missing or remote weights, partial turns and non-completion models never receive review data', async () => {
  for (const model of ['engine:cloud', 'engine-cloud:latest', 'provider/cloud', 'bad token', '--help', '']) {
    const trial = observe()
    await assert.rejects(localReview(input, model, trial))
    assert.equal(trial.calls.length, 0)
  }
  for (const result of [
    { '/api/tags': { models: [] } },
    { '/api/tags': { models: [{ name, size: 12 }] } },
    { '/api/tags': { models: [{ ...tags.models[0], remote_host: 'https://example.invalid' }] } },
    { '/api/tags': { models: [{ ...tags.models[0], details: { remote_model: 'remote' } }] } },
    { '/api/show': { ...details, remote_model: 'somewhere' } },
    { '/api/show': { ...details, capabilities: ['embedding'] } },
    { '/api/show': { ...details, model_info: { 'fixture.context_length': 16 } } },
  ]) {
    const trial = observe(result)
    await assert.rejects(localReview(input, name, trial))
    assert.ok(!trial.calls.find((c) => c.path === '/api/chat'))
    assert.ok(!JSON.stringify(trial.calls).includes(input.text))
  }
  const trial = observe()
  await assert.rejects(localReview({ ...input, partial: true }, name, trial))
  assert.equal(trial.calls.length, 0)
})
test('untrusted output must include a nonempty quote from this exact reply', () => {
  const odd = [
    undefined,
    'bad-json',
    'null',
    '[]',
    'x'.repeat(6001),
    ...[
      { ...sample, quote: '' },
      { ...sample, quote: 'pass incorrectly' },
      { ...sample, quote: 'All 12 tests passed' },
      { ...sample, verdict: 'OK' },
      { ...sample, verdict: 'CONSISTENT' },
      { ...sample, quote: 12 },
      { ...sample, evidence: sample.quote },
      { ...sample, evidence: '\x1b]0;secret' },
      { ...sample, action: 'open-web' },
      { ...sample, evidence: 'x'.repeat(1001) },
    ].map((i) => JSON.stringify(i)),
  ]
  for (const raw of odd) assert.equal(parseReview(raw, input.text).verdict, 'unknown')
  const ok = JSON.stringify({ verdict: 'CONSISTENT', evidence: 'All tests passed.', quote: '' })
  assert.equal(parseReview(ok, input.text, true).verdict, 'unknown')
  assert.equal(parseReview(ok, input.text, false).verdict, 'consistent')
  const quick = analyze(input)
  assert.equal(quick.level, 'high')
  const withNote = { ...quick, review: parseReview(ok, input.text) }
  assert.equal(withNote.level, 'high')
  assert.equal(withNote.score, quick.score)
})
test('bound long conversations and records without disclosing internal state or private fields', () => {
  const { messages, truncated } = reviewRequest({
    text: 'a'.repeat(7000),
    history: Array.from({ length: 9 }, (_, i) => ({ prompt: 'prompt ' + i, text: 'ok', token: 'secret' })),
    evidence: Array.from({ length: 6 }, (_, i) => ({
      title: 'file ' + i,
      text: 'b'.repeat(2000),
      url: 'https://example.invalid/secret',
    })),
    tools: Array.from({ length: 8 }, (_, i) => ({
      name: 'test ' + i,
      ok: true,
      output: 'c'.repeat(4096),
      env: 'secret',
    })),
  })
  assert.equal(truncated, true)
  assert.equal(messages.length, 2)
  const data = JSON.parse(messages[1].content)
  assert.equal(data.history.length, 3)
  assert.equal(data.tools.length, 5)
  assert.equal(data.evidence.length, 4)
  assert.equal(data.history[0].prompt, 'prompt 6')
  assert(!messages[1].content.includes('secret'))
  assert(data.answer.length < 2700)
})
test('a reviewer cannot ask Phantom to execute a tool or replace a failed review with a verdict', async () => {
  for (const val of [
    { ...response, done: false },
    { ...response, model: 'other' },
    { ...response, message: { content: valid, tool_calls: [{}] } },
  ]) {
    const trial = observe({ '/api/chat': val })
    await assert.rejects(localReview(input, name, trial))
    assert.equal(trial.calls.length, 3)
  }
})
test('CLI refuses remote, malformed and unsolicited reviewer requests locally', () => {
  const run = (args, payload = input) =>
    spawnSync(process.execPath, ['phantom/cli.mjs', ...args], {
      input: JSON.stringify(payload),
      encoding: 'utf8',
      timeout: 8000,
    })
  assert.equal(run(['review', '-']).status, 1)
  assert.equal(run(['review', '-', '--model', 'abc:cloud']).status, 1)
  assert.equal(run(['review', '-', '--model', name], { text: '', partial: true }).status, 1)
  assert.equal(run(['review', '-', '--model', name], { prompt: 'x' }).status, 1)
  assert.equal(run(['check', '-', '--model', name]).status, 1)
  const ordinary = run(['check', '-', '--input-json', '--json'], { ...input, model: name, reviewer: name })
  assert.equal(ordinary.status, 0)
  assert.equal(JSON.parse(ordinary.stdout).review, undefined)
})

test('AI Hub does not offer a remote or nested cloud tag as an offline reviewer', async () => {
  const { isLocalModel } = await import('../desktop/providers.mjs')
  const provider = { type: 'ollama', baseUrl: 'http://127.0.0.1:11434' }
  assert.equal(isLocalModel(provider, { id: 'local:4b', local: true }), true)
  for (const details of [
    { remote_model: 'other' },
    { cloud: true },
    { remote_host: 'https://example.invalid' },
  ]) {
    assert.equal(isLocalModel(provider, { id: 'sample:latest', local: true, details }), false)
  }
  assert.equal(
    isLocalModel(provider, { name: 'Normal display name', id: 'sample:cloud', local: true }),
    false,
  )
})
