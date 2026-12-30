import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron } from 'playwright'

const profile = await mkdtemp(join(tmpdir(), 'ai-hub-native-'))
const server = createServer((request, response) => {
  response.setHeader('Content-Type', 'text/html; charset=utf-8')
  response.setHeader('Set-Cookie', 'isolatedCookie=yes; Max-Age=3600; SameSite=Lax')
  response.end(
    '<title>Native fixture</title><article>Visible fixture text</article>' +
      '<span hidden>Hidden fixture text</span><input value="Private form value">' +
      '<p style="margin-top:2000px">Offscreen fixture text</p>',
  )
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const base = 'http://127.0.0.1:' + server.address().port
let app
try {
  app = await _electron.launch({
    args: [fileURLToPath(new URL('./native-fixture.mjs', import.meta.url))],
    timeout: 12000,
    env: { ...process.env, AI_HUB_TEST_PROFILE: profile },
  })
  const page = await app.firstWindow()
  const invoke = async (op, input) => {
    const response = await page.evaluate(
      ({ op, input }) => window.hub.invoke(op === 'fixture' ? op : 'native:' + op, input),
      { op, input },
    )
    if (!response.ok) throw new Error(response.error)
    return response.value
  }
  const waitUntil = async (operation) => {
    for (let index = 0; index < 80; index++) {
      const result = await operation()
      if (result) return result
      await new Promise((resolve) => setTimeout(resolve, 75))
    }
    throw new Error('Timed out waiting for fixture')
  }
  assert.equal((await invoke('shortcuts:state')).isolatedRun, true)
  assert.equal((await invoke('shortcuts:state')).settings.dictation.enabled, false)
  await invoke('browser:bounds', { rect: { x: 400, y: 100, width: 440, height: 400 } })
  const first = await invoke('browser:new', { url: base + '/first' })
  await waitUntil(async () => {
    const state = await invoke('browser:state')
    return state.tabs[0].title === 'Native fixture' && !state.tabs[0].loading
  })
  const security = await app.evaluate(async ({ webContents, session }, base) => {
    const web = webContents.getAllWebContents().find((candidate) => candidate.getURL().startsWith(base))
    const prefs = web.getLastWebPreferences()
    const bridge = await web.executeJavaScript('[typeof require, typeof process, typeof window.hub]')
    const cookies = await web.session.cookies.get({ url: base })
    const defaultCookies = await session.defaultSession.cookies.get({ url: base })
    return {
      sandbox: prefs.sandbox,
      isolation: prefs.contextIsolation,
      bridge,
      cookies: cookies.length,
      defaultCookies: defaultCookies.length,
    }
  }, base)
  assert.deepEqual(security, {
    sandbox: true,
    isolation: true,
    bridge: ['undefined', 'undefined', 'undefined'],
    cookies: 1,
    defaultCookies: 0,
  })
  const preview = await invoke('browser:capture')
  assert.match(preview.text, /Visible fixture text/)
  assert.doesNotMatch(preview.text, /Hidden fixture text|Private form value|Offscreen fixture text/)
  await invoke('browser:share', { token: preview.token, question: 'What is visible?' })
  await assert.rejects(invoke('browser:share', { token: preview.token }), /expired/)
  assert.match(
    (await invoke('fixture')).threads[0].turns[0].text,
    /What is visible\?[\s\S]*Visible fixture text/,
  )
  assert.deepEqual((await invoke('browser:state')).links, [base + '/suggested'])
  await invoke('browser:takeover', { active: true })
  await assert.rejects(invoke('browser:capture'), /manual control/)
  await assert.rejects(invoke('browser:follow', { url: base + '/suggested' }), /manual control/)
  await invoke('browser:takeover', { active: false })
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 1 })
  })
  await invoke('browser:follow', { url: base + '/suggested' })
  await waitUntil(async () => {
    const state = await invoke('browser:state')
    return state.tabs[0].url === base + '/suggested' && !state.tabs[0].loading
  })
  await assert.rejects(invoke('browser:navigate', { url: 'file:///C:/private' }))
  const next = await invoke('browser:new', { url: base + '/second' })
  assert.equal(next.tabs.length, 2)
  await invoke('browser:select', { id: first.active })
  await invoke('browser:close', { id: next.active })
  assert.equal((await invoke('browser:state')).tabs.length, 1)
  const companionPromise = app.waitForEvent('window')
  await invoke('companion:show')
  const companion = await companionPromise
  await companion.getByLabel('Message', { exact: true }).fill('Companion fixture')
  await companion.getByRole('button', { name: 'Send', exact: true }).click()
  await companion.getByText('Test reply', { exact: true }).waitFor()
  assert.equal((await invoke('fixture')).threads[0].turns.at(-1).text, 'Companion fixture')
  await app.close()
  app = await _electron.launch({
    args: [fileURLToPath(new URL('./native-fixture.mjs', import.meta.url))],
    timeout: 12000,
    env: { ...process.env, AI_HUB_TEST_PROFILE: profile },
  })
  await app.firstWindow()
  const persisted = await app.evaluate(async ({ session }, base) => {
    const cookies = await session.fromPartition('persist:ai-hub-browser').cookies.get({ url: base })
    return cookies.some((cookie) => cookie.name === 'isolatedCookie')
  }, base)
  assert.equal(persisted, true)
  console.log(
    'PASS browser isolation and persistence, tabs, shared page and suggested navigation, manual takeover, and companion chat',
  )
} finally {
  if (app) await app.close()
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
