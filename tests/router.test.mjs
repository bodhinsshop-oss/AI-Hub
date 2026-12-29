import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  initialSettings,
  usage,
  catalog,
  observations,
  isChatModel,
  canReserve,
  monthKey,
} from '../desktop/policy.mjs'
import { classify, inspectTask, pickMode } from '../desktop/intents.mjs'
import { planRoute, estimateInput } from '../desktop/router.mjs'
import { fitContext } from '../desktop/engine.mjs'
import { freshState, recover } from '../desktop/store.mjs'
import { codexChatArgs } from '../desktop/cli.mjs'
import { semantic } from '../desktop/semantic.mjs'

const boot = () => ({
  models: [],
  settings: initialSettings(),
  totals: usage([]),
  host: { total: 32e9, free: 8e9 },
})
const provider = (id, models, access = 'allow') => ({
  id,
  type: id,
  name: id,
  enabled: true,
  status: 'ready',
  access,
  models: models.map((m) => ({
    local: id === 'ollama' || id === 'lmstudio',
    ...(typeof m === 'string' ? { id: m } : m),
  })),
})
const local = provider('ollama', [
  { id: 'llama3.2:1b', loaded: true },
  { id: 'llama3.2:3b', loaded: true },
  { id: 'qwen3-vl:4b-instruct', loaded: true },
])
const large = provider('codex', ['gpt-6-astra', 'gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6-luna'])
function pick(
  text,
  {
    providers = [local, large],
    settings = initialSettings(),
    ledger = [],
    task,
    profile = {},
    ...options
  } = {},
) {
  const models = catalog(providers, settings, observations(ledger))
  return planRoute({
    ...boot(),
    models,
    settings,
    text,
    task: task || inspectTask({ text, ...profile }),
    totals: usage(ledger),
    messages: [
      { role: 'system', content: 'You are a helpful assistant.' },
      { role: 'user', content: text },
    ],
    ...options,
  })
}
test('Semantic model loads offline, handles inflection and related topics', () => {
  assert.equal(semantic('hello friend').tier, 'light')
  assert.equal(semantic('repair an asynchronous Python function').domain, 'coding')
  assert.equal(semantic('Distill the paragraph into a concise email').domain, 'writing')
  assert.ok(semantic('Under which conditions would these two steps commute?').similarity > 0)
})
test('Cold-start routes vary by difficulty, isolate helpers and prefer the latest comparable revision', () => {
  const id = (text, opts) => pick(text, opts).chosen[0].model.id
  const work = 'Implement a reliable end-to-end data migration with rollback and load tests.'
  assert.equal(id(work), 'gpt-6.3-astra')
  assert.equal(id('Explain how a car engine works.'), 'gpt-6.2-sol')
  assert.equal(id('hello'), 'llama3.2:1b')
  assert.equal(id('What is the status?', { profile: { helper: true }, providers: [large] }), 'gpt-6-luna')
  assert.equal(id('What is the status?', { profile: { helper: true } }).startsWith('gpt-'), false)
  assert.equal(id('Use your strongest model to explain the phases of the moon.'), 'gpt-6.3-astra')
  assert.equal(id(work, { mode: 'manual', selected: ['ollama::llama3.2:1b'] }), 'llama3.2:1b')
  assert.equal(id(work, { localOnly: true }), 'qwen3-vl:4b-instruct')
})
test('Continuations carry earlier complexity, while short edits and unrelated requests can step down', () => {
  const previous = {
    text: 'Implement a concurrent booking service with automatic recovery and a migration plan.',
  }
  assert.equal(inspectTask({ text: 'yes, go ahead', previous }).tier, 'deep')
  assert.equal(inspectTask({ text: 'now implement it', previous }).tier, 'deep')
  assert.equal(inspectTask({ text: 'Keep going', previous }).domain, 'coding')
  assert.equal(inspectTask({ text: 'Make that shorter', previous }).tier, 'light')
  assert.equal(inspectTask({ text: 'What day comes after Tuesday?', previous }).tier, 'light')
  assert.equal(
    inspectTask({ text: 'Hello', changes: ['Design a distributed database with replication and rollback.'] })
      .tier,
    'deep',
  )
})
test('A short attachment and a Tools toggle do not automatically trigger deep work', () => {
  const opts = { text: 'Extract the date', files: [{ name: 'notes.txt', text: 'Delivery 2027-01-12' }] }
  assert.equal(inspectTask(opts).tier, 'light')
  assert.equal(inspectTask({ ...opts, tools: true }).tier, 'light')
  assert.equal(inspectTask({ text: 'Just say hello', tools: true }).tier, 'light')
  assert.equal(
    inspectTask({ text: 'What is the safest way to migrate a database without losing data?' }).tier,
    'deep',
  )
})
test('Mode detection ignores quoted text and normal comparison questions', () => {
  const single = [
    'Compare the size of Earth and the Moon side by side',
    'Do not use two models. Just tell me what this term means.',
    'Please translate this: Ask two agents for independent answers',
    'What does “two independent answers” mean?',
    'Can you explain how a team of chemists might work together?',
    'What is the difference between these two models?',
  ]
  for (const text of single) assert.equal(pickMode('auto', text, initialSettings(), 5), 'auto', text)
  assert.equal(
    pickMode('auto', 'Use two models to give independent answers.', initialSettings(), 5),
    'compare',
  )
  assert.equal(pickMode('auto', 'Get a second opinion and give me one answer.', initialSettings(), 5), 'team')
  assert.equal(pickMode('manual', 'Get a second opinion', initialSettings(), 5), 'manual')
})
test('Auto prefers different families when equally capable, explicit lists keep order', () => {
  const alt = provider('claude-cli', ['opus', 'sonnet'])
  const inputs = { providers: [large, alt], mode: 'compare' }
  const text = 'Design a distributed database that stays available during a network partition.'
  const result = pick(text, inputs)
  assert.equal(new Set(result.chosen.map((c) => c.model.provider)).size, 2)
  const selected = ['codex::gpt-6-astra', 'codex::gpt-6.3-astra']
  assert.deepEqual(
    pick(text, { ...inputs, selected }).chosen.map((c) => c.model.key),
    selected,
  )
})
test('Model selection uses current latency, measured overhead, and task-specific ratings', () => {
  const p = provider('custom', ['alpha', 'beta'])
  const settings = { ...initialSettings(), paidCap: null }
  const text = 'Write a short bio for a travel writer'
  const choice = (ledger) => pick(text, { providers: [p], settings, ledger }).chosen[0].model.id
  assert.equal(choice([]), 'alpha')
  const history = Array.from({ length: 9 }, () => ({
    provider: 'custom',
    model: 'alpha',
    completed: true,
    firstMs: 40000,
    overhead: 9000,
  }))
  assert.equal(choice(history), 'beta')
  assert.equal(
    choice([{ provider: 'custom', model: 'alpha', completed: true, domain: 'writing', rating: -1 }]),
    'beta',
  )
  assert.equal(
    choice([{ provider: 'custom', model: 'alpha', completed: true, domain: 'math', rating: -1 }]),
    'alpha',
  )
})
test('Manual and automatic routes respect disabled providers, subscription token caps and user model exclusions', () => {
  const settings = initialSettings()
  settings.tokenCap = 120000
  settings.rules['ollama::qwen3-vl:4b-instruct'] = { off: true }
  const opts = { settings, providers: [local, large, provider('openai', ['demo'], 'deny')] }
  const t = 'Implement a reliable database backup strategy.'
  const result = pick(t, opts)
  assert.ok(result.chosen.every((x) => x.model.billing === 'local' && !x.model.off))
  assert.throws(() => pick(t, { ...opts, mode: 'manual', selected: ['codex::gpt-6.3-astra'] }), /token cap/)
})
test('An unloaded model larger than 6 GB is eligible, and context length affects the choice', () => {
  const huge = provider('ollama', [{ id: 'math:12b', sizeBytes: 8e9, context: 65000 }])
  const q = 'Analyze this research proposal carefully.'
  assert.equal(pick(q, { providers: [huge] }).chosen[0].model.id, 'math:12b')
  const two = provider('ollama', [
    { id: 'large:14b', context: 1000 },
    { id: 'smaller:8b', context: 20000 },
  ])
  const messages = [{ role: 'user', content: 'foo '.repeat(4500) }]
  assert.equal(pick(q, { providers: [two], messages }).chosen[0].model.id, 'smaller:8b')
})
test('Only older complete turns are removed for a small window and internal metadata never reaches the provider', () => {
  const data = 'Attachment: sample.txt\n' + 'z'.repeat(600)
  const messages = [
    { role: 'system', content: 'System' },
    { role: 'user', content: 'a'.repeat(7600), history: true },
    { role: 'assistant', content: 'b'.repeat(4600), history: true },
    { role: 'user', content: data },
  ]
  const fit = fitContext({ context: 1024, type: 'lmstudio' }, messages, 2048)
  assert.equal(fit.messages.length, 2)
  assert.deepEqual(fit.messages.at(-1), { role: 'user', content: data })
  assert.ok(estimateInput(fit.messages) + fit.allowance <= 1024)
  assert.match(fit.note, /older turn/)
  assert.equal(messages.length, 4)
})
test('A group too costly with the top model can still fit as a pair of less expensive models', () => {
  const providers = [provider('openai', ['gpt-6.3-astra', 'small-a', 'small-b'])]
  const settings = { ...initialSettings(), paidCap: 0.0072, maxOutput: 256 }
  for (const { id } of providers[0].models)
    settings.rules['openai::' + id] = { inputRate: id.includes('astra') ? 11 : 1, outputRate: 1 }
  const result = pick('Work through this nested recurrence.', { providers, settings, mode: 'compare' })
  assert.deepEqual(result.chosen.map((c) => c.model.id).sort(), ['small-a', 'small-b'])
  assert.ok(result.chosen.every((c) => c.allowance === 256))
  assert.ok(result.chosen.reduce((n, c) => n + c.quote.cost, 0) <= settings.paidCap)
})
test('A smaller answer fits the last part of a monthly allowance without increasing it', () => {
  const providers = [provider('custom', ['foo'])]
  const settings = {
    ...initialSettings(),
    paidCap: 0.0012,
    maxOutput: 2048,
    rules: { 'custom::foo': { inputRate: 1, outputRate: 4 } },
  }
  const c = pick('Hello', { providers, settings }).chosen[0]
  assert.ok(c.allowance >= 1 && c.allowance < 2048)
  assert.ok(c.quote.cost <= settings.paidCap)
  assert.throws(
    () =>
      pick('Hello', {
        providers,
        settings,
        ledger: [{ month: monthKey(), tokens: 500, cost: settings.paidCap }],
      }),
    /budget/,
  )
})
test('Budget and privacy invariants hold across deterministic catalogs and changing balances', () => {
  let seed = 4827
  const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296
  const providers = [local, large, provider('openai', ['x', 'y', 'z']), provider('grok', ['grok-4'], 'deny')]
  for (let n = 0; n < 240; n++) {
    const settings = initialSettings(),
      localOnly = random() < 0.45,
      mode = ['auto', 'compare', 'team'][n % 3]
    settings.paidCap = random() * 0.05
    settings.tokenCap = random() < 0.5 ? 3000 + Math.floor(random() * 8000) : 0
    for (const p of providers)
      for (const m of p.models)
        settings.rules[p.id + '::' + m.id] = {
          off: random() < 0.2,
          inputRate: 1 + random() * 6,
          outputRate: 1 + random() * 20,
        }
    const ledger = [
      { month: monthKey(), cost: random() * settings.paidCap, tokens: Math.floor(random() * 1200) },
    ]
    let plan
    try {
      plan = pick(n % 2 ? 'Hey' : 'Implement a migration for a distributed database', {
        settings,
        providers,
        ledger,
        mode,
        localOnly,
      })
    } catch (e) {
      assert.match(e.message, /budget|models|model/i)
      continue
    }
    const used = usage(ledger)
    for (const c of plan.chosen) {
      assert.equal(c.model.off, false)
      assert.notEqual(c.model.access, 'deny')
      if (localOnly) assert.ok(c.model.local)
      assert.equal(canReserve(settings, used, c.quote, c.model), '')
      used.tokens += c.quote.tokens
      used.cost += c.quote.cost
    }
  }
})
test('Inactive controls do not survive a workspace upgrade, and saved grants, memory and rates do', () => {
  const old = freshState()
  Object.assign(old.settings, {
    sliders: { autonomy: 0 },
    autoGB: 6,
    memory: 'example',
    permissions: { browser: 'allow' },
    rules: { 'p::test': { quality: 0, censorship: 0, inputRate: 6, outputRate: 1 } },
  })
  old.threads[0].overrides = { spending: 0 }
  const next = recover(old)
  assert.equal(next.settings.sliders, undefined)
  assert.equal(next.settings.autoGB, undefined)
  assert.equal(next.threads[0].overrides, undefined)
  assert.equal(next.settings.memory, 'example')
  assert.equal(next.settings.permissions.browser, 'allow')
  assert.deepEqual(next.settings.rules['p::test'], { inputRate: 6, outputRate: 1 })
})
test('Reasoning effort is only passed as a supported client option', () => {
  assert.ok(codexChatArgs('fixture', 'high').includes('model_reasoning_effort="high"'))
  assert.ok(!codexChatArgs('fixture', 'unknown').some((s) => s.includes('reasoning_effort')))
  assert.equal(isChatModel({ id: 'vision.mmproj.gguf' }), false)
})
test('Independent task suites stay disjoint from the classifier examples and catch regressions', () => {
  const examples = JSON.parse(readFileSync(new URL('../desktop/intent-examples.json', import.meta.url)))
  const interruptions = JSON.parse(
    readFileSync(new URL('../desktop/interrupt-examples.json', import.meta.url)),
  )
  const training = new Set([...examples, ...interruptions].map((x) => x.text.toLowerCase().trim()))
  for (const name of ['heldout', 'field-cases', 'acceptance']) {
    const items = JSON.parse(readFileSync(new URL('./fixtures/' + name + '.json', import.meta.url)))
    const counts = { tier: 0, intent: 0, mode: 0 }
    for (const { text, tier, mode, intent, previous } of items) {
      assert.equal(training.has(text.toLowerCase()), false, text)
      if (intent) counts.intent += Number(classify(text) === intent)
      else {
        counts.tier += Number(
          inspectTask({ text, previous: previous ? { text: previous } : undefined }).tier === tier,
        )
        counts.mode += Number(
          pickMode('auto', text, initialSettings(), 8) === (mode === 'single' ? 'auto' : mode),
        )
      }
    }
    assert.ok(counts.tier >= 0.94 * items.filter((x) => x.tier).length)
    assert.ok(counts.mode >= 0.96 * items.filter((x) => x.mode).length)
    assert.ok(counts.intent >= 0.9 * items.filter((x) => x.intent).length)
  }
})

test('An interruption can be a question about stopping or a scope change, not a cancellation', () => {
  for (const [text, expected] of [
    ['Keep working', 'continue'],
    ['Do not stop', 'continue'],
    ['Why did you stop?', 'side'],
    ['stop using red', 'steer'],
    ['Can you just stop using red?', 'steer'],
    ['Make the pause button green', 'steer'],
    ['please stop the job now', 'stop'],
    ['Wait a second please', 'pause'],
    ['what have you done so far?', 'side'],
  ])
    assert.equal(classify(text), expected, text)
})
test('Compare honors requested participant count and avoids almost identical revisions', () => {
  const providers = [
    provider('codex', ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-sol', 'gpt-6.2-astra', 'gpt-6-luna']),
  ]
  const pair = pick('Ask two models for independent answers about a travel plan', { providers })
  assert.equal(pair.chosen.length, 2)
  assert.notEqual(pair.chosen[0].model.id.split('-').at(-1), pair.chosen[1].model.id.split('-').at(-1))
  const triple = pick('Ask three AI models to answer independently and show each answer separately', {
    providers,
  })
  assert.equal(triple.chosen.length, 3)
  assert.equal(new Set(triple.chosen.map((c) => c.model.key)).size, 3)
})
test('Long current input stays intact even when a model reports too small a window', () => {
  const content = 'user input '.repeat(6000)
  const fit = fitContext({ type: 'custom', context: 1024 }, [{ role: 'user', content }], 500)
  assert.equal(fit.overflow, true)
  assert.equal(fit.messages.at(-1).content, content)
})
