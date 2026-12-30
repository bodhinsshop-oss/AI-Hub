import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { _electron } from 'playwright'

// Every integration run uses an empty per-run directory. A packaged build
// accepts Chromium's own user-data-dir switch instead of a test backdoor.
export async function launchWorkspace(profile) {
  const exe = process.env.AI_HUB_WORKSPACE_EXE
  const app = await _electron.launch({
    ...(exe ? { executablePath: resolve(exe), args: ['--user-data-dir=' + profile] } : { args: ['.'] }),
    env: { ...process.env, AI_HUB_TEST_PROFILE: profile },
    timeout: 30000,
  })
  try {
    const info = await app.evaluate(({ app }) => ({ dir: app.getPath('userData'), packaged: app.isPackaged }))
    assert.equal(resolve(info.dir).toLowerCase(), resolve(profile).toLowerCase())
    assert.equal(info.packaged, !!exe)
    return app
  } catch (e) {
    await app.close()
    throw e
  }
}
