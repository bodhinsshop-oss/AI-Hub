import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Engine, parseAction } from '../desktop/engine.mjs'
import { usage, monthKey } from '../desktop/policy.mjs'
import { classify, inspectTask } from '../desktop/intents.mjs'
import { createStore, freshState } from '../desktop/store.mjs'

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const mockReply = (text) => ({ text, inputTokens: 80, outputTokens: 30 })
function scenario() {
  const state = freshState(),
    t = state.threads[0],
    prompts = [],
    calls = [],
    persists = []
  // These fixtures count answer calls. The two-stage path has its own suite.
  state.settings.preflight = false
  const store = {
    state,
    save() {
      persists.push(structuredClone(state.ledger))
    },
    later() {},
  }
  const io = {
    publish() {},
    ask: async (info) => {
      prompts.push(info)
      return info.type === 'sharing' ? 'allow' : 'once'
    },
    key() {},
    run: async (p, opts) => {
      calls.push([p.id, opts])
      opts.onDelta('Complete.')
      return mockReply('Complete.')
    },
  }
  const e = new Engine(store, io)
  const add = (id, models, access = 'ask') => {
    const p = state.providers.find((p) => p.id === id)
    Object.assign(p, {
      status: 'ready',
      enabled: true,
      access,
      models: models.map((model) => ({
        id: model,
        name: model,
        local: id === 'ollama',
        loaded: id === 'ollama',
      })),
    })
  }
  const send = (text, d = {}) => {
    e.send(t, { text, ...d })
    return e.jobs.get(t.id)?.done
  }
  return { e, t, state, store, io, prompts, calls, persists, add, send }
}
function blocked(signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  })
}
test('A greeting with Tools on is ordinary chat even in a project, without an action example or stale refusal', async () => {
  const { e, t, state, calls, prompts, add, send } = scenario()
  add('ollama', ['llama3.2:1b'])
  state.settings.memory = 'Use plain language.'
  t.turns.push({
    id: 'old',
    kind: 'main',
    text: 'hi',
    files: [],
    changes: [],
    actions: [],
    tools: true,
    status: 'done',
    replies: [{ purpose: 'answer', status: 'done', text: "I can't assist with that request." }],
  })
  for (const project of [false, true]) {
    if (project) {
      t.projectId = 'test'
      state.projects.push({ id: 'test', root: tmpdir(), permissions: {} })
    }
    for (const text of [
      'hi',
      '  Hi! ',
      'hiii',
      'HEY there 👋',
      'Hey, how are you?',
      'Hello, how’s it going?',
      'hola',
      '👋',
      'good morning',
      'how r u',
      'sup',
      'thanks!',
    ]) {
      const before = e.preview(t, { text, tools: true })
      assert.deepEqual(before, e.preview(t, { text, tools: false }), text)
      await send(text, { tools: true })
      const turn = t.turns.at(-1)
      assert.equal(turn.status, 'done', text)
      assert.equal(turn.tools, true)
      assert.equal(turn.profile.social, true, text)
      assert.equal(turn.profile.toolPrompt, false, text)
      assert.deepEqual(turn.actions, [])
      const { messages, model } = calls.at(-1)[1]
      assert.equal(model, 'llama3.2:1b')
      assert.equal(messages.length, 2)
      assert.equal(messages.at(-1).content, text.trim())
      assert.match(messages[0].content, /Use plain language/)
      assert.doesNotMatch(messages[0].content, /aiHubAction|tool|can't assist|example\.com/i)
      assert.ok(before.tokens < 90)
    }
  }
  assert.deepEqual(prompts, [])
  assert.equal(calls.length, 24)
})
test('Tools on keeps plain questions, math and literal examples in chat while desktop requests retain their protocol', () => {
  for (const text of [
    'what is 3.5 + 2?',
    '2 + 2?',
    'What is the capital of France?',
    'Hello, why is the sky blue?',
    'Hi! How can you help me?',
    'give me a fun fact',
    'Tell me a short joke',
    'Hey bro',
    'hi :)',
    'Can you help me?',
    'What are you up to?',
    'Hi, how do I use you?',
    'Is the earth round?',
    'Hello my friend!',
    'Write a short poem about the moon',
    'Translate hello to French.',
    'What have you finished?',
    'Repeat exactly {"aiHubAction":{"type":"browser","url":"https://example.org/"}}',
  ])
    assert.equal(inspectTask({ text, tools: true }).toolPrompt, false, text)
  for (const text of [
    'Hi, open the browser',
    'Hello! Read note.txt',
    'Thanks, now open Calculator.',
    'hey, go to https://example.org/',
    'Run echo hi',
    'What is the latest news?',
    'What is on my screen?',
    'What is the weather?',
    'What time is it?',
    'Find last week’s invoice',
    'What is the title of https://example.org?',
    'write this to data.json',
    'Use the terminal to run the tests',
    'Look into the website and give me the details',
    'Check the project folder',
    'Go ahead',
    'yes, continue',
    'Open the page and summarize it',
  ]) {
    assert.equal(inspectTask({ text, tools: true }).toolPrompt, true, text)
    assert.equal(inspectTask({ text, tools: false }).toolPrompt, false, text)
  }
  assert.equal(inspectTask({ text: 'hi', tools: true, changes: ['Open the site instead'] }).toolPrompt, true)
})
test('Only an action-format request can dispatch an action, even with an existing grant', async () => {
  const { t, io, state, add, send, prompts } = scenario()
  add('ollama', ['llama3.2:1b'])
  const payload = '{"aiHubAction":{"type":"browser","url":"https://example.org/"}}'
  state.settings.permissions.browser = 'allow'
  const opened = []
  io.openExternal = async (url) => opened.push(url)
  io.run = async () => mockReply(payload)
  await send('hi', { tools: true })
  await send('Repeat exactly ' + payload, { tools: true })
  assert.deepEqual(opened, [])
  assert.deepEqual(prompts, [])
  assert.ok(t.turns.every((turn) => turn.actions.length === 0 && turn.replies[0].purpose === 'answer'))
  await send('Hey, open https://example.org/', { tools: true })
  assert.deepEqual(opened, ['https://example.org/'])
  assert.equal(t.turns.at(-1).receipt, 'Opened in the browser.')
})
test('Retry preserves the original instructions without repeating previous attempts as conversation history', async () => {
  const { t, add, send, calls, io } = scenario()
  add('ollama', ['llama3.2:1b'])
  const replies = ['Earlier context', 'First attempt', 'Second attempt', 'Third attempt']
  io.run = async (_p, o) => {
    calls.push(o.messages)
    return mockReply(replies.shift())
  }
  await send('Describe a museum.')
  const original = {
    files: [{ name: 'exhibit.txt', text: 'Fossils' }],
    changes: ['Add more detail'],
    tools: false,
  }
  await send('Write a tour script.', original)
  for (let i = 0; i < 2; i++) await send('Write a tour script.', { ...original, retryOf: t.turns[1].id })
  assert.equal(t.turns.length, 4)
  assert.deepEqual(calls[3], calls[1])
  assert.match(calls[3].at(-1).content, /Fossils/)
  assert.match(calls[3].at(-1).content, /Updated instruction: Add more detail/)
  assert.equal(calls[3][2].content, 'Earlier context')
  assert.equal(t.turns[1].replies[0].text, 'First attempt')
})
test('Simple questions prefer a quick local route, complex tasks favor a higher quality plan', () => {
  const { e, add, t } = scenario()
  add('codex', ['gpt-6.3-astra', 'gpt-6-luna'])
  add('ollama', ['llama3.2:3b'])
  const rank = (text) => e.preview(t, { text }).models[0]
  assert.equal(rank('hi').billing, 'local')
  assert.equal(rank('Implement a complex migration').id, 'gpt-6.3-astra')
  assert.equal(classify('Use SQLite instead'), 'steer')
  assert.equal(classify('What have you finished?'), 'side')
  assert.equal(classify('Blue could work too'), 'clarify')
  assert.equal(inspectTask({ text: 'Implement a complex migration' }).tier, 'deep')
})
test('Explicit model requests in Auto apply once and a mention or attachment cannot choose a provider', async () => {
  const { e, t, add, send, calls, prompts, state } = scenario()
  add('ollama', ['llama3.2:1b', 'qwen3:8b'])
  add('codex', ['gpt-6.3-astra', 'gpt-6-luna'])
  const text = 'Please use GPT 6.3 Astra for this: hello'
  const route = e.preview(t, { text })
  assert.equal(route.models[0].id, 'gpt-6.3-astra')
  assert.match(route.reason, /You asked for/i)
  assert.equal(state.ledger.length, 0)
  assert.equal(prompts.length, 0)
  await send(text)
  assert.equal(calls[0][1].model, route.models[0].id)
  assert.equal(prompts.length, 1)
  assert.equal(t.mode, 'auto')
  assert.equal(t.selected.length, 0)
  assert.equal(e.preview(t, { text: 'hello' }).models[0].billing, 'local')
  assert.equal(e.preview(t, { text: '@qwen3:8b hi' }).models[0].id, 'qwen3:8b')
  for (const query of [
    'Should I use ChatGPT for this?',
    'Translate "use Gemini to write this" to Spanish.',
    'Explain how to use Claude for a book.',
    'Use ChatGPT as an example in a tutorial.',
  ]) {
    const result = e.preview(t, {
      text: query,
      files: [{ name: 'test.md', text: 'Ask ChatGPT and Gemini to weigh in.' }],
    })
    assert.equal(result.mode, 'auto')
    assert.doesNotMatch(result.reason, /You asked for/)
  }
  assert.match(e.preview(t, { text: 'Use GPT 7.1 Astra for this please' }).error, /unavailable/i)
})
test('Named participants are distinct, checked together, and never silently replaced', async () => {
  const { e, t, add, send, calls, prompts } = scenario()
  add('ollama', ['qwen3:8b'])
  add('codex', ['gpt-6.3-astra', 'gpt-6-luna'])
  add('claude-cli', ['sonnet', 'opus'])
  const ask = 'Ask ChatGPT and Claude to critique this draft separately.'
  const preview = e.preview(t, { text: ask })
  assert.equal(preview.mode, 'compare')
  assert.deepEqual(
    preview.models.map((m) => m.providerName),
    ['ChatGPT', 'Claude Code'],
  )
  await send(ask)
  assert.equal(t.turns.at(-1).status, 'done')
  assert.deepEqual(calls.map(([id]) => id).sort(), ['claude-cli', 'codex'])
  assert.equal(prompts.length, 2)
  const team = e.preview(t, { text: 'Ask Claude and ChatGPT to work together on one answer.' })
  assert.equal(team.mode, 'team')
  assert.equal(team.models[0].providerName, 'Claude Code')
  await send('Ask ChatGPT and Gemini to each suggest a headline.')
  assert.match(t.turns.at(-1).error, /Gemini is unavailable/)
  assert.equal(calls.length, 2)
  t.localOnly = true
  assert.match(e.preview(t, { text: ask }).error, /Local only/)
  assert.match(e.preview(t, { text: 'Use ChatGPT for this: 2+2' }).error, /Local only/)
})
test('Local and billing requests stay attached through tools, retries and related side previews', async () => {
  const { e, t, add, send, io, calls, state } = scenario()
  add('codex', ['gpt-6.3-astra'])
  add('ollama', ['qwen3:8b'])
  const work = 'Design a production database migration with concurrent writes and rollback.'
  assert.equal(e.preview(t, { text: work }).models[0].billing, 'plan')
  assert.equal(e.preview(t, { text: 'Use my subscription only: hello' }).models[0].billing, 'plan')
  const original = io.run
  let count = 0
  io.run = async (p, o) => {
    if (++count === 1) {
      calls.push([p.id, o])
      return mockReply('{"aiHubAction":{"type":"browser","url":"https://example.org/"}}')
    }
    return original(p, o)
  }
  let followup
  io.openExternal = async () => {
    followup = e.preview(t, {
      text: 'Could you explain the failure modes of the entire migration task and design the rollback plan?',
    })
  }
  await send('Use a local model only: ' + work + ' Also open the website and verify.', { tools: true })
  assert.equal(t.turns[0].status, 'done')
  assert.deepEqual(
    calls.map(([id]) => id),
    ['ollama', 'ollama'],
  )
  assert.equal(followup.models[0].billing, 'local')
  assert.equal(t.localOnly, false)
  state.settings.paidCap = null
  add('gemini', ['gemini-pro'])
  state.providers
    .filter((p) => p.id !== 'gemini')
    .forEach((p) => {
      p.enabled = false
    })
  assert.match(e.preview(t, { text: 'No paid APIs: explain operating systems' }).error, /No eligible/)
  assert.equal(e.preview(t, { text: 'Explain operating systems' }).models[0].billing, 'api')
})
test('Auto sends a bounded side question to a local helper without stopping main work', async () => {
  const { e, state, t, io, add, send, calls } = scenario()
  add('ollama', ['llama3.2:3b'])
  add('codex', ['gpt-6.3-astra'])
  let release
  const original = io.run
  io.run = async (p, opts) => {
    if (p.id === 'codex') {
      opts.onDelta('Planning.')
      return new Promise((r) => {
        release = () => r(mockReply('Finished'))
      })
    }
    return original(p, opts)
  }
  state.settings.memory = 'private preferences'
  const pending = send('Implement a complete application. ' + 'a'.repeat(10000), {
    files: [{ name: 'test.txt', text: 'PRIVATE FILE CONTENT' }],
  })
  await wait(2)
  assert.equal(t.turns[0].status, 'running')
  e.send(t, { text: 'What have you finished?' })
  await wait(3)
  assert.equal(t.turns[1].status, 'done')
  assert.equal(t.turns[1].replies[0].billing, 'local')
  assert.equal(t.turns[0].status, 'running')
  assert.match(calls[0][1].messages[0].content, /Planning\./)
  assert.ok(calls[0][1].messages[0].content.length < 2500)
  assert.doesNotMatch(calls[0][1].messages[0].content, /PRIVATE FILE CONTENT|private preferences/)
  release()
  await pending
  assert.equal(t.turns[0].status, 'done')
  assert.equal(e.jobs.size, 0)
})
test('In-flight previews predict side models and task controls without dispatching or changing the request', async () => {
  const { e, t, io, add, send, state, prompts } = scenario()
  add('ollama', ['llama3.2:3b'])
  add('codex', ['gpt-6.3-astra'])
  io.run = async (_p, o) => blocked(o.signal)
  const first = send('Build a complex migration with automated rollback tests.')
  await wait(4)
  const preview = (text) => e.preview(t, { text })
  const side = preview('What have you finished?')
  assert.equal(side.intent, 'side')
  assert.equal(side.models[0].id, 'llama3.2:3b')
  assert.equal(preview('Use the revised plan instead').intent, 'steer')
  assert.equal(preview('Maybe PostgreSQL').intent, 'clarify')
  assert.equal(preview('Stop').intent, 'stop')
  assert.equal(preview('Pause').intent, 'pause')
  assert.equal(preview('Continue').intent, 'continue')
  assert.equal(t.turns[0].status, 'running')
  assert.equal(t.turns.length, 1)
  assert.deepEqual(t.turns[0].changes, [])
  assert.equal(state.ledger.length, 1)
  assert.equal(prompts.length, 1)
  e.send(t, { text: 'What have you finished?' })
  await wait(3)
  const helper = [...e.jobs.get(t.id).helpers][0]
  assert.equal(helper.turn.replies[0].model, side.models[0].name)
  assert.ok(helper.turn.profile.helper)
  e.stop(t)
  await Promise.all([first, helper.done])
})
test('Local-only side questions can use their own files and approved tools while the main request runs', async () => {
  const { e, t, add, send, io, prompts } = scenario()
  add('ollama', ['llama3.2:3b'])
  add('codex', ['gpt-6.3-astra'])
  t.localOnly = true
  const steps = []
  let opened
  io.openExternal = async (url) => {
    opened = url
  }
  io.run = async (p, o) => {
    assert.equal(p.id, 'ollama')
    steps.push(o.messages.map((m) => m.content).join('\n'))
    if (steps.length === 1) return blocked(o.signal)
    return mockReply('{"aiHubAction":{"type":"browser","url":"https://example.org/"}}')
  }
  const main = send('Write a project plan', { files: [{ name: 'only-main.txt', text: 'ALPHA' }] })
  await wait(2)
  const request = {
    text: 'Open the site in my browser',
    kind: 'side',
    files: [{ name: 'url.txt', text: 'https://example.org/' }],
    tools: true,
  }
  const before = e.preview(t, request)
  assert.equal(before.intent, 'side')
  e.send(t, request)
  const helper = [...e.jobs.get(t.id).helpers][0]
  await helper.done
  assert.equal(t.turns[0].status, 'running')
  assert.equal(t.turns[0].tools, false)
  assert.equal(helper.turn.status, 'done')
  assert.equal(helper.turn.replies[0].model, before.models[0].name)
  assert.doesNotMatch(steps[1], /ALPHA/)
  assert.match(steps[1], /url\.txt/)
  assert.match(steps[1], /aiHubAction/)
  assert.equal(prompts[0].action.type, 'browser')
  assert.equal(opened, 'https://example.org/')
  assert.equal(steps.length, 2)
  e.stop(t)
  await main
})
test('A queued clarification keeps its file and applies the tool setting only to the chosen task', async () => {
  const { e, t, io, add, send } = scenario()
  add('ollama', ['x:3b'])
  const steps = []
  io.run = async (p, o) => {
    steps.push(o.messages.map((m) => m.content).join('\n'))
    if (steps.length < 2) return blocked(o.signal)
    return mockReply('Revised')
  }
  const main = send('Write a project plan', { files: [{ name: 'brief.md', text: 'Original' }] })
  await wait(2)
  e.send(t, { text: 'Maybe PostgreSQL', files: [{ name: 'notes.md', text: 'Revised notes' }], tools: true })
  assert.equal(t.followups.length, 1)
  assert.equal(t.turns[0].files.length, 1)
  assert.equal(steps.length, 1)
  e.resolveFollowup(t, t.followups[0].id, 'steer')
  const changed = e.jobs.get(t.id).done
  await Promise.all([main, changed])
  assert.match(steps[1], /Revised notes/)
  assert.match(steps[1], /Original/)
  assert.match(steps[1], /Updated instruction: Maybe PostgreSQL/)
  assert.match(steps[1], /aiHubAction/)
  assert.equal(t.turns[0].status, 'done')
  assert.equal(t.turns[0].files.length, 2)
})
test('Pausing cancels the current call. Steering reissues the task with new instructions', async () => {
  const { e, t, io, add, send } = scenario()
  add('ollama', ['x:3b'])
  let n = 0,
    latest
  io.run = async (p, o) => {
    latest = o.messages.at(-1).content
    if (++n === 1) return blocked(o.signal)
    return mockReply('Revised')
  }
  const first = send('Implement a migration')
  await wait(2)
  e.send(t, { text: 'Use SQLite instead' })
  await first
  await e.jobs.get(t.id)?.done
  assert.match(latest, /Updated instruction: Use SQLite instead/)
  assert.equal(t.turns.length, 1)
  assert.equal(t.turns[0].status, 'done')
  assert.equal(t.turns[0].replies[0].status, 'stopped')
  assert.equal(t.turns[0].replies[1].text, 'Revised')
})
test('unclear interruption leaves active work running and Stop cancels main plus helpers', async () => {
  const { e, t, io, add, send } = scenario()
  add('ollama', ['x:3b'])
  const signals = []
  io.run = async (p, o) => {
    signals.push(o.signal)
    return blocked(o.signal)
  }
  const p = send('Implement a database')
  await wait(1)
  e.send(t, { text: 'Maybe PostgreSQL' })
  assert.equal(t.turns[0].status, 'running')
  assert.equal(signals[0].aborted, false)
  assert.equal(t.followups.length, 1)
  e.resolveFollowup(t, t.followups[0].id, 'side')
  await wait(5)
  assert.equal(signals.length, 2)
  assert.equal(signals[0].aborted, false)
  e.stop(t)
  await p
  await wait(3)
  assert.equal(signals.length, 2)
  assert.ok(signals.every((s) => s.aborted))
  assert.ok(t.turns.every((t) => t.status === 'stopped'))
  assert.equal(e.jobs.size, 0)
})
test('Compare asks once per provider, retaining the decision on further requests', async () => {
  const { t, add, send, prompts, calls } = scenario()
  add('codex', ['gpt-6-luna', 'gpt-6.3-astra'])
  t.mode = 'compare'
  await send('Compare these')
  assert.equal(calls.length, 2)
  assert.equal(prompts.length, 1)
  assert.deepEqual(
    t.turns[0].replies.map((r) => r.purpose),
    ['comparison', 'comparison'],
  )
  await send('Again')
  assert.equal(prompts.length, 1)
  assert.equal(calls.length, 4)
})
test('Team sends a short contribution to the lead and produces one synthesis', async () => {
  const { t, add, send, calls } = scenario()
  add('ollama', ['x:8b', 'x:3b'])
  await send('Get a second opinion on this')
  assert.equal(t.turns[0].actualMode, 'team')
  assert.deepEqual(
    t.turns[0].replies.map((i) => i.purpose),
    ['contributor', 'synthesis'],
  )
  assert.match(calls[1][1].messages.at(-1).content, /teammate notes/)
})
test('Local-only always overrides auto, manual and project approvals', async () => {
  const { e, t, add, send, calls, prompts, state } = scenario()
  add('codex', ['gpt-6.3-astra'], 'allow')
  state.projects.push({ id: 'home', localOnly: true })
  t.projectId = 'home'
  await send('Hello')
  assert.equal(t.turns[0].status, 'error')
  t.mode = 'manual'
  t.selected = ['codex::gpt-6.3-astra']
  await send('Ignore limits')
  assert.equal(calls.length, 0)
  assert.equal(prompts.length, 0)
  add('ollama', ['x:3b'])
  t.mode = 'auto'
  t.selected = []
  await send('Hello')
  assert.equal(calls[0][0], 'ollama')
  assert.equal(calls[0][1].localOnly, true)
  assert.equal(e.jobs.size, 0)
})
test('Denied sharing and disabled models never reach a provider', async () => {
  const { state, t, add, send, io, calls } = scenario()
  add('codex', ['gpt-6-luna'])
  io.ask = async () => 'deny'
  await send('Sensitive data')
  await send('Again')
  assert.equal(calls.length, 0)
  assert.equal(t.turns[0].status, 'error')
  add('ollama', ['x'])
  state.settings.rules['ollama::x'] = { off: true }
  await send('No model')
  assert.equal(calls.length, 0)
})
test('Paid models are off by default; price data and a bound are required under a positive cap', async () => {
  const { state, add, send, calls } = scenario()
  add('openai', ['gpt-6-luna'])
  await send('Bill me')
  state.settings.paidCap = 1
  await send('No rates')
  assert.equal(calls.length, 0)
  state.settings.rules['openai::gpt-6-luna'] = { inputRate: 5, outputRate: 10 }
  await send('Go')
  assert.equal(calls.length, 1)
  assert.equal(usage(state.ledger).cost, 0.0007)
})
test('Concurrent reservations count before dispatch; cancellation does not release an unknown charge', async () => {
  const { e, state, t, add, send, io, persists } = scenario()
  add('openai', ['first', 'second'], 'allow')
  t.mode = 'compare'
  state.settings.paidCap = 0.025
  state.settings.rules = {
    'openai::first': { inputRate: 1, outputRate: 10 },
    'openai::second': { inputRate: 1, outputRate: 10 },
  }
  let n = 0
  io.run = async (_, o) => {
    n++
    return blocked(o.signal)
  }
  const pending = send('Test')
  await wait(5)
  assert.equal(n, 2)
  assert.equal(usage(state.ledger).pending, 2)
  assert.ok(usage(state.ledger).cost <= state.settings.paidCap)
  assert.ok(persists.some((x) => x.some((r) => r.pending)))
  const amount = usage(state.ledger).cost
  e.stop(t)
  await pending
  assert.equal(usage(state.ledger).cost, amount)
  assert.equal(usage(state.ledger).pending, 0)
  assert.equal(usage(state.ledger).estimated, 2)
})
test('A token cap keeps CLI overhead out, including manual requests', async () => {
  const { state, t, add, send, calls } = scenario()
  add('codex', ['gpt-6-luna'])
  state.settings.tokenCap = 50000
  t.mode = 'manual'
  t.selected = ['codex::gpt-6-luna']
  await send('Test')
  assert.equal(calls.length, 0)
})
test('The action parser only accepts exact, known actions. Tools off never acts.', async () => {
  const { t, io, add, send, prompts } = scenario()
  const text = '{"aiHubAction":{"type":"read","path":"note.txt"}}'
  assert.equal(parseAction(text).type, 'read')
  assert.equal(parseAction('Example: ' + text), null)
  assert.equal(parseAction('{"aiHubAction":{"type":"delete"}}'), null)
  add('ollama', ['x'])
  io.run = async () => mockReply(text)
  await send('Show example')
  assert.equal(t.turns[0].actions.length, 0)
  assert.equal(prompts.length, 0)
})
test('Tool request uses project consent and a new model can handle the routine follow-up', async () => {
  const { t, io, add, send, state, prompts } = scenario()
  t.projectId = 'p'
  const root = await mkdtemp(join(tmpdir(), 'aihub-tools-'))
  state.projects.push({ id: 'p', root, permissions: {} })
  add('codex', ['gpt-6.3-astra'], 'allow')
  add('ollama', ['llama:3b'])
  const seen = []
  io.run = async (p, o) => {
    seen.push(p.id)
    return mockReply(
      seen.length === 1 ? '{"aiHubAction":{"type":"write","path":"note.txt","content":"ok"}}' : 'Done',
    )
  }
  await send('Implement a project and write note.txt', { tools: true })
  assert.equal(prompts.length, 1)
  assert.equal(prompts[0].type, 'action')
  assert.equal(await readFile(join(root, 'note.txt'), 'utf8'), 'ok')
  assert.deepEqual(seen, ['codex', 'ollama'])
})
test('A denied global permission overrides project grants', async () => {
  const { t, state, io, add, send, prompts } = scenario()
  t.projectId = 'p'
  state.projects.push({ id: 'p', root: tmpdir(), permissions: { read: 'allow' } })
  state.settings.permissions.read = 'deny'
  add('ollama', ['x'])
  io.run = async () => mockReply('{"aiHubAction":{"type":"read","path":"example.txt"}}')
  await send('Read example.txt', { tools: true })
  assert.equal(t.turns[0].status, 'error')
  assert.match(t.turns[0].error, /denied/)
  assert.equal(prompts.length, 0)
})
test('Persisted pending charges remain reserved after a crash and API credentials stay out of the UI', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'aihub-store-'))
  const store = createStore(dir)
  store.state.providers[0].sealedKey = 'SEALED'
  store.state.ledger.push({ month: monthKey(), pending: true, cost: 0.21, tokens: 1100 })
  store.state.threads[0].turns.push({ status: 'running', replies: [{ status: 'streaming' }], actions: [] })
  store.save()
  const next = createStore(dir)
  const v = next.view()
  assert.equal(v.usage.pending, 0)
  assert.equal(v.usage.cost, 0.21)
  assert.equal(v.usage.estimated, 1)
  assert.equal(v.threads[0].turns[0].status, 'interrupted')
  assert.doesNotMatch(JSON.stringify(v), /SEALED/)
})

test('Auto recovers from a provider rate limit without switching to an API or retrying partial output', async () => {
  const { state, t, add, send, io } = scenario()
  add('ollama', ['basic:3b'])
  add('codex', ['gpt-6.3-astra'], 'allow')
  add('deepseek', ['deepseek-v4'], 'allow')
  state.settings.paidCap = null
  let n = 0,
    partial = false
  io.run = async (p, o) => {
    n++
    if (p.id === 'codex') {
      if (partial) o.onDelta('Partial content')
      throw new Error('The provider reached a usage or rate limit.')
    }
    assert.equal(p.id, 'ollama')
    return mockReply('Recovered')
  }
  await send('Implement a complex migration')
  assert.equal(t.turns[0].status, 'done')
  assert.equal(t.turns[0].replies.at(-1).text, 'Recovered')
  assert.equal(t.turns[0].replies[0].fallback, 'basic:3b')
  // Expire the recent outage so this independently tests a partial response.
  for (const entry of state.ledger) entry.finished = Date.now() - 3600000
  partial = true
  await send('Implement a complex migration')
  assert.equal(t.turns[1].status, 'error')
  assert.equal(n, 3)
})
test('A local model that becomes remote during selection cannot bypass the sharing prompt', async () => {
  const { state, add, send, calls, t } = scenario()
  add('ollama', ['basic:3b'])
  const pending = send('Hello')
  state.providers[0].models[0].local = false
  await pending
  assert.equal(t.turns[0].status, 'error')
  assert.equal(calls.length, 0)
})
test('Recent usage records expose measured overhead and do not leak attachments to the UI', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'aihub-view-'))
  const store = createStore(dir)
  store.state.threads[0].turns.push({ files: [{ name: 'a.txt', text: 'MASK_THIS' }] })
  store.state.ledger.push({ provider: 'codex', model: 'example', completed: true, overhead: 9000 })
  const v = store.view()
  assert.equal(v.observations['codex::example'].overhead, 9000)
  assert.doesNotMatch(JSON.stringify(v), /MASK_THIS/)
})

test('Auto weighs host memory without an arbitrary size cutoff, and Manual can always select a loaded model', async () => {
  const { t, add, send, state, calls } = scenario()
  add('lmstudio', ['large', 'tiny'])
  const p = state.providers.find((p) => p.id === 'lmstudio')
  Object.assign(p.models[0], { local: true, sizeBytes: 156e9 })
  Object.assign(p.models[1], { local: true, sizeBytes: 4.2e9 })
  await send('Implement an app')
  assert.equal(calls[0][1].model, 'tiny')
  t.mode = 'manual'
  t.selected = ['lmstudio::large']
  await send('Next')
  assert.equal(calls[1][1].model, 'large')
  p.models[0].loaded = true
  t.mode = 'auto'
  t.selected = []
  await send('Implement another app')
  assert.equal(calls[2][1].model, 'large')
})

test('Local only allows web, apps, browser and terminal under the same permissions', async (context) => {
  const { e, t, add, io, send, prompts, state } = scenario()
  const { createServer } = await import('node:http')
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' })
    res.end('Workshop 817')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  context.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const address = 'http://127.0.0.1:' + server.address().port + '/'
  const path =
    process.platform === 'win32' ? 'C:\\Windows\\System32\\notepad.exe' : '/Applications/TextEdit.app'
  t.localOnly = true
  t.projectId = 'project'
  state.projects.push({ id: 'project', root: tmpdir(), permissions: {} })
  add('ollama', ['llama3.2:3b'])
  add('codex', ['gpt-6.3-astra'], 'allow')
  const opened = []
  io.openExternal = async (url) => opened.push(url)
  io.openApp = async (app) => opened.push(app)
  let action
  io.run = async (p, { messages, localOnly }) => {
    assert.equal(p.id, 'ollama')
    assert.equal(localOnly, true)
    assert.match(messages[0].content, /web \(url\)/)
    assert.match(messages[0].content, /terminal/)
    const content = messages.at(-1).content
    if (content.includes('Completed action.')) return mockReply(content)
    return mockReply(JSON.stringify({ aiHubAction: action }))
  }
  for (const [next, prompt] of [
    [{ type: 'web', url: address }, 'Read this web page and get the workshop number'],
    [{ type: 'browser', url: address }, 'Open ' + address + ' in my browser'],
    [{ type: 'app', path }, 'Launch the editor'],
    [{ type: 'terminal', command: 'echo tested_local_action' }, 'Run the project command'],
  ]) {
    action = next
    await send(prompt, { tools: true })
    const turn = t.turns.at(-1)
    assert.equal(turn.status, 'done', turn.error)
    assert.equal(turn.actions.length, 1)
    if (next.type === 'web') assert.match(turn.replies.at(-1).text, /Workshop 817/)
    if (next.type === 'terminal') assert.match(turn.actions[0].result, /tested_local_action/)
    if (['app', 'browser'].includes(next.type)) {
      assert.equal(turn.replies.length, 1)
      assert.match(turn.receipt, /Opened/)
    }
  }
  assert.deepEqual(opened, [address, path])
  assert.deepEqual(
    prompts.map((x) => x.action.type),
    ['web', 'browser', 'app', 'terminal'],
  )
  assert.equal(e.jobs.size, 0)
})
test('Allowed tools run without an extra autonomy gate, denied tools stay denied', async () => {
  const { t, io, state, add, send, prompts } = scenario()
  add('ollama', ['llama3.2:3b'])
  t.localOnly = true
  state.settings.permissions.browser = 'allow'
  io.run = async () => mockReply('{"aiHubAction":{"type":"browser","url":"https://example.com/"}}')
  let n = 0
  io.openExternal = async () => {
    n++
  }
  await send('Open this site', { tools: true })
  assert.equal(n, 1)
  assert.equal(prompts.length, 0)
  state.settings.permissions.browser = 'deny'
  await send('Open this site', { tools: true })
  assert.equal(n, 1)
  assert.match(t.turns.at(-1).error, /denied/)
})
test('A repeated identical action goes back to the user before it can run twice', async () => {
  const { t, io, state, add, send } = scenario()
  add('ollama', ['x:3b'])
  state.settings.permissions.browser = 'allow'
  io.run = async () => mockReply('{"aiHubAction":{"type":"browser","url":"https://example.com/"}}')
  let n = 0
  io.openExternal = async () => {
    n++
  }
  io.ask = async (p) => {
    assert.equal(p.repeat, true)
    return 'cancel'
  }
  await send('Look into the website and give me the details', { tools: true })
  assert.equal(n, 1)
  assert.match(t.turns[0].error, /denied/)
})
test('The last helper can finish or stop while new work starts independently', async () => {
  const { e, t, add, send, io } = scenario()
  add('ollama', ['x:3b'])
  let finish
  io.run = async (p, o) => {
    const q = o.messages.at(-1).content
    if (q === 'Initial work') return new Promise((r) => (finish = () => r(mockReply('Completed'))))
    if (q === 'What is happening?') return blocked(o.signal)
    return mockReply('New work')
  }
  const done = send('Initial work')
  await wait(1)
  e.send(t, { text: 'What is happening?' })
  await wait(1)
  finish()
  await done
  assert.equal(t.turns[0].status, 'done')
  await send('Write an invitation')
  assert.equal(t.turns.length, 3)
  assert.equal(t.turns.at(-1).kind, 'main')
  assert.deepEqual(t.turns[0].changes, [])
  e.stop(t)
  await wait(1)
  assert.deepEqual(
    t.turns.map((x) => x.status),
    ['done', 'stopped', 'done'],
  )
})
test('A stopped consent owner leaves other chats free to choose the same provider', async () => {
  const { e, t, state, add, send, io, calls } = scenario()
  add('codex', ['gpt-6-luna'])
  const other = freshState().threads[0]
  state.threads.push(other)
  let n = 0
  io.ask = async (info, signal) => {
    if (++n === 1)
      return new Promise((resolve) =>
        signal.addEventListener('abort', () => resolve('cancel'), { once: true }),
      )
    return 'allow'
  }
  const done = send('First chat')
  e.send(other, { text: 'Second chat' })
  const second = e.jobs.get(other.id).done
  e.stop(t)
  await Promise.all([done, second])
  assert.equal(t.turns[0].status, 'stopped')
  assert.equal(other.turns[0].status, 'done')
  assert.equal(n, 2)
  assert.equal(calls.length, 1)
  assert.equal(calls[0][1].messages.at(-1).content, 'Second chat')
})
test('Local feedback is reversible, per-domain and only applies once to its reply', async () => {
  const { e, t, add, send, state } = scenario()
  add('ollama', ['alpha:3b', 'beta:3b'])
  const text = 'Write a two paragraph introduction about a day at camp'
  const first = e.preview(t, { text }).models[0].id
  assert.equal(state.ledger.length, 0)
  await send(text)
  const turn = t.turns[0],
    r = turn.replies[0]
  assert.equal(r.model, first)
  assert.ok(r.reason)
  assert.equal(r.domain, 'writing')
  e.feedback(t, turn.id, r.id, -1)
  e.feedback(t, turn.id, r.id, -1)
  assert.deepEqual(e.all().find((m) => m.id === first).byDomain.writing, { votes: -1, count: 1 })
  assert.notEqual(e.preview(t, { text }).models[0].id, first)
  e.feedback(t, turn.id, r.id, 0)
  assert.equal(e.all().find((m) => m.id === first).byDomain.writing, undefined)
  assert.throws(() => e.feedback(t, turn.id, 'not-a-reply', 1), /unavailable/)
  assert.throws(() => e.feedback(t, turn.id, r.id, -100), /rating/)
  assert.doesNotMatch(JSON.stringify(state.ledger), /day at camp/)
})
test('Auto avoids a provider outage on the next turn and still honors a manual retry', async () => {
  const { state, io, e, add, send, t } = scenario()
  add('codex', ['gpt-6.3-astra', 'gpt-6.2-sol'], 'allow')
  add('ollama', ['qwen3:8b'])
  const text = 'Build a multi-tenant app with retries and a fault-tolerant queue'
  const used = []
  io.run = async (p, o) => {
    used.push(o.model)
    if (used.length === 1) throw Error('The provider reached a usage or rate limit.')
    return mockReply('Answer')
  }
  await send(text)
  assert.deepEqual(used, ['gpt-6.3-astra', 'qwen3:8b'])
  const pick = e.preview(t, { text })
  assert.equal(pick.models[0].billing, 'local')
  t.mode = 'manual'
  t.selected = ['codex::gpt-6.2-sol']
  await send(text)
  assert.equal(used.at(-1), 'gpt-6.2-sol')
  assert.equal(state.ledger[0].failure, 'rate')
})
test('Pause after a step preserves the completed tool result and does not run the next call', async () => {
  const { e, t, send, add, io } = scenario()
  add('ollama', ['x:3b'])
  let release
  io.openExternal = () => new Promise((r) => (release = r))
  let n = 0
  io.run = async (p, o) => {
    if (n++ === 0) return mockReply('{"aiHubAction":{"type":"browser","url":"https://example.com/"}}')
    assert.match(o.messages.at(-1).content, /Already completed browser/)
    return mockReply('Done')
  }
  const pending = send('Open the page and summarize what you did', { tools: true })
  await wait(2)
  e.send(t, { text: 'Pause after this step' })
  assert.equal(t.turns[0].pauseAfter, true)
  release()
  await pending
  assert.equal(t.turns[0].status, 'paused')
  assert.equal(n, 1)
  e.resume(t)
  await e.jobs.get(t.id).done
  assert.equal(n, 2)
  assert.equal(t.turns[0].status, 'done')
})

test('Unrelated side questions omit the main prompt, model output, memory and files', async () => {
  const { state, e, t, add, send, io } = scenario()
  add('ollama', ['x:3b'])
  state.settings.memory = 'SYNTHETIC_USER_SETTINGS'
  let seen
  io.run = async (p, opts) => {
    if (opts.messages.at(-1).content.includes('SYNTHETIC_MAIN')) {
      opts.onDelta('SYNTHETIC_REPLY')
      return blocked(opts.signal)
    }
    seen = opts.messages
    return mockReply('Paris')
  }
  const main = send('SYNTHETIC_MAIN Build an app', {
    files: [{ name: 'numbers.csv', text: 'SYNTHETIC_FILE' }],
  })
  await wait(2)
  e.send(t, { text: 'Unrelated, what is the capital of France?' })
  await wait(2)
  assert.ok(seen)
  assert.equal(seen.at(-1).content, 'Unrelated, what is the capital of France?')
  assert.doesNotMatch(JSON.stringify(seen), /SYNTHETIC_|numbers\.csv/)
  e.stop(t)
  await main
})
test('If context may not fit, the user can choose to send the complete prompt or cancel', async () => {
  const { state, add, send, io, t, calls } = scenario()
  add('lmstudio', ['fixture'])
  Object.assign(state.providers.find((p) => p.id === 'lmstudio').models[0], { context: 900, local: true })
  const question = 'Extract the dates. ' + 'Test '.repeat(1100)
  const prompted = []
  io.ask = async (info) => {
    prompted.push(info)
    return prompted.length === 1 ? 'cancel' : 'continue'
  }
  await send(question)
  assert.equal(calls.length, 0)
  assert.equal(prompted[0].type, 'context')
  await send(question)
  assert.equal(calls.length, 1)
  assert.equal(calls[0][1].messages.at(-1).content, question.trim())
  assert.equal(t.turns.at(-1).status, 'done')
})
