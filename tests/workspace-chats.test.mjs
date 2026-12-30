import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createStore, freshState } from '../desktop/store.mjs'
import { Engine } from '../desktop/engine.mjs'
import { query } from '../desktop/providers.mjs'
import { makeThread, promptBound } from '../desktop/policy.mjs'
import {
  branchThread,
  chosenTurns,
  renderTranscript,
  searchChats,
  selectVersion,
  versionGroups,
} from '../desktop/workspace/chats.mjs'
import { transcriptPdf } from '../desktop/workspace/export.mjs'

function turn(id, extra = {}) {
  return {
    id,
    created: Date.now(),
    text: 'A task',
    kind: 'main',
    status: 'done',
    changes: [],
    files: [],
    actions: [],
    replies: [
      { id: id + '-r', purpose: 'answer', text: 'Result ' + id, status: 'done', key: 'p::m', model: 'Model' },
    ],
    ...extra,
  }
}
test('branching preserves original edits, reply selection, settings and independent IDs', () => {
  const thread = makeThread('work')
  thread.localOnly = true
  thread.turns = [turn('a'), turn('b', { retryOf: 'a' }), turn('c', { text: 'Continue' })]
  assert.deepEqual(
    chosenTurns(thread).map((t) => t.id),
    ['b', 'c'],
  )
  selectVersion(thread, 'a')
  assert.deepEqual(
    chosenTurns(thread).map((t) => t.id),
    ['a', 'c'],
  )
  const branch = branchThread(thread, 'b')
  assert.equal(branch.localOnly, true)
  assert.equal(branch.projectId, 'work')
  assert.equal(versionGroups(branch).length, 1)
  assert.equal(chosenTurns(branch)[0].replies[0].text, 'Result b')
  assert.notEqual(branch.turns[0].id, 'a')
  branch.turns[0].text = 'changed'
  assert.equal(thread.turns[0].text, 'A task')
  assert.equal(branchThread(thread, 'b', true).turns.length, 0)
  assert.equal(branchThread(thread, 'c', true).turns.length, 2)
  const withAction = turn('d', { retryOf: 'c', text: 'Continue', actions: [{ status: 'done' }] })
  thread.turns.push(withAction)
  assert.equal(versionGroups(thread).length, 3)
})

test('temporary threads leave no prompts or files on disk and do not receive manual memory', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ai-hub-session-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const store = createStore(dir)
  const regular = store.state.current
  const temp = Object.assign(makeThread(), { temporary: true })
  store.state.current = temp.id
  store.state.threads.unshift(temp)
  store.state.settings.memory = 'Private preference'
  store.state.settings.preflight = false
  Object.assign(store.state.providers[0], { status: 'ready', models: [{ id: 'llama3.2:1b', local: true }] })
  let system
  const engine = new Engine(store, {
    publish() {},
    key() {},
    run: async (p, opts) => {
      system = opts.messages[0].content
      return { text: 'SENSITIVE ANSWER' }
    },
  })
  engine.send(temp, { text: 'SENSITIVE QUESTION', files: [{ name: 'SENSITIVE FILE', text: 'SENSITIVE' }] })
  await engine.jobs.get(temp.id).done
  assert.equal(temp.turns[0].status, 'done')
  assert.doesNotMatch(system, /Private preference/)
  assert.doesNotMatch(await readFile(join(dir, 'workspace.json'), 'utf8'), /SENSITIVE/)
  assert.equal(createStore(dir).state.current, regular)
})

test('search uses filters on the same turn and respects archive and temporary boundaries', () => {
  const t = makeThread('p')
  t.turns = [turn('first', { files: [{ name: 'my-table.csv' }] }), turn('second', { text: 'apples' })]
  const base = { project: 'p', attachment: '.csv', model: 'p::m' }
  assert.equal(searchChats([t], { ...base, query: 'apples' }).length, 0)
  assert.equal(searchChats([t], { ...base, query: 'result' }).at(0).turn, 'first')
  assert.equal(searchChats([t], { since: '2099-01-01' }).length, 0)
  t.archived = true
  assert.equal(searchChats([t]).length, 0)
  assert.equal(searchChats([t], { scope: 'archive' }).length, 1)
  t.temporary = true
  assert.equal(searchChats([t], { scope: 'all' }).length, 0)
})

test('exports escape HTML, include selected visible messages and exclude internal data', async () => {
  const t = makeThread()
  t.turns = [
    turn('x', {
      text: 'Hello <script>alert(1)</script>',
      files: [{ name: 'SECRET', text: 'SECRET' }],
      actions: [{ result: 'SECRET' }],
    }),
  ]
  t.turns[0].replies.push({ purpose: 'contributor', text: 'SECRET' })
  for (const format of ['md', 'json', 'html']) {
    const s = renderTranscript(t, format)
    assert.doesNotMatch(s, /SECRET/)
    assert.match(s, /Result x/)
    if (format === 'html') assert.doesNotMatch(s, /<script>/)
  }
  const pdf = await transcriptPdf(t)
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-')
})
test('vision routing passes image bytes only to capable models and reserves extra input', async () => {
  const state = freshState()
  const t = state.threads[0]
  const images = [{ mime: 'image/png', data: 'YWJj' }]
  const files = [{ name: 'a.png', text: '', images }]
  Object.assign(state.providers[0], {
    status: 'ready',
    models: [
      { id: 'llama3.2:1b', local: true },
      { id: 'llava:7b', local: true },
    ],
  })
  const calls = []
  const engine = new Engine(
    { state, save() {}, later() {} },
    {
      publish() {},
      key() {},
      run: async (p, opts) => {
        calls.push(opts)
        return { text: 'Visible.' }
      },
    },
  )
  engine.send(t, { text: 'Describe this image.', files })
  await engine.jobs.get(t.id).done
  assert.equal(calls.length, 1)
  assert.equal(calls[0].model, 'llava:7b')
  const msg = calls[0].messages
  assert.ok(promptBound(msg) > 8192)
  for (const type of ['ollama', 'lmstudio', 'openai', 'gemini', 'anthropic', 'custom']) {
    const body = query(type, 'vision', msg, 500)[1]
    assert.match(JSON.stringify(body), /YWJj/)
    assert.doesNotMatch(JSON.stringify(body), /"mime":/)
  }
  state.providers[0].models.pop()
  assert.match(engine.preview(t, { text: 'Explain.', files }).error, /vision model/)
})
