import path from 'node:path'
import { unzipSync } from 'fflate'
import { XMLParser } from 'fast-xml-parser'

const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  parseTagValue: false,
  trimValues: false,
  processEntities: { enabled: true, maxEntitySize: 32, maxExpansionDepth: 2, maxTotalExpansions: 1000 },
})
const text = new TextDecoder()
const sizeLimit = 32 * 1024 * 1024

function parse(part) {
  if (!part) return []
  const xml = text.decode(part)
  if (/<!DOCTYPE|<!ENTITY/i.test(xml))
    throw new Error('Office files with XML declarations for custom entities are unsupported.')
  return parser.parse(xml)
}

function walk(nodes, visit) {
  const pending = [...nodes].reverse()
  while (pending.length) {
    const node = pending.pop()
    const tag = Object.keys(node).find((key) => key !== ':@')
    const children = node[tag]
    if (visit(tag, children, node[':@'] ?? {}) !== false && Array.isArray(children)) {
      for (let index = children.length - 1; index >= 0; index--) pending.push(children[index])
    }
  }
}

const innerText = (nodes) => {
  let value = ''
  walk(nodes, (tag, content) => {
    if (tag === '#text') value += content
  })
  return value
}

function paragraphs(nodes, prefix) {
  const lines = []
  walk(nodes, (tag, children) => {
    if (tag !== prefix + ':p') return
    let line = ''
    walk(children, (name, content) => {
      if (name === prefix + ':t') line += innerText(content)
      if (name === prefix + ':tab') line += '\t'
      if (name === prefix + ':br') line += '\n'
    })
    if (line.trim()) lines.push(line)
    return false
  })
  return lines.join('\n')
}

function orderedParts(archive, mainPath, relPath, tag, key, root) {
  const links = new Map()
  walk(parse(archive[relPath]), (name, _, attrs) => {
    if (name === 'Relationship' && attrs['@_TargetMode'] !== 'External' && attrs['@_Target']) {
      const target = attrs['@_Target']
      const part = path.posix.normalize(target.startsWith('/') ? target.slice(1) : root + '/' + target)
      if (part.startsWith(root + '/') && Object.hasOwn(archive, part)) links.set(attrs['@_Id'], part)
    }
  })
  const parts = []
  walk(parse(archive[mainPath]), (name, _, attrs) => {
    if (name === tag && links.has(attrs['@_r:id'])) {
      parts.push({ part: links.get(attrs['@_r:id']), name: attrs['@_' + key] })
    }
  })
  return parts
}

function sheetText(part, shared) {
  const rows = []
  walk(parse(part), (tag, row, attrs) => {
    if (tag !== 'row') return
    const cells = []
    walk(row, (name, cell, attr) => {
      if (name !== 'c') return
      const value = cell.find((entry) => entry.v)?.v
      const inline = cell.find((entry) => entry.is)?.is
      const formula = cell.find((entry) => entry.f)?.f
      const literal = value ? innerText(value) : ''
      const content =
        attr['@_t'] === 's'
          ? (shared[Number(literal)] ?? '')
          : inline
            ? innerText(inline)
            : literal || (formula ? '=' + innerText(formula) : '')
      if (content) cells.push((attr['@_r'] || '') + ': ' + content)
      return false
    })
    if (cells.length) rows.push((attrs['@_r'] ? 'Row ' + attrs['@_r'] + ' | ' : '') + cells.join('\t'))
    return false
  })
  return rows.join('\n')
}

export function extractOffice(buffer, extension) {
  let total = 0
  const allowed =
    /^(word\/document|word\/(header|footer)\d+|word\/(footnotes|endnotes)|xl\/workbook|xl\/sharedStrings|xl\/worksheets\/sheet\d+|ppt\/presentation|ppt\/(slides\/slide|notesSlides\/notesSlide)\d+)\.xml$|^(xl\/_rels\/workbook|ppt\/_rels\/presentation|ppt\/slides\/_rels\/slide\d+)\.xml\.rels$/
  const archive = unzipSync(buffer, {
    filter(entry) {
      if (!allowed.test(entry.name)) return false
      total += entry.originalSize
      if (total > sizeLimit) throw new Error('Office file exceeds the XML extraction limit.')
      return true
    },
  })
  if (extension === '.docx') {
    if (!archive['word/document.xml']) throw new Error('Word document content is missing.')
    return [
      'word/document.xml',
      ...Object.keys(archive)
        .filter((name) => name !== 'word/document.xml')
        .sort(),
    ]
      .map((name) => paragraphs(parse(archive[name]), 'w'))
      .filter(Boolean)
      .join('\n\n')
  }
  if (extension === '.xlsx') {
    if (!archive['xl/workbook.xml']) throw new Error('Excel workbook content is missing.')
    const shared = []
    walk(parse(archive['xl/sharedStrings.xml']), (name, nodes) => {
      if (name === 'si') shared.push(innerText(nodes))
    })
    const sheets = orderedParts(
      archive,
      'xl/workbook.xml',
      'xl/_rels/workbook.xml.rels',
      'sheet',
      'name',
      'xl',
    )
    if (!sheets.length) throw new Error('Excel worksheet content is missing.')
    return sheets
      .map(
        ({ part, name }, index) => 'Sheet ' + (name || index + 1) + '\n' + sheetText(archive[part], shared),
      )
      .join('\n\n')
  }
  if (!archive['ppt/presentation.xml']) throw new Error('PowerPoint presentation content is missing.')
  const slides = orderedParts(
    archive,
    'ppt/presentation.xml',
    'ppt/_rels/presentation.xml.rels',
    'p:sldId',
    'name',
    'ppt',
  )
  return slides
    .map(({ part }, index) => {
      const notes = []
      const relPath = part.replace('/slides/', '/slides/_rels/') + '.rels'
      walk(parse(archive[relPath]), (name, _, attrs) => {
        if (name !== 'Relationship' || !attrs['@_Type']?.endsWith('/notesSlide')) return
        const file = attrs['@_Target']?.match(/^\.\.\/notesSlides\/(notesSlide\d+\.xml)$/)?.[1]
        if (file) notes.push(paragraphs(parse(archive['ppt/notesSlides/' + file]), 'a'))
      })
      return (
        'Slide ' +
        (index + 1) +
        '\n' +
        paragraphs(parse(archive[part]), 'a') +
        (notes.some(Boolean) ? '\nSpeaker notes\n' + notes.filter(Boolean).join('\n') : '')
      )
    })
    .join('\n\n')
}
