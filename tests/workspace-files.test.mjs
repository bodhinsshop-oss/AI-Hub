import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createDraftFiles } from '../desktop/workspace/drafts.mjs'
import { timedSpeech } from '../desktop/media/recordings.mjs'
import { discover } from '../desktop/providers.mjs'

test('attachment review changes one draft and excludes image bytes from a text-only send', () => {
  const files = createDraftFiles()
  const thread = { turns: [] }
  const source = {
    name: 'scan.png',
    images: [{ mime: 'image/png', data: 'PRIVATE-IMAGE' }],
    text: 'PRIVATE-TEXT',
  }
  const [file] = files.stage([source])
  assert.doesNotMatch(JSON.stringify(file), /PRIVATE/)
  assert.throws(() => files.update(thread, { file: file.id, textOnly: true, text: '' }), /readable/)
  files.update(thread, { file: file.id, textOnly: true, text: 'Approved excerpt' })
  const [cleaned] = files.read(thread, [file.id])
  assert.deepEqual(cleaned.images, [])
  assert.equal(cleaned.text, 'Approved excerpt')
  assert.doesNotMatch(JSON.stringify(cleaned), /PRIVATE/)
  assert.equal(source.text, 'PRIVATE-TEXT')
  assert.equal(files.inspect(thread, { file: file.id }).images.length, 1)
  files.delete(file.id)
  assert.throws(() => files.read(thread, [file.id]), /no longer/)
  thread.turns.push({ id: 'sent', files: [cleaned] })
  const again = files.reuse(thread, { turn: 'sent', index: 0 })
  assert.equal(again[0].images, 0)
  assert.equal(files.read(thread, [again[0].id])[0].text, 'Approved excerpt')
})

test('temporary files, unreadable documents and invalid references fail closed', () => {
  const files = createDraftFiles()
  const t = { turns: [] }
  const [file] = files.stage([{ name: 'sample.wav', text: 'First line.' }], { temporary: true })
  assert.throws(() => files.inspect(t, { file: file.id }), /Temporary/)
  assert.throws(() => files.read(t, [file.id]), /Temporary/)
  assert.equal(files.inspect({ ...t, temporary: true }, { file: file.id }).text, 'First line.')
  const [empty] = files.stage([{ name: 'broken.mov', warnings: ['Unsupported format.'] }])
  assert.throws(() => files.read(t, [empty.id]), /Unsupported format/)
  assert.throws(() => files.reuse(t, { turn: 'missing', index: 0 }), /no longer/)
})

test('Windows transcript keeps timestamps across minute boundaries and flags uncertain phrases', () => {
  const text = timedSpeech([
    { start: 59.9998, end: 64.043, language: 'English', confidence: 0.32, text: 'Sample phrase' },
  ])
  assert.match(text, /\[01:00\.000 --> 01:04\.043\] \[uncertain\] Sample phrase/)
  assert.equal(timedSpeech([]), '')
})

test('explicit Ollama refresh reads local image capabilities without inspecting cloud models', async (ctx) => {
  const inspected = []
  const server = createServer(async (req, res) => {
    if (req.url === '/api/tags')
      return res.end(
        JSON.stringify({
          models: ['renamed-visionless', 'custom-name', 'sample-cloud'].map((name) => ({
            name,
            digest: 'ok',
            size: 100,
          })),
        }),
      )
    if (req.url === '/api/ps') return res.end('{"models":[]}')
    if (req.url !== '/api/show') return res.writeHead(404).end()
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const { model } = JSON.parse(Buffer.concat(chunks).toString())
    inspected.push(model)
    res.end(
      JSON.stringify({ capabilities: model === 'custom-name' ? ['completion', 'vision'] : ['completion'] }),
    )
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  ctx.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const models = await discover(
    { type: 'ollama', baseUrl: 'http://127.0.0.1:' + server.address().port },
    { inspectVision: true },
  )
  assert.deepEqual(inspected.sort(), ['custom-name', 'renamed-visionless'])
  assert.deepEqual(
    models.map((m) => m.vision),
    [false, true, undefined],
  )
})
