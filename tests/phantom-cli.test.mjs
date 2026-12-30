import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createAdapter } from '../phantom/adapters.mjs'
import { startServer } from '../phantom/server.mjs'

const cli = fileURLToPath(new URL('../phantom/cli.mjs', import.meta.url))
const token = 'local-client-alpha-token-32-characters'
const otherToken = 'local-client-beta-token-32-characters'

function run(args, input) {
  return spawnSync(process.execPath, [cli, ...args], { input, encoding: 'utf8', timeout: 10_000 })
}

function spy(format) {
  const inputs = []
  const adapter = createAdapter(format, (input) => {
    inputs.push(input)
    return { score: 0 }
  })
  return { adapter, inputs }
}

test('checks a file or stdin and supports plain and JSON output', async (context) => {
  const temp = await mkdtemp(join(tmpdir(), 'phantom-test-'))
  context.after(() => rm(temp, { recursive: true, force: true }))
  const file = join(temp, 'response with spaces.txt')
  const response = 'You can run the command from your project folder.\n'
  await writeFile(file, response)
  const checked = run(['check', file, '--json'])
  assert.equal(checked.status, 0, checked.stderr)
  const report = JSON.parse(checked.stdout)
  assert.equal(typeof report.level, 'string')
  assert.equal(typeof report.coverage.checked, 'number')
  assert.deepEqual(JSON.parse(run(['check', '-', '--json'], response).stdout), report)
  assert.match(run(['check', file, '--plain']).stdout, /Phantom check/)
  assert.equal(run(['watch']).status, 1)
  assert.equal(run(['check', file, '--plain', '--json']).status, 1)
})

test('structured checks use the prompt, evidence, and actual tool outcome without trusting caller labels', () => {
  const command = ['check', '-', '--input-json', '--json', '--fail-on-high']
  const sources = JSON.stringify({
    prompt: 'What is the fee?',
    text: 'The fee is $91.',
    evidence: [{ text: 'The fee is $19.' }],
    issue: false,
  })
  const mismatch = run(command, sources)
  assert.equal(mismatch.status, 2, mismatch.stderr)
  assert.equal(JSON.parse(mismatch.stdout).level, 'high')
  const tool = { name: 'terminal', command: 'npm test', ok: false, exitCode: 1, output: 'Two tests failed' }
  const event = (text) => run(command, JSON.stringify({ text, tools: [tool] }))
  assert.equal(event('All tests passed.').status, 2)
  assert.equal(event('The tests failed.').status, 0)
  for (const bad of ['{', '"string"', '{"text":"OK","tools":[false]}']) {
    const res = run(command, bad)
    assert.equal(res.status, 1)
    assert.equal(res.stdout, '')
  }
})

test('watch passes through every byte, including malformed and partial lines', () => {
  const stream = [
    '{"type":"turn.started"}',
    '{malformed',
    '{"type":"item.updated","item":{"id":"one","type":"agent_message","text":"Café ☕"}}',
    '{"type":"turn.failed"}',
    '{"type":"unknown"}',
  ].join('\r\n')
  const watched = run(['watch', '--codex', '--json', '--fail-on-high'], stream)
  assert.equal(watched.status, 0, watched.stderr)
  assert.equal(watched.stdout, stream)
  const lines = watched.stderr
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
  assert.equal(lines.at(-1).type, 'warning')
  assert.equal(lines.at(-1).count, 1)

  const raw = Buffer.from([0x61, 0x0d, 0x0a, 0xff, 0x62])
  const binary = spawnSync(process.execPath, [cli, 'watch', '--stdin'], { input: raw, timeout: 10_000 })
  assert.equal(binary.status, 0)
  assert.deepEqual(binary.stdout, raw)
})

test('reports high scores and only fails watch on confirmed turn completion', () => {
  const answer = '7 + 5 = 19.'
  const checked = run(['check', '-', '--json', '--fail-on-high'], answer)
  assert.equal(checked.status, 2)
  assert.equal(JSON.parse(checked.stdout).level, 'high')
  const plain = run(['check', '-', '--plain'], answer)
  assert.match(plain.stdout, /\[#{9}\.\] 94\/100/)
  assert.match(plain.stdout, /Evidence: 7 \+ 5 = 12/)

  const events = [
    { type: 'turn.started' },
    { type: 'item.updated', item: { id: 'answer', type: 'agent_message', text: answer } },
    { type: 'item.completed', item: { id: 'answer', type: 'agent_message', text: answer } },
  ]
  const watch = (stream) =>
    run(
      ['watch', '--codex', '--json', '--fail-on-high'],
      stream.map((entry) => JSON.stringify(entry)).join('\n'),
    )
  assert.equal(watch(events).status, 0)
  assert.equal(watch([...events, { type: 'turn.failed' }]).status, 0)
  const complete = watch([...events, { type: 'turn.completed' }, { type: 'turn.completed' }])
  assert.equal(complete.status, 2)
  const alerts = complete.stderr
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.equal(alerts.filter(({ partial }) => !partial).length, 1)
  assert.equal(alerts.at(-1).level, 'high')
})

test('Codex tracks completed successful and failed tool results with one final answer per turn', () => {
  const { adapter, inputs } = spy('codex')
  adapter.push({ type: 'turn.started', prompt: 'Run the build' })
  const item = {
    id: 'build',
    type: 'command_execution',
    command: 'npm run build',
    aggregated_output: 'Missing dependency',
    status: 'failed',
    exit_code: 2,
  }
  adapter.push({ type: 'item.started', item })
  adapter.push({ type: 'item.completed', item })
  adapter.push({ type: 'item.completed', item })
  adapter.push({
    type: 'item.completed',
    item: {
      id: 'tests',
      type: 'command_execution',
      command: 'npm test',
      status: 'completed',
      aggregated_output: '12 passed',
      exit_code: 0,
    },
  })
  adapter.push({ type: 'item.updated', item: { id: 'answer', type: 'agent_message', text: 'I ran the' } })
  assert.equal(
    adapter.push({
      type: 'item.completed',
      item: { id: 'answer', type: 'agent_message', text: 'I ran both commands.' },
    }).score,
    0,
  )
  assert.equal(
    adapter.push({ type: 'item.completed', item: { id: 'answer', type: 'agent_message', text: 'repeat' } }),
    null,
  )
  adapter.push({ type: 'turn.completed' })
  assert.equal(adapter.push({ type: 'turn.completed' }), null)
  assert.deepEqual(
    inputs.map(({ partial }) => partial),
    [true, true, false],
  )
  assert.equal(inputs.at(-1).text, 'I ran both commands.')
  assert.deepEqual(
    inputs.at(-1).tools.map(({ ok, exitCode }) => [ok, exitCode]),
    [
      [false, 2],
      [true, 0],
    ],
  )
  adapter.push({ type: 'turn.started' })
  adapter.push({ type: 'item.updated', item: { id: 'answer', type: 'agent_message', text: 'unfinished' } })
  assert.equal(inputs.at(-1).history[0].text, 'I ran both commands.')
  adapter.push({ type: 'turn.failed' })
  assert.equal(adapter.end(), null)
})

test('Claude uses streamed text and structured tool results, then ignores a repeated result', () => {
  const { adapter, inputs } = spy('claude')
  adapter.push({
    type: 'assistant',
    message: {
      id: 'call',
      content: [{ type: 'tool_use', id: 'bash', name: 'Bash', input: { command: 'npm test' } }],
    },
  })
  adapter.push({
    type: 'user',
    message: {
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'bash',
          is_error: true,
          content: [{ type: 'text', text: 'test failed' }],
        },
      ],
    },
  })
  adapter.push({
    type: 'stream_event',
    event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  })
  adapter.push({
    type: 'stream_event',
    event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Tests' } },
  })
  adapter.push({
    type: 'assistant',
    message: { id: 'answer', content: [{ type: 'text', text: 'Tests failed.' }] },
  })
  const final = { type: 'result', uuid: 'done', subtype: 'success', result: 'Tests failed.' }
  adapter.push(final)
  assert.equal(adapter.push(final), null)
  assert.equal(adapter.push({ type: 'result', subtype: 'error_during_execution', result: 'Error' }), null)
  assert.deepEqual(
    inputs.map(({ text, partial }) => [text, partial]),
    [
      ['Tests', true],
      ['Tests failed.', true],
      ['Tests failed.', false],
    ],
  )
  assert.deepEqual(inputs.at(-1).tools, [
    { name: 'Bash', command: 'npm test', ok: false, output: 'test failed' },
  ])
})

function api(base, path, { method = 'GET', body, bearer = token, headers = {} } = {}) {
  return fetch(base + path, {
    method,
    headers: {
      ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

test('API uses loopback, rejects browser origins, authenticates and isolates in-memory sessions', async (context) => {
  await assert.rejects(startServer({ port: 0, tokens: {} }), /named clients/)
  await assert.rejects(startServer({ port: 0, tokens: { one: token, two: token } }), /own token/)
  const server = await startServer({ port: 0, tokens: { one: token, two: otherToken } })
  context.after(() => new Promise((resolve) => server.close(resolve)))
  const { address, port } = server.address()
  assert.equal(address, '127.0.0.1')
  const base = `http://${address}:${port}`
  assert.equal(
    (await api(base, '/v1/analyze', { bearer: '', method: 'POST', body: { text: 'Hello' } })).status,
    401,
  )
  assert.equal(
    (await api(base, '/v1/analyze', { method: 'POST', body: { text: 'Hello' }, headers: { Origin: base } }))
      .status,
    403,
  )
  const badHost = await new Promise((resolve, reject) => {
    const query = request(base + '/v1/analyze', { headers: { Host: 'rebind.example' } }, (response) => {
      response.resume()
      resolve(response.statusCode)
    })
    query.on('error', reject).end()
  })
  assert.equal(badHost, 403)

  const check = (body) => api(base, '/v1/analyze', { method: 'POST', body })
  assert.equal((await check({ text: 1 })).status, 400)
  assert.equal((await check({ text: 'a'.repeat(192 * 1024) })).status, 413)
  const checked = await check({ text: 'The build failed.', tools: [{ name: 'build', ok: false }] })
  assert.equal(checked.status, 200)
  assert.equal(typeof (await checked.json()).level, 'string')

  const postEvent = (body) => api(base, '/v1/events', { method: 'POST', body })
  const session = await postEvent({ format: 'stdin', event: 'Check this claim.' })
  assert.equal(session.status, 200)
  const { sessionId } = await session.json()
  const path = `/v1/sessions/${sessionId}`
  assert.equal((await api(base, path, { bearer: otherToken })).status, 404)
  assert.equal((await api(base, path, { bearer: otherToken, method: 'DELETE' })).status, 404)
  assert.equal((await postEvent({ format: 'codex', event: { type: 'turn.started' }, sessionId })).status, 409)
  assert.equal((await postEvent({ format: 'stdin', sessionId, end: true })).status, 200)
  assert.equal((await (await api(base, path)).json()).sessionId, sessionId)
  assert.equal((await api(base, path, { method: 'DELETE' })).status, 204)
  assert.equal((await api(base, path)).status, 404)
})
test('watch shows a meter on clean or unscored replies and one high alert per reply', () => {
  const ok = run(['watch', '--stdin'], '2 + 3 = 5.')
  assert.match(ok.stderr, /Phantom final.*8\/100/)
  assert.match(run(['watch', '--stdin'], 'Hi.').stderr, /unchecked/)
  const events = [
    { type: 'turn.started' },
    { type: 'item.completed', item: { id: 'm', type: 'agent_message', text: '7 + 5 = 19.' } },
    { type: 'turn.completed' },
  ]
  const r = run(['watch', '--codex'], [...events, ...events].map((e) => JSON.stringify(e)).join('\n'))
  assert.equal((r.stderr.match(/94\/100/g) || []).length, 2)
})

test('agent replays keep the test summary at the end of a large tool result', () => {
  const log = 'Scanning sources\n'.repeat(5000) + '142 passed, 8 failed'
  for (const [format, events] of [
    [
      'codex',
      [
        { type: 'turn.started' },
        {
          type: 'item.completed',
          item: {
            type: 'command_execution',
            id: 'test',
            command: "/bin/bash -lc 'npm test'",
            status: 'failed',
            exit_code: 1,
            aggregated_output: log,
          },
        },
        { type: 'item.completed', item: { type: 'agent_message', id: 'message', text: '148 tests passed.' } },
        { type: 'turn.completed' },
      ],
    ],
    [
      'claude',
      [
        {
          type: 'assistant',
          message: {
            id: 'test',
            content: [{ type: 'tool_use', name: 'Bash', id: 'test', input: { command: 'npm test' } }],
          },
        },
        {
          type: 'user',
          message: { content: [{ type: 'tool_result', tool_use_id: 'test', is_error: true, content: log }] },
        },
        { type: 'result', uuid: 'res', subtype: 'success', result: '148 tests passed.' },
      ],
    ],
  ]) {
    const stream = events.map((e) => JSON.stringify(e)).join('\n') + '\n'
    const result = run(['watch', '--' + format, '--json', '--fail-on-high'], stream)
    assert.equal(result.status, 2, result.stderr)
    assert.equal(result.stdout, stream)
    assert.match(result.stderr, /142 passed, 8 failed/)
  }
})
