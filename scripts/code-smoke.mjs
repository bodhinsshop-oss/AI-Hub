import { launchWorkspace } from './workspace-launch.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron } from 'playwright'
import { freshState } from '../desktop/store.mjs'

const profile = await mkdtemp(join(tmpdir(), 'ai-hub-code-ui-'))
const root = join(profile, 'code-fixture')
const central = join(profile, 'private')
let app
try {
  await mkdir(root)
  await mkdir(central)
  const filename = join(root, 'fixture.js')
  await writeFile(filename, 'const fixtureValue = 1;\n')
  const git = (...args) => execFileSync('git', args, { cwd: root, windowsHide: true, stdio: 'pipe' })
  git('init', '-q')
  git('add', 'fixture.js')
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture')
  const state = freshState()
  state.settings.setup = true
  state.providers.forEach((provider) => {
    provider.enabled = false
  })
  state.projects = [{ id: 'code-fixture', name: 'Code fixture', root, localOnly: true, permissions: {} }]
  state.threads[0].projectId = 'code-fixture'
  await writeFile(join(central, 'workspace.json'), JSON.stringify(state))
  app = await launchWorkspace(profile)
  const page = await app.firstWindow()
  page.setDefaultTimeout(6000)
  const faults = []
  page.on('pageerror', (error) => faults.push(error.message))
  page.on('console', (message) => {
    if (/web worker|content security policy|worker-src/i.test(message.text())) faults.push(message.text())
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  await button('Open workspace').click()
  await page.getByRole('button', { name: /^Code Edit files/ }).click()
  await button('Open project').click()
  await button('fixture.js').click()
  const lines = page.locator('.codeMonaco .view-lines').first()
  await lines.getByText(/fixtureValue/).waitFor()
  await button('Checkpoints').click()
  await page.getByRole('textbox', { name: 'Checkpoint name' }).fill('Fixture before edit')
  await button('Create checkpoint').click()
  await page.getByText('Fixture before edit', { exact: true }).waitFor()
  await button('Editor').click()
  await lines.getByText(/fixtureValue/).waitFor()
  await lines.click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type('// changed by the isolated editor')
  await button('Save').click()
  await page.getByText('Saved to disk.', { exact: true }).waitFor()
  assert.match(await readFile(filename, 'utf8'), /changed by the isolated editor/)
  await button('Git').click()
  await page.locator('.codeGit button').filter({ hasText: 'fixture.js' }).click()
  await page.getByText('+// changed by the isolated editor', { exact: true }).waitFor()
  await button('Checkpoints').click()
  await page.locator('.codeHistory button').filter({ hasText: 'Fixture before edit' }).click()
  await page.locator('.monaco-diff-editor').waitFor()
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 1 })
  })
  await button('Restore checkpoint').click()
  await page.getByText('Checkpoint restored.', { exact: true }).waitFor()
  assert.equal(await readFile(filename, 'utf8'), 'const fixtureValue = 1;\n')
  await button('Tests').click()
  await page.getByRole('textbox', { name: 'Test command' }).fill('npm test')
  await button('Open command in Terminal').click()
  const shell = page.getByRole('textbox', { name: 'Shell command' })
  await shell.waitFor()
  await page.waitForFunction(
    () => document.querySelector('input[aria-label="Shell command"]')?.value === 'npm test',
  )
  assert.deepEqual(faults, [])
  console.log(
    'PASS integrated code launcher, Monaco editing, Git diff, checkpoint restoration, and unexecuted terminal draft',
  )
} finally {
  if (app) await app.close()
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
