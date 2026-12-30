import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { launchWorkspace } from './workspace-launch.mjs'

process.env.AI_HUB_WORKSPACE_EXE ||= resolve(
  process.argv.includes('--official')
    ? 'release/Windows/win-unpacked/AI Hub.exe'
    : 'release/Workspace/win-unpacked/AI Hub Workspace.exe',
)
const profile = await mkdtemp(join(tmpdir(), 'aihub-empty-'))
try {
  for (const first of [true, false]) {
    const app = await launchWorkspace(profile)
    try {
      const page = await app.firstWindow()
      page.setDefaultTimeout(12000)
      await page.waitForSelector('.composer')
      const read = () => page.evaluate(async () => (await window.hub.invoke('view')).value)
      const before = await read()
      assert.equal(Boolean(before.settings.setup), !first)
      if (first) {
        await page.getByRole('button', { name: 'Set up permissions', exact: true }).first().click()
        await page.getByRole('combobox', { name: 'Read files' }).selectOption('deny')
        await page.getByRole('button', { name: 'Save permissions', exact: true }).click()
        await page.waitForFunction(async () => (await window.hub.invoke('view')).value.settings.setup)
      }
      assert.equal((await read()).settings.permissions.read, 'deny')
      await page.keyboard.press('Control+.')
      await page.locator('.wsLaunchBody').waitFor()
      assert.equal(await page.locator('.wsLaunchBody section button').count(), 20)
      console.log(
        first
          ? 'PASS packaged empty profile, initial permissions and launcher'
          : 'PASS packaged restart, saved permission and launcher',
      )
    } finally {
      await app.close()
    }
  }
} finally {
  await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 400 })
}
