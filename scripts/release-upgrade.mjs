// Exercise the previous published binary and this release against a disposable,
// fully local profile. No existing AI Hub data or installed version is modified.
import { spawn } from 'node:child_process'
import { readFile, mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { launchWorkspace } from './workspace-launch.mjs'
import { freshState } from '../desktop/store.mjs'

const previous = resolve(process.env.AI_HUB_PREVIOUS_EXE || 'release/Beta/win-unpacked/AI Hub.exe')
const previousVersion = process.env.AI_HUB_PREVIOUS_VERSION || '0.4.0-beta.1'
const current = resolve(process.env.AI_HUB_WORKSPACE_EXE || 'release/Windows/win-unpacked/AI Hub.exe')
const version = JSON.parse(await readFile('package.json', 'utf8')).version
const profile = await mkdtemp(join(tmpdir(), 'aihub-upgrade-'))
const data = join(profile, 'private', 'workspace.json')
const stored = async () => JSON.parse(await readFile(data, 'utf8'))
const live = process.argv.includes('--live')
async function visit(path, expected, fn) {
  process.env.AI_HUB_WORKSPACE_EXE = path
  const app = await launchWorkspace(profile)
  try {
    assert.deepEqual(await app.evaluate(({ app }) => [app.name, app.getVersion()]), ['AI Hub', expected])
    const page = await app.firstWindow()
    page.setDefaultTimeout(12000)
    await page.locator('.composer').waitFor()
    const call = async (op, args) => {
      const r = await page.evaluate(([op, args]) => window.hub.invoke(op, args), [op, args])
      assert.ok(r.ok, r.error)
      return r.value
    }
    await fn(page, call)
  } finally {
    await app.close()
  }
}

try {
  if (live) {
    await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['scripts/packaged-smoke.mjs', previous, '--seed-upgrade'], {
        env: { ...process.env, AI_HUB_UPGRADE_PROFILE: profile },
        stdio: 'inherit',
        windowsHide: true,
      })
      child.once('error', reject)
      child.once('close', (code) =>
        code === 0 ? resolve() : reject(Error('Previous version local chat returned ' + code)),
      )
    })
  } else {
    // Offline alternative for hosts with no Ollama installation.
    const seed = freshState()
    for (const p of seed.providers) p.enabled = false
    for (const key of Object.keys(seed.settings)) if (key.startsWith('phantom')) delete seed.settings[key]
    await mkdir(join(profile, 'private'), { recursive: true })
    await writeFile(data, JSON.stringify(seed))
    await visit(previous, previousVersion, async (_page, call) => {
      const old = await call('view')
      await call('settings', {
        memory: 'Synthetic upgrade check',
        permissions: { browser: 'deny', app: 'ask' },
        paidCap: 0.73,
      })
      await call('thread', { id: old.current, title: 'Migration fixture', localOnly: true, starred: true })
      await call('new', {})
    })
  }
  const before = await stored()
  const saved = before.threads.find((t) => t.title === 'Migration fixture')
  assert.ok(saved?.starred && saved.localOnly)
  if (live) assert.ok(saved.turns[0].replies[0].text.trim())
  const check = async (page, call) => {
    const view = await call('view')
    const old = view.threads.find((t) => t.id === saved.id)
    assert.ok(old?.starred && old.localOnly)
    assert.equal(old.title, saved.title)
    assert.equal(view.settings.memory, 'Synthetic upgrade check')
    assert.equal(view.settings.permissions.browser, 'deny')
    assert.equal(view.settings.paidCap, 0.73)
    assert.deepEqual(old.selected, saved.selected)
    assert.equal(old.turns.length, saved.turns.length)
    if (live) assert.equal(old.turns[0].replies[0].text, saved.turns[0].replies[0].text)
    await call('select', { id: old.id })
    if (live) await page.locator('.turn .markdown').first().waitFor()
  }
  await visit(current, version, async (page, call) => {
    await check(page, call)
    await call('settings', { preflight: false, tokenCap: 0 })
    await call('thread', { id: saved.id, archived: true })
    await call('new', { temporary: true })
  })
  const upgraded = await stored()
  assert.ok(!upgraded.threads.some((t) => t.temporary))
  assert.equal(upgraded.threads.find((t) => t.id === saved.id).archived, true)
  assert.equal(upgraded.ledger.length, before.ledger.length)
  console.log(
    'PASS ' + previousVersion + ' to ' + version + ', history, model, star, Local only, budget, permissions, temporary chat exclusion',
  )
  await visit(previous, previousVersion, async (_page, call) => {
    const view = await call('view')
    assert.equal(view.settings.memory, 'Synthetic upgrade check')
    assert.ok(view.threads.find((t) => t.id === saved.id))
  })
  await visit(current, version, async (page, call) => {
    const view = await call('view')
    assert.equal(view.settings.preflight, false)
    assert.equal(view.settings.tokenCap, 0)
    assert.equal(view.threads.find((t) => t.id === saved.id).archived, true)
    await call('thread', { id: saved.id, archived: false })
    await check(page, call)
  })
  console.log(
    'PASS previous app reopens fixture and returns to the current release with chat and archive settings intact',
  )
} finally {
  await rm(profile, { force: true, recursive: true, maxRetries: 6, retryDelay: 400 })
}
