import { launchWorkspace } from './workspace-launch.mjs'
import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { freshState } from '../desktop/store.mjs'

const root = await mkdtemp(join(tmpdir(), 'aihub-media-ui-'))
const canvas = createCanvas(200, 120)
const ctx = canvas.getContext('2d')
ctx.fillStyle = '#fff'
ctx.fillRect(0, 0, 200, 120)
ctx.fillStyle = '#e32030'
ctx.fillRect(50, 30, 30, 20)
const capture = canvas.toDataURL('image/png')
let app
try {
  const state = freshState()
  state.settings.preflight = false
  state.providers.forEach((provider) => {
    provider.enabled = false
  })
  const privateDir = join(root, 'private')
  await mkdir(privateDir)
  await writeFile(join(privateDir, 'workspace.json'), JSON.stringify(state))
  const sample = join(root, 'fixture.md')
  await writeFile(sample, '# Media sample\n\nIt stays on this computer.')
  app = await launchWorkspace(root)
  await app.evaluate(
    ({ desktopCapturer, nativeImage, dialog }, { capture, sample }) => {
      desktopCapturer.getSources = async () => [
        { id: 'screen:fixture:0', name: 'Mock display', thumbnail: nativeImage.createFromDataURL(capture) },
      ]
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [sample] })
    },
    { capture, sample },
  )
  const page = await app.firstWindow()
  page.setDefaultTimeout(7000)
  await page.waitForSelector('.composer')
  const media = page.locator('.hub-media')
  await page
    .getByRole('button', { name: /^Workspace/ })
    .first()
    .click()
  await page
    .locator('.wsLaunch')
    .getByRole('button', { name: /^File library/ })
    .click()
  await media.getByRole('button', { name: 'Import files' }).click()
  await media.getByRole('button', { name: /^fixture\.md/ }).waitFor()
  await media.getByText('Extracted text', { exact: true }).click()
  await media.getByText('It stays on this computer.', { exact: false }).first().waitFor()
  await media.getByRole('button', { name: 'Attach to chat' }).click()
  await page.locator('.composer').getByText('fixture.md', { exact: true }).waitFor()
  console.log('PASS: file library import, extracted preview and attach to draft')

  await media.getByRole('button', { name: 'Capture', exact: true }).click()
  await media.getByRole('button', { name: 'Choose source' }).click()
  await media.getByRole('button', { name: /^Mock display/ }).click()
  await media.locator('canvas').waitFor()
  await media.getByRole('button', { name: 'Redact' }).click()
  await media.getByText('Enter position in pixels').click()
  async function coordinates(left, top, width, height) {
    for (const [label, value] of [
      ['Left', left],
      ['Top', top],
      ['Width', width],
      ['Height', height],
    ]) {
      await media.getByRole('spinbutton', { name: label }).fill(String(value))
    }
  }
  await coordinates(50, 30, 30, 20)
  await media.getByRole('button', { name: 'Set redaction' }).click()
  await media.getByRole('button', { name: 'Crop', exact: true }).click()
  await coordinates(20, 10, 100, 70)
  await media.getByRole('button', { name: 'Set crop selection' }).click()
  await media.getByRole('button', { name: 'Apply crop' }).click()
  assert.equal(await media.locator('canvas').getAttribute('width'), '100')
  await media.getByRole('button', { name: 'Undo' }).click()
  assert.equal(await media.locator('canvas').getAttribute('width'), '200')
  await coordinates(20, 10, 100, 70)
  await media.getByRole('button', { name: 'Set crop selection' }).click()
  await media.getByRole('button', { name: 'Apply crop' }).click()
  await media.getByRole('button', { name: 'Save to library' }).click()
  await page.getByText('Screenshot saved to the library.', { exact: true }).waitFor()
  const saved = await page.evaluate(() => window.hub.invoke('media:list'))
  assert.equal(saved.ok, true, saved.error)
  const item = saved.value.find(({ purpose }) => purpose === 'capture')
  assert.ok(item)
  const preview = await page.evaluate((id) => window.hub.invoke('media:preview', { id }), item.id)
  const image = await loadImage(Buffer.from(preview.value.images[0].data, 'base64'))
  assert.deepEqual([image.width, image.height], [100, 70])
  const proof = createCanvas(image.width, image.height)
  const proofCtx = proof.getContext('2d')
  proofCtx.drawImage(image, 0, 0)
  assert.deepEqual([...proofCtx.getImageData(30, 20, 1, 1).data], [0, 0, 0, 255])
  assert.deepEqual([...proofCtx.getImageData(60, 40, 1, 1).data], [255, 255, 255, 255])
  console.log('PASS: mocked capture, crop, undo, saved opaque redaction pixels')

  const scan = createCanvas(600, 140)
  const scanCtx = scan.getContext('2d')
  scanCtx.fillStyle = '#fff'
  scanCtx.fillRect(0, 0, 600, 140)
  scanCtx.fillStyle = '#000'
  scanCtx.font = '38px sans-serif'
  scanCtx.fillText('Local OCR example', 25, 75)
  const png = scan.toBuffer('image/png').toString('base64')
  const extraction = await page.evaluate(async (data) => {
    const settings = await window.hub.invoke('media:config-save', { ocrImages: true })
    const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0))
    const added = await window.hub.invoke('media:drop', { files: [{ name: 'scan.png', bytes }] })
    const listing = await window.hub.invoke('media:list')
    const id = listing.value.find((record) => record.name === 'scan.png')?.id
    const result = await window.hub.invoke('media:preview', { id })
    return { settings, added, text: result.value?.text, warnings: result.value?.warnings }
  }, png)
  assert.equal(extraction.settings.ok, true)
  assert.equal(extraction.added.ok, true)
  assert.match(extraction.text, /Local OCR example/i, extraction.warnings?.join(', '))
  console.log('PASS: offline image OCR in Electron main process')
  const reviewed = await page.evaluate(async (file) => {
    const id = (await window.hub.invoke('view')).value.current
    return window.hub.invoke('fileOCR', { id, file })
  }, extraction.added.value[0].id)
  assert.match(reviewed.value, /Local OCR example/i)
  console.log('PASS: on-demand OCR during attachment review')
} finally {
  await app?.close().catch(() => {})
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
}
