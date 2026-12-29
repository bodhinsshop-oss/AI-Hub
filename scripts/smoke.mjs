import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { freshState } from '../desktop/store.mjs'
const profile = await mkdtemp(join(tmpdir(), 'aihub-ui-'))
const output = resolve('.test-artifacts')
await mkdir(output, { recursive: true })
const real = process.argv.includes('--live')
const path = join(profile, 'private')
await mkdir(path, { recursive: true })
const seed = freshState()
const folder = join(profile, 'fixture')
await mkdir(folder)
seed.projects = [{ id: 'fixture', name: 'Example project', root: folder, localOnly: false, permissions: {} }]
if (!real) seed.providers.forEach((p) => (p.enabled = false))
await writeFile(join(path, 'workspace.json'), JSON.stringify(seed))
let app, w
const errors = []
const view = () => w.evaluate(async () => (await window.hub.invoke('view')).value)
const get = (name) => w.getByRole('button', { name, exact: true })
const click = async (name) => get(name).first().click({ timeout: 4500 })
const capture = async (name) => {
  await w.waitForTimeout(400)
  await w.screenshot({ path: join(output, name + '.png') })
}
const close = () => w.keyboard.press('Escape')
async function editMode(name) {
  await w.locator('.chatTitle').click()
  await click('Chat mode')
  await w.locator('.chatModeGrid button').filter({ hasText: name }).first().click()
}
async function launch() {
  app = await electron.launch({
    args: ['.'],
    env: { ...process.env, AI_HUB_TEST_PROFILE: profile },
    timeout: 20000,
  })
  w = await app.firstWindow()
  w.setDefaultTimeout(5000)
  w.on('pageerror', (e) => errors.push(e.message))
  w.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 300))
  })
  await w.waitForSelector('.composer')
  await w.waitForTimeout(750)
}
async function waitFor(fn, timeout = 5000) {
  const end = Date.now() + timeout
  let data
  do {
    data = await view()
    if (fn(data)) return data
    await w.waitForTimeout(80)
  } while (Date.now() < end)
  throw Error('State wait timed out: ' + fn.toString().slice(0, 140))
}
try {
  await launch()
  assert.equal(await w.locator('input[type=range], .modeRow, .modelButton, .controlDialog').count(), 0)
  const clean = await view()
  assert.equal(clean.settings.sliders, undefined)
  assert.equal(clean.settings.autoGB, undefined)
  await editMode('Compare')
  await click('Save mode')
  await waitFor((d) => d.threads[0].mode === 'compare')
  await editMode('Auto')
  await click('Save mode')
  await waitFor((d) => d.threads[0].mode === 'auto')
  console.log('PASS: clean composer and optional chat modes')
  await click('Set up permissions')
  await w.getByRole('combobox', { name: 'Read files' }).selectOption('deny')
  await click('Save permissions')
  await waitFor((d) => d.settings.setup && d.settings.permissions.read === 'deny')
  console.log('PASS: permissions')
  if (real) {
    await waitFor((d) => d.providers[0].status === 'ready', 14000)
    await w.locator('.privacy').click()
    await waitFor((d) => d.threads[0].localOnly)
    const msg = w.locator('.composer textarea')
    await msg.fill('Design a distributed queue with retry logic and safe rollback.')
    await w.locator('.previewRoute').waitFor()
    await w.waitForTimeout(300)
    assert.match(await w.locator('.previewRoute').getAttribute('title'), /Local/)
    assert.equal((await view()).usage.requests, 0)
    await msg.clear()
    await editMode('Manual')
    await w.locator('.modelDialog').waitFor()
    await w.locator('.modelRow').filter({ hasText: 'llama3.2:1b' }).first().click()
    await click('Save mode')
    await waitFor((d) => d.threads[0].selected[0] === 'ollama::llama3.2:1b')
    await w.locator('.composer textarea').fill('What is 6 times 7? Give the number and one short sentence.')
    await click('Send message')
    const data = await waitFor((d) => d.threads[0].turns.length && !d.running.length, 65000)
    let turn = data.threads[0].turns[0]
    console.log('Local result', turn.status, turn.error, turn.replies[0]?.text.slice(0, 150))
    assert.equal(turn.status, 'done')
    assert.equal(turn.sliders, undefined)
    assert.equal(turn.replies[0].billing, 'local')
    await click('Good model choice')
    await waitFor((d) => d.threads[0].turns[0].replies[0].rating === 1)
    await w.getByLabel('Why this model').first().click()
    await w.locator('.replyReason[open]').waitFor()
    await w.getByLabel('Why this model').first().click()
    assert.match(turn.replies[0].text, /42|forty.two/i)
    await capture('answer')
    await w.locator('.composer textarea').fill('Reply with two words: all good.')
    await click('Send message')
    const d = await waitFor((d) => d.threads[0].turns.length === 2 && !d.running.length, 50000)
    assert.equal(d.threads[0].turns[1].replies[0].key, 'ollama::llama3.2:1b')
    console.log('PASS: local chat + feedback')
    await editMode('Compare')
    await w.locator('.modelRow').filter({ hasText: 'llama3.2:1b' }).first().click()
    await w.locator('.modelRow').filter({ hasText: 'llama3.2:3b' }).first().click()
    await click('Save mode')
    await waitFor((d) => d.threads[0].selected.length === 2)
    await w.locator('.composer textarea').fill('List two planets in bullets with one fact each.')
    await click('Send message')
    const compared = await waitFor((d) => d.threads[0].turns.length === 3 && !d.running.length, 95000)
    const pair = compared.threads[0].turns[2]
    assert.equal(pair.status, 'done', pair.error)
    assert.equal(pair.replies.length, 2)
    await capture('compare')
    console.log('PASS: live local compare')
    await editMode('Team')
    await w.locator('.modelRow').filter({ hasText: 'llama3.2:1b' }).first().click()
    await w.locator('.modelRow').filter({ hasText: 'llama3.2:3b' }).first().click()
    await click('Save mode')
    await waitFor((d) => d.threads[0].mode === 'team')
    await w.locator('.composer textarea').fill('Use those facts to make a one-line quiz question.')
    await click('Send message')
    const teamed = await waitFor((d) => d.threads[0].turns.length === 4 && !d.running.length, 95000)
    const team = teamed.threads[0].turns[3]
    assert.equal(team.status, 'done', team.error)
    assert.deepEqual(
      team.replies.map((r) => r.purpose),
      ['contributor', 'synthesis'],
    )
    await capture('team')
    console.log('PASS: live local team')
  }
  await click('Terminal')
  await w.locator('.terminalPanel input').fill('echo no_project')
  await w.locator('.terminalPanel input').press('Enter')
  await w.locator('.permissionDialog').waitFor()
  await click('Allow once')
  await w.waitForFunction(
    () => document.querySelector('.terminalPanel pre').textContent.trim().split('\n').at(-1) === 'no_project',
  )
  await click('Close terminal')
  await w.getByText('Example project', { exact: true }).first().click()
  await waitFor((d) => d.current !== seed.current)
  await w.getByRole('switch', { name: 'Local only' }).click()
  await waitFor((d) => d.threads.find((t) => t.id === d.current).localOnly)
  await click('Terminal')
  await w.locator('.terminalPanel input').fill('echo ai_hub_ok')
  await w.locator('.terminalPanel input').press('Enter')
  await w.locator('.permissionDialog').waitFor()
  await capture('permission')
  await click('Allow once')
  await w.waitForFunction(
    () => document.querySelector('.terminalPanel pre').textContent.trim().split('\n').at(-1) === 'ai_hub_ok',
  )
  await click('Close terminal')
  console.log('PASS: project + one-off terminal grant')
  await w.keyboard.press('Control+,')
  await w.locator('.settingsDialog').waitFor()
  await click('Dark')
  await waitFor((d) => d.settings.theme === 'dark')
  await close()
  await app.close()
  await launch()
  const reopened = await view()
  assert.equal(reopened.settings.theme, 'dark')
  assert.equal(reopened.settings.permissions.read, 'deny')
  if (real) {
    const first = reopened.threads.find((t) => t.id === seed.current)
    assert.equal(first.turns.length, 4)
    assert.equal(first.turns[0].replies[0].rating, 1)
  }
  assert.deepEqual(errors, [])
  console.log('PASS: reopened, theme, grants and history persisted')
} catch (e) {
  console.error(e.message, e.stack, errors)
  console.error((await w.locator('body').innerText()).slice(0, 1200))
  await capture('smoke-error')
  process.exitCode = 1
} finally {
  if (app) {
    await w
      .evaluate(() =>
        window.hub
          .invoke('view')
          .then((r) =>
            Promise.all(r.value.running.map((id) => window.hub.invoke('control', { id, action: 'stop' }))),
          ),
      )
      .catch(() => {})
    await app.close()
  }
}
