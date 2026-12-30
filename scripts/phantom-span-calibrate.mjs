import { appendFileSync, existsSync, readFileSync, mkdirSync } from 'node:fs'
import { corpus, digest } from './phantom-corpus.mjs'
import { spanScores, hasSpans } from '../desktop/phantom-nli/spans.mjs'
if (!hasSpans()) throw Error('Stage the offline span model first')
const root = '.test-artifacts/phantom-v2'
mkdirSync(root, { recursive: true })
const preview = process.argv.includes('--preview')
const path = root + (preview ? '/span-preview.jsonl' : '/span-train.jsonl')
const seen = new Set(
  existsSync(path)
    ? readFileSync(path, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((v) => JSON.parse(v).id)
    : [],
)
const ordered = corpus()
  [preview ? 'preview' : 'train'].map((row) => ({ row, key: digest('calibration/v2/' + row.id) }))
  .sort((a, b) => a.key.localeCompare(b.key))
for (const { row } of ordered.slice(0, preview ? 320 : Number(process.argv[2] || 1500))) {
  if (seen.has(row.id)) continue
  const start = performance.now()
  const result = await spanScores(row.evidence[0].text, row.text)
  const scores =
    result?.filter((t) => /[\p{L}\d]/u.test(row.text.slice(t.start, t.end))).map((t) => t.score) ?? null
  appendFileSync(
    path,
    JSON.stringify({ id: row.id, ms: Math.round(performance.now() - start), scores }) + '\n',
  )
}
