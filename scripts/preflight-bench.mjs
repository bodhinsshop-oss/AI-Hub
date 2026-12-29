/** Reproducible local-only comparison. Uses synthetic requests and no AI Hub workspace. */
import { mkdir, writeFile } from 'node:fs/promises'
import { freshState } from '../desktop/store.mjs'
import { Engine } from '../desktop/engine.mjs'
import { discover, runProvider } from '../desktop/providers.mjs'
import { assessRewrite, rewriteMessages, rewriteSchema } from '../desktop/preflight.mjs'
import { isChatModel } from '../desktop/policy.mjs'

const provider = freshState().providers.find((p) => p.type === 'ollama')
provider.models = (await discover(provider)).filter((m) => m.local && isChatModel(m))
provider.status = 'ready'
const available = provider.models.map((m) => m.id)
const arg = (name) => process.argv.find((s) => s.startsWith('--' + name + '='))?.split('=')[1]
const candidates = (arg('models') || 'qwen3-vl:4b-instruct,llama3.2:3b').split(',')
const answerModel = arg('answer') || candidates[0]
const dir = '.test-artifacts/preflight'
await mkdir(dir, { recursive: true })
const save = (name, rows) => writeFile(dir + '/' + name + '.json', JSON.stringify(rows, null, 2) + '\n')
const cases = [
  'write a short email to alex asking if we can meet friday dont mention pricing',
  'can u make the header smaller but dont change the logo',
  'use 2 bullets one for each city and keep it under 40 words',
  'make me a website for my shop black and white kinda minimal and dont change my logo',
  'explain how a battery works to a kid',
  'change it like the other one',
  'only fix the bug in src/App.jsx dont rename getTotal or edit tests',
  'say "Keep THIS as is" at the end and use no headings',
  'tell me if this is possible dont actually run anything',
  'if its over $30 dont order it just tell me the price',
  'dame 3 ideas para la cena sin queso ni pan',
  'list 3 reasons why leaves change color in fall no intro pls',
]
const options = { task: {}, messages: [{ content: '' }] }
if (!process.argv.includes('--pairs-only')) {
  const rows = []
  for (const model of candidates) {
    if (!available.includes(model)) {
      console.log('Unavailable', model)
      continue
    }
    const group = []
    for (const text of cases) {
      const start = Date.now()
      let row = { model, text }
      try {
        const messages = rewriteMessages({ text, files: [] }, options)
        const r = await runProvider(provider, {
          model,
          messages,
          localOnly: true,
          autoEffort: 'low',
          outputSchema: rewriteSchema,
          signal: AbortSignal.timeout(15000),
          maxTokens: 128,
        })
        const result = assessRewrite(text, r.text)
        row = {
          ...row,
          proposed: result.text,
          outcome: result.reason ? 'review' : result.text === text ? 'unchanged' : 'auto',
          reason: result.reason,
        }
      } catch (e) {
        row.outcome = 'fallback'
        row.error = e.message
      }
      row.ms = Date.now() - start
      group.push(row)
      rows.push(row)
      await save('editors', rows)
      if (group.length >= 2 && group.slice(-2).every((r) => r.outcome === 'fallback')) break
    }
    const warm = group
      .slice(1)
      .map((r) => r.ms)
      .sort((a, b) => a - b)
    console.log(
      model,
      Object.fromEntries(
        ['auto', 'review', 'unchanged', 'fallback'].map((s) => [
          s,
          group.filter((r) => r.outcome === s).length,
        ]),
      ),
      'first',
      group[0].ms,
      'ms, subsequent median',
      warm[Math.floor(warm.length / 2)],
      'ms',
    )
  }
}

if (!process.argv.includes('--editors-only')) {
  if (!available.includes(answerModel)) throw Error('Missing local model: ' + answerModel)
  // Use fresh sessions and the same model for both answers. Human review is
  // simulated by choosing the original whenever the smart review gate fires.
  const pairs = [
    ['gimme only the sum of 13 and 29 just digits', (s) => s === '42'],
    ['convert 2 kg to grams only the number no units pls', (s) => s === '2000'],
    [
      'wat r the capitals of spain and peru lowercase separated by a comma no other words',
      (s) => /^madrid,\s*lima$/.test(s),
    ],
    [
      'can u give me the first 4 positive even numbers separated by spaces no other text',
      (s) => s === '2 4 6 8',
    ],
    [
      'sort pear apple plum alphabetically put one per line no bullets or heading',
      (s) => /^apple\npear\nplum$/i.test(s),
    ],
    [
      'list 3 colors separated by commas dont use blue or green no intro pls',
      (s) => /^[a-z]+,\s*[a-z]+,\s*[a-z]+$/i.test(s) && !/\b(?:blue|green)\b/i.test(s),
    ],
    ['word count for "a quiet walk home" just the number', (s) => s === '4'],
    ['whats 15 percent of 80 reply with one number dont show work', (s) => s === '12'],
    ['pick the cheapest of pen $6 book $4 tape $9 output just the item name lowercase', (s) => s === 'book'],
    [
      'only return the odd numbers from 2 7 4 5 9 8 keep same order use commas',
      (s) => /^7,\s*5,\s*9$/.test(s),
    ],
    ['can u put 12 3 and 7 in descending order one number per line no bullets', (s) => s === '12\n7\n3'],
    [
      'translate "Good morning" into french all lowercase no punctuation no explanation',
      (s) => s === 'bonjour',
    ],
    [
      'from cat turtle sun apple write only the words longer than 3 letters in original order separated by a space',
      (s) => s === 'turtle apple',
    ],
    ['whats the water freezing point in celsius just digits no unit', (s) => s === '0'],
    ['spell planet backwards lowercase reply with just that word', (s) => s === 'tenalp'],
    [
      'make a json object key fruit value orange no markdown no other keys',
      (s) => /^\{\s*"fruit"\s*:\s*"orange"\s*\}$/.test(s),
    ],
  ]
  const rows = []
  for (const [text, check] of pairs) {
    const row = { text }
    for (const preflight of rows.length % 2 ? [true, false] : [false, true]) {
      const state = freshState()
      state.settings.preflight = preflight
      state.settings.maxOutput = 256
      state.providers = [{ ...provider, models: provider.models.filter((m) => m.id === answerModel) }]
      const thread = state.threads[0]
      thread.localOnly = true
      const engine = new Engine(
        { state, save() {}, later() {} },
        {
          key() {},
          publish() {},
          run: (p, options) => runProvider(p, { ...options, temperature: 0 }),
          ask: async (p) => {
            if (p.type !== 'preflight') throw Error('Unexpected prompt')
            return 'original'
          },
        },
      )
      engine.send(thread, { text })
      const job = engine.jobs.get(thread.id)
      const stop = setTimeout(() => engine.stop(thread), 30000)
      await job.done
      clearTimeout(stop)
      const t = thread.turns[0]
      if (t.status !== 'done') throw Error(t.error || t.status)
      const answer = t.replies[0].text.trim()
      row[preflight ? 'on' : 'off'] = { answer, pass: check(answer), editor: t.preflight }
    }
    rows.push(row)
    await save('pairs', rows)
  }
  console.log(
    answerModel,
    'pairs',
    rows.length,
    'original pass',
    rows.filter((r) => r.off.pass).length,
    'PreFlight pass',
    rows.filter((r) => r.on.pass).length,
    'automatic rewrites',
    rows.filter((r) => r.on.editor?.status === 'rewritten').length,
  )
}
