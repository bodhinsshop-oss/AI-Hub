// Real Electron and a loopback model double. Only use disposable profiles.
import { _electron as electron } from 'playwright'
import { mkdir, mkdtemp, writeFile, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { freemem, tmpdir } from 'node:os'
import { setTimeout as pause } from 'node:timers/promises'
import { createServer } from 'node:http'
import assert from 'node:assert/strict'
import { freshState } from '../desktop/store.mjs'
const profile = await mkdtemp(join(tmpdir(), 'aihub-phantom-'))
const out = resolve('.test-artifacts/phantom')
const exe = process.argv.find((x) => x.startsWith('--exe='))?.slice(6)
const calls = [],
  errors = []
let releaseStream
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
    res.end()
    return
  }
  let raw = ''
  for await (const part of req) raw += part
  const data = JSON.parse(raw)
  const prompt = data.messages.at(-1).content
  calls.push(data)
  const reviewing = data.messages[0].content.includes('Review the quoted answer')
  const content = reviewing
    ? JSON.stringify({ evidence: 'The user specified a $500 budget.', quote: '$850', verdict: 'CONFLICT' })
    : prompt.includes('budget')
      ? 'The budget is **$850**. The launch is set for May.\n\nI checked the file.'
      : prompt.includes('bank')
        ? 'The local bank closed on Friday.'
        : '7 + 5 = 12.'
  res.setHeader('Content-Type', 'application/x-ndjson')
  res.write(JSON.stringify({ message: { content }, done: false }) + '\n')
  if (!reviewing && prompt.includes('budget'))
    await new Promise((resolve) => {
      releaseStream = resolve
    })
  res.end(
    JSON.stringify({ message: { content: '' }, done: true, prompt_eval_count: 18, eval_count: 17 }) + '\n',
  )
})
await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
const state = freshState()
Object.assign(state.settings, { setup: true, preflight: false })
for (const p of state.providers) p.enabled = p.type === 'ollama'
state.providers[0].baseUrl = 'http://127.0.0.1:' + server.address().port
Object.assign(state.threads[0], { mode: 'manual', selected: ['ollama::fixture:4b'] })
await mkdir(out, { recursive: true })
await mkdir(join(profile, 'private'))
await writeFile(join(profile, 'private', 'workspace.json'), JSON.stringify(state))
let app, w
const call = async (op = 'view', p) => {
  const result = await w.evaluate(([o, d]) => window.hub.invoke(o, d), [op, p])
  assert.ok(result.ok, result.error)
  return result.value
}
const btn = (name) => w.getByRole('button', { name, exact: true }).last()
const snap = async (label) => {
  await w.waitForTimeout(320)
  await w.screenshot({ path: join(out, label + '.png') })
}
const wait = async (fn) => {
  const start = Date.now()
  while (Date.now() - start < 15000) {
    const view = await call()
    if (fn(view)) return view
    await w.waitForTimeout(60)
  }
  const last = (await call()).threads[0].turns.at(-1)
  throw Error('Timed out ' + fn + ' ' + JSON.stringify(last).slice(-1200))
}
const last = (d) => d.threads[0].turns.at(-1)?.replies.at(-1)
const send = async (text) => {
  await call('send', { id: state.current, text, tools: false })
}
async function launch() {
  app = await electron.launch({
    ...(exe ? { executablePath: resolve(exe) } : {}),
    args: exe ? ['--user-data-dir=' + profile] : ['.'],
    env: { ...process.env, AI_HUB_TEST_PROFILE: profile },
    timeout: 30000,
  })
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile)
  if (exe?.includes('AI Hub Phantom Preview')) {
    const meta = await app.evaluate(({ app }) => [app.getVersion(), app.getName()])
    assert.match(meta[0], /-phantom\./)
    assert.equal(meta[1], 'AI Hub Phantom Preview')
  }
  w = await app.firstWindow()
  w.setDefaultTimeout(8000)
  w.on('pageerror', (e) => errors.push(e.message))
  await w.waitForSelector('.composer')
  await wait((d) => d.providers[0].status === 'ready')
}
try {
  await launch()
  await send('Add seven and five.')
  await wait((d) => last(d)?.phantom?.score === 8)
  await send('The local bank remained open on Friday. Summarize this fact.')
  const checked = await wait(
    (d) =>
      d.threads[0].turns.length === 2 &&
      last(d)?.status === 'done' &&
      last(d).phantom &&
      !last(d).phantom.partial &&
      !last(d).phantom.checking,
  )
  if (checked.phantom.semantic)
    assert.ok(
      last(checked).phantom.semantic === 'ready' || last(checked).phantom.localization === 'ready',
      JSON.stringify(last(checked).phantom),
    )
  // The main process returns its final score before React paints the corresponding warning.
  if (last(checked).phantom.level === 'high') {
    await w.locator('.phWarning').waitFor()
    assert.equal(await w.locator('.phWarning').count(), 1)
    await btn('Dismiss Phantom warning').click()
    await w.locator('.phWarning').waitFor({ state: 'hidden' })
  }
  await send('The budget is $500. What is the budget?')
  await w.locator('.phLive[data-level=high]').waitFor()
  await snap('live')
  releaseStream()
  await wait(
    (d) =>
      last(d)?.status === 'done' &&
      last(d)?.phantom?.score >= 75 &&
      !last(d).phantom.partial &&
      !last(d).phantom.checking,
  )
  await w.locator('.replyFoot .phMeter[data-level=high]').last().waitFor()
  assert.equal(await w.locator('.phWarning').count(), 1)
  assert.equal(calls.length, 3)
  await snap('answer')
  await w.locator('.answer').last().locator('.phMark').first().click()
  await w.locator('.phSelected').waitFor()
  await snap('details')
  assert.equal(await w.locator('.phPlot button').count(), 3)
  await btn('Flag a false alarm').click()
  await btn('Marked incorrect').waitFor()
  await btn('Verify').click()
  await btn('Preview request').waitFor()
  assert.equal(calls.length, 3)
  // Observe and cancel the actual main-process consent dialog. Never send a query.
  await app.evaluate(({ dialog, app }) => {
    const original = dialog.showMessageBox.bind(dialog)
    dialog.showMessageBox = async (...args) => {
      const d = args.at(-1)
      if (d.title !== 'Phantom') return original(...args)
      app.phantomDialogProbe = d
      return { response: 0 }
    }
  })
  await w.locator('.phAction textarea').fill('synthetic preview only')
  await btn('Preview request').click()
  await btn('Recheck').waitFor()
  await w.locator('.phDialog button:not(:disabled)').filter({ hasText: 'Preview request' }).waitFor()
  const consent = await app.evaluate(({ app }) => app.phantomDialogProbe)
  assert.equal(consent.defaultId, 0)
  assert.equal(consent.buttons[0], 'Cancel')
  const url = new URL(consent.detail.split('\n')[0])
  assert.equal(url.host, 'en.wikipedia.org')
  assert.equal(url.searchParams.get('gsrsearch'), 'synthetic preview only')
  assert.doesNotMatch(consent.detail, /budget|850|500/)
  assert.deepEqual(last(await call()).phantom.sources, undefined)
  assert.equal(calls.length, 3)
  await btn('Recheck').click()
  await w.getByLabel('Optional local reviewer').selectOption('ollama::fixture:4b')
  await btn('Run local check').click()
  await w.getByText('Local recheck complete.').waitFor()
  assert.equal(calls.length, 4)
  const second = (await call()).threads[0].turns[2].replies[0].phantom
  assert.equal(second.review.tokens, 35)
  assert.equal(second.review.verdict, 'conflict')
  assert.equal(second.review.quote, '$850')
  assert.ok(second.score >= 75)
  assert.equal(calls.at(-1).format.type, 'object')
  assert.equal(calls.at(-1).tools, undefined)
  await w.getByLabel('Local second opinion').getByText('Possible conflict').waitFor()
  await snap('second-opinion')
  await btn('Verify quote').click()
  assert.equal(await w.locator('.phAction textarea').inputValue(), '$850')
  assert.equal(calls.length, 4)
  await btn('Close').click()
  await call('settings', { theme: 'dark', reducedMotion: true })
  await call('thread', { id: state.current, localOnly: true })
  await w.locator('.replyFoot .phMeter').last().click()
  await btn('Verify').click()
  await w.getByText('Web verification is off').waitFor()
  await snap('dark')
  await btn('Phantom settings').click()
  await w.getByRole('switch', { name: 'Highlight issues' }).click()
  await snap('settings')
  await btn('Close').click()
  await w.locator('.phMark').first().waitFor({ state: 'hidden' })
  await btn('Dismiss Phantom warning').click()
  await w.locator('.phWarning').waitFor({ state: 'hidden' })
  await w.evaluate(() => window.hub.invoke('settings', { theme: 'light', phantomHighlights: true }))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(845, 620))
  await snap('narrow')
  assert.ok(await w.locator('.transcript').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await app.close()
  app = null
  const db = join(profile, 'private', 'workspace.json')
  const saved = JSON.parse(await readFile(db, 'utf8'))
  saved.threads[0].turns[0].files = [
    {
      name: 'reference.txt',
      text: 'The Eiffel Tower is 330 metres tall and was completed in 1889 for the World’s Fair.',
    },
  ]
  const old = saved.threads[0].turns[0].replies[0]
  old.text = 'The tower was finished in 1899.'
  delete old.phantom
  await writeFile(db, JSON.stringify(saved))
  await launch()
  await w.locator('.replyFoot .phMeter[data-level=high]').last().waitFor()
  assert.equal(await w.locator('.phWarning').count(), 0)
  assert.equal(last(await call()).phantomFeedback.length, 1)
  const request = { id: state.current, turn: saved.threads[0].turns[0].id, reply: old.id, action: 'recheck' }
  await call('phantom', request)
  let reviewed = await call()
  let sourceReport = reviewed.threads[0].turns[0].replies[0].phantom
  if (sourceReport?.groundingReason === 'memory') {
    await w.locator('.phMeter').first().click()
    await w.getByText(/source comparison was skipped because memory was low/i).waitFor()
    await btn('Close').click()
    console.log('PASS low-memory explanation. Waiting for memory before the full local model test.')
    // Never disable the app's low-memory guard or count the fallback as a full check.
    const deadline = Date.now() + 150_000
    while (sourceReport?.groundingReason === 'memory' && Date.now() < deadline) {
      await pause(1500)
      if (freemem() <= 1600 * 1024 * 1024) continue
      await call('phantom', request)
      reviewed = await call()
      sourceReport = reviewed.threads[0].turns[0].replies[0].phantom
    }
  }
  console.log(
    'Source model:',
    reviewed.phantom.grounding,
    sourceReport?.grounding,
    sourceReport?.groundingReason || '',
    sourceReport?.findings.map((f) => f.kind),
  )
  if (exe) {
    assert.equal(checked.phantom.semantic, true, 'The packaged NLI resources are missing')
    assert.equal(reviewed.phantom.grounding, true, 'The packaged evidence model is missing')
    assert.equal(reviewed.phantom.localization, true, 'The packaged word model is missing')
    assert.equal(sourceReport?.localization, 'ready', 'The offline word model did not complete')
  }
  if (reviewed.phantom.grounding) {
    assert.equal(sourceReport?.grounding, 'ready', 'The packaged source comparison did not complete')
    assert.ok(sourceReport.findings.some((f) => f.kind === 'support'))
  }
  await call('settings', { phantomHistory: false })
  await call('phantom', request)
  await w.locator('.phMeter').first().click()
  await snap('source-review')
  await btn('Close').click()
  await call('settings', { phantom: false })
  await w.locator('.phMeter').first().waitFor({ state: 'hidden' })
  await send('Add seven and five again.')
  const disabled = await wait((d) => d.threads[0].turns.length === 4 && last(d)?.status === 'done')
  assert.equal(last(disabled).phantom, undefined)
  await call('delete', { id: state.current })
  assert.equal((await call()).threads[0].turns.length, 0)
  assert.deepEqual(errors, [])
  console.log(
    'PASS Phantom Electron',
    exe ? 'packaged' : 'development',
    checked.phantom.semantic ? 'with NLI' : 'rules only',
    'stream, warning, findings, trend, preview, recheck, settings, restart, delete',
  )
} finally {
  releaseStream?.()
  if (errors.length) console.error(errors)
  await app?.close()
  server.closeAllConnections()
  server.close()
}
