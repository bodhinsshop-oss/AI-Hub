import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { cleanTitle, parseCsv } from './text.mjs'

export const EXPORTS = {
  docx: {
    label: 'Word document',
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  },
  pdf: { label: 'PDF document', mime: 'application/pdf' },
  pptx: {
    label: 'PowerPoint presentation',
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  },
  xlsx: {
    label: 'Excel workbook',
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  },
}

const ink = '202335'
const accent = '5644C9'
const secondary = '4C5168'
const typeface = 'Aptos'

function parseDocument(text) {
  const blocks = []
  let fence = false
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\s*`{3,}/.test(line)) {
      fence = !fence
      continue
    }
    if (fence) {
      blocks.push({ type: 'code', text: line })
      continue
    }
    const heading = line.match(/^(#{1,6})\s+(.+?)\s*#*$/)
    const list = line.match(/^\s*(?:([-+*])|(\d+[.)]))\s+(.+)$/)
    if (heading) blocks.push({ type: 'heading', level: heading[1].length, text: heading[2] })
    else if (list) blocks.push({ type: 'list', number: list[2], text: list[3] })
    else if (line.trim()) blocks.push({ type: 'paragraph', text: line.trim() })
    else if (blocks.at(-1)?.type !== 'spacer') blocks.push({ type: 'spacer', text: '' })
  }
  return blocks
}

function inline(text) {
  return text
    .split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/)
    .filter(Boolean)
    .map((part) => {
      if (part.startsWith('**') && part.endsWith('**')) return { text: part.slice(2, -2), bold: true }
      if (part.startsWith('*') && part.endsWith('*')) return { text: part.slice(1, -1), italic: true }
      if (part.startsWith('`') && part.endsWith('`')) return { text: part.slice(1, -1), code: true }
      const link = part.match(/^\[([^\]]+)\]\([^)]+\)$/)
      return { text: link ? link[1] : part }
    })
}

function plain(block) {
  const value =
    block.type === 'code'
      ? block.text
      : inline(block.text)
          .map((run) => run.text)
          .join('')
  return (block.type === 'list' ? (block.number || '•') + ' ' : '') + value
}

async function word(title, blocks) {
  const { Document, HeadingLevel, Packer, Paragraph, TextRun } = await import('docx')
  const headingLevels = [
    HeadingLevel.HEADING_1,
    HeadingLevel.HEADING_2,
    HeadingLevel.HEADING_3,
    HeadingLevel.HEADING_4,
    HeadingLevel.HEADING_5,
    HeadingLevel.HEADING_6,
  ]
  const titleParagraph = new Paragraph({ text: title, heading: HeadingLevel.TITLE, spacing: { after: 280 } })
  const children = blocks.map((block) => {
    const segments = block.type === 'code' ? [{ text: block.text, code: true }] : inline(block.text)
    if (block.number) segments.unshift({ text: block.number + ' ' })
    return new Paragraph({
      heading: block.type === 'heading' ? headingLevels[block.level - 1] : undefined,
      bullet: block.type === 'list' && !block.number ? { level: 0 } : undefined,
      indent: block.number ? { left: 360 } : undefined,
      spacing: { after: block.type === 'code' || block.type === 'spacer' ? 0 : 120 },
      children: segments.map(
        ({ text, bold, italic, code }) =>
          new TextRun({
            text: text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ''),
            bold,
            italics: italic,
            font: code ? 'Consolas' : undefined,
          }),
      ),
    })
  })
  const doc = new Document({
    title,
    styles: {
      default: {
        document: { run: { font: typeface, size: 23, color: ink }, paragraph: { spacing: { line: 288 } } },
      },
    },
    sections: [{ children: [titleParagraph, ...children] }],
  })
  return Packer.toBuffer(doc)
}

async function pdf(title, blocks) {
  const { default: PDFDocument } = await import('pdfkit')
  const doc = new PDFDocument({ size: 'A4', margin: 58, info: { Title: title } })
  const winFonts = join(process.env.WINDIR || 'C:\\Windows', 'Fonts')
  const candidates = [
    [join(winFonts, 'segoeui.ttf'), join(winFonts, 'segoeuib.ttf')],
    ['/System/Library/Fonts/Supplemental/Arial.ttf', '/System/Library/Fonts/Supplemental/Arial Bold.ttf'],
    [
      '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
      '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    ],
  ]
  const system = candidates.find((pair) => pair.every(existsSync))
  const [normal, bold] = system || ['Helvetica', 'Helvetica-Bold']
  const chunks = []
  const finished = new Promise((resolve, reject) => {
    doc.on('data', (chunk) => chunks.push(chunk))
    doc.once('end', () => resolve(Buffer.concat(chunks)))
    doc.once('error', reject)
  })
  doc
    .fillColor('#' + ink)
    .font(bold)
    .fontSize(27)
    .text(title, { lineGap: 3 })
    .moveDown(0.55)
  for (const block of blocks) {
    if (block.type === 'spacer') {
      doc.moveDown(0.35)
      continue
    }
    const heading = block.type === 'heading'
    doc
      .fillColor(heading ? '#' + accent : '#' + ink)
      .font(heading ? bold : normal)
      .fontSize(heading ? Math.max(13, 19 - block.level) : 11)
      .text(plain(block), { lineGap: 3, indent: block.type === 'list' ? 9 : 0 })
    if (block.type !== 'code') doc.moveDown(0.22)
  }
  doc.end()
  return finished
}

function wrapLines(text, maxLength) {
  if (text.length <= maxLength) return [text]
  const lines = []
  let remaining = text
  while (remaining.length > maxLength) {
    const space = remaining.lastIndexOf(' ', maxLength)
    const cut = space > 0 ? space : maxLength
    lines.push(remaining.slice(0, cut))
    remaining = remaining.slice(cut).trimStart()
  }
  if (remaining) lines.push(remaining)
  return lines
}

async function presentation(title, blocks) {
  const { default: PptxGenJS } = await import('pptxgenjs')
  const pptx = new PptxGenJS()
  pptx.layout = 'LAYOUT_WIDE'
  pptx.title = title
  pptx.theme = { headFontFace: typeface, bodyFontFace: typeface, lang: 'en-US' }
  const pages = []
  let section = title
  let lines = []
  let continued = false
  function flush() {
    if (pages.length >= 120) throw new Error('This source exceeds the 120-slide export limit.')
    pages.push({ title: section + (continued ? ' (continued)' : ''), lines })
    lines = []
    continued = true
  }
  for (const block of blocks) {
    if (block.type === 'heading' && block.level <= 2) {
      if (lines.length || (continued === false && section !== title)) flush()
      section = plain(block)
      continued = false
      continue
    }
    if (block.type === 'spacer' && (!lines.length || lines.at(-1)?.text === '')) continue
    for (const line of wrapLines(plain(block), 77)) {
      if (lines.length >= 12) flush()
      lines.push({ text: line, heading: block.type === 'heading' })
    }
  }
  if (lines.length || !continued) flush()
  pages.forEach((page, index) => {
    const slide = pptx.addSlide()
    slide.background = { color: 'FAFAFD' }
    slide.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: 0,
      w: 0.14,
      h: 7.5,
      line: { color: accent },
      fill: { color: accent },
    })
    slide.addText(page.title, {
      x: 0.72,
      y: 0.48,
      w: 11.9,
      h: 1.1,
      fontFace: typeface,
      fontSize: 31,
      bold: true,
      color: ink,
      margin: 0,
      fit: 'shrink',
    })
    page.lines.forEach((line, i) => {
      if (line.text)
        slide.addText(line.text, {
          x: 0.74,
          y: 1.72 + i * 0.4,
          w: 11.86,
          h: 0.39,
          fontFace: typeface,
          fontSize: 19,
          bold: line.heading,
          color: line.heading ? accent : secondary,
          margin: 0,
          fit: 'shrink',
        })
    })
    slide.addText(String(index + 1), {
      x: 11.55,
      y: 7.04,
      w: 1.05,
      h: 0.2,
      fontSize: 10,
      align: 'right',
      color: secondary,
      margin: 0,
    })
  })
  return Buffer.from(await pptx.write({ outputType: 'nodebuffer' }))
}

function sheetRows(text) {
  const lines = text.trim().split(/\r?\n/)
  if (
    lines.length >= 2 &&
    /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(lines[1]) &&
    lines[0].includes('|')
  ) {
    return lines
      .filter((_, index) => index !== 1)
      .map((line) => {
        const row = line
          .trim()
          .replace(/^\||\|$/g, '')
          .split(/(?<!\\)\|/)
          .map((cell) => cell.trim().replace(/\\\|/g, '|'))
        if (row.length > 200 || row.some((cell) => cell.length > 32_767))
          throw new Error('The Markdown table exceeds the sheet limits.')
        return row
      })
  }
  return parseCsv(text)
}

function cellValue(value) {
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value) && value.replace(/[.\-]/g, '').length <= 15) {
    return Number(value)
  }
  return value
}

async function workbook(title, text) {
  const { default: ExcelJS } = await import('exceljs')
  const rows = sheetRows(text)
  if (!rows.length) throw new Error('Add a CSV or Markdown table before exporting Excel.')
  if (rows.length > 10_001) throw new Error('The sheet has too many rows.')
  const book = new ExcelJS.Workbook()
  book.title = title
  const name =
    title
      .replace(/[\\/*?:\[\]]/g, ' ')
      .trim()
      .replace(/^'+|'+$/g, '')
      .slice(0, 31)
      .replace(/'+$/g, '') || 'Sheet'
  const worksheet = book.addWorksheet(name.toLowerCase() === 'history' ? 'Sheet' : name, {
    views: [{ state: 'frozen', ySplit: 1 }],
  })
  const sizes = []
  rows.forEach((values, index) => {
    const row = worksheet.addRow(index ? values.map(cellValue) : values)
    values.forEach((value, column) => {
      sizes[column] = Math.min(54, Math.max(sizes[column] || 11, value.length + 2))
    })
    if (index === 0) {
      row.height = 24
      row.font = { name: typeface, bold: true, color: { argb: 'FFFFFFFF' } }
      row.alignment = { vertical: 'middle' }
      row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + accent } }
    }
  })
  sizes.forEach((width, index) => {
    worksheet.getColumn(index + 1).width = width
  })
  if (rows.length > 1 && sizes.length)
    worksheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: rows.length, column: sizes.length } }
  return Buffer.from(await book.xlsx.writeBuffer())
}

export function exportDocument(format, title, text) {
  if (!Object.hasOwn(EXPORTS, format)) throw new Error('Choose a supported file format.')
  const name = cleanTitle(title)
  if (format === 'xlsx') return workbook(name, text)
  const blocks = parseDocument(text)
  if (format === 'docx') return word(name, blocks)
  if (format === 'pptx') return presentation(name, blocks)
  return pdf(name, blocks)
}
