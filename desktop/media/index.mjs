import { mkdir, readFile, rename, open, writeFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { createLibrary } from './library.mjs'
import { createImage, imageEndpoint } from './images.mjs'
import { extractFile, maxBatch, maxFileBytes, fileTypes, normalizeImage } from './extract.mjs'

const maxPreviewText = 120000
const maxPreviewAudio = 16 * 1024 * 1024
const audioFormats = {
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
}
const defaultConfig = {
  ocrImages: false,
  endpoint: '',
  imageModel: '',
  ffmpeg: '',
  whisper: '',
  whisperModel: '',
}

function safeName(value) {
  return (
    String(value || 'Attachment')
      .split(/[\\/]/)
      .pop()
      .replace(/[<>:"|?*\u0000-\u001f]/g, '_')
      .slice(0, 180) || 'Attachment'
  )
}

function fileBytes(value) {
  if (!(value instanceof Uint8Array) || !value.length || value.length > maxFileBytes) {
    throw new Error('Each file must be between 1 byte and 100 MB.')
  }
  return Buffer.from(value)
}

export function createMedia({ win, app, dialog, stage, desktopCapturer }) {
  const root = path.join(app.getPath('userData'), 'media')
  const library = createLibrary(path.join(root, 'library'))
  const configLocation = path.join(root, 'settings.json')
  let configQueue = Promise.resolve()
  const winRef = () => (typeof win === 'function' ? win() : win)

  async function config() {
    try {
      return { ...defaultConfig, ...JSON.parse(await readFile(configLocation, 'utf8')) }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      return { ...defaultConfig }
    }
  }

  function setConfig(payload) {
    const mutation = configQueue.then(async () => {
      const next = await config()
      for (const key of Object.keys(defaultConfig)) {
        if (!Object.hasOwn(payload, key)) continue
        next[key] =
          key === 'ocrImages'
            ? payload[key] === true
            : String(payload[key] ?? '')
                .trim()
                .slice(0, 1000)
      }
      if (next.endpoint) next.endpoint = imageEndpoint(next.endpoint)
      for (const key of ['ffmpeg', 'whisper', 'whisperModel']) {
        if (
          next[key] &&
          (!path.isAbsolute(next[key]) || !(await stat(next[key]).catch(() => null))?.isFile())
        ) {
          throw new Error('Choose an existing absolute file path for ' + key + '.')
        }
      }
      await mkdir(root, { recursive: true })
      const target = configLocation + '.' + randomUUID()
      await writeFile(target, JSON.stringify(next), { mode: 0o600 })
      await rename(target, configLocation)
      return next
    })
    configQueue = mutation.catch(() => {})
    return mutation
  }

  function stageRecords(records, temporary) {
    const files = records.map(({ id, name, text, images, warnings }) => ({
      name,
      text,
      images,
      warnings,
      ...(id ? { libraryId: id } : {}),
      temporary,
    }))
    return stage(files, { temporary })
  }

  async function importFiles(files, { temporary = false, purpose = 'uploaded', stageFiles = true } = {}) {
    if (!Array.isArray(files) || files.length > maxBatch) throw new Error('Add up to eight files at a time.')
    const settings = await config()
    const inputs = files.map((file) => ({ name: safeName(file.name), bytes: fileBytes(file.bytes) }))
    const records = []
    for (const { name, bytes } of inputs) {
      const result = await extractFile(name, bytes, { ...settings, temporary })
      records.push(
        temporary ? { name, ...result } : await library.add({ name, bytes, result, purpose }, settings),
      )
    }
    return stageFiles ? stageRecords(records, temporary) : records
  }

  async function pick(options) {
    const selection = await dialog.showOpenDialog(winRef(), {
      title: 'Choose files',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Supported files', extensions: fileTypes },
        { name: 'All files', extensions: ['*'] },
      ],
    })
    if (selection.canceled) return []
    if (selection.filePaths.length > maxBatch) throw new Error('Add up to eight files at a time.')
    const files = []
    for (const filename of selection.filePaths) {
      const file = await open(filename, 'r')
      try {
        const info = await file.stat()
        if (!info.isFile() || !info.size || info.size > maxFileBytes)
          throw new Error('Each file must be between 1 byte and 100 MB.')
        const bytes = Buffer.alloc(info.size)
        let position = 0
        while (position < bytes.length) {
          const { bytesRead } = await file.read(bytes, position, bytes.length - position, position)
          if (!bytesRead) throw new Error('A selected file changed while it was being read.')
          position += bytesRead
        }
        files.push({ name: path.basename(filename), bytes })
      } finally {
        await file.close()
      }
    }
    return importFiles(files, options)
  }

  async function readItems(ids) {
    if (!Array.isArray(ids) || ids.length > maxBatch) throw new Error('Choose up to eight library items.')
    return Promise.all([...new Set(ids)].map(library.read))
  }

  async function generate(payload) {
    const prompt = String(payload.prompt || '').trim()
    if (!prompt || prompt.length > 12000) throw new Error('Enter an image prompt up to 12,000 characters.')
    const size = ['512x512', '768x768', '1024x1024', '1024x1536', '1536x1024'].includes(payload.size)
      ? payload.size
      : '1024x1024'
    const parent = payload.referenceId ? await library.read(payload.referenceId) : undefined
    const referenceInput = payload.reference
      ? fileBytes(payload.reference)
      : parent?.images[0]
        ? Buffer.from(parent.images[0].data, 'base64')
        : null
    const reference = referenceInput ? await normalizeImage(referenceInput, 4096) : null
    const mask = payload.mask ? await normalizeImage(fileBytes(payload.mask), 4096) : null
    if (mask && !reference) throw new Error('A mask needs a reference image.')
    const bytes = await createImage(await config(), { prompt, size, reference, mask })
    const name = 'Image ' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + '.png'
    const result = { text: '', images: [{ mime: 'image/png', data: bytes.toString('base64') }], warnings: [] }
    return payload.temporary
      ? { name, ...result }
      : library.add({ name, bytes, purpose: 'generated', parent, result })
  }

  async function captureSources(size) {
    if (!desktopCapturer) throw new Error('Desktop capture is unavailable on this device.')
    const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: size })
    return sources.filter((source) => !source.thumbnail.isEmpty())
  }

  async function captureList() {
    const sources = await captureSources({ width: 300, height: 180 })
    return sources.map((source) => ({
      id: source.id,
      name: source.name,
      image: source.thumbnail.toDataURL(),
      type: source.id.startsWith('screen:') ? 'Display' : 'Window',
    }))
  }

  async function capture(payload) {
    const sources = await captureSources({ width: 3840, height: 2160 })
    const source = sources.find((item) => item.id === payload.id)
    if (!source) throw new Error('That display or window is no longer available.')
    return source.thumbnail.toDataURL()
  }

  async function exportItem({ id, text }) {
    const record = await library.read(id)
    const suffix = path.extname(record.name)
    const suggestion = text ? path.basename(record.name, suffix) + '.txt' : record.name
    const target = await dialog.showSaveDialog(winRef(), { title: 'Export media', defaultPath: suggestion })
    if (target.canceled || !target.filePath) return false
    if (text) await writeFile(target.filePath, record.text, 'utf8')
    else await library.exportFile(id, target.filePath)
    return true
  }

  async function handle(op, payload = {}) {
    switch (op) {
      case 'pick':
        return pick({ temporary: payload.temporary })
      case 'import': {
        if (payload.temporary) throw new Error('Open a regular chat to save files to the library.')
        return pick({ stageFiles: false })
      }
      case 'drop':
        return importFiles(payload.files, { temporary: payload.temporary })
      case 'list':
        return library.list()
      case 'reuse':
        return stageRecords(await readItems(payload.ids), payload.temporary)
      case 'preview': {
        const record = await library.read(payload.id)
        const { text, ...details } = record
        const mime = audioFormats[path.extname(record.name).toLowerCase()]
        const audio =
          mime && record.bytes <= maxPreviewAudio
            ? { mime, data: (await library.original(record.id)).toString('base64') }
            : undefined
        return {
          ...details,
          audio,
          text: text.slice(0, maxPreviewText),
          previewClipped: text.length > maxPreviewText,
        }
      }
      case 'delete':
        await library.remove(payload.id)
        return true
      case 'export':
        return exportItem(payload)
      case 'config':
        return config()
      case 'config-save':
        return setConfig(payload)
      case 'generate':
        return generate(payload)
      case 'capture-list':
        return captureList()
      case 'capture':
        return capture(payload)
      case 'capture-save':
        return importFiles(
          [{ name: 'Screenshot ' + new Date().toISOString().slice(0, 10) + '.png', bytes: payload.bytes }],
          { temporary: payload.temporary, purpose: 'capture', stageFiles: payload.attach !== false },
        )
      default:
        throw new Error('Unknown media operation.')
    }
  }

  return { handle, importFiles, readItems }
}
