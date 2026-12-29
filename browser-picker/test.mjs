import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { chromium } from 'playwright'
import { inspectTask } from '../desktop/intents.mjs'
import { planRoute } from '../desktop/router.mjs'
import { demoModels, selectionOptions } from './models.mjs'

const site = new URL('../site/', import.meta.url)
const allowedPaths = new Set([
  '/picker-worker.js',
  '/route-data/vocab.json',
  '/route-data/vectors.bin',
  '/route-data/intent-examples.json',
  '/route-data/interrupt-examples.json',
  '/route-data/operations.json',
  '/route-data/work-model.json',
])
const server = createServer(async (request, response) => {
  try {
    assert.equal(request.method, 'GET')
    if (request.url === '/') {
      response.writeHead(200, { 'Content-Type': 'text/html' }).end('<title>Picker test</title>')
    } else if (allowedPaths.has(request.url)) {
      const type = request.url.endsWith('.js') ? 'text/javascript' : 'application/octet-stream'
      const file = await readFile(new URL('.' + request.url, site))
      response.writeHead(200, { 'Content-Type': type }).end(file)
    } else {
      response.writeHead(404).end()
    }
  } catch {
    response.writeHead(500).end()
  }
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const origin = 'http://127.0.0.1:' + server.address().port
let browser
try {
  browser = await chromium.launch({ channel: process.env.PICKER_TEST_CHANNEL || 'chromium', headless: true })
  const context = await browser.newContext()
  const requested = []
  context.on('request', (request) => requested.push({ url: request.url(), method: request.method() }))
  const page = await context.newPage()
  await page.goto(origin)
  await page.evaluate(() => {
    window.picker = new Worker('/picker-worker.js', { type: 'module' })
    window.queryPicker = (request) => new Promise((resolve, reject) => {
      const worker = window.picker
      const timeout = setTimeout(() => finish(reject, new Error('Picker timed out')), 15000)
      function finish(complete, result) {
        clearTimeout(timeout)
        worker.removeEventListener('message', onMessage)
        worker.removeEventListener('error', onError)
        complete(result)
      }
      function onMessage(event) {
        if (event.data.id === request.id) finish(resolve, event.data)
      }
      function onError(event) {
        finish(reject, new Error(event.message))
      }
      worker.addEventListener('message', onMessage)
      worker.addEventListener('error', onError)
      worker.postMessage(request)
    })
  })

  const ids = demoModels.map((model) => model.key)
  const prompts = [
    ['Hey!'],
    ['Rewrite this note to sound warmer: Thanks for sending the agenda. Can you add the new feedback item?'],
    ['Find the bug in this function and suggest a fix: function average(nums) { return nums.reduce((a,b) => a+b)/nums.length; }'],
    ['Design an offline-first note sync engine and explain how to handle concurrent edits, deletions, retries and crashes. Include pseudocode and invariants.'],
    ['A local farm needs to deliver produce to 12 food banks before noon with two trucks and limited cold storage. Explain how to optimize the routes and handle a truck failure.'],
    ['Escribe un correo corto para confirmar la reunión de mañana.'],
    ['Think very carefully about how to prove the sum of the first n odd numbers equals n squared.', ['deepseek-r1', 'llama-3.2']],
    ['Ask two independent models to review the tone of this draft.', ['gemini-flash', 'claude-sonnet']],
    ['Fix the typo: Recieve an update.', ['qwen-coder', 'qwen-coder', 'invalid']],
    ...ids.map((id) => ['Give me one idea for a quick lunch.', [id]]),
  ]
  const compareRoute = async ([prompt, models = ids], index) => {
    const task = inspectTask({ text: prompt })
    const candidates = demoModels.filter((model) => models.includes(model.key))
    const desktop = planRoute(selectionOptions(prompt, candidates, task))
    const result = await page.evaluate((request) => window.queryPicker(request), { id: index, prompt, models })
    assert.equal(result.model, desktop.chosen[0].model.key, JSON.stringify(result))
    assert.equal(result.tier, task.tier)
    assert.equal(result.task, task.domain)
    assert.ok(result.reason.length > 30)
    assert.ok(models.includes(result.model))
    return result
  }

  // Concurrent first requests use the same asset download.
  const results = await Promise.all(prompts.map(compareRoute))
  assert.ok(new Set(results.map((result) => result.model)).size >= 3)
  assert.deepEqual(new Set(results.map((result) => result.tier)), new Set(['light', 'standard', 'deep']))
  for (const result of results) console.log(result.id + ': ' + result.tier + ' / ' + result.task + ' / ' + result.model)

  for (const request of [
    { id: 'empty', prompt: '   ', models: ids },
    { id: 'no models', prompt: 'Hello', models: [] },
    { id: 'invalid models', prompt: 'Hello', models: ['constructor', 'unknown'] },
    { id: 'overlong', prompt: 'x'.repeat(12001), models: ids },
  ]) {
    const { id, error, model } = await page.evaluate((input) => window.queryPicker(input), request)
    assert.equal(id, request.id)
    assert.equal(typeof error, 'string')
    assert.equal(model, undefined)
  }

  await context.setOffline(true)
  const offline = await compareRoute(['Summarize this in one sentence: The store has extended its weekday hours until 7 p.m.'], 'offline')
  assert.equal(offline.id, 'offline')
  for (const { url, method } of requested) {
    const request = new URL(url)
    assert.equal(request.origin, origin)
    assert.equal(method, 'GET')
    assert.equal(request.search, '')
    assert.ok(request.pathname === '/' || allowedPaths.has(request.pathname))
  }
  for (const path of allowedPaths) {
    assert.equal(requested.filter(({ url }) => new URL(url).pathname === path).length, 1, path)
  }
  await context.setOffline(false)
  await page.evaluate(() => {
    window.picker.terminate()
    window.picker = new Worker('/picker-worker.js', { type: 'module' })
  })
  await context.route('**/route-data/vectors.bin', (route) => route.abort(), { times: 1 })
  const failed = await page.evaluate((models) => {
    return window.queryPicker({ id: 'missing data', prompt: 'Tell me a joke.', models })
  }, ids)
  assert.match(failed.error, /try again/i)
  await compareRoute(['Tell me a joke.'], 'retry')
  console.log(results.length + ' browser/desktop matches, one offline match, four input errors, and seven static worker requests.')
  console.log('Asset failure returned an error and the same worker recovered on retry.')
} finally {
  try {
    await browser?.close()
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}
