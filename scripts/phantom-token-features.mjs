import { closeSync, openSync, writeSync, writeFileSync, mkdirSync } from 'node:fs'
import { corpus, digest } from './phantom-corpus.mjs'
import { alignWords } from '../phantom/alignment.mjs'
import { documentSignals } from '../phantom/signals.mjs'

const root = '.test-artifacts/phantom-v2'
mkdirSync(root, { recursive: true })
const { train, preview } = corpus()
for (const [part, samples] of [
  ['train', train],
  ['preview', preview],
]) {
  const handle = openSync(root + '/words-' + part + '.bin', 'w')
  let width = 0,
    count = 0
  const info = []
  for (const row of samples) {
    const codes = [...row.text]
    const locations = (row.spans || []).map(([s, e]) => [
      codes.slice(0, s).join('').length,
      codes.slice(0, e).join('').length,
    ])
    const words = alignWords(row.evidence[0].text, row.text)
    const features = documentSignals(row.evidence[0].text, row.text)
    const fold = parseInt(digest('source-validation/' + row.group).slice(0, 8), 16) % 5
    const values = []
    for (const token of words) {
      const hit = locations.some(([s, e]) => token.start < e && token.end > s)
      const data = [Number(hit), fold, ...token.data]
      if ((width && data.length !== width) || !data.every(Number.isFinite)) throw Error('Feature mismatch')
      width = data.length
      values.push(...data)
    }
    writeSync(handle, new Uint8Array(new Float32Array(values).buffer))
    info.push({ id: row.id, offset: count, n: words.length, fold, issue: row.issue, features })
    count += words.length
  }
  closeSync(handle)
  writeFileSync(root + '/words-' + part + '.json', JSON.stringify({ width, count, info }))
  console.log(part, count, width)
}
