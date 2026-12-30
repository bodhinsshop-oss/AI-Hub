import { readFileSync, appendFileSync, existsSync, mkdirSync } from 'node:fs'
import { corpus, digest } from './phantom-corpus.mjs'
import { supportScores, hasGuard } from '../desktop/phantom-nli/guard.mjs'

if (!hasGuard()) throw Error('Stage the Windows Guard model first')
const root = '.test-artifacts/phantom-v2'
mkdirSync(root, { recursive: true })
const preview = process.argv.includes('--preview')
const path = root + (preview ? '/guard-preview.jsonl' : '/guard-train.jsonl')
const done = new Set(
  existsSync(path)
    ? readFileSync(path, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((x) => JSON.parse(x).id)
    : [],
)
const train = corpus()[preview ? 'preview' : 'train']
const ordered = train
  .map((row) => ({ row, key: digest('calibration/v2/' + row.id) }))
  .sort((a, b) => a.key.localeCompare(b.key))
const start = Date.now()
let n = 0
for (const { row } of ordered.slice(0, preview ? 320 : Number(process.argv[2] || 3000))) {
  if (done.has(row.id)) continue
  const premise = row.evidence[0].text
  const hypothesis = row.text
  const [score] =
    premise.length <= 7500 && hypothesis.length <= 2400
      ? await supportScores([{ full: true, premise, hypothesis }])
      : [null]
  appendFileSync(path, JSON.stringify({ id: row.id, score }) + '\n')
  n++
  if (n % 100 === 0) console.log(n, 'rows', Math.round((Date.now() - start) / 1000), 's')
}
