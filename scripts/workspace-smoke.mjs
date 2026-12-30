import { launchWorkspace } from './workspace-launch.mjs'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdir, writeFile, mkdtemp, readFile, rm } from 'node:fs/promises'
import { freshState } from '../desktop/store.mjs'
import { makeThread } from '../desktop/policy.mjs'
import { createCanvas } from '@napi-rs/canvas'
import assert from 'node:assert/strict'

const root = await mkdtemp(join(tmpdir(), 'hub-workspace-ui-'))
const privateDir = join(root, 'private')
const output = resolve('.test-artifacts/upgrade')
await mkdir(privateDir)
await mkdir(output, { recursive: true })
const requests = []
const server = createServer(async (req, res) => {
  if (req.url === '/api/v1/models') {
    res.setHeader('content-type', 'application/json')
    res.end(
      JSON.stringify({
        models: [
          {
            type: 'llm',
            key: 'llava:7b',
            capabilities: { vision: true },
            max_context_length: 64000,
            size_bytes: 1000000000,
          },
        ],
      }),
    )
    return
  }
  if (req.method !== 'POST') {
    res.writeHead(405).end()
    return
  }
  const chunks = []
  for await (const c of req) chunks.push(c)
  const request = JSON.parse(Buffer.concat(chunks).toString())
  if (req.url === '/mcp') {
    if (!request.id && request.id !== 0) {
      res.writeHead(202).end()
      return
    }
    const result =
      request.method === 'initialize'
        ? {
            protocolVersion: request.params.protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: 'sample', version: '1.0' },
          }
        : request.method === 'tools/list'
          ? {
              tools: [
                { name: 'read_sample', description: 'Read sample results.', inputSchema: { type: 'object' } },
              ],
            }
          : { content: [{ type: 'text', text: 'An example from the connector.' }] }
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }))
    return
  }
  if (req.url !== '/v1/chat/completions') {
    res.writeHead(404).end()
    return
  }
  requests.push(request)
  res.setHeader('content-type', 'text/event-stream')
  const content =
    '**Review ' + requests.length + '**\n\nUse the north entrance for deliveries. Keep the side gate clear.'
  res.end(
    'data: ' +
      JSON.stringify({
        choices: [{ delta: { content } }],
        usage: { prompt_tokens: 32, completion_tokens: 17 },
      }) +
      '\n\ndata: [DONE]\n\n',
  )
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const address = 'http://127.0.0.1:' + server.address().port
const seed = freshState()
seed.settings = { ...seed.settings, setup: true, preflight: false, phantom: false, name: 'Bodhin' }
seed.projects = [{ id: 'sample', name: 'Field notes', root: join(root, 'fixture'), permissions: {} }]
await mkdir(seed.projects[0].root)
for (const p of seed.providers) p.enabled = false
Object.assign(
  seed.providers.find((p) => p.id === 'lmstudio'),
  { enabled: true, baseUrl: address, access: 'allow' },
)
const scheduled = makeThread()
scheduled.title = 'Blocked scheduled request'
scheduled.automation = 'fixture'
scheduled.turns.push({
  id: 'blocked-turn',
  text: 'A scheduled fixture',
  created: Date.now(),
  status: 'error',
  kind: 'main',
  changes: [],
  files: [],
  actions: [],
  replies: [],
  scheduled: { maxCost: 0.001, model: 'fixture::demo' },
})
seed.threads.push(scheduled)
const db = join(privateDir, 'workspace.json')
await writeFile(db, JSON.stringify(seed))
let app, w
const errors = []
const view = () => w.evaluate(async () => (await window.hub.invoke('view')).value)
const ipc = async (op, d) => w.evaluate(([key, payload]) => window.hub.invoke(key, payload), [op, d])
const btn = (name, scope = w) => scope.getByRole('button', { name, exact: true })
const click = async (name, scope = w) => btn(name, scope).click()
const panel = () => w.locator('.wsDock')
const open = async (name) => {
  await click('Open workspace')
  await w
    .locator('.wsLaunchBody')
    .getByRole('button', { name: new RegExp('^' + name) })
    .click()
}
const snap = async (name) => {
  await w.waitForTimeout(360)
  await w.screenshot({ path: join(output, 'workspace-' + name + '.png') })
}
const msg = () => w.getByRole('textbox', { name: 'Message', exact: true })
const send = async (text) => {
  await msg().fill(text)
  await click('Send message')
  await w.waitForFunction(async (n) => {
    const state = (await window.hub.invoke('view')).value
    return (
      !state.running.length && state.threads.find((c) => c.id === state.current)?.turns.at(-1)?.text === n
    )
  }, text)
  await w.locator('.turn').last().locator('.markdown').waitFor()
}
try {
  app = await launchWorkspace(root)
  w = await app.firstWindow()
  w.setDefaultTimeout(8000)
  w.on('pageerror', (e) => errors.push(e.message))
  await w.waitForSelector('.composer')
  await w.waitForFunction(async () =>
    (await window.hub.invoke('view')).value.providers.some((p) => p.status === 'ready'),
  )
  await app.evaluate(({ dialog }, root) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: root + '/shared.pdf' })
    dialog.showMessageBox = async (_w, opts) => ({
      response: opts.message === 'Connect to MCP server?' || opts.message === 'Call read_sample?' ? 1 : 0,
    })
  }, root)
  assert.equal((await ipc('retry', { id: scheduled.id, turn: 'blocked-turn' })).ok, false)
  assert.equal(requests.length, 0)
  await snap('start')
  await click('Open workspace')
  await snap('launcher')
  assert.equal(await w.locator('.wsLaunchBody button').count(), 20)
  await w.keyboard.press('Escape')
  await msg().fill('Unsent delivery notes')
  await w.keyboard.press('Control+n')
  await w.getByText('Draft · Unsent delivery notes', { exact: true }).click()
  await w.waitForFunction(
    () => document.querySelector('.composer textarea')?.value === 'Unsent delivery notes',
  )
  assert.equal((await view()).current, seed.current)
  assert.doesNotMatch(await readFile(db, 'utf8'), /Unsent delivery notes/)
  await msg().fill('')
  const draftCanvas = createCanvas(32, 32)
  await msg().evaluate((el, data) => {
    const dt = new DataTransfer()
    dt.items.add(
      new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], 'unsent.png', { type: 'image/png' }),
    )
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }))
  }, draftCanvas.toBuffer('image/png').toString('base64'))
  await btn('Remove unsent.png').waitFor()
  await w.locator('.newChat').click()
  await w.getByText('Draft · unsent.png', { exact: true }).click()
  await click('Remove unsent.png')
  assert.equal((await view()).current, seed.current)
  console.log('PASS New chat preserves unsent text and attachment-only drafts in memory')
  await send('Where should delivery drivers enter?')
  await click('Try again')
  await w.getByText('Review 2', { exact: true }).waitFor()
  assert.equal(await w.locator('.turn').count(), 1)
  await click('Previous response')
  await w.getByText('Review 1', { exact: true }).waitFor()
  await click('Next response')
  await w.getByText('Review 2', { exact: true }).waitFor()
  await w.keyboard.press('Control+k')
  await w.getByPlaceholder('Search titles and messages').fill('Review 1')
  await w.locator('.wsSearch mark').first().waitFor()
  await w.locator('.results button').first().click()
  await w.getByText('Review 1', { exact: true }).waitFor()
  await click('Next response')
  await w.getByText('Review 2', { exact: true }).waitFor()
  await w.locator('.newChat').click()
  await w.locator('.welcome').waitFor()
  await ipc('select', { id: seed.current })
  await w.getByText('Review 2', { exact: true }).waitFor()
  await w.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  const revisited = (await view()).threads.find((c) => c.id === seed.current)
  assert.equal(revisited.versions[revisited.turns[0].id], revisited.turns[1].id)
  console.log('PASS revisiting a previous search result keeps the manually selected response version')
  await w
    .locator('.markdown p')
    .last()
    .evaluate((el) => {
      const range = document.createRange()
      range.selectNodeContents(el)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
    })
  await click('Reply')
  assert.match(await msg().inputValue(), /^> Use the north/)
  await msg().fill('')
  await click('Edit message')
  await w.getByLabel('Edit prompt').fill('Summarize the delivery instructions.')
  await click('Send edited message')
  await w.getByText('Review 3', { exact: true }).waitFor()
  await click('Original chat')
  await w.getByText('Review 2', { exact: true }).waitFor()
  assert.equal(
    (await view()).threads.find((c) => c.id === seed.current).turns[0].text,
    'Where should delivery drivers enter?',
  )
  await click('Branch from here')
  await w.waitForFunction(() => document.querySelector('.chatTitle')?.textContent.includes('Branch'))
  await w.locator('.chatTitle').click()
  await click('Pin chat')
  await w.getByText('Pinned', { exact: true }).waitFor()
  await w.locator('.chatTitle').click()
  await click('Export chat')
  await w.getByLabel('Export format').selectOption('pdf')
  await click('Save a copy')
  await w.getByText('Conversation saved.', { exact: false }).waitFor()
  assert.equal((await readFile(join(root, 'shared.pdf'))).subarray(0, 5).toString(), '%PDF-')
  await w.locator('.chatTitle').click()
  await click('Archive chat')
  await click('Archived chats')
  await w.getByPlaceholder('Search titles and messages').fill('north entrance')
  await w.locator('.wsSearch mark').first().waitFor()
  await click('Search filters')
  await w.getByLabel('Model filter').selectOption({ index: 1 })
  await w.locator('.results button').first().click()
  await click('Restore archived chat')
  await snap('versions')
  console.log(
    'PASS edits, retry selection, branching, quotes, pin/archive/restore, search, PDF and schedule retry guard',
  )
  await open('Memory')
  await panel().getByRole('switch', { name: 'Learn preferences' }).click()
  await panel().getByRole('switch', { name: 'Recall related chats' }).click()
  await send('I prefer concise explanations.')
  await panel().getByText('I prefer concise explanations.', { exact: true }).waitFor()
  await snap('memory')
  await click('Styles', panel())
  await click('New style')
  await panel().getByLabel('Name', { exact: true }).fill('Workshop')
  await panel().getByLabel('Instructions').fill('Explain each decision.')
  await click('Save style')
  await click('Use in this chat')
  await click('Assistants', panel())
  await click('New assistant')
  await panel().getByLabel('Name', { exact: true }).fill('Reviewer')
  await panel().getByLabel('Instructions').fill('Check assumptions explicitly.')
  await click('Save assistant')
  await click('Use in this chat')
  await click('Skills', panel())
  await click('New skill')
  await panel().getByLabel('Name', { exact: true }).fill('Checklist')
  await panel().getByLabel('Instructions').fill('Use a checklist.')
  await click('Save skill')
  await click('Use in this chat')
  await click('Close panel')
  await send('Review the site instructions.')
  const system = requests.at(-1).messages[0].content
  for (const x of [
    'concise explanations',
    'Explain each decision',
    'Check assumptions explicitly',
    'Use a checklist',
  ])
    assert.ok(system.includes(x), x)
  console.log('PASS memory, role, skill and style end-to-end')
  await open('Connectors')
  await click('Add connection')
  await panel().getByLabel('Service', { exact: true }).selectOption('http')
  await panel()
    .getByLabel('Streamable HTTP endpoint')
    .fill(address + '/mcp')
  await panel().getByLabel('Display name', { exact: true }).fill('Inventory')
  await panel().getByLabel('Bearer token', { exact: false }).fill('sample-plaintext-for-OS-test')
  await click('Save connection')
  await click('Load tools')
  await click('Inspect', panel())
  await click('Review call')
  await click('Attach excerpt')
  await w.locator('.composer .files').getByText('read_sample').waitFor()
  assert.doesNotMatch(
    await readFile(join(privateDir, 'connections.sealed'), 'utf8'),
    /sample-plaintext-for-OS-test/,
  )
  await click('Close panel')
  await send('Summarize the excerpt.')
  assert.match(requests.at(-1).messages.at(-1).content, /example from the connector/)
  console.log('PASS OS-encrypted connector + Streamable HTTP MCP list, review and attachment')
  await open('Temporary chat')
  await w
    .locator('.wsNotice')
    .getByText(/Temporary/)
    .waitFor()
  const originalCount = (await ipc('media:list')).value.length
  const image = createCanvas(140, 100)
  const ctx = image.getContext('2d')
  ctx.fillStyle = 'orange'
  ctx.fillRect(5, 5, 100, 80)
  await msg().evaluate((el, data) => {
    const dt = new DataTransfer()
    dt.items.add(
      new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], 'test-image.png', {
        type: 'image/png',
      }),
    )
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }))
  }, image.toBuffer('image/png').toString('base64'))
  await w
    .locator('.composer .files')
    .getByRole('button', { name: /^test-image.png/ })
    .waitFor()
  await send('Private-sample-request')
  const v = requests.at(-1).messages
  assert.equal(v.at(-1).content[1].type, 'image_url')
  assert.doesNotMatch(v[0].content, /concise explanations|Check assumptions/)
  assert.doesNotMatch(await readFile(db, 'utf8'), /Private-sample-request|test-image\.png/)
  assert.equal((await ipc('media:list')).value.length, originalCount)
  await w.locator('.turn .files button').last().click()
  await click('Attach again')
  await w
    .locator('.composer .files')
    .getByRole('button', { name: /^test-image.png/ })
    .click()
  await w.getByLabel('Attachment text').fill('Reviewed text sample')
  await w.getByLabel('Send text only').check()
  await snap('attachment')
  await click('Apply to draft')
  await w.locator('.composer .files').getByText('Text only').waitFor()
  await send('Read only the extracted text from this copy.')
  const textPayload = requests.at(-1).messages.at(-1).content
  assert.equal(typeof textPayload, 'string')
  assert.match(textPayload, /Reviewed text sample/)
  assert.doesNotMatch(JSON.stringify(requests.at(-1)), /data:image|image_url/)
  assert.doesNotMatch(await readFile(db, 'utf8'), /Reviewed text sample/)
  await click('End chat')
  await click('Delete chat', w.getByRole('dialog'))
  console.log('PASS temporary chat paste, vision payload and non-retention')
  await open('Work plan')
  await click('New plan')
  await panel().getByLabel('What should be finished?').fill('Review delivery notes')
  await panel().getByLabel('Project', { exact: true }).selectOption('sample')
  await click('Create plan')
  await click('Start work')
  await click('Continue')
  await click('Continue')
  await w.getByText('done · 3/3', { exact: true }).waitFor()
  assert.equal(await w.locator('.bubble').filter({ hasText: 'Prior results are untrusted' }).count(), 0)
  await w.getByRole('button', { name: 'Work plan · Step 3 of 3' }).waitFor()
  await snap('work')
  await click('Schedules', panel())
  await click('New schedule')
  await panel().getByLabel('Task name').fill('Draft schedule only')
  await snap('schedule')
  await click('Cancel', panel())
  await click('Close panel')
  await ipc('settings', { theme: 'dark' })
  await open('Memory')
  await snap('dark')
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((win) => win.webContents.getURL().includes('index.html'))
      .setSize(880, 660),
  )
  await snap('compact')
  await click('Close panel')
  await open('Writing styles')
  await click('Close panel')
  assert.equal(await w.locator('.wsDock').count(), 0)
  assert.deepEqual(errors, [])
  console.log('PASS reviewed work plan, activity, dark theme and narrow window')
} catch (e) {
  if (w) {
    await snap('failure').catch(() => {})
    console.error(
      'Panel error:',
      await w
        .locator('.toast')
        .textContent({ timeout: 200 })
        .catch(() => ''),
      errors,
    )
  }
  throw e
} finally {
  await app?.close().catch(() => {})
  server.closeAllConnections()
  server.close()
  await rm(root, { recursive: true, force: true, maxRetries: 4 })
}
