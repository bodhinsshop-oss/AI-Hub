import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
export const normalized = (s) => s.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim()
const data = process.env.PHANTOM_DATA || '.test-artifacts/phantom'
const jsonl = (name, hash) => {
  const bytes = readFileSync(join(data, name + '.jsonl'))
  if (digest(bytes) !== hash) throw Error('Unexpected RAGTruth snapshot for ' + name)
  return bytes
    .toString('utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
}

// Retire whole source documents from the earlier 320-response preview,
// including every sibling answer that the preview did not sample.
export function corpus() {
  const sources = new Map(
    jsonl('source_info', '0dffc26ea9f3c1c3d7c7e8336b56ef1646e3cec876edffcca3c9c624d12d578b').map((s) => [
      s.source_id,
      s,
    ]),
  )
  const eligible = jsonl(
    'response',
    'e4c2e4ac24fff676d8984cc61c35d791612fadc58015335d97dd632375e18073',
  ).filter((r) => r.quality === 'good' && ['Summary', 'QA'].includes(sources.get(r.source_id).task_type))
  const prior = ['QA', 'Summary'].flatMap((cat) =>
    eligible
      .filter((r) => r.split === 'test' && sources.get(r.source_id).task_type === cat)
      .sort((a, b) => digest('phantom-v1-' + a.id).localeCompare(digest('phantom-v1-' + b.id)))
      .slice(0, 160),
  )
  const retired = new Set(prior.map((r) => r.source_id))
  const known = new Set(
    eligible
      .filter((r) => r.split === 'train' || retired.has(r.source_id))
      .map((r) => normalized(r.response)),
  )
  const docs = new Set()
  const make = (r) => {
    const src = sources.get(r.source_id)
    const text =
      src.task_type === 'QA' ? src.source_info.passages.replace(/passage \d+:\s*/gi, '') : src.source_info
    return {
      id: r.id,
      group: r.source_id,
      category: src.task_type,
      issue: !!r.labels.length,
      text: r.response,
      evidence: [{ text }],
    }
  }
  const train = eligible
    .filter((r) => r.split === 'train')
    .map((r) => ({
      ...make(r),
      spans: r.labels.map(({ start, end }) => [start, end]),
    }))
  for (const row of [...train, ...prior.map(make)]) docs.add(normalized(row.evidence[0].text))
  const held = eligible.filter((r) => r.split === 'test' && !retired.has(r.source_id)).map(make)
  const test = held.filter((r) => !known.has(normalized(r.text)) && !docs.has(normalized(r.evidence[0].text)))
  if (held.length !== 581 || train.length !== 9647) throw Error('Unexpected benchmark population')
  return {
    train,
    test,
    preview: prior.map(make),
    priorIds: prior.map((r) => r.id),
    omitted: held.length - test.length,
  }
}

export const fixtureDigest = (rows) => digest(JSON.stringify(rows))
