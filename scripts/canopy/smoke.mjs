/** Invoked by windows.py on an isolated Windows desktop with an offline fixture. */
import { _electron as electron } from 'playwright'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { freshState } from '../../desktop/store.mjs'

assert.ok(process.env.HUB_CANOPY_DESKTOP?.startsWith('AiHubCanopyTest'))
const local = process.env.LOCALAPPDATA
const exe = process.argv.find((s) => s.startsWith('--exe='))?.slice(6)
const profile = join(local, 'test-hub')
const out = resolve('.test-artifacts/canopy', exe ? 'packaged' : 'dev')
const data = freshState()
data.settings.setup = true
for (const p of data.providers) p.enabled = false
const statePath = join(profile, 'private', 'workspace.json')
const file = (name) => readFile(join(local, name), 'utf8').catch(() => '')
const waitFor = async (fn, label, timeout = 10000) => {
  const until = Date.now() + timeout
  while (Date.now() < until) {
    if (await fn()) return
    await delay(150)
  }
  throw new Error('Timed out: ' + label)
}
await mkdir(out, { recursive: true })
await mkdir(join(profile, 'private'), { recursive: true })
await writeFile(statePath, JSON.stringify(data))
await waitFor(async () => (await file('fixture.txt')) === 'ready', 'sample window')
const args = ['--user-data-dir=' + profile, '--disable-gpu']
const app = await electron.launch({
  ...(exe ? { executablePath: resolve(exe) } : {}),
  args: exe ? args : ['.', ...args],
  env: { ...process.env, AI_HUB_TEST_PROFILE: profile },
  timeout: 30000,
})
let page
const failures = []
try {
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile)
  await app.evaluate(({ dialog }) => {
    globalThis.decisions = []
    globalThis.grant = false
    const show = dialog.showMessageBox
    dialog.showMessageBox = async (...args) => {
      const d = args.at(-1)
      if (d.title !== 'Canopy · Gemini Live') return show(...args)
      globalThis.decisions.push({
        buttons: d.buttons,
        defaultId: d.defaultId,
        cancelId: d.cancelId,
        message: d.message,
      })
      return { response: globalThis.grant ? 1 : 0 }
    }
  })
  page = await app.firstWindow()
  page.setDefaultTimeout(13000)
  page.on('pageerror', (e) => failures.push(e.message))
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const call = async (op, payload) => {
    const response = await page.evaluate(([op, payload]) => window.hub.invoke(op, payload), [op, payload])
    assert.ok(response.ok, response.error)
    return response.value
  }
  const snap = async (name) => {
    await delay(650)
    await page.screenshot({ path: join(out, name + '.png') })
    const overflow = await page.evaluate(() => {
      const box = document.querySelector('.canopyPanel')?.getBoundingClientRect()
      return {
        clipped:
          !!box &&
          (box.left < -1 || box.right > innerWidth + 1 || box.top < 0 || box.bottom > innerHeight + 1),
        wide: [
          ...document.querySelectorAll(
            '.canopyPanel,.cpBody,.composeActions,.cpSource,.cpHeader,.cpAskActions,.cpRead',
          ),
        ]
          .filter((el) => el.scrollWidth > el.clientWidth + 2)
          .map((el) => el.className),
      }
    })
    assert.deepEqual(overflow, { clipped: false, wide: [] })
  }
  const resize = (width, height) =>
    app.evaluate(
      ({ BrowserWindow }, size) =>
        BrowserWindow.getAllWindows()
          .find((w) => w.getTitle() !== 'Canopy sharing')
          .setSize(...size),
      [width, height],
    )
  const source = page.getByLabel('Canopy source')
  const selectSample = async () => {
    await source.waitFor()
    await source.selectOption({ label: 'Canopy sample document' })
  }
  const q = page.getByLabel('Ask Canopy', { exact: true }).first()
  await button('Canopy').waitFor()
  await resize(1320, 870)
  await snap('01-composer')
  await page.getByLabel('Message', { exact: true }).fill('Please summarize this sample.')
  await button('Canopy').click()
  await source.waitFor()
  assert.equal(await file('events.txt'), '')
  assert.ok((await source.inputValue()).length === 32)
  const displays = await source.locator('optgroup[label="Displays"] option').count()
  console.log('PASS idle, sources, all-display default. Display options:', displays)
  await snap('02-local')
  await button('Read text').click()
  const result = page.locator('.canopyResult pre')
  await result.waitFor()
  assert.match(await result.innerText(), /Alpine/i)
  if (displays >= 3) assert.match(await result.innerText(), /Display 2/)
  const previousSource = await source.inputValue()
  await button('Refresh displays and windows').click()
  await waitFor(async () => (await source.inputValue()) !== previousSource, 'fresh sources')
  await selectSample()
  assert.equal(await source.locator('option:checked').innerText(), 'Canopy sample document')
  await button('Read text').click()
  await result.waitFor()
  assert.match(await result.innerText(), /Alpine/i)
  assert.match(await result.innerText(), /Project Alpine/i)
  assert.doesNotMatch(await result.innerText(), /Alpine display/i)
  await snap('03-read')
  await button('Edit screen text').click()
  await page.getByLabel('Edit captured text').fill('Project Alpine')
  await button('Add to draft').click()
  const draft = page.getByLabel('Message', { exact: true })
  assert.match(await draft.inputValue(), /^Please summarize this sample\.[\s\S]*> .*Alpine/i)
  assert.doesNotMatch(await draft.inputValue(), /Friday|Canopy sample document/)
  assert.equal((await call('view')).threads[0].turns.length, 0)
  await draft.fill('What should I review?')
  await page.keyboard.press('Control+Shift+Y')
  await selectSample()
  await button('Gemini Live').click()
  await button('Use draft').click()
  assert.equal(await q.inputValue(), 'What should I review?')
  await snap('04-live')
  await button('Start Live').click()
  await waitFor(async () => (await app.evaluate(() => globalThis.decisions.length)) === 1, 'confirm dialog')
  const decision = await app.evaluate(() => globalThis.decisions[0])
  assert.equal(decision.defaultId, 0)
  assert.equal(decision.cancelId, 0)
  assert.doesNotMatch(decision.message, /microphone/)
  assert.equal(await file('events.txt'), '')
  console.log(
    'PASS multi-display synthetic image and real pinned-window OCR, add to draft, native consent defaults',
  )
  await app.evaluate(() => {
    globalThis.grant = true
  })
  await button('Start Live').click()
  await page.getByText('Offline reply · What should I review?', { exact: true }).waitFor()
  assert.doesNotMatch(await file('events.txt'), /microphone|speaker/)
  await button('Speak replies aloud').click()
  await waitFor(async () => (await file('events.txt')).includes('synthetic-speaker'), 'speaker on')
  await button('Mute spoken replies').click()
  await waitFor(async () => (await file('events.txt')).includes('speaker-stopped'), 'speaker off')
  await q.fill('review example')
  await q.press('Enter')
  await button('Decline').waitFor()
  await snap('05-review')
  await button('Decline').click()
  await waitFor(async () => /Declined/.test(await result.innerText()), 'declined action')
  assert.equal(await file('clicked.txt'), '')
  await q.fill('review example')
  await q.press('Enter')
  await button('Allow once').click()
  await waitFor(async () => (await file('clicked.txt')) === 'review', 'click scoped to the sample fixture')
  await button('Stop sharing').click()
  await button('New session').click()
  await selectSample()
  await button('Mic off').click()
  await q.fill('Voice fixture')
  await button('Start Live').click()
  await page.getByText('Offline reply · Voice fixture', { exact: true }).waitFor()
  assert.match(await file('events.txt'), /synthetic-microphone/)
  await button('Mic on').click()
  await button('Mic off').waitFor()
  await snap('06-muted')
  console.log(
    'PASS offline Google SDK session, real guarded click in sample window, decline, opt-in mic and mute',
  )
  const main = await app.browserWindow(page)
  await main.evaluate((w) => w.minimize())
  await waitFor(async () => app.windows().length >= 2, 'privacy indicator')
  const indicator = app.windows().find((w) => w !== page)
  indicator.setDefaultTimeout(5500)
  await indicator.getByText('Sharing · Mic off', { exact: true }).waitFor()
  assert.ok(await (await app.browserWindow(indicator)).evaluate((win) => win.isVisible()))
  await indicator.screenshot({ path: join(out, '07-indicator.png') })
  await indicator.getByText('Stop', { exact: true }).click()
  await main.evaluate((w) => {
    w.restore()
    w.show()
    w.focus()
  })
  await button('New session').click()
  await source.waitFor()
  await q.fill('privacy check')
  await button('Start Live').click()
  await page.getByText('Offline reply · privacy check', { exact: true }).waitFor()
  if (displays > 2) {
    await q.fill('review example')
    await q.press('Enter')
    await button('Allow once').waitFor()
    assert.match(await page.locator('.cpReview strong').innerText(), /Canopy sample document/)
    await button('Allow once').click()
    await waitFor(async () => (await file('clicked.txt')) === 'reviewreview', 'All displays approval target')
    console.log(
      'PASS automatic window resolution and guarded click on another display, no display picker needed',
    )
  }
  await call('thread', { id: data.current, localOnly: true })
  await page.getByText(/stopped because access changed/).waitFor()
  await button('Try again').click()
  await source.waitFor()
  assert.ok(await button('Gemini Live').isDisabled())
  await call('settings', { theme: 'dark', reducedMotion: true })
  await resize(840, 610)
  await snap('08-small-dark')
  await page.keyboard.press('Escape')
  await draft.waitFor()
  assert.equal(await draft.inputValue(), 'What should I review?')
  await snap('09-small-composer')
  await page.locator('.navItem.connections').click()
  await button('Open Canopy in this chat').click()
  await source.waitFor()
  await button('Close Canopy').click()
  await call('thread', { id: data.current, localOnly: false })
  await button('Canopy').click()
  await selectSample()
  await button('Gemini Live').click()
  await q.fill('lock test')
  await snap('10-small-live')
  await button('Start Live').click()
  await page.getByText('Offline reply · lock test', { exact: true }).waitFor()
  await app.evaluate(({ powerMonitor }) => {
    powerMonitor.emit('lock-screen')
  })
  await page.getByText(/stopped when Windows locked/).waitFor()
  await button('Close Canopy').click()
  await call('settings', { permissions: { app: 'deny' } })
  await button('Canopy').click()
  await button('Review permissions').waitFor()
  await button('Close Canopy').click()
  await call('settings', { permissions: { app: 'ask' } })
  await button('Canopy').click()
  await source.waitFor()
  await call('new', {})
  await draft.waitFor()
  assert.equal(await page.locator('.canopyPanel').count(), 0)
  assert.doesNotMatch(
    await readFile(statePath, 'utf8'),
    /Alpine|sample document|test-hub.*example|Offline reply|privacy check|Voice fixture|review example/i,
  )
  assert.deepEqual(failures, [])
  console.log(
    'PASS privacy bar, stop, Local only, dark mode at minimum window size, lock, permissions, thread change, no capture data saved',
  )
  console.log('PASS AI Hub', await app.evaluate(({ app }) => app.getVersion()), exe ? 'packaged' : 'dev')
} catch (e) {
  if (page) {
    if (app.windows().length > 1)
      console.error(
        'windows',
        await app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().map((w) => [
            w.getTitle(),
            w.isVisible(),
            w.isMinimized(),
            w.isFocused(),
          ]),
        ),
        await app
          .windows()
          .at(-1)
          .locator('body')
          .innerText({ timeout: 2000 })
          .catch(() => ''),
      )
    await page.screenshot({ path: join(out, 'failure.png'), timeout: 3000 }).catch(() => {})
    console.error(
      'panel:',
      (
        await page
          .locator('.canopyPanel')
          .textContent({ timeout: 1000 })
          .catch(() => '')
      )?.slice(-300),
    )
  }
  console.error('offline events:', (await file('events.txt')).slice(-120), 'renderer errors:', failures)
  throw e
} finally {
  await app.close()
}
