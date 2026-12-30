import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readdir } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { deflateSync } from 'node:zlib'
import { createServer } from 'node:http'
import { strToU8, zipSync } from 'fflate'
import { createCanvas } from '@napi-rs/canvas'
import { createMedia } from '../desktop/media/index.mjs'
import { extractFile } from '../desktop/media/extract.mjs'
import { extractOffice } from '../desktop/media/office.mjs'
import { createImage, imageEndpoint } from '../desktop/media/images.mjs'
import { frameTimes } from '../desktop/media/recordings.mjs'

const partZip = (parts) =>
  zipSync(Object.fromEntries(Object.entries(parts).map(([name, value]) => [name, strToU8(value)])))
const text = (value) => Buffer.from(value)
const relationship = (id, target) => '<Relationship Id="' + id + '" Target="' + target + '"/>'

test('Office extraction preserves paragraphs, worksheet names and slide order', () => {
  assert.equal(
    extractOffice(
      partZip({
        'word/document.xml':
          '<w:document><w:p><w:r><w:t>A &amp; B</w:t><w:tab/><w:t>next</w:t></w:r></w:p>' +
          '<w:p><w:r><w:t>Second paragraph</w:t></w:r></w:p></w:document>',
      }),
      '.docx',
    ),
    'A & B\tnext\nSecond paragraph',
  )
  assert.match(
    extractOffice(
      partZip({
        'xl/workbook.xml': '<workbook><sheets><sheet name="Pricing" r:id="rId1"/></sheets></workbook>',
        'xl/_rels/workbook.xml.rels':
          '<Relationships>' + relationship('rId1', 'worksheets/sheet2.xml') + '</Relationships>',
        'xl/sharedStrings.xml': '<sst><si><r><t>List price</t></r></si></sst>',
        'xl/worksheets/sheet2.xml':
          '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c>' +
          '<c r="C1" t="inlineStr"><is><t>Ready</t></is></c><c r="D1"><v>12.99</v></c></row></sheetData></worksheet>',
      }),
      '.xlsx',
    ),
    /Sheet Pricing\nRow 1 \| A1: List price\tC1: Ready\tD1: 12.99/,
  )
  assert.equal(
    extractOffice(
      partZip({
        'ppt/presentation.xml':
          '<p:presentation><p:sldIdLst><p:sldId r:id="rId2"/><p:sldId r:id="rId1"/></p:sldIdLst></p:presentation>',
        'ppt/_rels/presentation.xml.rels':
          '<Relationships>' +
          relationship('rId1', 'slides/slide1.xml') +
          relationship('rId2', 'slides/slide2.xml') +
          '</Relationships>',
        'ppt/slides/slide1.xml': '<p:sld><a:p><a:r><a:t>Second</a:t></a:r></a:p></p:sld>',
        'ppt/slides/slide2.xml': '<p:sld><a:p><a:r><a:t>First</a:t></a:r></a:p></p:sld>',
        'ppt/slides/_rels/slide2.xml.rels':
          '<Relationships><Relationship Id="rId3" Type="x/notesSlide" Target="../notesSlides/notesSlide1.xml"/></Relationships>',
        'ppt/notesSlides/notesSlide1.xml': '<p:notes><a:p><a:r><a:t>Say this</a:t></a:r></a:p></p:notes>',
      }),
      '.pptx',
    ),
    'Slide 1\nFirst\nSpeaker notes\nSay this\n\nSlide 2\nSecond',
  )
})

function pdf(parts) {
  const chunks = [text('%PDF-1.4\n')]
  const offsets = [0]
  let length = chunks[0].length
  for (const [index, part] of parts.entries()) {
    const bytes = Buffer.concat([text(index + 1 + ' 0 obj\n'), text(part), text('\nendobj\n')])
    offsets.push(length)
    length += bytes.length
    chunks.push(bytes)
  }
  chunks.push(
    text(
      'xref\n0 ' +
        offsets.length +
        '\n0000000000 65535 f \n' +
        offsets
          .slice(1)
          .map((value) => String(value).padStart(10, '0') + ' 00000 n \n')
          .join('') +
        'trailer\n<< /Root 1 0 R /Size ' +
        offsets.length +
        ' >>\nstartxref\n' +
        length +
        '\n%%EOF\n',
    ),
  )
  return Buffer.concat(chunks)
}
function stream(content, extra = '') {
  return Buffer.concat([
    text('<< /Length ' + content.length + ' ' + extra + ' >>\nstream\n'),
    content,
    text('\nendstream'),
  ])
}
const catalog = '<< /Type /Catalog /Pages 2 0 R >>'
const pages = '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'
function graphic() {
  const canvas = createCanvas(600, 240)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, 600, 240)
  ctx.fillStyle = '#161616'
  ctx.font = '38px sans-serif'
  ctx.fillText('Local scan example', 28, 90)
  return canvas
}

test('PDF text and OCR of a scanned PDF are extracted locally', async () => {
  const start = [catalog, pages]
  const simple = pdf([
    ...start,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 240] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    stream(text('BT /F1 36 Tf 60 100 Td (PDF text extraction check.) Tj ET')),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ])
  assert.match((await extractFile('verify.pdf', simple)).text, /Page 1\nPDF text extraction check\./)

  const rgba = graphic().getContext('2d').getImageData(0, 0, 600, 240).data
  const rgb = Buffer.alloc(600 * 240 * 3)
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    rgb[j] = rgba[i]
    rgb[j + 1] = rgba[i + 1]
    rgb[j + 2] = rgba[i + 2]
  }
  const scan = pdf([
    ...start,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 240] /Contents 4 0 R /Resources << /XObject << /Im1 5 0 R >> >> >>',
    stream(text('q 600 0 0 240 0 0 cm /Im1 Do Q')),
    stream(
      deflateSync(rgb),
      '/Type /XObject /Subtype /Image /Width 600 /Height 240 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode',
    ),
  ])
  const result = await extractFile('scan.pdf', scan)
  assert.match(result.text, /Local scan example/i, result.warnings.join('; '))
})

test('Temporary intake stays out of the library and saved items can be reused and deleted', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'hub-media-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const media = createMedia({ app: { getPath: () => root }, stage: (files, options) => ({ files, options }) })
  const sample = [{ name: 'paste.csv', bytes: text('a,b\n1,2') }]
  const privateResult = await media.handle('drop', { files: sample, temporary: true })
  assert.equal(privateResult.files[0].text, 'a,b\n1,2')
  assert.equal(privateResult.files[0].libraryId, undefined)
  assert.equal(privateResult.options.temporary, true)
  assert.deepEqual(await readdir(root), [])
  const result = await media.handle('drop', { files: sample })
  const id = result.files[0].libraryId
  assert.equal((await media.handle('list'))[0].id, id)
  assert.equal((await media.readItems([id]))[0].text, 'a,b\n1,2')
  assert.equal((await media.handle('preview', { id })).text, 'a,b\n1,2')
  assert.equal((await media.handle('reuse', { ids: [id], temporary: true })).options.temporary, true)
  await assert.rejects(media.handle('delete', { id: '../settings.json' }), /Invalid media item/)
  await media.handle('delete', { id })
  assert.deepEqual(await media.handle('list'), [])
})

test('Image generation and reference/mask editing only use the explicit loopback server', async () => {
  assert.throws(() => imageEndpoint('https://example.com/v1'), /local image endpoint/)
  const png = graphic().toBuffer('image/png')
  const body = JSON.stringify({ data: [{ b64_json: png.toString('base64') }] })
  const options = { endpoint: 'http://127.0.0.1:9002/v1', imageModel: 'fixtures' }
  const prompt = 'A blue square'
  const created = await createImage(options, { prompt, size: '512x512' }, (url, request) => {
    assert.match(url, /\/images\/generations$/)
    assert.equal(JSON.parse(request.body).prompt, prompt)
    assert.equal(request.redirect, 'error')
    return new Response(body)
  })
  assert.equal(created.subarray(1, 4).toString(), 'PNG')
  await createImage(options, { prompt, size: '512x512', reference: png, mask: png }, (url, request) => {
    assert.match(url, /\/images\/edits$/)
    assert.equal(request.body.get('image').size, png.length)
    assert.equal(request.body.get('mask').size, png.length)
    return new Response(body)
  })
  await assert.rejects(
    createImage(
      options,
      { prompt },
      () => new Response(JSON.stringify({ data: [{ url: 'http://example.com/image.png' }] })),
    ),
    /same local address/,
  )
})
test('Video frames are distributed across duration with bounded count', () => {
  assert.deepEqual(frameTimes(0), [0])
  assert.deepEqual(frameTimes(9), [0, 1.8, 3.6, 5.4, 7.2])
  assert.deepEqual(frameTimes(3600), [0, 360, 720, 1080, 1440, 1800, 2160, 2520, 2880, 3240])
})

test('Generated versions share a library lineage and temporary edits stay out of it', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'hub-media-version-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const png = graphic().toBuffer('image/png')
  const requests = []
  const server = createServer((request, response) => {
    requests.push(request.url)
    request.resume()
    request.on('end', () => {
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ data: [{ b64_json: png.toString('base64') }] }))
    })
  })
  t.after(() => new Promise((done) => server.close(done)))
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  const media = createMedia({ app: { getPath: () => root }, stage: (files) => files })
  await media.handle('config-save', { endpoint: 'http://127.0.0.1:' + server.address().port + '/v1' })
  const first = await media.handle('generate', { prompt: 'Draw an example' })
  const edit = await media.handle('generate', { prompt: 'Edit it', referenceId: first.id, mask: png })
  const temporary = await media.handle('generate', {
    prompt: 'Try another edit',
    referenceId: edit.id,
    temporary: true,
  })
  assert.equal(edit.versionOf, first.id)
  assert.equal(edit.parentId, first.id)
  assert.equal(temporary.id, undefined)
  assert.equal((await media.handle('list')).length, 2)
  assert.deepEqual(requests, ['/v1/images/generations', '/v1/images/edits', '/v1/images/edits'])
})
