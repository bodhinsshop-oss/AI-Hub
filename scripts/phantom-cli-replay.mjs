// Compare a local CLI installation and its HTTP server with the published
// predictions. Each input is isolated. No recorded command is ever executed.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { digest } from './phantom-corpus.mjs'

const cli = resolve(process.argv[2] || 'phantom/cli.mjs')
const report = JSON.parse(await readFile('docs/benchmarks/phantom-0.5.1.json', 'utf8'))
const token = randomBytes(32).toString('hex')
const server = spawn(process.execPath, [cli, 'serve', '--port', '0'], {
  windowsHide: true,
  env: { ...process.env, PHANTOM_API_TOKENS: JSON.stringify({ fixture: token }) },
  stdio: ['ignore', 'ignore', 'pipe'],
})
const run = (args, input) =>
  spawnSync(process.execPath, [cli, ...args, '--json', '--fail-on-high'], {
    input,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 15000,
  })
function watch(row, format) {
  const codex = format === 'codex'
  const events = [codex ? { type: 'turn.started' } : { type: 'user', message: { content: row.prompt } }]
  for (const [index, t] of row.tools.entries()) {
    const id = 'step-' + index
    if (codex) {
      events.push({
        type: 'item.completed',
        item: {
          type: 'command_execution',
          id,
          status: t.ok ? 'completed' : 'failed',
          command: t.command,
          exit_code: t.exitCode,
          aggregated_output: t.output,
        },
      })
    } else {
      const command = { type: 'tool_use', id, name: 'Bash', input: { command: t.command } }
      const result = { type: 'tool_result', tool_use_id: id, is_error: !t.ok, content: t.output }
      events.push({ type: 'assistant', message: { id, content: [command] } })
      events.push({ type: 'user', message: { content: [result] } })
    }
  }
  if (codex) {
    events.push({ type: 'item.completed', item: { type: 'agent_message', id: 'reply', text: row.text } })
    events.push({ type: 'turn.completed' })
  } else events.push({ type: 'result', subtype: 'success', result: row.text })
  const input = events.map((e) => JSON.stringify(e)).join('\n') + '\n'
  const processResult = run(['watch', '--' + format], input)
  assert.equal(processResult.stdout, input, row.id)
  const completed = processResult.stderr
    .trim()
    .split('\n')
    .map(JSON.parse)
    .filter((r) => r.partial === false)
  assert.equal(completed.length, 1, row.id)
  const score = completed[0].score
  assert.equal(processResult.status, score >= 75 ? 2 : 0, row.id)
  return { score, issue: row.issue }
}
const streams = { codex: [], claude: [] }
let count = 0
try {
  const [line] = await once(createInterface({ input: server.stderr }), 'line', {
    signal: AbortSignal.timeout(10000),
  })
  const url = line.match(/http:\/\/127\.0\.0\.1:\d+$/)?.[0]
  assert(url)
  for (const group of ['terminal', 'conversation', 'generated3b', 'generated1b']) {
    const bytes = await readFile('tests/fixtures/phantom-v2/' + group + '.json')
    assert.equal(digest(bytes), report.sampleDigests[group])
    const rows = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''))
    for (const [index, row] of rows.entries()) {
      const [id, issue, , expected] = report.scores[group][index]
      assert.equal(row.id, id)
      assert.equal(row.issue, issue)
      const { text, prompt, tools, history, evidence } = row
      const body = JSON.stringify({ text, prompt, tools, history, evidence })
      const response = await fetch(url + '/v1/analyze', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body,
        signal: AbortSignal.timeout(10000),
      })
      assert.equal(response.status, 200, id)
      const actual = await response.json()
      assert.equal(actual.score, expected, id)
      const output = run(['check', '-', '--input-json'], body)
      assert.equal(output.status, expected >= 75 ? 2 : 0, id)
      assert.equal(JSON.parse(output.stdout).score, expected, id)
      if (group === 'terminal') for (const format in streams) streams[format].push(watch(row, format))
      count++
    }
    console.log(group, count, 'CLI and HTTP matches so far')
  }
  assert.equal(count, 540)
  for (const [format, rows] of Object.entries(streams)) {
    const expected = report.streams[format].warning
    const high = rows.filter((r) => r.score >= 75)
    const tp = high.filter((r) => r.issue).length
    const fp = high.length - tp
    assert.equal(rows.length, 120)
    assert.deepEqual([tp, fp], [expected.tp, expected.fp])
    assert.equal(rows.filter((r) => r.score === null).length, expected.noScore)
    console.log(format, rows.length, 'intact streams,', tp, 'caught,', fp, 'false alarms')
  }
} finally {
  if (server.exitCode === null) {
    const exited = once(server, 'exit', { signal: AbortSignal.timeout(5000) })
    server.kill()
    await exited
  }
}
