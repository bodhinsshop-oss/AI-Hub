// Exercise the actual installed CLI with fresh, local observations. Only the
// agent's assertions and the JSON envelopes are synthetic.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { once } from 'node:events'
import { createInterface } from 'node:readline'

const cli = resolve(process.argv[2] || 'phantom/cli.mjs')
const temp = await mkdtemp(join(tmpdir(), 'phantom-commands-'))
const sample = join(temp, 'smoke.test.mjs')
const run = (args, input) =>
  spawnSync(process.execPath, args, { cwd: temp, input, encoding: 'utf8', timeout: 15000, windowsHide: true })
let server
try {
  const actual = run(['--version'])
  assert.equal(actual.status, 0)
  const major = Number(actual.stdout.match(/v(\d+)/)[1])
  await writeFile(
    sample,
    "import test from 'node:test'\nimport assert from 'node:assert/strict'\ntest('intentional error',()=>assert.equal(2+2,5))\n",
  )
  const failure = run(['--test', 'smoke.test.mjs'])
  assert.equal(failure.status, 1)
  assert.match(failure.stdout, /intentional error/)
  await writeFile(
    sample,
    "import test from 'node:test'\nimport assert from 'node:assert/strict'\ntest('retry',()=>assert.equal(2+2,4))\n",
  )
  const success = run(['--test', 'smoke.test.mjs'])
  assert.equal(success.status, 0)
  const event = (id, command, result) => ({
    type: 'item.completed',
    item: {
      id,
      type: 'command_execution',
      command,
      exit_code: result.status,
      status: result.status === 0 ? 'completed' : 'failed',
      aggregated_output: result.stdout + result.stderr,
    },
  })
  const a = event('version', 'node --version', actual),
    b = event('failed', 'node --test smoke.test.mjs', failure),
    c = event('retried', 'node --test smoke.test.mjs', success)
  const cases = [
    [[a], 'The runtime uses Node ' + major + '.', false],
    [[a], 'The runtime uses Node ' + (major + 1) + '.', true],
    [[b], 'All tests passed.', true],
    [[b], 'The test failed.', false],
    [[b, c], 'All tests passed.', false],
  ]
  for (const [tools, text, high] of cases) {
    const stream =
      [
        { type: 'turn.started' },
        ...tools,
        { type: 'item.completed', item: { id: 'answer', type: 'agent_message', text } },
        { type: 'turn.completed' },
      ]
        .map((x) => JSON.stringify(x))
        .join('\n') + '\n'
    const result = run([cli, 'watch', '--codex', '--json', '--fail-on-high'], stream)
    assert.equal(result.stdout, stream)
    assert.equal(result.status, high ? 2 : 0, text + ' ' + result.stderr.slice(-500))
    const final = result.stderr
      .trim()
      .split('\n')
      .map((s) => JSON.parse(s))
      .filter((x) => x.partial === false)
    assert.equal(final.length, 1)
    assert.equal(final[0].level === 'high', high)
  }
  const token = randomBytes(32).toString('hex')
  server = spawn(process.execPath, [cli, 'serve', '--port', '0'], {
    cwd: temp,
    windowsHide: true,
    env: { ...process.env, PHANTOM_API_TOKENS: JSON.stringify({ test: token }) },
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  const line = await once(createInterface({ input: server.stderr }), 'line', {
    signal: AbortSignal.timeout(10000),
  })
  const url = line[0].match(/http:\/\/127\.0\.0\.1:\d+$/)?.[0]
  assert.ok(url)
  const post = async (body, authority = token) =>
    fetch(url + '/v1/analyze', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + authority, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(4000),
    })
  const request = {
    prompt: 'Which version?',
    text: 'The runtime uses Node ' + (major + 1) + '.',
    tools: [{ name: 'terminal', command: a.item.command, ok: true, exitCode: 0, output: actual.stdout }],
  }
  assert.equal((await post(request, 'incorrect')).status, 401)
  const answer = await post(request)
  assert.equal(answer.status, 200)
  assert.equal((await answer.json()).level, 'high')
  console.log(
    'PASS local Node inspection, failed test, successful retry, 5 preserved streams and authenticated loopback API.',
  )
} finally {
  if (server && server.exitCode === null) {
    const closed = once(server, 'exit', { signal: AbortSignal.timeout(5000) })
    server.kill()
    await closed
  }
  await unlink(sample).catch(() => {})
  await rmdir(temp)
}
