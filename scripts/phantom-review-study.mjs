// Separate, opt-in, completed-response study on 240 additional generated replies.
// No review runs during ordinary chat, a CLI watch or an HTTP API request.
import assert from 'node:assert/strict'
import { appendFileSync, readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { request } from 'node:http'
import { analyze } from '../phantom/core.mjs'
import { localReview } from '../phantom/local-review.mjs'
import { reviewEvidence } from '../desktop/phantom-nli/review.mjs'
import { available } from '../desktop/phantom-nli/index.mjs'
import { hasGuard } from '../desktop/phantom-nli/guard.mjs'
import { hasSpans } from '../desktop/phantom-nli/spans.mjs'
import { digest } from './phantom-corpus.mjs'

const stage = process.argv[2]
assert(['desktop', 'main', 'small', 'report'].includes(stage), 'Choose desktop, main, small or report.')
const config = {
  main: {
    tag: 'qwen3:8b',
    hash: '500a1f067a9f782620b40bee6f7b0c89e17ae61f686b92c24933e4ca4b2b8b41',
    layers: 17,
  },
  small: {
    tag: 'qwen3-vl:4b-instruct',
    hash: '84f7ed8042fa7cdbd902f7dcb7d0370e032095047cc3244179f263b77b5bc318',
    layers: 18,
  },
}
const revision = '8163f596dbeafa3f07d60ed63b7b61c0e1fa59261d2f18f7baab8ff6213f2ca5'
const source = 'tests/fixtures/phantom-v2/review.json'
const buffer = readFileSync(source)
const dataset = digest(buffer)
assert.equal(dataset, '3d557b59ba82bb2174678599faf67b0e37d51446329e283b564bac752aad0dae')
const rows = JSON.parse(buffer.toString('utf8').replace(/^\uFEFF/, ''))
assert.equal(rows.length, 240)
assert.equal(new Set(rows.map((r) => r.id)).size, 240)
assert(
  rows.every(
    (r) =>
      typeof r.issue === 'boolean' &&
      typeof r.text === 'string' &&
      ['llama3.2:1b', 'llama3.2:3b'].includes(r.generator),
  ),
)
const root = process.env.PHANTOM_OUT || '.test-artifacts/phantom-v2'
const lock = JSON.parse(readFileSync(join(root, 'frozen-0.5.1-with-review.json'), 'utf8'))
assert.equal(lock.revision, revision)
assert.equal(digest(JSON.stringify(lock.fileHashes)), revision)
for (const [file, expected] of Object.entries(lock.fileHashes)) {
  assert.equal(digest(readFileSync(file, 'utf8').replace(/\r\n/g, '\n')), expected, file)
}
const cache = join(root, 'opinion-checkpoints')
mkdirSync(cache, { recursive: true })
const filename = (k) => join(cache, k + '-' + dataset.slice(0, 12) + '-' + revision.slice(0, 12) + '.jsonl')
const fields = (r) => ({
  text: r.text,
  prompt: r.prompt || '',
  tools: r.tools || [],
  history: r.history || [],
  evidence: r.evidence || [],
})
const key = (r) => digest(JSON.stringify(fields(r)))
const planHash = digest(JSON.stringify(config))
function past(k) {
  if (!existsSync(filename(k))) return []
  const items = readFileSync(filename(k), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse)
  assert(items.length <= rows.length)
  for (const [i, p] of items.entries()) {
    assert.equal(p.key, key(rows[i]))
    assert.equal(p.revision, revision)
    assert.equal(p.planHash, planHash)
    assert.equal(p.stage, k)
  }
  return items
}
function callOllama(path, body, signal) {
  // Only scheduling controls differ from the portable production request.
  if (path === '/api/chat')
    body = {
      ...body,
      keep_alive: '30s',
      options: {
        ...body.options,
        num_gpu: config[stage].layers,
        num_thread: 3,
        num_ctx: body.options.num_ctx || 4096,
      },
    }
  return new Promise((resolve, reject) => {
    let n = 0
    const req = request(
      {
        agent: false,
        hostname: '127.0.0.1',
        port: 11434,
        method: body ? 'POST' : 'GET',
        headers: { 'Content-Type': 'application/json' },
        path,
        signal,
      },
      (res) => {
        const chunks = []
        res.on('error', reject)
        if (res.statusCode !== 200) {
          res.destroy()
          reject(new Error('Local Ollama returned ' + res.statusCode))
          return
        }
        res.on('data', (buf) => {
          n += buf.length
          if (n > 2097152) {
            res.destroy()
            reject(Error('Oversized local response'))
          } else chunks.push(buf)
        })
        res.on('end', () => {
          try {
            const o = JSON.parse(Buffer.concat(chunks))
            if (path === '/api/tags')
              assert.equal(o.models.find((m) => m.name === config[stage].tag)?.digest, config[stage].hash)
            resolve(o)
          } catch (e) {
            reject(e)
          }
        })
      },
    )
    req.on('error', reject)
    req.end(body ? JSON.stringify(body) : undefined)
  })
}
if (stage !== 'report') {
  if (stage === 'desktop') assert(available() && hasGuard() && hasSpans())
  const done = past(stage)
  for (let i = done.length; i < rows.length; i++) {
    const input = fields(rows[i])
    const data = { stage, key: key(rows[i]), revision, planHash }
    if (stage === 'desktop') {
      const offline = { ...input, useGuard: true, partial: false, deep: false }
      const quick = analyze(offline)
      const report = quick.claims.some((c) => !c.checked) ? await reviewEvidence(offline, quick) : quick
      data.desktop = report.score
      data.portable = analyze(input).score
    } else {
      const start = performance.now()
      const answer = await localReview(input, config[stage].tag, { send: callOllama })
      data.verdict = answer.verdict
      data.truncated = answer.truncated
      data.durationMs = Math.round(performance.now() - start)
    }
    appendFileSync(filename(stage), JSON.stringify(data) + '\n')
    if ((i + 1) % 10 === 0) console.log(stage, i + 1, 'of', rows.length)
  }
  process.exit(0)
}
const logs = Object.fromEntries(['desktop', 'main', 'small'].map((k) => [k, past(k)]))
for (const arr of Object.values(logs)) assert.equal(arr.length, rows.length)
const details = rows.map((row, i) => ({
  id: row.id,
  category: row.category,
  generator: row.generator,
  issue: row.issue,
  desktop: logs.desktop[i].desktop,
  portable: logs.desktop[i].portable,
  main: logs.main[i].verdict,
  small: logs.small[i].verdict,
}))
function rates(items, test) {
  const count = (flag, yes) => items.filter((r) => r.issue === flag && test(r) === yes).length
  const tp = count(true, true),
    fn = count(true, false),
    fp = count(false, true),
    tn = count(false, false)
  assert.equal(tp + fn + fp + tn, items.length)
  return {
    n: items.length,
    tp,
    fn,
    fp,
    tn,
    detected: tp + fn ? tp / (tp + fn) : null,
    falseAlarms: fp + tn ? fp / (fp + tn) : null,
  }
}
function summarize(items) {
  const out = {
    desktop: rates(items, (r) => r.desktop >= 75),
    portable: rates(items, (r) => r.portable >= 75),
  }
  for (const k of ['main', 'small']) {
    out[k] = {
      opinion: rates(items, (r) => r[k] === 'conflict'),
      unknown: items.filter((r) => r[k] === 'unknown').length,
      cliFailOnHigh: rates(items, (r) => r.portable >= 75 || r[k] === 'conflict'),
    }
  }
  return out
}
const by = (k) =>
  Object.fromEntries(
    [...new Set(details.map((d) => d[k]))].map((val) => [
      val,
      summarize(details.filter((d) => d[k] === val)),
    ]),
  )
const report = {
  revision,
  dataset,
  config,
  primary: 'main',
  all: summarize(details),
  byCategory: by('category'),
  byGenerator: by('generator'),
  details,
}
mkdirSync('docs/benchmarks', { recursive: true })
writeFileSync('docs/benchmarks/phantom-review-0.5.1.json', JSON.stringify(report, null, 2) + '\n')
console.log(JSON.stringify(report.all))
