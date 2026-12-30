import test from 'node:test'
import assert from 'node:assert/strict'
import { freshState } from '../desktop/store.mjs'
import { makeThread } from '../desktop/policy.mjs'
import { Engine } from '../desktop/engine.mjs'
import {
  extractFacts,
  recall,
  captureFacts,
  createPersonal,
  parseSkill,
  profilePrompt,
} from '../desktop/workspace/personal.mjs'

function fixture() {
  const state = freshState()
  const t = state.threads[0]
  const store = { state, save() {}, later() {} }
  const engine = new Engine(store, { publish() {}, key() {} })
  const apply = createPersonal({
    store,
    engine,
    commit() {},
    media: {
      readItems: async (ids) =>
        ids.map((id) => ({ id, name: id + '.txt', text: 'Sapphire launch is Wednesday.' })),
    },
  })
  return { t, state, store, engine, apply }
}
const done = (text) => ({
  text,
  kind: 'main',
  status: 'done',
  id: crypto.randomUUID(),
  replies: [],
  files: [],
  changes: [],
  actions: [],
})

test('preference capture only follows explicit local opt-in and excludes common sensitive patterns', () => {
  const { t, state } = fixture()
  const turn = done('I prefer short paragraphs. Remember that my project is Sapphire.')
  captureFacts(state, t, turn)
  assert.equal(state.memories, undefined)
  state.settings.learnFacts = true
  captureFacts(state, t, turn)
  captureFacts(state, t, turn)
  assert.equal(state.memories.length, 2)
  assert.deepEqual(extractFacts('I use my password as a test. I prefer email at bob@example.org.'), [])
  assert.deepEqual(extractFacts('Translate this:\nI prefer oranges.'), [])
  assert.deepEqual(extractFacts('I prefer this?'), [])
  assert.deepEqual(recall(state, { ...t, temporary: true }, turn), [])
  assert.deepEqual(recall(state, makeThread('other'), turn), [])
})

test('semantic history respects project, archive, temporary chat and deletion boundaries', async () => {
  const { t, state, apply } = fixture()
  const item = makeThread()
  item.turns.push(done('Compare piston engines and diesel motors in ships.'))
  state.threads.push(item)
  const q = done('Which ship engines did we compare?')
  assert.deepEqual(recall(state, t, q), [])
  await apply('settings', { recallChats: true })
  assert.equal(recall(state, t, q)[0].threadId, item.id)
  item.temporary = true
  assert.deepEqual(recall(state, t, q), [])
  item.temporary = false
  item.archived = true
  assert.deepEqual(recall(state, t, q), [])
  item.archived = false
  t.projectId = 'test'
  assert.deepEqual(recall(state, t, q), [])
  await apply('addKnowledge', { ids: ['plan'] })
  assert.match(recall(state, t, done('Sapphire'))[0].text, /Wednesday/)
  assert.equal(recall(state, item, q).length, 0)
  await apply('removeKnowledge', { item: state.knowledge[0].id })
  assert.equal(recall(state, t, q).length, 0)
})

test('assistant, style and skill instructions apply only to selected chats and can be removed', async () => {
  const { t, state, apply } = fixture()
  const value = parseSkill('SKILL.md', '---\nname: Audit\n---\nCheck the facts')
  assert.equal(value.name, 'Audit')
  assert.equal(value.command, '')
  await apply('save', { type: 'skills', value })
  await apply('save', { type: 'styles', value: { name: 'Warm', instructions: 'Write clearly.' } })
  await apply('save', {
    type: 'assistants',
    value: { name: 'Review', instructions: 'Read twice.', model: 'test::model' },
  })
  for (const type of ['skills', 'styles', 'assistants'])
    await apply('apply', { type, item: state[type][0].id })
  assert.equal(t.mode, 'manual')
  assert.equal(t.selected[0], 'test::model')
  assert.match(profilePrompt(state, t), /Read twice[\s\S]+Write clearly[\s\S]+Check the facts/)
  assert.equal(profilePrompt(state, makeThread()), '')
  await apply('remove', { type: 'skills', item: state.skills[0].id })
  assert.doesNotMatch(profilePrompt(state, t), /Check the facts/)
})

test('provider-specific reference permission is checked independently of model sharing permission', async () => {
  const { t, state, apply, engine } = fixture()
  state.settings.preflight = false
  Object.assign(
    state.providers.find((x) => x.id === 'codex'),
    { status: 'ready', access: 'allow', models: [{ id: 'gpt-5.3', local: false }] },
  )
  await apply('remember', { text: 'I prefer a lavender bicycle.' })
  const inputs = []
  engine.io.run = async (p, o) => {
    inputs.push(o.messages[0].content)
    return { text: 'Done.' }
  }
  engine.send(t, { text: 'Describe the bicycle.' })
  await engine.jobs.get(t.id).done
  assert.doesNotMatch(inputs[0], /lavender/)
  await apply('settings', { recallProviders: ['codex'] })
  engine.send(t, { text: 'What about the bicycle?' })
  await engine.jobs.get(t.id).done
  assert.match(inputs[1], /lavender/)
  await apply('forget', { item: state.memories[0].id })
  engine.send(t, { text: 'What color?' })
  await engine.jobs.get(t.id).done
  assert.doesNotMatch(inputs[2], /lavender/)
})

test('mixed Compare is independent and later cloud turns never inherit local-only recalled answers', async () => {
  const { t, state, engine, apply } = fixture()
  state.settings.preflight = false
  Object.assign(
    state.providers.find((p) => p.id === 'codex'),
    { status: 'ready', access: 'allow', models: [{ id: 'gpt-5.3', local: false }] },
  )
  Object.assign(
    state.providers.find((p) => p.id === 'ollama'),
    { status: 'ready', models: [{ id: 'llama3.2:1b', local: true }] },
  )
  const old = makeThread()
  old.localOnly = true
  old.turns.push(done('Sapphire project launch code word is marigold.'))
  state.threads.push(old)
  await apply('settings', { recallChats: true })
  const calls = []
  engine.io.run = async (p, o) => {
    calls.push({ id: p.id, text: JSON.stringify(o.messages) })
    return { text: p.id === 'ollama' ? 'Private reply marigold' : 'Public reply' }
  }
  t.mode = 'compare'
  t.selected = ['ollama::llama3.2:1b', 'codex::gpt-5.3']
  engine.send(t, { text: 'What is the Sapphire project launch word?' })
  await engine.jobs.get(t.id).done
  assert.equal(t.turns.at(-1).status, 'done')
  assert.equal(calls.length, 2)
  assert.match(calls.find((x) => x.id === 'ollama').text, /marigold/)
  assert.doesNotMatch(calls.find((x) => x.id === 'codex').text, /marigold/)
  assert.ok(t.turns[0].localRecall)
  t.mode = 'manual'
  t.selected = ['codex::gpt-5.3']
  await apply('settings', { recallProviders: ['codex'] })
  engine.send(t, { text: 'What was the word from the previous reply for the Sapphire project?' })
  await engine.jobs.get(t.id).done
  assert.equal(calls.at(-1).id, 'codex')
  assert.doesNotMatch(calls.at(-1).text, /marigold/)
})
test('private references cannot leak through ordinary history to a provider lacking recall consent', async () => {
  const { t, state, engine, apply } = fixture()
  state.settings.preflight = false
  Object.assign(
    state.providers.find((p) => p.id === 'codex'),
    { status: 'ready', access: 'allow', models: [{ id: 'gpt-5.3', local: false }] },
  )
  Object.assign(state.providers[0], { status: 'ready', models: [{ id: 'llama3.2:1b', local: true }] })
  await apply('remember', { text: 'My preferred color is obsidian.' })
  const calls = []
  engine.io.run = async (p, o) => {
    calls.push(JSON.stringify(o.messages))
    return { text: 'My color is obsidian.' }
  }
  t.mode = 'manual'
  t.selected = ['ollama::llama3.2:1b']
  engine.send(t, { text: 'What color do I prefer?' })
  await engine.jobs.get(t.id).done
  assert.match(calls[0], /obsidian/)
  t.selected = ['codex::gpt-5.3']
  engine.send(t, { text: 'Repeat that color.' })
  await engine.jobs.get(t.id).done
  assert.doesNotMatch(calls[1], /obsidian/)
})

test('local-only project restrictions follow assistant knowledge and saved facts after a project change', async () => {
  const { state, t, apply } = fixture()
  state.projects.push({ id: 'restricted', name: 'Restricted', localOnly: true })
  t.projectId = 'restricted'
  state.settings.learnFacts = true
  await apply('remember', { text: 'Prefer small diagrams.' })
  captureFacts(state, t, done('I prefer blue headings.'))
  await apply('save', { type: 'assistants', value: { name: 'Editor', instructions: 'Review the copy.' } })
  const assistantId = state.assistants[0].id
  await apply('addKnowledge', { assistantId, ids: ['sapphire'] })
  const outside = makeThread()
  outside.assistantId = assistantId
  const prompt = done('Sapphire')
  assert.ok(recall(state, outside, prompt, { local: true }).some((r) => r.text.includes('Wednesday')))
  assert.deepEqual(recall(state, outside, prompt, { local: false }), [])
  state.projects[0].localOnly = false
  assert.equal(state.memories.length, 2)
  assert.deepEqual(recall(state, t, prompt, { local: false }), [])
  assert.equal(recall(state, t, prompt, { local: true }).length, 2)
})

test('local-only chat turns are withheld from a later cloud follow-up even after the toggle is off', async () => {
  const { t, state, engine } = fixture()
  state.settings.preflight = false
  Object.assign(
    state.providers.find((p) => p.id === 'codex'),
    { status: 'ready', access: 'allow', models: [{ id: 'gpt-5.3', local: false }] },
  )
  Object.assign(state.providers[0], { status: 'ready', models: [{ id: 'llama3.2:1b', local: true }] })
  const calls = []
  engine.io.run = async (p, o) => {
    calls.push(JSON.stringify(o.messages))
    return { text: 'Private response lilac.' }
  }
  t.localOnly = true
  t.mode = 'manual'
  t.selected = ['ollama::llama3.2:1b']
  engine.send(t, { text: 'The phrase for our ship is bluebell.' })
  await engine.jobs.get(t.id).done
  t.localOnly = false
  t.selected = ['codex::gpt-5.3']
  engine.send(t, { text: 'Repeat the previous phrase.' })
  await engine.jobs.get(t.id).done
  assert.equal(calls.length, 2)
  assert.doesNotMatch(calls.at(-1), /bluebell|lilac/)
})
