// Run the shipped queue, input adapter, checks and workers on reconstructed
// local threads. No provider, terminal command or live account is involved.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir, freemem } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { extractFile, listPackage } from '@electron/asar'
import { digest } from './phantom-corpus.mjs'

const resources = resolve(process.argv[2] || 'release/Windows/win-unpacked/resources')
const asar = join(resources, 'app.asar')
const version = JSON.parse(extractFile(asar, 'package.json').toString()).version
assert(['0.5.0', '0.5.1'].includes(version))
const baseline = version === '0.5.0'
const report = JSON.parse(await readFile('docs/benchmarks/phantom-0.5.1.json', 'utf8'))
const directory = process.env.PHANTOM_OUT || '.test-artifacts/phantom-v2'
const results = []
const lowMemory = process.argv.includes('--low-memory')
const verifyHighlights = process.argv.includes('--check-highlights')
const expectedHighlights = new Map()
if (verifyHighlights) {
  assert(!baseline && !lowMemory, 'Check highlights on the full 0.5.1 release')
  const audit = JSON.parse(await readFile('docs/benchmarks/phantom-highlights-0.5.1.json', 'utf8'))
  assert.equal(audit.revision, report.freezes.current.revision)
  for (const row of audit.rows) {
    const entries = row.windows === 'same' ? row.direct : row.windows
    expectedHighlights.set(
      row.id,
      entries.map(([start, end, kind]) => [start, end, kind]),
    )
  }
}
const temp = await mkdtemp(join(tmpdir(), 'phantom-replay-windows-'))
const resourceLimits = []
let currentId
let service
try {
  const files = listPackage(asar)
    .map((n) => n.replaceAll('\\', '/').replace(/^\//, ''))
    .filter((n) => /^(desktop|phantom)\/[\w/-]+\.mjs$/.test(n))
  for (const name of files) {
    const buf = extractFile(asar, join(name))
    const source = baseline
      ? execFileSync('git', ['show', '1dba21cfdce09fc610a8b63860cc308cd2d3e515:' + name], {
          encoding: 'utf8',
          windowsHide: true,
        })
      : await readFile(name, 'utf8')
    assert.equal(
      digest(buf.toString('utf8').replace(/\r\n/g, '\n')),
      digest(source.replace(/\r\n/g, '\n')),
      name,
    )
    await mkdir(dirname(join(temp, name)), { recursive: true })
    await writeFile(join(temp, name), buf)
  }
  process.resourcesPath = resources
  const { createPhantom } = await import(pathToFileURL(join(temp, 'desktop/phantom.mjs')).href)
  const { initialSettings } = await import(pathToFileURL(join(temp, 'desktop/policy.mjs')).href)
  const state = { settings: initialSettings(), threads: [], providers: [] }
  assert.equal(state.settings.phantomThreshold, 75)
  let notify = () => {}
  service = createPhantom({
    store: { state, later() {} },
    freeMemory() {
      // Preserve the real safety cutoff. The separate low-memory simulation
      // can only reduce the reported amount, never raise it.
      const free = lowMemory ? 0 : freemem()
      if (free <= 1536 * 1024 * 1024) resourceLimits.push(currentId)
      return free
    },
    getEngine: () => ({ all: () => [] }),
    publish: () => notify(),
    approve() {
      throw Error('Forbidden in an offline replay')
    },
    readSources() {
      throw Error('Forbidden in an offline replay')
    },
  })
  const features = service.features()
  assert(features.semantic && features.grounding && (baseline || features.localization))
  const turnFor = (s, index) => {
    const actions = (s.tools || []).map((t, i) => {
      const terminal = t.name === 'terminal'
      let output = (t.output || '').trimEnd()
      if (terminal) {
        assert.equal(t.ok, t.exitCode === 0)
        output = t.ok
          ? output || 'Command completed.'
          : 'Command ended with exit code ' + t.exitCode + (output ? '\n' + output : '')
      }
      return {
        id: 'a' + i,
        type: t.name,
        status: terminal || t.ok ? 'done' : 'error',
        command: t.command,
        result: output,
      }
    })
    return {
      id: 't' + index,
      status: 'done',
      text: s.prompt || '',
      actions,
      files: (s.evidence || []).map((e) => ({ name: e.title, text: e.text })),
      replies: [{ id: 'r' + index, purpose: 'answer', status: 'done', text: s.text }],
    }
  }
  async function check(thread, turn) {
    const r = turn.replies[0]
    thread.turns.push(turn)
    const result = await new Promise((done, reject) => {
      const limit = setTimeout(() => reject(Error('No completed report on ' + thread.id)), 60000)
      notify = () => {
        if (!r.phantom || r.phantom.checking) return
        clearTimeout(limit)
        done(r.phantom)
      }
      service.queue(thread, turn, r)
    })
    assert(!result.error, thread.id)
    assert.equal(result.level === 'high', result.score >= 75, thread.id)
    return result
  }
  for (const name of ['terminal', 'conversation', 'generated3b', 'generated1b']) {
    const bytes = await readFile('tests/fixtures/phantom-v2/' + name + '.json')
    assert.equal(digest(bytes), report.sampleDigests[name])
    const rows = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''))
    for (const [index, row] of rows.entries()) {
      currentId = row.id
      const thread = { id: 'fixture', turns: [] }
      state.threads = [thread]
      for (const part of row.history || []) await check(thread, turnFor(part, thread.turns.length))
      const result = await check(thread, turnFor(row, thread.turns.length))
      const [id, issue] = report.scores[name][index]
      const expected = report.scores[name][index][baseline ? 6 : 2]
      assert.equal(id, row.id)
      assert.equal(issue, row.issue)
      const missing = ['semantic', 'grounding', 'localization', 'secondary'].filter(
        (k) => result[k] === 'unavailable',
      )
      if (verifyHighlights) {
        assert.equal(resourceLimits.length, 0, 'Replay hit the memory cutoff at ' + resourceLimits[0])
        assert.deepEqual(missing, [], 'Offline checks unavailable on ' + id)
        const spans = result.findings
          .filter((f) => f.weight >= 75)
          .map(({ start, end, kind }) => [start, end, kind])
        assert.deepEqual(spans, expectedHighlights.get(id) || [], id)
        expectedHighlights.delete(id)
      }
      results.push({ id, issue, expected, score: result.score, missing })
    }
    console.log(name, results.length, 'replayed')
  }
  assert.equal(results.length, 540)
  if (verifyHighlights) {
    assert.equal(expectedHighlights.size, 0)
    console.log('All 540 Windows high-warning passage lists match the audit.')
  }
  const count = (issue, high) => results.filter((r) => r.issue === issue && r.score >= 75 === high).length
  const summary = {
    revision: report.freezes[baseline ? 'baseline' : 'current'].revision,
    method:
      'Packaged modules and offline models, Node.js workers, reconstructed AI Hub turns, default settings. Same 540 cases.',
    node: process.version,
    lowMemorySimulation: lowMemory,
    resourceLimited: [...new Set(resourceLimits)],
    tp: count(true, true),
    fn: count(true, false),
    fp: count(false, true),
    tn: count(false, false),
    noScore: results.filter((r) => r.score === null).length,
    unavailable: results.filter((r) => r.missing.length).map((r) => ({ id: r.id, missing: r.missing })),
    differences: results
      .filter((r) => r.expected !== r.score)
      .map(({ id, expected, score }) => ({ id, expected, score })),
  }
  await mkdir(directory, { recursive: true })
  await writeFile(
    join(directory, (baseline ? 'desktop-050' : 'desktop') + (lowMemory ? '-low' : '') + '-replay.json'),
    JSON.stringify(summary, null, 2) + '\n',
  )
  console.log(
    JSON.stringify({
      ...summary,
      unavailable: summary.unavailable.length,
      resourceLimited: summary.resourceLimited.length,
      differences: summary.differences.length,
    }),
  )
} finally {
  service?.cancel()
  await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}
