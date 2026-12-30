import { launchWorkspace } from './workspace-launch.mjs'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createCanvas } from '@napi-rs/canvas'
import assert from 'node:assert/strict'
import { freshState } from '../desktop/store.mjs'

// Explicit opt-in to an installed loopback Ollama model. No pulls or cloud calls.
const model = process.env.AI_HUB_VISION_TEST_MODEL
if (!model) throw new Error('Set AI_HUB_VISION_TEST_MODEL to an installed local Ollama vision model.')
const root = await mkdtemp(join(tmpdir(), 'aihub-local-vision-'))
let app
try {
  const profile = join(root, 'private')
  await mkdir(profile)
  const state = freshState()
  state.providers.forEach((p) => {
    p.enabled = p.type === 'ollama'
    if (p.enabled) p.baseUrl = 'http://127.0.0.1:11434'
  })
  Object.assign(state.settings, { setup: true, preflight: false, phantom: false, maxOutput: 300 })
  Object.assign(state.threads[0], { localOnly: true, mode: 'manual', selected: ['ollama::' + model] })
  await writeFile(join(profile, 'workspace.json'), JSON.stringify(state))
  app = await launchWorkspace(root)
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = () => 1
  })
  const w = await app.firstWindow()
  await w.locator('.composer').waitFor()
  let info
  const start = Date.now()
  while (Date.now() - start < 18000) {
    const catalog = await w.evaluate(async (id) => {
      const data = (await window.hub.invoke('view')).value
      const p = data.providers.find((p) => p.type === 'ollama')
      return {
        status: p.status,
        error: p.error,
        n: p.models.length,
        model: p.models.find((m) => m.id === id),
      }
    }, model)
    if (catalog.status === 'ready' || catalog.status === 'error') {
      console.log('Local discovery', JSON.stringify(catalog))
      info = catalog.model
      break
    }
    await new Promise((r) => setTimeout(r, 150))
  }
  assert.equal(info?.local, true, 'Use an installed, verified local model.')
  assert.equal(info?.vision, true, 'The selected model did not report vision support.')
  const drawing = createCanvas(480, 360)
  const ctx = drawing.getContext('2d')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, 480, 360)
  ctx.fillStyle = '#003aff'
  ctx.beginPath()
  ctx.arc(240, 180, 124, 0, 2 * Math.PI)
  ctx.fill()
  const input = w.getByRole('textbox', { name: 'Message', exact: true })
  await input.evaluate((el, data) => {
    const dt = new DataTransfer()
    dt.items.add(new File([Uint8Array.fromBase64(data)], 'fixture.png', { type: 'image/png' }))
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }))
  }, drawing.toBuffer('image/png').toString('base64'))
  await w.locator('.composer .files button').first().waitFor()
  await input.fill('Name the single colored shape. Answer with its color and shape only, in English.')
  await w.getByRole('button', { name: 'Send message', exact: true }).click()
  let turn
  const started = Date.now()
  let last = ''
  while (Date.now() - started < 90000) {
    const result = await w.evaluate(async () => {
      const { value } = await window.hub.invoke('view')
      return { turn: value.threads[0].turns[0], n: value.running.length, notice: value.prompts[0]?.type }
    })
    turn = result.turn
    const status = JSON.stringify({
      status: turn?.status,
      n: result.n,
      reply: turn?.replies?.at(-1)?.status,
      notice: result.notice,
    })
    if (status !== last) console.log('Live model test', status)
    last = status
    if (turn && ['done', 'error', 'stopped'].includes(turn.status)) break
    if (result.notice) throw new Error('Unexpected prompt in offline test: ' + result.notice)
    await new Promise((r) => setTimeout(r, 250))
  }
  assert.equal(turn.status, 'done', turn.error)
  assert.equal(turn.replies[0].key, 'ollama::' + model)
  assert.match(turn.replies[0].text, /blue/i)
  assert.match(turn.replies[0].text, /circl|disk|disc/i)
  console.log(
    'PASS local-only image from clipboard through Electron to ' +
      model +
      ' returned ' +
      JSON.stringify(turn.replies[0].text.slice(0, 90)),
  )
} finally {
  await app?.close().catch(() => {})
  await rm(root, { recursive: true, force: true, maxRetries: 4 })
}
