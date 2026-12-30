// Check the frozen fixtures, response scores and two independent passage ratings.
// Optional argument: folder containing the direct Windows evaluation checkpoints.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { digest } from './phantom-corpus.mjs'

const load = (path) => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
const original = load('docs/benchmarks/phantom-0.5.1.json')
const audit = load('docs/benchmarks/phantom-highlights-0.5.1.json')
const groups = ['generated1b', 'generated3b', 'conversation', 'terminal']
const edits = new Map(original.desktopReplay.current.differences.map((r) => [r.id, r.score]))
const annotations = new Map(audit.rows.map((r) => [r.id, r]))
const unique = new Map()
const cases = []
assert.equal(annotations.size, audit.rows.length)
assert.equal(audit.version, original.version)
assert.equal(audit.revision, original.freezes.current.revision)
assert.equal(audit.warningThreshold, 75)
assert.deepEqual(audit.columns, ['start', 'end', 'kind', 'ratingA', 'ratingB'])

for (const group of groups) {
  const file = 'tests/fixtures/phantom-v2/' + group + '.json'
  assert.equal(digest(readFileSync(file)), original.sampleDigests[group])
  const rows = load(file)
  const name = [group, audit.version, audit.revision.slice(0, 12), 'both.jsonl'].join('-')
  const replay = process.argv[2]
    ? readFileSync(join(process.argv[2], name), 'utf8').trim().split('\n').map(JSON.parse)
    : null
  if (replay) assert.equal(replay.length, rows.length)
  for (const [i, row] of rows.entries()) {
    const [id, issue, score] = original.scores[group][i]
    assert.deepEqual([id, issue], [row.id, row.issue])
    const record = annotations.get(id)
    if (record) {
      assert.equal(record.group, group)
      assert.equal(record.issue, issue)
      annotations.delete(id)
    }
    const direct = record?.direct ?? []
    const windows = record?.windows === 'same' ? direct : (record?.windows ?? [])
    assert.equal(direct.length > 0, score >= 75, id)
    assert.equal(windows.length > 0, (edits.has(id) ? edits.get(id) : score) >= 75, id)
    if (replay) {
      const run = replay[i]
      assert.equal(run.id, id)
      assert.equal(run.revision, audit.revision)
      assert.equal(run.desktop.score, score, id)
      const flagged = run.desktop.findings.filter((f) => f.weight >= 75)
      assert.deepEqual(
        direct.map((s) => s.slice(0, 3)),
        flagged.map((f) => [f.start, f.end, f.kind]),
        id,
      )
    }
    for (const [start, end, kind, a, b] of [...direct, ...windows]) {
      assert(
        Number.isInteger(start) &&
          Number.isInteger(end) &&
          start >= 0 &&
          start < end &&
          end <= row.text.length,
      )
      assert(row.text.slice(start, end).trim() && kind)
      assert([a, b].every((vote) => [1, 0, -1].includes(vote)))
      const key = [id, start, end].join(':')
      if (unique.has(key)) assert.deepEqual(unique.get(key), [a, b])
      unique.set(key, [a, b])
    }
    cases.push({ id, group, issue, direct, windows })
  }
}

assert.equal(cases.length, 540)
assert.equal(cases.filter((r) => r.issue).length, 247)
assert.equal(annotations.size, 0)
assert.equal(unique.size, audit.uniqueHighlights)
assert.equal([...unique.values()].filter(([a, b]) => a === b).length, audit.uniqueAgreement)

for (const path of ['direct', 'windows']) {
  const alerts = cases.filter((r) => r[path].length)
  const incorrect = alerts.filter((r) => r.issue)
  const all = alerts.flatMap((r) => r[path])
  const yes = (h) => h[3] === 1 && h[4] === 1
  const joint = incorrect.filter((r) => r[path].some(yes))
  const from = (rows, group) => rows.filter((r) => r.group === group).length
  const stats = {
    repliesWarned: alerts.length,
    incorrectWarned: incorrect.length,
    cleanWarned: alerts.length - incorrect.length,
    highlights: all.length,
    agree: all.filter((h) => h[3] === h[4]).length,
    bothMarkError: all.filter(yes).length,
    jointOnIncorrect: incorrect.flatMap((r) => r[path]).filter(yes).length,
    repliesJoint: joint.length,
    eitherOnIncorrect: incorrect.filter((r) => r[path].some((h) => h[3] === 1 || h[4] === 1)).length,
    withoutJoint: incorrect
      .filter((r) => !r[path].some(yes))
      .map((r) => r.id)
      .sort(),
    byGroup: Object.fromEntries(
      groups.map((group) => [
        group,
        {
          incorrectWarned: from(incorrect, group),
          joint: from(joint, group),
          totalIncorrect: from(
            cases.filter((r) => r.issue),
            group,
          ),
        },
      ]),
    ),
  }
  assert.deepEqual(stats, audit[path])
  console.log(
    path,
    'warnings',
    stats.repliesWarned,
    'passages',
    stats.highlights,
    'located errors',
    stats.repliesJoint,
  )
}
console.log(
  'All ratings, offsets, scores and counts checked.',
  process.argv[2] ? 'Direct replay matched.' : '',
)
