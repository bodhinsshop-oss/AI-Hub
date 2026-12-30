import { readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { build } from 'vite'

// The public page needs only twelve counts, never the individual records.
const report = JSON.parse(await readFile('docs/benchmarks/phantom-0.5.1.json', 'utf8'))
const scores = ['terminal', 'conversation', 'generated3b', 'generated1b'].flatMap(
  (group) => report.scores[group],
)
assert.deepEqual(report.columns.slice(0, 3), ['id', 'issue', 'desktop'])
assert.equal(scores.length, 540)
assert.equal(scores.filter(([, issue]) => issue).length, 247)
const changes = new Map(report.desktopReplay.current.differences.map((r) => [r.id, r.score]))
const summary = {}
for (const level of [50, 60, 75, 85, 90, 95]) {
  const high = scores.filter(([id, , raw]) => {
    const score = changes.has(id) ? changes.get(id) : raw
    return score !== null && score >= level
  })
  const tp = high.filter(([, issue]) => issue).length
  summary[level] = [tp, high.length - tp]
  const row = report.desktopReplay.current.settings[level]
  assert.deepEqual(summary[level], [row.tp, row.fp])
}
assert.deepEqual(summary[75], [80, 26])

const result = await build({
  define: { __PHANTOM_ALERT_COUNTS__: JSON.stringify(summary) },
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  build: {
    write: false,
    target: 'es2022',
    modulePreload: false,
    lib: { entry: resolve('scripts/phantom-demo.mjs'), name: 'PhantomDemo', formats: ['iife'] },
  },
})
const chunks = (Array.isArray(result) ? result : [result]).flatMap((r) => r.output)
if (chunks.length !== 1 || chunks[0].type !== 'chunk' || chunks[0].imports.length)
  throw Error('Expected one local bundle')
await writeFile('site/phantom/demo.js', chunks[0].code)
