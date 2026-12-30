// Exercise the actual shipped renderer, native panel and companion together.
// This never opens the microphone or sends a keystroke outside the fixture.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdir, writeFile, mkdtemp, rm } from 'node:fs/promises'
import { freshState } from '../desktop/store.mjs'
import { launchWorkspace } from './workspace-launch.mjs'

const tmp = await mkdtemp(join(tmpdir(), 'hub-panel-'))
const output = resolve('.test-artifacts/upgrade')
await mkdir(output, { recursive: true })
const requests = []
const server = createServer(async (req, res) => {
  if (req.url === '/test-page') {
    res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'fixture=internal; SameSite=Strict' })
    res.end(
      '<title>Reading sample</title><h2>Workshop</h2><p>Meet at the east gate on Friday.</p><p hidden>Hidden test secret</p><input value="Private form value">',
    )
  } else if (req.url === '/api/v1/models') {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(
      JSON.stringify({
        models: [{ type: 'llm', key: 'local-sample:7b', max_context_length: 32000, size_bytes: 1000000000 }],
      }),
    )
  } else if (req.url === '/v1/chat/completions') {
    const chunks = []
    for await (const part of req) chunks.push(part)
    requests.push(JSON.parse(Buffer.concat(chunks).toString()))
    const answer = 'Sample answer ' + requests.length
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end('data: ' + JSON.stringify({ choices: [{ delta: { content: answer } }] }) + '\n\ndata: [DONE]\n\n')
  } else res.writeHead(404).end()
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const address = 'http://127.0.0.1:' + server.address().port
let app, main
try {
  const state = freshState()
  Object.assign(state.settings, { setup: true, preflight: false, phantom: false })
  state.providers.forEach((p) => {
    p.enabled = p.type === 'lmstudio'
    if (p.enabled) Object.assign(p, { access: 'allow', baseUrl: address })
  })
  await mkdir(join(tmp, 'private'))
  await writeFile(join(tmp, 'private', 'workspace.json'), JSON.stringify(state))
  app = await launchWorkspace(tmp)
  main = await app.firstWindow()
  main.setDefaultTimeout(10000)
  const invoke = (name, data = {}) =>
    main.evaluate(([name, data]) => window.hub.invoke(name, data), [name, data])
  const button = (label, where = main) => where.getByRole('button', { name: label, exact: true })
  const desktop = main.locator('.nativePanel')
  await button('Open workspace').click()
  await main
    .locator('.wsLaunch')
    .getByRole('button', { name: /^Browser/ })
    .click()
  await desktop.getByLabel('Browser address').fill(address + '/test-page')
  await button('Go', desktop).click()
  await desktop.getByText('Reading sample', { exact: true }).waitFor()
  await button('Read visible page', desktop).click()
  const preview = desktop.locator('.nativePreview pre')
  await preview.waitFor()
  assert.match(await preview.innerText(), /east gate/)
  assert.doesNotMatch(await preview.innerText(), /Hidden test secret|Private form value/)
  await desktop.getByLabel('Question about this page').fill('What is the meeting place?')
  await button('Share with current chat', desktop).click()
  await main.locator('.markdown').getByText('Sample answer 1', { exact: true }).waitFor()
  assert.match(JSON.stringify(requests[0]), /east gate/)
  assert.doesNotMatch(JSON.stringify(requests[0]), /Private form value|Hidden test secret/)
  await button('Voice', desktop).click()
  const voice = (await invoke('native:voice:state')).value
  assert.equal(voice.enabled, false)
  assert.equal(voice.autoSend, false)
  assert.equal((await invoke('native:voice:send', { threadId: 'old-chat', text: 'Do not send' })).ok, false)
  await desktop.getByLabel('Transcript', { exact: true }).fill('Test a reviewed voice draft.')
  await button('Send to current chat', desktop).click()
  await main.locator('.markdown').getByText('Sample answer 2', { exact: true }).waitFor()
  await button('Shortcuts', desktop).click()
  assert.equal((await invoke('native:shortcuts:state')).value.settings.dictation.enabled, false)
  const wait = app.waitForEvent('window', { timeout: 10000 })
  await button('Open companion', desktop).click()
  const companion = await wait
  companion.setDefaultTimeout(10000)
  await companion.getByLabel('Message', { exact: true }).fill('Test the companion')
  await button('Send', companion).click()
  await companion.getByText('Sample answer 3', { exact: true }).waitFor()
  await companion.getByLabel('Message', { exact: true }).fill('Discard after chat change')
  await invoke('new', { temporary: true })
  await companion.locator('#thread').getByText('New chat', { exact: true }).waitFor()
  assert.equal(await companion.getByLabel('Message', { exact: true }).inputValue(), '')
  assert.equal(await companion.locator('#answer').innerText(), '')
  assert.equal(requests.length, 3)
  console.log(
    'PASS real desktop panel, isolated browser and approved excerpt, reviewed voice text, companion handoff, temporary switch and microphone off',
  )
} catch (error) {
  await main?.screenshot({ path: join(output, 'desktop-integration-error.png') }).catch(() => {})
  throw error
} finally {
  await app?.close().catch(() => {})
  server.closeAllConnections()
  server.close()
  await rm(tmp, { recursive: true, force: true, maxRetries: 5 })
}
