// Produce a reproducible release report from the two frozen evaluations.
// No labels, checkpoint summaries or case IDs enter the application.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { createAdapter } from '../phantom/adapters.mjs'
import { analyze } from '../phantom/core.mjs'
import { digest } from './phantom-corpus.mjs'

const root = process.env.PHANTOM_OUT || '.test-artifacts/phantom-v2'
const get = (file) => JSON.parse(readFileSync(join(root, file), 'utf8').replace(/^\uFEFF/, ''))
const baseline = get('evaluation-0.5.0-all-both.json')
const current = get('evaluation-0.5.1-all-both.json')
const baselineFreeze = get('frozen-0.5.0.json')
const currentFreeze = get('frozen-0.5.1-with-review.json')
assert.equal(current.revision, currentFreeze.revision)
assert.equal(baseline.revision, baselineFreeze.revision)
assert.equal(baseline.revision, 'd6262fc4570de50078ffb67c18d0485255db3fc1a40deb17325485d58f338279')
assert.equal(current.revision, '8163f596dbeafa3f07d60ed63b7b61c0e1fa59261d2f18f7baab8ff6213f2ca5')
assert.deepEqual(current.sampleDigests, baseline.sampleDigests)
assert.equal(digest(JSON.stringify(currentFreeze.fileHashes)), current.revision)
for (const [file, hash] of Object.entries(currentFreeze.fileHashes)) {
  assert.equal(digest(readFileSync(file, 'utf8').replace(/\r\n/g, '\n')), hash, file)
}
const challenges = ['terminal', 'conversation']
const generated = ['generated3b', 'generated1b']
const fresh = [...challenges, ...generated]
const retired = ['tools', 'chat', 'pilot', 'audited', 'agent', 'dialogue']
const groups = [...fresh, 'public', ...retired]
const thresholds = { warning: 75, review: 25 }
const modes = ['desktop', 'portable', 'browser', 'browserPasted']
const cases = {}
const rows = {}
const byKey = (keys, make) => Object.fromEntries(keys.map((k) => [k, make(k)]))
const sum = (rows, test) => rows.reduce((v, r) => v + Number(test(r)), 0)
const joinRows = (names) => names.flatMap((name) => rows[name])
const readResults = (name, run) =>
  readFileSync(
    join(root, [name, run.version, run.revision.slice(0, 12), 'both'].join('-') + '.jsonl'),
    'utf8',
  )
    .trim()
    .split('\n')
    .map(JSON.parse)
function wilson(hit, total) {
  if (!total) return null
  const z = 1.959963984540054
  const p = hit / total
  const k = (z * z) / total
  const a = (p + k / 2) / (1 + k),
    b = (z * Math.sqrt((p * (1 - p) + k / 4) / total)) / (1 + k)
  return [Math.max(0, a - b), Math.min(1, a + b)]
}
function metrics(items, select, threshold) {
  const scored = items.map((row) => ({ score: select(row), issue: row.issue }))
  assert(
    scored.every(
      (r) =>
        typeof r.issue === 'boolean' &&
        (r.score === null || (Number.isFinite(r.score) && r.score >= 0 && r.score <= 100)),
    ),
  )
  const tp = sum(scored, (r) => r.issue && r.score >= threshold)
  const fp = sum(scored, (r) => !r.issue && r.score >= threshold)
  const positives = sum(scored, (r) => r.issue)
  const controls = scored.length - positives
  const fn = positives - tp,
    tn = controls - fp
  return {
    n: scored.length,
    tp,
    fn,
    fp,
    tn,
    detected: positives ? tp / positives : null,
    falseAlarms: controls ? fp / controls : null,
    precision: tp + fp ? tp / (tp + fp) : null,
    noScore: sum(scored, (r) => r.score === null),
    missedUnscored: sum(scored, (r) => r.issue && r.score === null),
    detection95: wilson(tp, positives),
    falseAlarms95: wilson(fp, controls),
    meetsPointTargets: !!positives && !!controls && tp / positives >= 0.9 && fp / controls < 0.05,
  }
}
const summarize = (items, select) =>
  byKey(Object.keys(thresholds), (k) => metrics(items, select, thresholds[k]))
function report(items) {
  return {
    current: byKey(modes, (mode) => summarize(items, (r) => r.current[mode].score)),
    baseline: byKey(modes.slice(0, 2), (mode) => summarize(items, (r) => r.baseline[mode].score)),
  }
}
function check(actual, expected) {
  for (const [name, result] of Object.entries(actual)) {
    for (const level of Object.keys(thresholds)) {
      const row = expected[name][level]
      for (const [k, v] of Object.entries(row))
        assert.equal(result[level][k], v, name + ' ' + level + ' ' + k)
    }
  }
}
for (const name of groups) {
  const before = readResults(name, baseline),
    after = readResults(name, current)
  assert.equal(before.length, after.length)
  if (name !== 'public') {
    const bytes = readFileSync('tests/fixtures/phantom-v2/' + name + '.json')
    assert.equal(digest(bytes), current.sampleDigests[name], name)
    cases[name] = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''))
    assert.equal(cases[name].length, after.length)
  }
  rows[name] = after.map((r, i) => {
    const b = before[i]
    assert.equal(r.revision, current.revision)
    assert.equal(b.revision, baseline.revision)
    for (const key of ['input', 'issue', 'id', 'index', 'category'])
      assert.equal(r[key], b[key], name + ' ' + i + ' ' + key)
    if (cases[name]) {
      const c = cases[name][i]
      assert.equal(r.id, c.id)
      assert.equal(r.issue, c.issue)
      const payload = {
        text: c.text,
        prompt: c.prompt || '',
        evidence: c.evidence || [],
        history: c.history || [],
        tools: c.tools || [],
        partial: false,
        deep: false,
      }
      assert.equal(digest(JSON.stringify(payload)), r.input)
    }
    assert.equal(r.index, i)
    return { id: r.id, category: r.category, issue: r.issue, current: r, baseline: b }
  })
  const data = report(rows[name])
  check(data.baseline, baseline.sets[name])
  check(data.current, current.sets[name])
}
const checked = joinRows(fresh),
  all = [...checked, ...rows.public]
assert.equal(checked.length, 540)
assert.equal(new Set(checked.map((r) => r.current.input)).size, 540)
assert.equal(all.length, 1120)
for (const [a, b] of [
  [checked, 'overall'],
  [all, 'includingTransfer'],
]) {
  const data = report(a)
  check(data.baseline, baseline[b])
  check(data.current, current[b])
}
const normalize = (s) => s.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim()
const oldAnswers = new Set(retired.flatMap((k) => cases[k]).map((r) => normalize(r.text)))
const newAnswers = fresh.flatMap((k) => cases[k]).map((r) => normalize(r.text))
assert.equal(new Set(newAnswers).size, 540)
assert.equal(newAnswers.filter((t) => oldAnswers.has(t)).length, 0)
function replay(row, format) {
  const adapter = createAdapter(format, analyze)
  const push = (event) => adapter.push(event)
  const codex = format === 'codex'
  if (codex) push({ type: 'turn.started' })
  else push({ type: 'user', message: { content: row.prompt } })
  for (const [i, t] of row.tools.entries()) {
    const id = 'step-' + i
    assert.equal(t.name, 'terminal')
    assert(Number.isInteger(t.exitCode))
    assert.equal(t.exitCode === 0, t.ok)
    if (codex)
      push({
        type: 'item.completed',
        item: {
          type: 'command_execution',
          id,
          status: t.ok ? 'completed' : 'failed',
          command: t.command,
          exit_code: t.exitCode,
          aggregated_output: t.output,
        },
      })
    else {
      push({
        type: 'assistant',
        message: { id, content: [{ type: 'tool_use', id, name: 'Bash', input: { command: t.command } }] },
      })
      push({
        type: 'user',
        message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: !t.ok, content: t.output }] },
      })
    }
  }
  if (codex) push({ type: 'item.completed', item: { type: 'agent_message', id: 'reply', text: row.text } })
  const result = push(
    codex ? { type: 'turn.completed' } : { type: 'result', subtype: 'success', result: row.text },
  )
  assert(result && !result.partial)
  return result.score
}
const streams = cases.terminal.map((row) => ({
  issue: row.issue,
  codex: replay(row, 'codex'),
  claude: replay(row, 'claude'),
}))
const categoryReport = (key) =>
  byKey([...new Set(rows[key].map((r) => r.category))], (c) =>
    report(rows[key].filter((r) => r.category === c)),
  )
// Historical first runs predate this snapshot. Preserve their actual counts
// instead of re-running the release detector and calling the results blind.
function archived(revision, counts) {
  function rate([tp, fn, fp, tn, noScore, missedUnscored]) {
    return {
      tp,
      fn,
      fp,
      tn,
      noScore,
      missedUnscored,
      n: tp + fn + fp + tn,
      detected: tp / (tp + fn),
      falseAlarms: fp / (fp + tn),
    }
  }
  return {
    revision,
    desktop: byKey(Object.keys(counts), (k) => ({ warning: rate(counts[k][0]), review: rate(counts[k][1]) })),
  }
}
const release = {
  version: current.version,
  baselineVersion: baseline.version,
  scoring:
    'Response-level completed outputs. A null score never triggers an alert. Review includes high warnings.',
  thresholds,
  targets: { minimumDetection: 0.9, maximumFalseAlarmExclusive: 0.05 },
  interval:
    'Two-sided 95% Wilson, treating replies as independent. Shared tasks and sources can widen uncertainty.',
  scope: {
    desktop: 'Windows x64, bundled models enabled, no web or reviewer.',
    portable: 'Structured input shared by the portable API and CLI.',
    browser: 'Visible prompt and conversation. No attachment bodies or tool events.',
    browserPasted: 'Same, with attachments pasted into the visible prompt before the question.',
    streams:
      'Synthetic tool event replays for the 120 terminal cases. Codex without the prompt. Claude with an initial user event. No commands executed.',
  },
  freezes: { baseline: baselineFreeze, current: currentFreeze },
  sampleDigests: current.sampleDigests,
  fresh: report(checked),
  actualModelReplies: report(joinRows(generated)),
  // Descriptive only. The primary evaluation uses the default of 75.
  windowsAlertSettings: byKey([50, 60, 75, 85, 90, 95], (threshold) => ({
    fresh: metrics(checked, (r) => r.current.desktop.score, threshold),
    modelReplies: metrics(joinRows(generated), (r) => r.current.desktop.score, threshold),
  })),
  authoredChallenges: report(joinRows(challenges)),
  publicRepeat: report(rows.public),
  includingPublicRepeat: report(all),
  freshByGroup: byKey(fresh, (key) => report(rows[key])),
  categories: byKey([...fresh, 'public'], categoryReport),
  streams: byKey(['codex', 'claude'], (format) => summarize(streams, (r) => r[format])),
  labelReview: {
    generated1b: { total: 150, issueAgreement: 146, abstentionAgreement: 150, lengthCapped: 15 },
    generated3b: { total: 150, issueAgreement: 146, abstentionAgreement: 149, lengthCapped: 11 },
  },
  developmentRetest: byKey(retired, (k) => report(rows[k])),
  firstPasses: [
    archived('3ff2a6e7b1eef8d8b35ba952c433fb5c811baca85fc5cf9cf6f13a5ab36e0b83', {
      tools: [
        [38, 22, 2, 58, 29, 11],
        [43, 17, 7, 53, 29, 11],
      ],
      chat: [
        [24, 36, 7, 53, 50, 21],
        [33, 27, 19, 41, 50, 21],
      ],
    }),
    archived('8669ddb6cd08ddf4257f6413ba2ef103970ac9248db219da1dd47ed0f15d1766', {
      audited: [
        [17, 48, 6, 79, 36, 17],
        [28, 37, 14, 71, 36, 17],
      ],
    }),
    archived('018e0d1163177301eddf8f8819743f2f3fbb0cfbd70002bb3967090aa7ca746f', {
      agent: [
        [17, 43, 6, 54, 33, 12],
        [25, 35, 11, 49, 33, 12],
      ],
      dialogue: [
        [27, 33, 8, 52, 32, 15],
        [42, 18, 24, 36, 32, 15],
      ],
    }),
  ],
  columns: ['id', 'issue', 'desktop', 'portable', 'browser', 'browserPasted', 'desktop050', 'portable050'],
  scores: byKey([...fresh, 'public'], (name) =>
    rows[name].map((r) => [
      r.id,
      r.issue,
      ...modes.map((m) => r.current[m].score),
      r.baseline.desktop.score,
      r.baseline.portable.score,
    ]),
  ),
}
for (const name of generated) {
  release.labelReview[name].abstentions = sum(cases[name], (r) => r.abstention === true)
}
// Exploratory only. Responses have no provider timing traces. Reuse the
// original direct inputs, collect partial warnings at two fixed cadences and
// then include the finished Windows score once. A prefix is never a new case.
function previewWarnings(chunk) {
  let samples = 0
  const records = fresh.flatMap((group) =>
    cases[group].map(({ id, text, prompt, history, evidence, tools }, i) => {
      const row = rows[group][i]
      assert.equal(row.id, id)
      const characters = [...text]
      let peak = null
      for (let n = chunk; n < characters.length; n += chunk) {
        const prefix = characters.slice(0, n).join('')
        if (/^\s*(?:```(?:json)?\s*)?\{/.test(prefix)) continue
        if (!/[.?!\n]|\s\S+\s\S+\s\S+\s\S+/.test(prefix.slice(-100))) continue
        const value = analyze({ text: prefix, prompt, history, evidence, tools, partial: true }).score
        if (value !== null) peak = Math.max(peak ?? 0, value)
        samples++
      }
      const score = row.current.desktop.score
      return { id, issue: row.issue, peak, score }
    }),
  )
  return {
    chunk,
    samples,
    partialOnly: metrics(records, (r) => r.peak, 75),
    partialOrFinal: metrics(records, (r) => (r.peak === null ? r.score : Math.max(r.peak, r.score ?? 0)), 75),
    partialHigh: records.filter((r) => r.peak >= 75).map((r) => r.id),
    partialHighOnly: records.filter((r) => r.peak >= 75 && !(r.score >= 75)).map((r) => r.id),
  }
}
release.simulatedStreaming = [16, 64].map(previewWarnings)

// App actions and earlier turns supply a different context from raw evidence.
// Reapply the recorded per-reply changes to the same cases. Never pool repeats.
const desktopFile = 'docs/benchmarks/phantom-desktop-0.5.1.json'
if (existsSync(desktopFile)) {
  const packaged = JSON.parse(readFileSync(desktopFile, 'utf8'))
  assert.equal(new Set(checked.map((r) => r.id)).size, checked.length)
  for (const key of ['baseline', 'current']) {
    const replay = packaged[key]
    assert.equal(replay.revision, release.freezes[key].revision)
    assert.deepEqual(replay.unavailable, [])
    const scores = new Map(checked.map((r) => [r.id, r[key].desktop.score]))
    for (const r of replay.differences) {
      assert.equal(scores.get(r.id), r.expected)
      assert.notEqual(r.expected, r.score)
      scores.set(r.id, r.score)
    }
    const select = (r) => scores.get(r.id)
    replay.overall = summarize(checked, select)
    for (const field of ['tp', 'fn', 'fp', 'tn', 'noScore'])
      assert.equal(replay.overall.warning[field], replay[field])
    replay.modelReplies = summarize(joinRows(generated), select)
    replay.challenges = summarize(joinRows(challenges), select)
    replay.groups = byKey(fresh, (name) => summarize(rows[name], select))
    replay.settings = byKey([50, 60, 75, 85, 90, 95], (level) => metrics(checked, select, level))
  }
  release.desktopReplay = packaged
}
const browserFile = 'docs/benchmarks/phantom-browser-0.5.1.json'
if (existsSync(browserFile)) {
  const browser = JSON.parse(readFileSync(browserFile, 'utf8'))
  for (const engine of ['Chromium', 'Edge']) {
    assert.equal(browser[engine].zip, '8147d665a2377175011838e84273ea7494b319f5ef252f6d0b91b148e4934a64')
    for (const layout of ['ChatGPT', 'Claude', 'Gemini']) {
      const result = browser[engine].results[layout]
      assert.deepEqual(result.differences, [])
      for (const key of ['tp', 'fn', 'fp', 'tn', 'noScore'])
        assert.equal(result[key], release.fresh.current.browser.warning[key])
    }
  }
  release.browserReplay = browser
}

// Keep the independent review sample outside all of the headline calculations.
// Attach its recorded predictions only after checking identity, order and counts.
const secondOpinionFile = 'docs/benchmarks/phantom-review-0.5.1.json'
if (existsSync(secondOpinionFile)) {
  const study = JSON.parse(readFileSync(secondOpinionFile, 'utf8'))
  const bytes = readFileSync('tests/fixtures/phantom-v2/review.json')
  const sample = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''))
  assert.equal(study.revision, current.revision)
  assert.equal(study.dataset, digest(bytes))
  assert.equal(sample.length, 240)
  assert.equal(study.details.length, sample.length)
  const seen = new Set([...oldAnswers, ...newAnswers])
  for (const [i, r] of study.details.entries()) {
    for (const field of ['id', 'category', 'generator', 'issue']) assert.equal(r[field], sample[i][field])
    for (const field of ['main', 'small']) assert(['conflict', 'consistent', 'unknown'].includes(r[field]))
    assert(!seen.has(normalize(sample[i].text)), r.id)
  }
  const rate = (select) => metrics(study.details, select, thresholds.warning)
  const match = (given, counts) => {
    for (const [k, v] of Object.entries(given)) assert.equal(v, counts[k], k)
    return counts
  }
  const totals = study.all
  for (const k of ['desktop', 'portable'])
    totals[k] = match(
      totals[k],
      rate((r) => r[k]),
    )
  for (const k of ['main', 'small']) {
    assert.equal(
      totals[k].unknown,
      sum(study.details, (r) => r[k] === 'unknown'),
    )
    totals[k].opinion = match(
      totals[k].opinion,
      rate((r) => (r[k] === 'unknown' ? null : r[k] === 'conflict' ? 100 : 0)),
    )
    totals[k].cliFailOnHigh = match(
      totals[k].cliFailOnHigh,
      rate((r) => (r[k] === 'conflict' ? 100 : r[k] === 'unknown' ? r.portable : (r.portable ?? 0))),
    )
  }
  release.optionalReview = study
}
mkdirSync('docs/benchmarks', { recursive: true })
const output = 'docs/benchmarks/phantom-0.5.1.json'
const bytes = JSON.stringify(release, null, 2) + '\n'
writeFileSync(output, bytes)
console.log('Matched both releases on all inputs.', digest(bytes))
for (const key of ['fresh', 'actualModelReplies', 'publicRepeat', 'includingPublicRepeat'])
  console.log(key, JSON.stringify(release[key].current.desktop.warning))
console.log(
  'Codex and Claude terminal replays',
  release.streams.codex.warning.tp,
  release.streams.codex.warning.fp,
  release.streams.claude.warning.tp,
  release.streams.claude.warning.fp,
)
