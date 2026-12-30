import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { unzipSync, strFromU8 } from 'fflate'
import ExcelJS from 'exceljs'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { createCanvasStore } from '../desktop/studio/index.mjs'
import { exportDocument } from '../desktop/studio/export.mjs'
import { parseCsv } from '../desktop/studio/text.mjs'

const zipEntry = (bytes, name) => strFromU8(unzipSync(bytes)[name])

test('Canvas keeps checkpoint snapshots and restores drafts after restart', () => {
  const directory = mkdtempSync(join(tmpdir(), 'studio-unit-'))
  try {
    const id = '77777777-7777-7777-7777-777777777777'
    let canvases = createCanvasStore(directory)
    assert.deepEqual(canvases.list(), [])
    const draft = { id, text: 'First draft', title: 'Field notes', language: 'markdown' }
    const first = canvases.put(draft, true)
    assert.equal(first.revisions.length, 1)
    assert.equal(canvases.put(draft, true).revisions.length, 1)
    canvases.put({ ...draft, text: 'Second draft' })
    canvases = createCanvasStore(directory)
    assert.equal(canvases.get(id).text, 'Second draft')
    assert.equal(canvases.get(id).revisions[0].text, 'First draft')
    canvases.put({ ...draft, text: 'Second draft' }, true)
    const revisions = canvases.get(id).revisions
    canvases.put({ ...draft, text: revisions[1].text })
    assert.equal(canvases.get(id).text, 'First draft')
    assert.equal(canvases.get(id).revisions[0].text, 'Second draft')
    const archive = JSON.parse(readFileSync(join(directory, 'studio.json'), 'utf8'))
    assert.equal(archive.version, 1)
    assert.equal(archive.projects.length, 1)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('CSV handles BOM, quoted commas, escaped quotes and embedded breaks', () => {
  assert.deepEqual(parseCsv('\uFEFFA,B\r\n"hello, world","a""b"\r\n"x\ny",\r\n'), [
    ['A', 'B'],
    ['hello, world', 'a"b'],
    ['x\ny', ''],
  ])
  assert.throws(() => parseCsv('"unterminated'), /unclosed/)
  assert.throws(() => parseCsv('"closed"junk'), /after a closing quote/)
})

test('Word preserves text, title, heading, emphasis and bullet semantics', async () => {
  const bytes = await exportDocument(
    'docx',
    'Meeting notes',
    '# Decisions\n\nAn **important** point\n- Next step',
  )
  const xml = zipEntry(bytes, 'word/document.xml')
  assert.match(xml, /<w:pStyle w:val="Title"\/>/)
  assert.match(xml, /<w:pStyle w:val="Heading1"\/>/)
  assert.match(xml, /<w:b\/>/)
  assert.match(xml, /<w:numPr>/)
  assert.match(xml, /Next step/)
  assert.match(zipEntry(bytes, '[Content_Types].xml'), /wordprocessingml.document.main\+xml/)
})

test('PDF can be opened and text extracted from every page', async () => {
  const bytes = await exportDocument('pdf', 'Résumé', '# Decisions\n' + 'A positive result.\n'.repeat(180))
  assert.equal(bytes.subarray(0, 4).toString(), '%PDF')
  const loading = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true })
  const document = await loading.promise
  assert.ok(document.numPages >= 2)
  let extracted = ''
  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
    const page = await document.getPage(pageNumber)
    extracted += (await page.getTextContent()).items.map((item) => item.str || '').join(' ')
  }
  assert.match(extracted, /Résumé/)
  assert.match(extracted, /Decisions/)
  assert.equal(extracted.match(/A positive result\./g)?.length, 180)
  await loading.destroy()
})

test('PowerPoint sections and continuation slides retain all source text', async () => {
  const paragraphs = Array.from({ length: 22 }, (_, index) => 'Item ' + (index + 1)).join('\n')
  const bytes = await exportDocument(
    'pptx',
    'Project report',
    '# Update\n' + paragraphs + '\n## Next\nReview',
  )
  assert.match(zipEntry(bytes, 'ppt/presentation.xml'), /<p:sldIdLst>/)
  assert.match(zipEntry(bytes, 'ppt/slides/slide1.xml'), /Update/)
  assert.match(zipEntry(bytes, 'ppt/slides/slide2.xml'), /Item 22/)
  assert.match(zipEntry(bytes, 'ppt/slides/slide3.xml'), /Review/)
})

test('Excel preserves numeric data, identifiers and literal formula-like text', async () => {
  const bytes = await exportDocument(
    'xlsx',
    'Counts',
    '| ID | Total | Note |\n| --- | ---: | --- |\n| 007 | 12 | =1+2 |\n| 030 | -5.5 | x \\| y |',
  )
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(bytes)
  const sheet = book.getWorksheet('Counts')
  assert.equal(sheet.getCell('A2').value, '007')
  assert.equal(sheet.getCell('B2').value, 12)
  assert.equal(sheet.getCell('B3').value, -5.5)
  assert.equal(sheet.getCell('C2').value, '=1+2')
  assert.equal(sheet.getCell('C3').value, 'x | y')
  assert.equal(sheet.views[0].ySplit, 1)
})
