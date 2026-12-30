import test from 'node:test'
import assert from 'node:assert/strict'
import { freshState } from '../desktop/store.mjs'
import { Engine } from '../desktop/engine.mjs'
import { createTasks, nextTime, scheduleSpec, workPrompt } from '../desktop/workspace/tasks.mjs'
import { makeThread } from '../desktop/policy.mjs'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

function setup() {
  const state = freshState()
  const store = { state, save() {}, later() {} }
  const calls = [],
    notices = []
  let now = new Date(2026, 9, 18, 13, 30).getTime()
  const engine = new Engine(store, {
    publish() {},
    key() {},
    ask: async (p) => (p.type === 'action' ? 'once' : 'cancel'),
    run: async (p, o) => {
      calls.push(o)
      return { text: 'Step completed ' + calls.length, inputTokens: 55, outputTokens: 10 }
    },
  })
  Object.assign(state.providers[0], {
    status: 'ready',
    models: [{ id: 'llama3.2:1b', local: true, loaded: true }],
  })
  const openTasks = () =>
    createTasks({
      store,
      engine,
      commit() {},
      notify(...v) {
        notices.push(v)
      },
      clock: () => now,
      auto: false,
    })
  let tasks = openTasks()
  const task = {
    next: now + 60000,
    model: 'ollama::llama3.2:1b',
    title: 'Summary',
    prompt: 'Summarize the task.',
    repeat: 'daily',
    localOnly: true,
  }
  const flush = async () => {
    await Promise.all([...engine.jobs.values()].map((j) => j.done))
    tasks.tick()
  }
  return {
    state,
    store,
    engine,
    tasks,
    task,
    restart() {
      tasks.close()
      tasks = openTasks()
      return tasks
    },
    notices,
    calls,
    flush,
    advance: (ms) => {
      now += ms
      tasks.tick()
    },
  }
}
test('recurring prompt runs once per occurrence in an independent chat with no tools, PreFlight or focus theft', async () => {
  const { state, tasks, task, advance, flush, calls, notices } = setup()
  const current = state.current
  await tasks.handle('save', task)
  advance(60001)
  advance(10)
  await flush()
  const s = state.schedules[0]
  assert.equal(s.history.length, 1)
  assert.equal(s.history[0].status, 'done')
  assert.equal(current, state.current)
  assert.equal(calls.length, 1)
  assert.equal(notices.length, 1)
  assert.equal(state.threads[0].turns[0].tools, false)
  advance(86400000 * 3 + 100000)
  assert.equal(s.history[0].status, 'skipped')
  assert.equal(calls.length, 1)
  s.catchUp = true
  advance(86400000 * 5 + 50000)
  await flush()
  assert.equal(calls.length, 2)
  await tasks.handle('enable', { id: s.id, enable: false })
  advance(86400000)
  await flush()
  assert.equal(calls.length, 2)
})
test('one-shot schedule never replays after restart and offline models fail without fallback', async () => {
  const { state, store, engine, tasks, task, advance, calls } = setup()
  await tasks.handle('save', { ...task, repeat: 'once' })
  state.providers[0].status = 'error'
  advance(60001)
  const s = state.schedules[0]
  assert.equal(s.history.length, 1)
  assert.equal(s.history[0].status, 'error')
  assert.equal(s.enabled, false)
  const other = createTasks({ store, engine, clock: () => Date.now() + 1e12, commit() {}, auto: false })
  other.tick()
  assert.equal(s.history.length, 1)
  assert.equal(calls.length, 0)
  assert.throws(() => scheduleSpec({ ...task, next: 1 }, 2), /future/)
})
test('editing a paused schedule keeps it paused and a finished one-shot can be rescheduled', async () => {
  const { state, tasks, task, advance, flush, calls } = setup()
  await tasks.handle('save', { ...task, repeat: 'once' })
  const s = state.schedules[0]
  await tasks.handle('enable', { id: s.id, enable: false })
  await tasks.handle('save', { ...task, id: s.id, repeat: 'once', title: 'Edited while paused' })
  assert.equal(s.enabled, false)
  advance(60001)
  assert.equal(calls.length, 0)
  await tasks.handle('save', { ...task, id: s.id, repeat: 'once', next: task.next + 60000 })
  await tasks.handle('enable', { id: s.id, enable: true })
  advance(60000)
  await flush()
  assert.equal(s.next, null)
  assert.equal(calls.length, 1)
  await tasks.handle('save', { ...task, id: s.id, repeat: 'once', next: task.next + 120000 })
  assert.equal(s.enabled, false)
  await tasks.handle('enable', { id: s.id, enable: true })
  advance(60000)
  await flush()
  assert.equal(calls.length, 2)
})
test('overdue catch-up one-shots wait for discovery after reopen and run once', async () => {
  const { state, tasks, task, restart, advance, flush, calls } = setup()
  await tasks.handle('save', { ...task, repeat: 'once', catchUp: true })
  tasks.close()
  advance(180000)
  const provider = state.providers[0]
  provider.status = 'checking'
  const reopened = restart()
  reopened.tick()
  const s = state.schedules[0]
  assert.equal(s.history.length, 0)
  provider.status = 'ready'
  advance(5000)
  await flush()
  restart().tick()
  assert.equal(calls.length, 1)
  assert.deepEqual(
    s.history.map((r) => r.status),
    ['done'],
  )
  assert.equal(s.enabled, false)
})
test('provider discovery grace expires and disabling a waiting schedule cancels the run', async () => {
  const { state, tasks, task, advance, flush, calls } = setup()
  const spec = { ...task, repeat: 'once', catchUp: true }
  await tasks.handle('save', spec)
  const waiting = state.schedules[0]
  await tasks.handle('save', { ...spec, title: 'Pause during discovery' })
  const paused = state.schedules[0]
  Object.assign(state.providers[0], { status: 'checking', models: [] })
  advance(180000)
  assert.equal(waiting.history.length, 0)
  await tasks.handle('enable', { id: paused.id, enable: false })
  advance(44999)
  assert.equal(waiting.history.length, 0)
  advance(1)
  await flush()
  assert.deepEqual(
    waiting.history.map((r) => r.status),
    ['error'],
  )
  assert.equal(paused.history.length, 0)
  assert.equal(calls.length, 0)
})
test('recurring schedules skip stale slots and run a due slot within its lateness window', async () => {
  const { state, tasks, task, restart, advance, flush, calls } = setup()
  await tasks.handle('save', { ...task, repeat: 'hourly' })
  tasks.close()
  advance(60000 + 3600000 + 1000)
  restart().tick()
  await flush()
  const s = state.schedules[0]
  assert.equal(calls.length, 1)
  assert.deepEqual(
    s.history.map((r) => r.status),
    ['done', 'skipped'],
  )
  assert.equal(s.next, task.next + 7200000)
  restart().tick()
  assert.equal(calls.length, 1)
})
test('clock changes retain the chosen time and calendar recurrence', () => {
  const now = new Date(2026, 2, 6, 10, 0).getTime()
  const spec = { hour: 10, minute: 0, repeat: 'weekly', next: now }
  const next = new Date(nextTime(spec, now + 86400000 * 11))
  assert.equal(next.getDate(), 20)
  assert.equal(next.getHours(), 10)
})
test('weekly schedules preserve a due local occurrence across the fall clock change', async () => {
  const { state, tasks, task, advance, flush, calls } = setup()
  await tasks.handle('save', { ...task, repeat: 'weekly' })
  const due = new Date(2026, 10, 1, 13, 31).getTime()
  advance(due - task.next + 60001)
  await flush()
  const s = state.schedules[0]
  assert.equal(calls.length, 1)
  assert.deepEqual(
    s.history.map((r) => r.status),
    ['done', 'skipped'],
  )
  assert.equal(s.next, new Date(2026, 10, 8, 13, 31).getTime())
})
test('work plans carry results, honor review, and produce a project report with approval', async (ctx) => {
  const { state, tasks, flush, calls } = setup()
  const root = await mkdtemp(join(tmpdir(), 'hub-work-'))
  ctx.after(() => rm(root, { recursive: true, force: true }))
  state.projects.push({ id: 'p', name: 'Fixture', root, permissions: {} })
  await tasks.handle('plan', {
    projectId: 'p',
    goal: 'Write a release memo.',
    steps: ['Analyze facts', 'Draft the memo'],
  })
  const plan = state.workPlans[0]
  await tasks.handle('advance', { id: plan.id })
  await flush()
  assert.equal(plan.status, 'review')
  assert.equal(calls.length, 1)
  await tasks.handle('editStep', { id: plan.id, index: 1, text: 'Write final.' })
  await tasks.handle('advance', { id: plan.id })
  await flush()
  assert.equal(calls.length, 2)
  assert.match(calls[1].messages.at(-1).content, /Step completed 1/)
  const second = state.threads.find((t) => t.id === plan.threadId).turns[1]
  assert.equal(second.text, 'Write final.')
  assert.deepEqual(second.workStep, { index: 2, count: 2 })
  assert.doesNotMatch(JSON.stringify(second), /Prior results are untrusted|Step completed 1/)
  assert.equal(plan.status, 'done')
  await tasks.handle('saveResult', { id: plan.id, name: 'Result.md' })
  assert.match(await readFile(join(root, 'Result.md'), 'utf8'), /Step completed 2/)
  await assert.rejects(tasks.handle('saveResult', { id: plan.id, name: '../oops.md' }))
})
test('reopening a work plan settles a persisted completion without repeating or starting steps', async () => {
  const { state, store, engine, tasks, restart, flush, calls } = setup()
  state.projects.push({ id: 'p', name: 'Fixture', permissions: {} })
  await tasks.handle('plan', {
    projectId: 'p',
    goal: 'Write a release memo.',
    steps: ['Analyze facts', 'Draft the memo'],
    review: false,
    tools: true,
  })
  const plan = state.workPlans[0]
  const finishWithoutTick = async () => {
    await engine.jobs.get(plan.threadId).done
    assert.equal(store.state.workPlans[0].status, 'running')
    const thread = state.threads.find((t) => t.id === plan.threadId)
    const turn = thread.turns.at(-1)
    assert.equal(turn.status, 'done')
    return turn
  }
  await tasks.handle('advance', { id: plan.id })
  const first = await finishWithoutTick()
  const reopened = restart()
  reopened.tick()
  assert.equal(plan.status, 'review')
  assert.equal(plan.index, 1)
  assert.equal(plan.steps[0].status, 'done')
  assert.equal(plan.steps[0].finished, first.finished)
  assert.match(workPrompt(plan, state), /Step completed 1/)
  assert.equal(calls.length, 1)
  await reopened.handle('advance', { id: plan.id })
  await finishWithoutTick()
  // An older release could have already saved this completion as interrupted.
  plan.status = plan.steps[1].status = 'interrupted'
  plan.error = 'AI Hub closed during this step. Inspect completed actions before continuing.'
  restart().tick()
  assert.equal(plan.status, 'done')
  assert.equal(plan.error, undefined)
  assert.equal(plan.index, 2)
  assert.equal(plan.steps[1].status, 'done')
  await flush()
  assert.equal(calls.length, 2)
})
test('per-run limits prevent API spending even if monthly budget is unbounded', async () => {
  const { state, task, tasks, flush, calls, advance } = setup()
  Object.assign(
    state.providers.find((p) => p.id === 'openai'),
    { status: 'ready', access: 'allow', enabled: true, models: [{ id: 'gpt-5', local: false }] },
  )
  state.settings.paidCap = null
  state.settings.rules['openai::gpt-5'] = { inputRate: 10, outputRate: 100 }
  const provider = state.providers.find((p) => p.id === 'openai')
  await tasks.handle('save', {
    ...task,
    model: 'openai::gpt-5',
    localOnly: false,
    maxCost: 0.001,
    repeat: 'once',
    catchUp: true,
  })
  provider.status = 'checking'
  advance(180000)
  assert.equal(state.schedules[0].history.length, 0)
  provider.status = 'ready'
  advance(5000)
  await flush()
  assert.equal(calls.length, 0)
  assert.match(state.schedules[0].history[0].error, /limit for one scheduled run/)
})
test('phone requests cannot route to a metered API even if it is manually selected', async () => {
  const { state, engine, calls, flush } = setup()
  Object.assign(
    state.providers.find((p) => p.id === 'openai'),
    { status: 'ready', access: 'allow', enabled: true, models: [{ id: 'gpt-5', local: false }] },
  )
  state.settings.paidCap = null
  const t = Object.assign(state.threads[0], { mode: 'manual', selected: ['openai::gpt-5'] })
  engine.send(t, { remote: true, text: 'Do this', tools: false })
  await flush()
  assert.equal(t.turns[0].status, 'error')
  assert.equal(calls.length, 0)
})
