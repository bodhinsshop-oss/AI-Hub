import path from 'node:path'
import { access } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { extractOffice } from './office.mjs'
import { extractRecording } from './recordings.mjs'

const require = createRequire(import.meta.url)
const textLimit = 400000
export const maxFileBytes = 100 * 1024 * 1024
export const maxBatch = 8
export const photoTypes = ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'tif', 'tiff', 'avif', 'heic', 'heif']
const textTypes = [
  'txt',
  'md',
  'markdown',
  'csv',
  'tsv',
  'json',
  'jsonl',
  'xml',
  'html',
  'htm',
  'yml',
  'yaml',
  'log',
  'ini',
  'toml',
  'rtf',
  'srt',
  'vtt',
  'js',
  'jsx',
  'mjs',
  'ts',
  'tsx',
  'py',
  'css',
  'sql',
  'rs',
  'c',
  'cpp',
  'h',
  'java',
  'sh',
  'ps1',
  'bat',
  'rb',
  'go',
]
const audioTypes = ['wav', 'mp3', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'wma', 'aiff']
const videoTypes = ['mp4', 'm4v', 'mov', 'mkv', 'webm', 'avi', 'wmv', 'mpg', 'mpeg']
export const fileTypes = [
  ...photoTypes,
  ...textTypes,
  ...audioTypes,
  ...videoTypes,
  'pdf',
  'docx',
  'xlsx',
  'pptx',
]

function localPath(location) {
  return location.replace(/app\.asar[\\/]/, 'app.asar.unpacked' + path.sep)
}

export async function recognize(image) {
  const tesseract = await import('tesseract.js')
  const workerPath = localPath(require.resolve('tesseract.js/src/worker-script/node/index.js'))
  const corePath = localPath(path.dirname(require.resolve('tesseract.js-core/tesseract-core.wasm.js')))
  const languageRoot = localPath(path.dirname(require.resolve('@tesseract.js-data/eng/package.json')))
  const langPath = path.join(languageRoot, '4.0.0_best_int')
  await access(path.join(langPath, 'eng.traineddata.gz'))
  const worker = await tesseract.createWorker('eng', 1, {
    workerPath,
    corePath,
    langPath,
    cacheMethod: 'none',
  })
  try {
    const { data } = await worker.recognize(image)
    return data.text.trim()
  } finally {
    await worker.terminate()
  }
}

async function extractPDF(bytes) {
  const { DOMMatrix, ImageData, Path2D } = await import('@napi-rs/canvas')
  for (const [key, value] of Object.entries({ DOMMatrix, ImageData, Path2D })) {
    if (!globalThis[key]) globalThis[key] = value
  }
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const root = path.dirname(require.resolve('pdfjs-dist/package.json'))
  const task = getDocument({
    data: new Uint8Array(bytes),
    cMapUrl: path.join(root, 'cmaps').split(path.sep).join('/') + '/',
    cMapPacked: true,
    standardFontDataUrl: path.join(root, 'standard_fonts').split(path.sep).join('/') + '/',
    wasmUrl: path.join(root, 'wasm').split(path.sep).join('/') + '/',
    isEvalSupported: false,
    maxImageSize: 64e6,
    useSystemFonts: false,
    enableXfa: false,
  })
  const pages = []
  const warnings = []
  let scanned = 0
  let extractedLength = 0
  try {
    const document = await task.promise
    for (let index = 1; index <= Math.min(document.numPages, 150); index++) {
      const page = await document.getPage(index)
      const { items } = await page.getTextContent()
      let value = items
        .map((item) => (item.str || '') + (item.hasEOL ? '\n' : ' '))
        .join('')
        .trim()
      if (value.replace(/\s/g, '').length < 8) {
        if (++scanned <= 12) {
          try {
            const visible = page.getViewport({ scale: 1 })
            const scale = Math.min(2.5, 2400 / Math.max(visible.width, visible.height))
            const viewport = page.getViewport({ scale })
            const canvas = document.canvasFactory.create(viewport.width, viewport.height)
            try {
              await page.render({ canvas: canvas.canvas, canvasContext: canvas.context, viewport }).promise
              const ocr = await recognize(canvas.canvas.toBuffer('image/png'))
              if (ocr) value = ocr
            } finally {
              document.canvasFactory.destroy(canvas)
            }
          } catch {
            warnings.push('Page ' + index + ' could not be read with local OCR.')
          }
        }
      }
      const section = 'Page ' + index + '\n' + (value || '[No text extracted]')
      pages.push(section)
      extractedLength += section.length
      page.cleanup()
      if (extractedLength > textLimit) break
    }
    if (scanned > 12) warnings.push('OCR processed the first 12 scanned pages.')
    if (document.numPages > pages.length)
      warnings.push('Extracted the first ' + pages.length + ' of ' + document.numPages + ' pages.')
    return { text: pages.join('\n\n'), warnings }
  } finally {
    await task.destroy()
  }
}

export async function normalizeImage(bytes, maxSide = 1600) {
  const { createCanvas, loadImage } = await import('@napi-rs/canvas')
  const image = await loadImage(bytes)
  if (!image.width || !image.height || image.width * image.height > 64e6)
    throw new Error('Unsupported image size.')
  const scale = Math.min(1, maxSide / Math.max(image.width, image.height))
  const width = Math.max(1, Math.round(image.width * scale))
  const height = Math.max(1, Math.round(image.height * scale))
  const canvas = createCanvas(width, height)
  canvas.getContext('2d').drawImage(image, 0, 0, width, height)
  return canvas.toBuffer('image/png')
}

function decodeText(bytes, warnings) {
  const header = bytes.subarray(0, 2).toString('hex')
  const encoding = header === 'fffe' ? 'utf-16le' : header === 'feff' ? 'utf-16be' : 'utf-8'
  const slice = bytes.subarray(0, encoding === 'utf-8' ? textLimit * 4 : textLimit * 2)
  const value = new TextDecoder(encoding).decode(slice)
  if (value.includes('\u0000')) throw new Error('This file does not look like readable text.')
  if (slice.length < bytes.length && value.length <= textLimit)
    warnings.push('Only the first part of the document was extracted.')
  return value
}

export async function extractFile(name, bytes, config = {}) {
  const extension = path.extname(name).toLowerCase()
  const kind = extension.slice(1)
  const result = { text: '', images: [], warnings: [] }
  try {
    if (extension === '.pdf') Object.assign(result, await extractPDF(bytes))
    else if (['.docx', '.xlsx', '.pptx'].includes(extension)) result.text = extractOffice(bytes, extension)
    else if (photoTypes.includes(kind)) {
      const image = await normalizeImage(bytes)
      result.images.push({ mime: 'image/png', data: image.toString('base64') })
      if (config.ocrImages) {
        try {
          result.text = await recognize(image)
        } catch {
          result.warnings.push('Image OCR was unavailable. The image can still be attached.')
        }
      }
    } else if (textTypes.includes(kind) || !extension) result.text = decodeText(bytes, result.warnings)
    else if (audioTypes.includes(kind) || videoTypes.includes(kind)) {
      Object.assign(result, await extractRecording(bytes, extension, videoTypes.includes(kind), config))
    } else {
      result.warnings.push(
        'Extraction is unavailable for this format. Use DOCX, XLSX, PPTX, PDF, or a plain text export.',
      )
    }
  } catch {
    result.warnings.push('Could not read this file. Check that it opens locally and uses a supported format.')
  }
  if (result.text.length > textLimit) {
    result.text = result.text.slice(0, textLimit)
    result.warnings.push('Extracted text was limited to 400,000 characters.')
  }
  return result
}
