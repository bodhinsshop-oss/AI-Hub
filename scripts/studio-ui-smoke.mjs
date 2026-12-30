import { launchWorkspace } from './workspace-launch.mjs'
import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { freshState } from '../desktop/store.mjs'

const profile = await mkdtemp(join(tmpdir(), 'hub-studio-ui-'))
await mkdir(join(profile, 'private'))
const seed = freshState()
seed.settings.name = 'Studio test'
seed.settings.setup = true
seed.providers.forEach((provider) => {
  provider.enabled = false
})
await writeFile(join(profile, 'private', 'workspace.json'), JSON.stringify(seed))
const app = await launchWorkspace(profile)
const page = await app.firstWindow()
page.setDefaultTimeout(15000)

async function launch(name) {
  await page.getByRole('button', { name: 'Open workspace', exact: true }).click()
  await page
    .getByRole('button', { name: new RegExp('^' + name) })
    .last()
    .click()
}
const studio = page.getByRole('region', { name: 'Studio' })
const editor = studio.getByRole('textbox', { name: 'Canvas source' })

try {
  await launch('Canvas')
  const fixture = [
    '# Studio notes',
    '',
    '$x^2$',
    '',
    '| Label | Value |',
    '| --- | --- |',
    '| A | 6 |',
    '| B | -2 |',
    '',
    '```javascript',
    'const a = 1;',
    '```',
    '',
    '```mermaid',
    'flowchart LR',
    'A[Draft] --> B[Publish]',
    '```',
  ].join('\n')
  await editor.fill(fixture)
  await studio.getByRole('heading', { name: 'Studio notes' }).waitFor()
  await studio.locator('.katex').waitFor()
  await studio.locator('.studioDiagram svg').waitFor()
  await studio.getByRole('button', { name: 'Chart', exact: true }).click()
  await studio.getByRole('button', { name: 'A 6' }).click()
  await studio.locator('.studioChart output').getByText('A · 6').waitFor()
  await studio.getByRole('button', { name: /javascript/ }).click()
  assert.equal(await studio.locator('pre code').filter({ hasText: 'const a = 1' }).count(), 0)
  await studio.getByRole('button', { name: 'Save revision' }).click()
  await studio.getByRole('status').getByText('Revision saved').waitFor()
  await editor.fill('# Current draft')
  await studio.getByRole('combobox', { name: 'Canvas revision' }).selectOption({ index: 1 })
  assert.equal(await editor.inputValue(), fixture)
  await studio.getByRole('button', { name: 'Restore', exact: true }).click()
  await studio.getByRole('heading', { name: 'Studio notes' }).waitFor()

  const exportPath = join(profile, 'studio-ui.docx')
  await app.evaluate(({ dialog }, path) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: path })
  }, exportPath)
  await studio.getByRole('button', { name: 'Export', exact: true }).click()
  await studio.getByRole('status').getByText('Saved studio-ui.docx').waitFor()
  assert.equal((await readFile(exportPath)).subarray(0, 2).toString(), 'PK')
  await page.getByRole('button', { name: 'Close panel', exact: true }).click()

  await launch('Data analysis')
  await studio.getByRole('button', { name: 'Run Python', exact: true }).click()
  await studio.getByText('Total: 39').waitFor()
  await studio.getByText('Orders', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Close panel', exact: true }).click()

  const canvasArchive = join(profile, 'studio.json')
  const before = JSON.parse(await readFile(canvasArchive, 'utf8')).projects.length
  await launch('Temporary chat')
  await page.waitForFunction(async () => {
    const { value } = await window.hub.invoke('view', {})
    return value.threads.some((thread) => thread.id === value.current && thread.temporary)
  })
  await launch('Canvas')
  await editor.fill('A draft from a temporary chat')
  await page.getByRole('button', { name: 'Close panel', exact: true }).click()
  assert.equal(JSON.parse(await readFile(canvasArchive, 'utf8')).projects.length, before)
  await launch('Canvas')
  await editor.fill('An explicitly saved private draft')
  await studio.getByRole('button', { name: 'Save to Canvas', exact: true }).click()
  await studio.getByRole('group', { name: 'Confirm saving from temporary chat' }).waitFor()
  assert.equal(JSON.parse(await readFile(canvasArchive, 'utf8')).projects.length, before)
  await studio.getByRole('button', { name: 'Save copy', exact: true }).click()
  await studio.getByRole('status').getByText('Revision saved').waitFor()
  assert.equal(JSON.parse(await readFile(canvasArchive, 'utf8')).projects.length, before + 1)
  await editor.fill('Private draft that must not follow me')
  await page.evaluate(() => window.hub.invoke('new', {}))
  await studio.waitFor({ state: 'detached' })
  await launch('Canvas')
  assert.doesNotMatch(await editor.inputValue(), /must not follow me/)
  assert.doesNotMatch(await readFile(canvasArchive, 'utf8'), /must not follow me/)
  console.log(
    'Workspace Canvas, rich preview, document export, Python analysis and temporary-chat saving passed.',
  )
} finally {
  await app.close()
  await rm(profile, { recursive: true, force: true })
}
