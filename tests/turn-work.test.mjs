import test from 'node:test'
import assert from 'node:assert/strict'
import { Engine } from '../desktop/engine.mjs'
import { freshState } from '../desktop/store.mjs'
import { inspectTask } from '../desktop/intents.mjs'
import { requestBody, quantityCount } from '../desktop/effort.mjs'
import { workloadVotes, workProfile } from '../desktop/work-profile.mjs'
function harness() {
  const state = freshState()
  const p = state.providers.find((p) => p.id === 'codex')
  const ids = ['gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.3-astra']
  Object.assign(p, {
    status: 'ready',
    access: 'allow',
    enabled: true,
    models: ids.map((id) => ({ id, name: id })),
  })
  state.providers = [p]
  const engine = new Engine({ state, save() {}, later() {} }, { key() {}, publish() {} })
  const thread = state.threads[0]
  const add = (text, reply = 'Complete.', extras = {}) => {
    const turn = {
      text,
      id: crypto.randomUUID(),
      kind: 'main',
      status: 'done',
      files: [],
      tools: false,
      changes: [],
      actions: [],
      replies: [],
      mode: 'auto',
      selected: [],
      ...extras,
    }
    const { route, options } = engine.prepare(thread, turn)
    const model = route.chosen[0].model
    const task = route.task
    if (!extras.mode) assert.equal(engine.preview(thread, { text, tools: turn.tools }).models[0].id, model.id)
    turn.profile = task
    turn.replies = [{ purpose: 'answer', status: 'done', text: reply, key: model.key }]
    thread.turns.push(turn)
    assert.equal(state.ledger.length, 0)
    return { model: model.id, task, messages: options.messages, explain: route.chosen[0].reason }
  }
  return { add, thread, ids }
}
test('Auto changes effort when the unknown changes, then reuses the solution for a small edit', () => {
  const { add, ids } = harness()
  const a = add('Let g(y) = 3y^2 + 4y - 1. Evaluate g(4).', '63')
  const b = add('Solve for y such that g(y) = 0. Show how you got there.')
  const c = add('Prove the following generalization for arbitrary coefficients and handle all edge cases.')
  const d = add('Just change the heading to Quadratics.')
  assert.deepEqual([a.model, b.model, c.model, d.model], [ids[0], ids[1], ids[2], ids[0]])
  assert.ok(b.messages.some((m) => m.history && m.content.includes('63')))
  assert.ok(d.messages.some((m) => m.history))
})
test('Cheap follow-ups keep the appropriate source through the handoff', () => {
  const { add } = harness()
  const a = add(
    'Write a short paragraph about visiting the far side of the moon.',
    'The basalt plains were quiet.',
  )
  const b = add('Sum it up in three bullet points.')
  assert.equal(a.task.tier, 'standard')
  assert.equal(b.task.tier, 'light')
  assert.ok(b.messages.some((x) => x.history && x.content.includes('basalt')))
  assert.ok(!JSON.stringify(b.task).includes('basalt'))
})
test('A fresh topic has no previous grade, private text or unrelated answers attached', () => {
  const { add } = harness()
  add(
    'Design a zero downtime deployment and prove a recovery invariant. Internal project: BLUE-FIR-7.',
    'Private answer CARDINAL-42',
  )
  const question = 'What is the capital of Portugal?'
  const a = add(question)
  const b = harness().add(question)
  assert.equal(a.task.independent, true)
  assert.equal(a.task.refers, false)
  assert.equal(a.model, b.model)
  assert.equal(a.task.tier, b.task.tier)
  assert.doesNotMatch(JSON.stringify(a.messages), /BLUE-FIR-7|CARDINAL-42/)
  assert.deepEqual(a.messages, b.messages)
})
test('Casual prefaces do not change the effort or edit the text received by the model', () => {
  const text =
    'How would you estimate the annual electricity use of a regional train network with unknown occupancy?'
  const orig = harness().add(text)
  assert.equal(orig.task.tier, 'deep')
  for (const input of [
    'hey, ' + text,
    'Could you help me with this?\n' + text,
    'I could use some help with this: ' + text,
    text + '\nThanks!',
  ]) {
    const r = harness().add(input)
    assert.equal(r.model, orig.model, input)
    assert.equal(r.messages.at(-1).content, input)
  }
  assert.equal(requestBody('Hey!'), 'Hey!')
  assert.equal(requestBody('Help me with this equation.'), 'Help me with this equation.')
  assert.equal(requestBody('Print "thanks" exactly.'), 'Print "thanks" exactly.')
})
test('Tiny output does not erase dependencies, checks or actual work', () => {
  const hard = 'Prove there is no faster algorithm. Reply in one sentence.'
  assert.equal(inspectTask({ text: hard }).tier, 'deep')
  assert.equal(
    inspectTask({ text: 'Use your strongest model and give a short label for this list.' }).tier,
    'deep',
  )
  assert.equal(
    inspectTask({ text: 'What do you call a mechanical pencil with a rotating tip?' }).tier,
    'light',
  )
  const { add } = harness()
  add('Create an introduction for a museum tour.', 'An unusually long answer. '.repeat(200))
  assert.notEqual(add('Evaluate your own reply.').task.tier, 'light')
})
test('Model changes do not modify the user’s action settings or selection', () => {
  const { add, ids } = harness()
  const pinned = add('Draft a keynote for a makers club.', 'Drafted.', {
    mode: 'single',
    selected: ['codex::' + ids[0]],
  })
  assert.equal(pinned.model, ids[0])
  const tools = inspectTask({ text: 'Open my browser and check the project page.', tools: true })
  assert.equal(tools.toolPrompt, true)
  assert.ok(!tools.workReason)
  assert.equal(inspectTask({ text: 'hey bro', tools: true }).toolPrompt, false)
})
test('A pending assignment can apply to more than one item and ends at a new topic', () => {
  const { add } = harness()
  const set = add('Whenever I send you a city name, write a short paragraph about its architecture.')
  assert.equal(set.task.tier, 'light')
  assert.deepEqual(Object.keys(set.task.assignment).sort(), ['domain', 'repeat', 'tier'])
  for (const city of ['Porto', 'Kyoto']) {
    const next = add(city)
    assert.ok(next.task.assignmentInput)
    assert.equal(next.task.tier, 'standard')
    assert.ok(next.messages.some((m) => m.history && m.content.includes('architecture')))
    assert.ok(!JSON.stringify(next.task).includes(city))
  }
  const reset = add('Different question, who wrote Beloved?')
  assert.equal(reset.task.independent, true)
  assert.ok(!reset.task.assignment && !reset.messages.some((m) => m.history))
  assert.ok(!add('Helsinki').task.assignmentInput)
})
test('A new instruction ends a standing translation, even without explicit cancellation', () => {
  const { add } = harness()
  add('I will give you a word. Translate it to Portuguese.')
  for (const input of ['strawberry', 'build']) {
    const t = add(input)
    assert.equal(t.task.tier, 'light')
    assert.equal(t.task.assignmentInput, true)
  }
  const request = add('Now write a short speech about healthy eating.')
  assert.equal(request.task.tier, 'standard')
  assert.ok(!request.task.assignmentInput && !request.task.assignment)
  for (const text of [
    'I will give my niece a bike for her birthday. Write a card.',
    'Translate the following sentence\nWe can meet at sunset.',
  ]) {
    assert.ok(!harness().add(text).task.assignment)
  }
})
test('Related explanations stay together. Compressing and writing in a new voice change the workload', () => {
  const { add } = harness()
  const requested = [
    'Explain how landscape painting changed in the 19th century.',
    'What about sculpture?',
    'Can you put that in three bullet points?',
    'Now turn that into a dialogue between a guide and a visitor.',
  ]
  assert.deepEqual(
    requested.map((t) => add(t).task.tier),
    ['standard', 'standard', 'light', 'standard'],
  )
})
test('A new primary sort key still needs the records when the reply format stays the same', () => {
  const { add } = harness()
  const a = add(
    'Here are the dispatches. Sort by distance then by package count. E7 2/3, H2 2/1, T3 1/4. Give only the IDs.',
    'T3,H2,E7',
  )
  const b = add('Now sort those IDs by package count, then distance. Keep the same format.', 'H2,E7,T3')
  const c = add('Keep this order but separate them with newlines.')
  assert.deepEqual([a.task.tier, b.task.tier, c.task.tier], ['standard', 'standard', 'light'])
  assert.ok(b.messages.some((m) => m.history && m.content.includes('E7 2/3')))
  assert.ok(c.messages.some((m) => m.history && m.content.includes('H2,E7,T3')))
})
test('Values that changed have to be compared again, even when the user only wants an ID', () => {
  const { add } = harness()
  const a = add(
    'Current register: CLAY 7, SALT 6, WAX 9. Return the item code with the highest count.',
    'WAX',
  )
  const b = add(
    'SALT received 5 more and four WAX were used. Which item code has the highest count after the updates?',
  )
  assert.equal(a.task.tier, 'light')
  assert.equal(b.task.tier, 'standard')
  assert.ok(!b.task.fieldLookup)
  assert.ok(b.messages.some((m) => m.history && m.content.includes('CLAY 7')))
})
test('The on-device classifier reads numeric features and does not use reply content or model IDs', () => {
  const input = 'What else can I do to make the room quieter?'
  const task = { domain: 'chat', tier: 'standard' }
  const profile = (key, text) =>
    workProfile(task, input, { text: 'I need advice on choosing curtains.', replies: [{ key, text }] })
  const a = profile('example::expensive', 'A private paragraph here')
  assert.deepEqual(a, profile('local::small', 'A completely different answer'))
  assert.ok(a.flags.every(Number.isFinite))
  const scores = workloadVotes(a)
  assert.ok(Math.abs(scores.light + scores.standard + scores.deep - 1) < 1e-6)
  assert.ok(Object.values(scores).every((n) => n >= -1e-6 && n <= 1 + 1e-6))
  assert.throws(() => workloadVotes({ flags: a.flags.slice(1) }), /schema/)
})
test('A pause needs another time calculation. Asking for the pause duration is a lookup', () => {
  const { add } = harness()
  add('A train left at 11:15 AM and traveled for 12 minutes. What time is it?', '11:27 AM')
  const second = add(
    'From that time it travels for 28 minutes and waits for 9 minutes before departing. When does it leave? Same format.',
    '12:04 PM',
  )
  assert.equal(second.task.tier, 'standard')
  assert.ok(second.messages.some((m) => m.content.includes('11:27 AM')))
  const remembered = add('How many minutes was that wait again? Just the number.')
  assert.equal(remembered.task.tier, 'light')
})
test('A changed limit needs another selection even with the same short reply format', () => {
  const { add } = harness()
  add(
    'Labels and sizes: oak 30, lime 25, elm 14. Pick the two closest to a limit of 46 without going over. Just the names.',
    'oak, elm',
  )
  const changed = add('The limit is now 40. Which pair fits best? Same format.')
  assert.equal(changed.task.tier, 'standard')
  assert.ok(changed.messages.some((m) => m.content.includes('lime 25')))
})

test('An answer of one number can require counting shared members, even after a topic shift', () => {
  for (const text of [
    'Nia has 3 brothers. Each of them has 2 sisters. How many sisters does Nia have? Just the number.',
    'Ari has three siblings. They all share the same two parents. How many parents do they have in total?',
    'Four children are in the photo. Each of them has one parent there and all have the same parent. How many distinct people are in the photo?',
  ]) {
    const { add, ids } = harness()
    add('What is the capital of Peru?', 'Lima')
    const count = add(text)
    assert.equal(count.task.quantifiedRelations, true)
    assert.notEqual(count.model, ids[0])
    assert.notEqual(count.task.tier, 'light')
    const lookup = add('A parent tells me she has 3 children. How many children does she say she has?')
    assert.equal(lookup.model, ids[0])
  }
})

test('A longer introduction alone does not turn an everyday question into a deep task', () => {
  const advice = inspectTask({
    text: 'I started going to the gym this month, and I am trying to find ways to feel more comfortable meeting people in a class. Any suggestions?',
  })
  assert.equal(advice.tier, 'standard')
  for (const text of [
    'Design a service that recovers from concurrent updates with conflicting requirements and prove it converges.',
    'Read data from chunks split at arbitrary byte boundaries and write a Python parser that handles incomplete records and uses bounded memory.',
  ])
    assert.equal(inspectTask({ text }).tier, 'deep')
})

test('A standing preference alone differs from a preference accompanying a question', () => {
  const pref = 'For our entire conversation, please use examples before each answer.'
  assert.equal(inspectTask({ text: pref + ' Can you do that?' }).tier, 'light')
  assert.equal(inspectTask({ text: pref + ' How do headphones cancel noise?' }).tier, 'standard')
  assert.equal(
    inspectTask({ text: 'How do antennas work? Please use two short paragraphs in every answer.' }).tier,
    'standard',
  )
  assert.equal(
    inspectTask({ text: 'From now on, keep it short. Prove that the sum of two odd numbers is even.' }).tier,
    'deep',
  )
})

test('A stated time is a lookup. Finding a gap requires the whole interval and calendar history', () => {
  const { add, ids } = harness()
  const read = add(
    'The west entrance opens at 09:00 and closes at 16:00. There are 45 parking spaces and a fee of $3. What time does the west entrance close? Give just the time.',
    '16:00',
  )
  assert.equal(read.task.tier, 'light')
  const times =
    'I can use the studio from 8am to 4pm. Rehearsals run 8:45 to 10:15 and 12:00 to 14:30. What time does the studio open? Reply with only the time.'
  add(times, '8am')
  const slot = add('When can I fit a 100 minute recording session without moving anything?', '10:15')
  assert.equal(slot.model, ids[1])
  assert.match(slot.task.workReason, /duration/)
  assert.ok(slot.messages.some((x) => x.history && x.content.includes('10:15 and 12:00')))
})
test('The last question controls a lookup. Fees, totals and recurrence steps still require calculation', () => {
  const literal = inspectTask({
    text: 'A red pass costs $11 at the desk. A blue pass costs $15. Extra passes ship for $6 outside the city. How much is one blue pass by itself? Return the listed price.',
  })
  assert.equal(literal.tier, 'light')
  for (const text of [
    'The store has free deliveries over $35. Blue pens are $1.99 each, plus a handling fee of $3. The store closes at 5:30. What is the total to buy 14 blue pens? Answer with dollars.',
    'Start with the number 9. The number doubles every round and then drops by 4, except on odd rounds when it goes up by 2. What number is on the sixth round? Reply only with a number.',
    'The door opens at 10:30 and closes at 15:30. A storm forces an early closure by 95 minutes. What time does the door close now? Give only HH:MM.',
  ])
    assert.notEqual(inspectTask({ text }).tier, 'light', text)
})

test('A cost comparison still has several quantities when numbers are written out', () => {
  for (const [a, b, c] of [
    ['4', '2', '2'],
    ['four', 'two', 'two'],
    ['four', '2', 'two'],
  ]) {
    const text =
      'We need ' +
      a +
      ' engines on the first day and ' +
      b +
      ' on the next day. A single rental can cover both. What is the lowest total price for the ' +
      c +
      ' days?'
    assert.equal(quantityCount(text), 3)
    assert.equal(inspectTask({ text }).tier, 'standard')
  }
})
