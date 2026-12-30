import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { open, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { EXPORTS, exportDocument } from './export.mjs'
import { createSandboxes } from './sandbox.mjs'
import { cleanTitle, MAX_CSV, parseCsv, sourceText } from './text.mjs'

const MAX_CANVASES = 80
const MAX_REVISIONS = 30
const MAX_FILE = 40_000_000
const languageName = (value) =>
  typeof value === 'string' && /^[\w+#.-]{1,26}$/.test(value) ? value : 'markdown'
const validId = (value) => typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value)
const summarize = ({ id, title, language, updated }) => ({ id, title, language, updated })

function normalizedProject(project) {
  return {
    id: project.id,
    title: cleanTitle(project.title),
    language: languageName(project.language),
    text: sourceText(project.text),
    updated: typeof project.updated === 'number' ? project.updated : 0,
    revisions: Array.isArray(project.revisions)
      ? project.revisions
          .filter((item) => validId(item?.id))
          .slice(0, MAX_REVISIONS)
          .map((item) => ({
            id: item.id,
            title: cleanTitle(item.title),
            language: languageName(item.language),
            text: sourceText(item.text),
            updated: typeof item.updated === 'number' ? item.updated : 0,
          }))
      : [],
  }
}

export function createCanvasStore(directory) {
  const path = join(directory, 'studio.json')
  let projects = []
  let loadError
  if (existsSync(path)) {
    try {
      if (statSync(path).size > MAX_FILE) throw new Error('Canvas archive is too large.')
      const document = JSON.parse(readFileSync(path, 'utf8'))
      if (document.version !== 1 || !Array.isArray(document.projects))
        throw new Error('Unsupported Canvas archive.')
      projects = document.projects
        .filter((item) => validId(item?.id))
        .slice(0, MAX_CANVASES)
        .map(normalizedProject)
    } catch (error) {
      loadError = new Error('Canvas archive could not be opened. The saved file was kept. ' + error.message)
    }
  }
  function ensureLoaded() {
    if (loadError) throw loadError
  }
  function list() {
    ensureLoaded()
    return projects.map(summarize).sort((a, b) => b.updated - a.updated)
  }
  function get(id) {
    ensureLoaded()
    const project = projects.find((item) => item.id === id)
    if (!project) throw new Error('Canvas could not be found.')
    return project
  }
  function put(payload, checkpoint = false) {
    ensureLoaded()
    const { id, text, language, title } = payload
    if (!validId(id)) throw new Error('Canvas ID is invalid.')
    const previous = projects.find((item) => item.id === id)
    if (!previous && projects.length >= MAX_CANVASES)
      throw new Error('The workspace has reached 80 saved canvases.')
    const draft = { title: cleanTitle(title), language: languageName(language), text: sourceText(text) }
    const revisions = previous?.revisions || []
    const latest = revisions[0]
    const changed = (value) => !value || Object.keys(draft).some((key) => draft[key] !== value[key])
    const makeRevision = checkpoint && changed(latest)
    if (!changed(previous) && !makeRevision) return previous
    const updated = Date.now()
    const project = {
      id,
      ...draft,
      updated,
      revisions: makeRevision
        ? [{ id: randomUUID(), ...draft, updated }, ...revisions].slice(0, MAX_REVISIONS)
        : revisions,
    }
    const next = [...projects.filter((item) => item.id !== id), project]
    const json = JSON.stringify({ version: 1, projects: next })
    if (Buffer.byteLength(json) > MAX_FILE)
      throw new Error('The Canvas archive has reached its storage limit.')
    writeFileSync(path + '.next', json, { mode: 0o600, flush: true })
    renameSync(path + '.next', path)
    projects = next
    return project
  }
  return { list, get, put }
}

async function pickCsv(win, dialog) {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Import CSV',
    properties: ['openFile'],
    filters: [{ name: 'CSV file', extensions: ['csv'] }],
  })
  if (canceled || !filePaths.length) return null
  const path = filePaths[0]
  if (extname(path).toLowerCase() !== '.csv') throw new Error('Choose a CSV file.')
  const file = await open(path, 'r')
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.size > MAX_CSV) throw new Error('Choose a CSV file under 2 MB.')
    const buffer = Buffer.alloc(MAX_CSV + 1)
    let used = 0
    while (used < buffer.length) {
      const { bytesRead } = await file.read(buffer, used, buffer.length - used, null)
      if (!bytesRead) break
      used += bytesRead
    }
    if (used > MAX_CSV) throw new Error('Choose a CSV file under 2 MB.')
    let text
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, used))
    } catch {
      throw new Error('Save the CSV as UTF-8 and import it again.')
    }
    const rows = parseCsv(text)
    if (!rows.length) throw new Error('The CSV is empty.')
    return {
      name: basename(path),
      text,
      rows: rows.length,
      preview: rows.slice(0, 6).map((row) => row.slice(0, 12)),
    }
  } finally {
    await file.close()
  }
}

export function createStudio({ win, app, dialog, BrowserWindow, WebContentsView, session, registerFile }) {
  const canvases = createCanvasStore(app.getPath('userData'))
  const sandbox = createSandboxes({ win, BrowserWindow, WebContentsView, session })
  let exporting = false
  async function saveDocument(payload) {
    if (exporting) throw new Error('A document export is already open.')
    const { format } = payload
    if (!Object.hasOwn(EXPORTS, format)) throw new Error('Choose a supported file format.')
    const title = cleanTitle(payload.title)
    const text = sourceText(payload.text)
    const item = EXPORTS[format]
    const filename = title.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').replace(/[. ]+$/g, '') || 'Untitled'
    exporting = true
    sandbox.hidePreview()
    try {
      const result = await dialog.showSaveDialog(win, {
        title: 'Export ' + item.label,
        defaultPath: join(app.getPath('documents'), filename + '.' + format),
        filters: [{ name: item.label, extensions: [format] }],
      })
      if (result.canceled || !result.filePath) return null
      if (extname(result.filePath).toLowerCase() !== '.' + format)
        throw new Error('Save this document with the .' + format + ' extension.')
      const output = await exportDocument(format, title, text)
      await writeFile(result.filePath, output)
      let libraryError
      try {
        await registerFile?.({
          path: result.filePath,
          name: basename(result.filePath),
          mime: item.mime,
          temporary: !!payload.temporary,
        })
      } catch (error) {
        libraryError = String(error?.message || 'Could not add the export to your library.')
      }
      return { name: basename(result.filePath), path: result.filePath, size: output.length, libraryError }
    } finally {
      exporting = false
    }
  }
  async function handle(op, payload = {}) {
    switch (op) {
      case 'list':
        return canvases.list()
      case 'get':
        return canvases.get(payload.id)
      case 'put':
        return canvases.put(payload, payload.checkpoint === true)
      case 'export':
        return saveDocument(payload)
      case 'preview': {
        if (payload.html !== undefined) sourceText(payload.html)
        if (!exporting) return sandbox.showPreview(payload)
        return
      }
      case 'preview-close':
        return sandbox.closePreview()
      case 'csv':
        return pickCsv(win, dialog)
      case 'python': {
        const code = sourceText(payload.code)
        const csv = payload.csv
        if (csv !== undefined && (typeof csv !== 'string' || csv.length > MAX_CSV))
          throw new Error('The CSV exceeds the analysis limit.')
        return sandbox.runPython(code, csv)
      }
      case 'python-cancel':
        return sandbox.cancelPython()
      default:
        throw new Error('Unknown Studio action.')
    }
  }
  return { handle, close: sandbox.close, suspend: sandbox.hidePreview }
}
