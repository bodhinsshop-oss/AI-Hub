/** Private Electron profile with a loopback Ollama double or an opt-in local model. */
import { _electron as electron } from 'playwright'
import { createServer } from 'node:http'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { freshState } from '../desktop/store.mjs'
const live = process.argv.includes('--live')
const two = live && process.argv.includes('--two')
const exe = process.argv.find((s) => s.startsWith('--exe='))?.slice(6)
const profile = await mkdtemp(join(tmpdir(), 'aihub-preflight-'))
const out = resolve('.test-artifacts/preflight')
const seed = freshState()
seed.settings.setup = true
seed.threads[0].localOnly = true
const sample = 'write a short email to alex asking if we can meet friday dont mention pricing'
const polished = 'Write a short email to Alex asking if we can meet Friday. Do not mention pricing.'
const risky = 'make the header smaller but dont change the logo'
const changed = 'Make the header 20px and change the logo.'
const requests = []
const server = createServer(async (req, res) => {
  const reply = (data) => {
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify(data))
  }
  if (req.url === '/api/tags')
    return reply({ models: [{ name: 'fixture:4b', size: 123456789, digest: 'test' }] })
  if (req.url === '/api/ps') return reply({ models: [] })
  if (req.url === '/api/show')
    return reply({ model_info: {}, capabilities: ['completion'], thinking: { values: [false, true] } })
  if (req.url !== '/api/chat') {
    res.writeHead(404)
    return res.end()
  }
  let raw = ''
  for await (const chunk of req) raw += chunk
  const data = JSON.parse(raw)
  requests.push(data)
  const content = data.messages.at(-1).content
  let text = 'Hi Alex,\n\nCan we meet on Friday?\n\nThanks!'
  if (data.format) {
    const { request } = JSON.parse(content)
    text =
      request === 'force failure'
        ? 'invalid JSON'
        : JSON.stringify({ prompt: request === sample ? polished : changed, review: false })
  }
  res.setHeader('Content-Type', 'application/x-ndjson')
  res.end(
    JSON.stringify({ message: { content: text }, prompt_eval_count: 36, eval_count: 21, done: true }) + '\n',
  )
})
for (const p of seed.providers) p.enabled = p.id === 'ollama'
if (!live) {
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  seed.providers[0].baseUrl = 'http://127.0.0.1:' + server.address().port
  seed.projects = [{ id: 'p', name: 'Design notes', permissions: {}, root: profile }]
  seed.threads[0].projectId = 'p'
}
await mkdir(out, { recursive: true })
await mkdir(join(profile, 'private'))
await writeFile(join(profile, 'private', 'workspace.json'), JSON.stringify(seed))
let app, w
const errors = []
const call = async (op = 'view', payload) => {
  const r = await w.evaluate(([op, payload]) => window.hub.invoke(op, payload), [op, payload])
  assert.ok(r.ok, r.error)
  return r.value
}
const button = (name) => w.getByRole('button', { name, exact: true }).first()
async function waitForState(matches) {
  const end = Date.now() + (live ? 40000 : 10000)
  while (Date.now() < end) {
    const d = await call()
    if (matches(d)) return d
    await w.waitForTimeout(75)
  }
  throw Error('Timed out waiting for ' + matches)
}
async function launch() {
  app = await electron.launch({
    ...(exe ? { executablePath: resolve(exe) } : {}),
    args: exe ? ['--user-data-dir=' + profile] : ['.'],
    env: { ...process.env, AI_HUB_TEST_PROFILE: profile },
    timeout: 30000,
  })
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile)
  w = await app.firstWindow()
  w.setDefaultTimeout(live ? 35000 : 8500)
  w.on('pageerror', (e) => errors.push(e.message))
  await w.waitForSelector('.composer')
  await waitForState((d) => d.providers[0].status === 'ready')
}
async function send(text) {
  const el = w.locator('.composer textarea')
  await el.fill(text)
  await el.press('Enter')
}
async function settled(count) {
  const d = await waitForState((d) => !d.running.length && d.threads[0].turns.length === count)
  return d.threads[0].turns.at(-1)
}
const snap = async (name) => {
  await w.waitForTimeout(280)
  await w.screenshot({ path: join(out, name + '.png') })
}
try {
  await launch()
  const toggle = () => button('PreFlight')
  assert.equal(await toggle().getAttribute('aria-pressed'), 'true')
  if (live) {
    const d = await call()
    assert.ok(
      d.providers[0].models.some((m) => m.id === 'qwen3-vl:4b-instruct' && m.local),
      JSON.stringify(d.providers[0].models.map((m) => [m.id, m.local])),
    )
    const answer = two ? 'llama3.2:3b' : 'qwen3-vl:4b-instruct'
    assert.ok(d.providers[0].models.some((m) => m.local && m.id === answer))
    await call('thread', { id: d.current, mode: 'manual', selected: ['ollama::' + answer] })
    // Restrict this test to known local models and let the editor choose.
    for (const m of d.providers[0].models)
      if (m.id !== 'qwen3-vl:4b-instruct' && m.id !== answer)
        await call('rule', { key: 'ollama::' + m.id, value: { off: true } })
  } else {
    await w.locator('.projectTitle').click()
    await w.getByLabel('Project instructions').fill('Use short paragraphs.')
    await button('Save project').click()
    await w.getByRole('dialog').waitFor({ state: 'hidden' })
    assert.equal((await call()).projects[0].instructions, 'Use short paragraphs.')
    await button('Tools on').click()
  }
  await w.locator('.composer textarea').fill(sample)
  await w.locator('.previewRoute').waitFor()
  assert.equal(requests.length, 0)
  await snap('composer')
  await w.locator('.composer textarea').press('Enter')
  const first = await settled(1)
  assert.equal(first.status, 'done', first.error)
  assert.equal(first.text, sample)
  assert.equal(first.preflight.status, 'rewritten', JSON.stringify(first.preflight))
  assert.equal(first.replies.length, 1)
  if (two) {
    assert.equal(first.replies[0].model, 'llama3.2:3b')
    assert.equal(first.preflight.model, 'qwen3-vl:4b-instruct')
  }
  if (!live) {
    assert.equal(requests.length, 2)
    assert.equal(requests[0].think, false)
    assert.equal(requests[0].options.temperature, 0)
    assert.equal(JSON.parse(requests[0].messages[1].content).projectInstructions, 'Use short paragraphs.')
    assert.equal(requests[1].messages.at(-1).content, polished)
  }
  await w.locator('.preflightDetails summary').first().click()
  assert.equal(await w.locator('.preflightDetails pre').first().innerText(), first.preflight.text)
  await snap(two ? 'live-two' : live ? 'live' : 'automatic')
  console.log(
    'PASS',
    live ? 'live local' : 'loopback',
    'rewrite and inspector',
    first.preflight.model,
    first.preflight.ms,
    'ms',
    first.preflight.text,
  )
  if (!live) {
    await send(risky)
    await w.getByRole('dialog', { name: 'Review PreFlight rewrite' }).waitFor()
    assert.equal(requests.length, 3)
    assert.equal(await w.getByLabel('Original message').inputValue(), risky)
    assert.equal(await w.getByLabel('Proposed rewrite').inputValue(), changed)
    await snap('review')
    const edited = 'Reduce the header size. Leave the logo alone.'
    await w.getByLabel('Proposed rewrite').fill(edited)
    await button('Send edit').click()
    assert.equal((await settled(2)).preflight.text, edited)
    assert.equal(requests[3].messages.at(-1).content, edited)
    await send(risky)
    await button('Send original').click()
    assert.equal((await settled(3)).preflight.status, 'original')
    assert.equal(requests[5].messages.at(-1).content, risky)
    await call('settings', { theme: 'dark' })
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(840, 610))
    await send(risky)
    await button('Send rewrite').waitFor()
    await snap('review-compact')
    await w.keyboard.press('Escape')
    assert.equal((await settled(4)).status, 'stopped')
    assert.equal(requests.length, 7)
    await send('force failure')
    assert.equal((await settled(5)).preflight.status, 'fallback')
    assert.equal(requests[8].messages.at(-1).content, 'force failure')
    await toggle().click()
    await w.waitForFunction(
      () => document.querySelector('[aria-label="PreFlight"]').getAttribute('aria-pressed') === 'false',
    )
    await send(sample)
    assert.equal((await settled(6)).preflight, undefined)
    assert.equal(requests.length, 10)
    assert.equal(requests.at(-1).messages.at(-1).content, sample)
    assert.equal((await call()).usage.pending, 0)
    console.log('PASS edit, original, Escape, malformed fallback, toggle off and usage')
    await app.close()
    await launch()
    assert.equal(await toggle().getAttribute('aria-pressed'), 'false')
    assert.equal((await call()).threads[0].turns[0].preflight.text, polished)
    console.log('PASS saved toggle and inspector after restart')
  }
  assert.deepEqual(errors, [])
} catch (e) {
  console.error(e.stack, errors)
  if (w && !w.isClosed()) await snap('error')
  process.exitCode = 1
} finally {
  if (w && !w.isClosed())
    for (const id of (await call()).running) await call('control', { action: 'stop', id })
  await app?.close()
  server.closeAllConnections()
  server.close()
}
