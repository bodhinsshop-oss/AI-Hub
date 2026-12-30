import { launchWorkspace } from './workspace-launch.mjs'
import { _electron as electron, chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { freshState } from '../desktop/store.mjs'

const profile = await mkdtemp(join(tmpdir(), 'aihub-devices-ui-'))
let app
let browser
try {
  const privateDir = join(profile, 'private')
  await mkdir(privateDir)
  const seed = freshState()
  seed.settings.setup = true
  seed.providers.forEach((provider) => {
    provider.enabled = false
  })
  const chat = seed.threads[0]
  chat.title = 'Device test chat'
  chat.localOnly = true
  chat.turns.push({
    id: 'demo-turn',
    kind: 'main',
    created: Date.now(),
    status: 'done',
    text: 'Test message from the desktop',
    mode: 'auto',
    selected: [],
    files: [],
    changes: [],
    replies: [],
    actions: [],
  })
  await writeFile(join(privateDir, 'workspace.json'), JSON.stringify(seed))
  app = await launchWorkspace(profile)
  const window = await app.firstWindow()
  window.setDefaultTimeout(10_000)
  const read = (op) => window.evaluate(async (name) => (await globalThis.hub.invoke(name, {})).value, op)
  assert.equal((await read('devices:status')).active, false)

  // Automate the approval answer only in this isolated Electron process.
  await app.evaluate(({ dialog }) => {
    const original = dialog.showMessageBox
    dialog.showMessageBox = async (owner, options) => {
      if (options.title === 'Pair a device' || options.title === 'Device request') return { response: 1 }
      return original(owner, options)
    }
  })
  await window.getByRole('button', { name: 'Open workspace', exact: true }).click()
  await window.getByRole('button', { name: /Devices Pair a phone|Devices.*another PC/ }).click()
  await window.getByLabel('Network address').selectOption('127.0.0.1')
  await window.getByRole('button', { name: 'Turn on device sharing' }).click()
  await window.getByRole('button', { name: 'Create pairing link' }).click()
  const invitation = await window.locator('.devicePair code').textContent()
  assert.equal(new URL(invitation).hostname, '127.0.0.1')

  const executablePath =
    process.env.AI_HUB_TEST_CHROMIUM ||
    [
      chromium.executablePath(),
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    ].find((p) => existsSync(p))
  browser = await chromium.launch({ executablePath })
  const phone = await browser.newPage({
    // Wire-level tests independently verify both certificate trust paths.
    ignoreHTTPSErrors: true,
    viewport: { width: 390, height: 844 },
    isMobile: true,
  })
  phone.setDefaultTimeout(10_000)
  const pageErrors = []
  phone.on('pageerror', (error) => pageErrors.push(error.message))
  await phone.goto(invitation)
  assert.equal(new URL(phone.url()).hash, '')
  await phone.getByLabel('Device name').fill('Test phone')
  await phone.getByRole('button', { name: 'Request pairing' }).click()
  await phone.getByText(/Choose a chat to share/).waitFor()
  await window.getByRole('checkbox', { name: 'Device test chat' }).click()
  await phone.getByText('Test message from the desktop').waitFor()
  await phone.getByLabel('Follow-up').fill('Test follow-up from the phone')
  await phone.getByRole('button', { name: 'Request send' }).click()
  await phone.getByText('Test follow-up from the phone').waitFor()
  const view = await read('view')
  assert.ok(view.threads[0].turns.some((turn) => turn.text === 'Test follow-up from the phone'))
  await window.getByRole('button', { name: 'Revoke' }).click()
  await phone.getByText(/Pair this browser from AI Hub/).waitFor()
  assert.equal(await phone.getByText('Test message from the desktop').count(), 0)
  assert.deepEqual(pageErrors, [])
  await window.getByRole('button', { name: 'Turn off', exact: true }).click()
  await window.getByRole('button', { name: 'Turn on device sharing' }).waitFor()
  assert.equal((await read('devices:status')).active, false)
  console.log(
    'PASS: isolated Electron device panel and mobile browser pairing, reading, follow-ups and revocation',
  )
} finally {
  await browser?.close()
  await app?.close()
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}
