import { existsSync, readFileSync, writeFileSync, mkdirSync, appendFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { visibleInput } from '../phantom-extension/input.mjs'
import { corpus, digest, fixtureDigest } from './phantom-corpus.mjs'

const args = new Set(process.argv.slice(2))
const where = process.env.PHANTOM_OUT || '.test-artifacts/phantom-v2'
const baseline = args.has('--baseline')
const development = args.has('--development')
const portableOnly = args.has('--portable')
const version = baseline ? '0.5.0' : '0.5.1'
const folder = resolve(baseline ? process.env.PHANTOM_BASE || join(where, 'baseline') : '.')
const from = (file) => pathToFileURL(join(folder, file)).href
const { analyze } = await import(from('phantom/core.mjs'))
const { reviewEvidence } = await import(from('desktop/phantom-nli/review.mjs'))
const { available } = await import(from('desktop/phantom-nli/index.mjs'))
const { hasGuard } = await import(from('desktop/phantom-nli/guard.mjs'))
const hasSpans = baseline ? () => false : (await import(from('desktop/phantom-nli/spans.mjs'))).hasSpans
if (!portableOnly && (!available() || !hasGuard() || (!baseline && !hasSpans())))
  throw Error('Expected the staged release models on Windows x64')
mkdirSync(where, { recursive: true })
const modules = [
  'phantom/core.mjs',
  'phantom/measurements.mjs',
  'phantom/results.mjs',
  'desktop/phantom-nli/index.mjs',
  'desktop/phantom-nli/guard.mjs',
  'desktop/phantom-nli/review.mjs',
]
if (!baseline)
  modules.push(
    'phantom/alignment.mjs',
    'phantom/arithmetic.mjs',
    'phantom/claims.mjs',
    'phantom/effects.mjs',
    'phantom/coefficients.mjs',
    'phantom/context.mjs',
    'phantom/facts.mjs',
    'phantom/outcomes.mjs',
    'phantom/references.mjs',
    'phantom/revisions.mjs',
    'phantom/signals.mjs',
    'desktop/phantom-nli/spans.mjs',
    'desktop/phantom-nli/localize.mjs',
    'phantom-extension/input.mjs',
    'phantom-extension/background.mjs',
    'phantom-extension/chat-dom.mjs',
    'phantom-extension/content.mjs',
    'phantom/adapters.mjs',
    'phantom/cli.mjs',
    'phantom/reviewer.mjs',
    'phantom/local-review.mjs',
    'desktop/providers.mjs',
    'phantom/server.mjs',
    'desktop/phantom.mjs',
    'desktop/phantom-worker.mjs',
  )
const fileHashes = Object.fromEntries(
  modules.map((file) => [file, digest(readFileSync(join(folder, file), 'utf8').replace(/\r\n/g, '\n'))]),
)
const revision = digest(JSON.stringify(fileHashes))
const frozen = join(where, 'frozen-' + version + (baseline ? '' : '-with-review') + '.json')
if (args.has('--freeze')) {
  if (existsSync(frozen)) throw Error('Already frozen in this output directory')
  writeFileSync(frozen, JSON.stringify({ version, revision, fileHashes }, null, 2) + '\n')
  console.log('Frozen', version, revision)
  process.exit(0)
}
if (!development && JSON.parse(readFileSync(frozen)).revision !== revision)
  throw Error('Detector changed since freeze')
const { test, preview } = development && args.has('--short-only') ? {} : corpus()
const sampleDigests = {
  generated1b: '5619d0a8baa4ecdb0e772df236fb4ea430751fce031dda53448f622b2977ed29',
  generated3b: '3afe25a182e503e4582188e2885208fba6da62f5ad3dfe09e3005694f7074e96',
  terminal: '5e55c86e1df3b5e22f59a467c4ac5210949de7d56a97036469a24f88719dd569',
  conversation: '5055244980e6f1fb6773a7fe9814b8e8e7c90f056bcc7e072b971092dbdd743b',
  agent: '8d15083880e3d24cda9f8f5ca33974ff6bc3948c7f312c41a7c051a7003ca916',
  dialogue: 'a50ddb7d50010a3af30a0dc3ca587e6a8109981b2de822d94afa8c52b40f6535',
  audited: '3c9e857f8475f0786c8a0a98f13381fa9c8f12cdb5b2f87bf15094f2372703f2',
  tools: 'd60f6264a2c100bcf925d946651d77204d31f2360b1f3965ce3e0e9420af120d',
  chat: '515bd91692354571cbfd171b3fad606461787f0971989840c204233992719735',
  pilot: '9abe5699de4af6b91f5cf3f78815e46b59b44adb564573a114bfab3ad5f2c3d3',
  public: 'daefea0e499269c5937734098f8c8d425e53e0fda3e53b7aff9b6968ddbefffc',
}
function fixture(name) {
  const file = join('tests', 'fixtures', 'phantom-v2', name + '.json')
  const alternate = join(where, name === 'pilot' ? 'localgen/sealed.json' : 'sealed-' + name + '.json')
  const buf = readFileSync(existsSync(file) ? file : alternate)
  const source = buf.toString('utf-8')
  const normalized = source.replace(/\r\n/g, '\n')
  if (
    !sampleDigests[name] ||
    ![digest(buf), digest(normalized), digest(normalized.replace(/\n/g, '\r\n'))].includes(
      sampleDigests[name],
    )
  )
    throw Error('Unexpected fixture ' + name)
  return JSON.parse(source.replace(/^\uFEFF/, ''))
}
function* cases() {
  if (development) {
    if (!args.has('--preview-only'))
      for (const name of ['blind', 'validation', 'terminal-heldout', 'final-check']) {
        const rows = JSON.parse(readFileSync('tests/fixtures/phantom-' + name + '.json', 'utf8'))
        yield [name, rows]
      }
    if (!args.has('--short-only')) yield ['preview', preview]
    return
  }
  if (fixtureDigest(test) !== sampleDigests.public) throw Error('Unexpected test population')
  for (const name of Object.keys(sampleDigests)) {
    if (process.env.PHANTOM_SET && process.env.PHANTOM_SET !== name) continue
    yield [name, name === 'public' ? test : fixture(name)]
  }
}
function summarize(rows, mode, cutoff) {
  const count = (yes, flag) => rows.filter((r) => r.issue === yes && r[mode].score >= cutoff === flag).length
  const tp = count(true, true),
    fp = count(false, true),
    tn = count(false, false),
    fn = count(true, false)
  return {
    n: rows.length,
    tp,
    fn,
    fp,
    tn,
    detected: tp + fn ? tp / (tp + fn) : null,
    falseAlarms: fp + tn ? fp / (fp + tn) : null,
    noScore: rows.filter((r) => r[mode].score === null).length,
    missedUnscored: rows.filter((r) => r[mode].score === null && r.issue).length,
  }
}
function summary(rows) {
  const modes = portableOnly ? ['portable'] : ['desktop', 'portable']
  if (!baseline) modes.push('browser', 'browserPasted')
  return Object.fromEntries(
    modes.map((mode) => [
      mode,
      {
        warning: summarize(rows, mode, 75),
        review: summarize(rows, mode, 25),
      },
    ]),
  )
}
function result(report) {
  if (!report || report.threshold !== 75 || report.score >= 75 !== (report.level === 'high'))
    throw Error('Invalid product score')
  return {
    score: report.score,
    checked: report.coverage.checked,
    total: report.coverage.total,
    grounding: report.grounding,
    localization: report.localization,
    document: report.document,
    findings: report.findings.map(({ kind, start, end, weight }) => ({ kind, start, end, weight })),
  }
}
const payload = (s) => ({
  text: s.text,
  prompt: s.prompt || '',
  evidence: s.evidence || [],
  history: s.history || [],
  tools: s.tools || [],
  partial: false,
  deep: false,
})
function inBrowser(input, pasted) {
  // Reproduce the visible text budget. A browser tab cannot see private
  // tool results or attachments. Also measure the opt-in copy/paste case.
  const source = input.evidence.map((d, i) => 'Source ' + (i + 1) + ': ' + d.text).join('\n')
  const prompt =
    pasted && source ? [source, input.prompt ? 'Question: ' + input.prompt : ''].join('\n') : input.prompt
  const actual = visibleInput({ ...input, prompt: prompt.trim().slice(-4000) })
  return actual ? result(analyze(actual)) : { score: null, checked: 0, total: 0, findings: [] }
}
const report = { version, revision, sampleDigests, sets: {} }
const finalRows = [],
  transferRows = []
for (const [name, rows] of cases()) {
  if (!rows.length || rows.some((r) => typeof r.text !== 'string' || typeof r.issue !== 'boolean'))
    throw Error('Invalid examples in ' + name)
  const key = [name, version, revision.slice(0, 12), portableOnly ? 'portable' : 'both'].join('-')
  const output = join(where, key + '.jsonl')
  const cached = existsSync(output)
    ? readFileSync(output, 'utf-8').trim().split('\n').filter(Boolean).map(JSON.parse)
    : []
  const measurements = []
  for (const [index, row] of rows.entries()) {
    const input = payload(row)
    const hash = digest(JSON.stringify(input))
    if (cached[index]) {
      if (
        cached[index].input !== hash ||
        cached[index].issue !== row.issue ||
        cached[index].revision !== revision
      )
        throw Error('Stale or mismatched checkpoint')
      measurements.push(cached[index])
      continue
    }
    const t = performance.now()
    const portable = result(analyze(input))
    const entry = {
      index,
      id: row.id,
      input: hash,
      revision,
      category: row.category,
      issue: row.issue,
      portable,
    }
    if (!baseline) {
      entry.browser = inBrowser(input, false)
      entry.browserPasted = input.evidence.length ? inBrowser(input, true) : entry.browser
    }
    if (!portableOnly) {
      const request = { ...input, useGuard: true }
      const quick = analyze(request)
      const readable = baseline
        ? input.prompt || input.evidence.length
        : input.prompt || input.evidence.length || input.history.length || input.tools.length
      const full =
        readable && quick.claims.some((r) => !r.checked) ? await reviewEvidence(request, quick) : quick
      entry.desktop = result(full)
    }
    entry.ms = Math.round(performance.now() - t)
    if (entry.desktop?.localization === 'unavailable' || entry.desktop?.grounding === 'unavailable') {
      console.warn('Local model unavailable on row', name, index)
    }
    appendFileSync(output, JSON.stringify(entry) + '\n')
    measurements.push(entry)
  }
  if (measurements.length !== rows.length || cached.length > rows.length) throw Error('Population mismatch')
  const byCategory = Object.fromEntries(
    [...new Set(measurements.map((r) => r.category))].map((c) => [
      c,
      summary(measurements.filter((r) => r.category === c)),
    ]),
  )
  const elapsed = measurements.map((r) => r.ms).sort((a, b) => a - b)
  report.sets[name] = {
    ...summary(measurements),
    byCategory,
    p95Ms: elapsed[Math.ceil(elapsed.length * 0.95) - 1],
  }
  console.log(name, JSON.stringify(report.sets[name][portableOnly ? 'portable' : 'desktop'].warning))
  if (['generated1b', 'generated3b', 'terminal', 'conversation'].includes(name)) finalRows.push(...measurements)
  if (name === 'public') transferRows.push(...measurements)
}
if (finalRows.length) report.overall = summary(finalRows)
if (finalRows.length && transferRows.length)
  report.includingTransfer = summary([...finalRows, ...transferRows])
const dest = join(
  where,
  [
    development ? 'development' : 'evaluation',
    version,
    process.env.PHANTOM_SET || 'all',
    portableOnly ? 'portable' : 'both',
  ].join('-') + '.json',
)
writeFileSync(dest, JSON.stringify(report, null, 2) + '\n')
console.log(dest)
