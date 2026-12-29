/** Local fake API to verify privacy, streaming, key storage, interruptions and billing limits in Electron. */
import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { freshState } from '../desktop/store.mjs'
import { randomUUID } from 'node:crypto'

const profile = await mkdtemp(join(tmpdir(), 'aihub-api-test-'))
const osPath = join(profile, 'private')
await mkdir(osPath)
const db = join(osPath, 'workspace.json')
const output = resolve('.test-artifacts')
await mkdir(output, { recursive: true })
const seed = freshState()
// Isolate answer-provider request counts from PreFlight's separate usage.
seed.settings.preflight = false
for (const p of seed.providers) p.enabled = false
await writeFile(db, JSON.stringify(seed))
const secret = 'noncredential-fixture-' + randomUUID()
const requests = []
const srv = createServer(async (req, res) => {
  if (req.headers.authorization !== 'Bearer ' + secret) {
    res.writeHead(401)
    return res.end()
  }
  if (req.url === '/v1/models') {
    res.setHeader('content-type', 'application/json')
    return res.end(JSON.stringify({ data: [{ id: 'test-one' }, { id: 'test-fast' }] }))
  }
  if (req.url !== '/v1/chat/completions') {
    res.writeHead(404)
    return res.end()
  }
  let payload = ''
  for await (const chunk of req) payload += chunk
  const data = JSON.parse(payload)
  requests.push(data)
  const text = data.messages.at(-1).content
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  const event = (data) => res.write('data: ' + JSON.stringify(data) + '\n\n')
  const send = (str) => event({ choices: [{ delta: { content: str } }] })
  send('**Result**\n\n')
  if (text.includes('Long task') && !text.includes('Updated instruction')) {
    await new Promise((r) => {
      const x = setTimeout(r, 30000)
      res.once('close', () => {
        clearTimeout(x)
        r()
      })
    })
  }
  if (res.destroyed) return
  send('A streamed reply in a test workspace.')
  event({ usage: { prompt_tokens: 15, completion_tokens: 13 }, choices: [] })
  res.end('data: [DONE]\n\n')
})
await new Promise((r) => srv.listen(0, '127.0.0.1', r))
const address = 'http://127.0.0.1:' + srv.address().port + '/v1'
const app = await electron.launch({
  args: ['.'],
  env: { ...process.env, AI_HUB_TEST_PROFILE: profile },
  timeout: 20000,
})
const w = await app.firstWindow()
w.setDefaultTimeout(7000)
const errors = []
w.on('pageerror', (e) => errors.push(e.message))
const click = (label) => w.getByRole('button', { name: label, exact: true }).first().click()
const call = async (op, d) => {
  const r = await w.evaluate(([op, d]) => window.hub.invoke(op, d), [op, d])
  if (!r.ok) throw Error(r.error)
  return r.value
}
async function wait(func) {
  const end = Date.now() + 8000
  do {
    const data = await call('view')
    if (func(data)) return data
    await w.waitForTimeout(90)
  } while (Date.now() < end)
  throw Error('Timed out: ' + String(func))
}
const send = async (text) => {
  const msg = w.locator('.composer textarea')
  await msg.fill(text)
  await msg.press('Enter')
}
try {
  await w.waitForSelector('.composer')
  await w.locator('.connections').click()
  await click('Custom API connection')
  await w.getByLabel('Name', { exact: true }).fill('Test endpoint')
  await w.getByLabel('Base URL', { exact: true }).fill(address)
  await w.getByLabel('API key (optional)', { exact: true }).fill(secret)
  await click('Connect')
  const s = await wait((d) => d.providers.at(-1).status === 'ready')
  const p = s.providers.at(-1)
  assert.equal(p.access, 'ask')
  assert.equal(p.hasKey, true)
  assert.ok(!JSON.stringify(s).includes(secret))
  assert.ok(!(await readFile(db, 'utf8')).includes(secret))
  console.log('PASS: custom API discovery + OS-protected key')
  await click('Usage')
  await w.getByLabel('Monthly API budget').fill('0.50')
  await click('Save limits')
  await wait((d) => d.settings.paidCap === 0.5)
  await click('Models')
  for (const id of ['test-one', 'test-fast']) {
    await w.locator('.connectionRow').filter({ hasText: id }).click()
    await w.getByLabel('inputRate').fill('1')
    await w.getByLabel('outputRate').fill('3')
    await click('Save model')
  }
  await wait((d) => Object.keys(d.settings.rules).length === 2)
  await w.keyboard.press('Escape')
  await send('Long task')
  await w.locator('.permissionDialog').waitFor()
  assert.equal(requests.length, 0)
  await click('Allow & remember')
  await w.locator('.markdown').first().waitFor()
  const peek = async (text, label) => {
    const count = requests.length
    await w.locator('.composer textarea').fill(text)
    await w.locator('.previewRoute').filter({ hasText: label }).waitFor()
    assert.equal(requests.length, count)
  }
  assert.ok(await w.getByRole('button', { name: 'Attach text or code' }).isEnabled())
  await click('Tools')
  await click('Tools on')
  await peek('Stop', 'Stop all work')
  await peek('Maybe PostgreSQL', 'Choose how to send')
  await send('Maybe PostgreSQL')
  await wait((d) => d.threads[0].followups?.length === 1)
  await click('Discard')
  await wait((d) => d.threads[0].followups?.length === 0)
  assert.equal(requests.length, 1)
  assert.equal((await call('view')).threads[0].turns[0].status, 'running')
  await peek('What have you finished?', 'Side question')
  await w.waitForTimeout(250)
  await w.screenshot({ path: join(output, 'side-preview.png') })
  await send('What have you finished?')
  await wait((d) => d.threads[0].turns[1]?.status === 'done')
  assert.equal(requests.length, 2)
  await peek('Use the revised plan instead', 'Change task')
  console.log('PASS: interruption previews, tool toggle and attachment access while the main task runs')
  await send('Use the revised plan instead')
  const result = await wait((d) => !d.running.length && d.threads[0].turns[0].status === 'done')
  assert.equal(requests.length, 3)
  assert.match(requests[2].messages.at(-1).content, /Updated instruction: Use the revised plan instead/)
  assert.equal(result.usage.pending, 0)
  assert.equal(result.usage.requests, 3)
  assert.ok(result.usage.cost > 0 && result.usage.cost <= 0.5)
  assert.equal(result.usage.estimated, 1)
  assert.equal(result.providers.at(-1).access, 'allow')
  console.log('PASS: streaming, side question, steering and conservative usage reservation')
  await send('Long task again')
  await w.locator('.runBar').waitFor()
  await click('Pause task')
  await wait((d) => d.threads[0].turns.at(-1).status === 'paused')
  await click('Stop all work')
  await wait((d) => !d.running.length)
  const before = requests.length
  await w.locator('.privacy').click()
  await wait((d) => d.threads[0].localOnly)
  await call('send', { id: s.current, text: 'Never dispatch', files: [] })
  const blocked = await wait((d) => !d.running.length && d.threads[0].turns.at(-1).status === 'error')
  assert.match(blocked.threads[0].turns.at(-1).error, /local model/)
  assert.equal(requests.length, before)
  assert.deepEqual(errors, [])
  console.log('PASS: stop and local-only block follow-up calls')
} catch (e) {
  console.error(e.stack, errors)
  await w.screenshot({ path: join(output, 'custom-error.png') })
  process.exitCode = 1
} finally {
  const state = await call('view')
  for (const id of state.running) await call('control', { action: 'stop', id })
  await app.close()
  srv.closeAllConnections()
  srv.close()
}
