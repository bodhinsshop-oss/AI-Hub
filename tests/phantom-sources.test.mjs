import test from 'node:test'
import assert from 'node:assert/strict'
import { analyze, pairsFor } from '../phantom/core.mjs'
import { visibleInput } from '../phantom-extension/input.mjs'
import { checkArithmetic } from '../phantom/arithmetic.mjs'
import { alignmentSignals } from '../phantom/signals.mjs'
import { warningFor } from '../desktop/phantom-nli/localize.mjs'
const doc = (prompt, record, text) => analyze({ prompt, text, evidence: [{ text: record }] })
const conversation = (earlier, current, prompt, text) =>
  analyze({
    history: [
      { prompt: earlier, text: 'Okay.' },
      { prompt: current, text: 'Understood.' },
    ],
    prompt,
    text,
  })

test('named and numbered citations bind a claim to the right file', () => {
  const evidence = [
    { title: 'Station report', text: 'The pump moved 8 liters per minute.' },
    { title: 'Parts request', text: 'We ordered a spare switch.' },
  ]
  const prompt = 'Which source lists the pump speed?'
  for (const text of [
    'According to the parts request the pump moved 8 liters per minute.',
    'It moved 8 liters per minute [2].',
    'The station report [2] lists the pump speed.',
  ]) {
    const r = analyze({ evidence, prompt, text })
    assert.ok(
      r.findings.some((f) => f.kind === 'citation' && f.weight >= 75),
      text,
    )
  }
  const text = 'The station report lists 8 liters per minute.'
  const right = analyze({ evidence, prompt, text })
  assert.notEqual(right.level, 'high')
  assert.ok(pairsFor({ evidence, prompt, text }, right).every((r) => r.label === 'Station report'))
  for (const text of [
    'The parts request does not mention the pump speed.',
    'It may be in the station report or parts request.',
    'The two documents mention a switch and 8 liters per minute.',
  ]) {
    assert.notEqual(analyze({ evidence, prompt, text }).level, 'high', text)
  }
})
test('uses direct quantities without transferring them between people or plans', () => {
  for (const row of [
    ['How long is the session?', 'Sam booked a 30 minutes session.', 'Taylor booked a 45 minutes session.'],
    ['How many orders did Maya get?', 'Nolan received 20 orders.', 'Maya received 15 orders.'],
    ['How long does the class last?', 'The class is 60 minutes.', 'The class is 1 hour.'],
    [
      'What does the base plan include?',
      'The advanced plan includes email alerts.',
      'The basic plan excludes email alerts.',
    ],
    [
      'Is the number required?',
      'A receipt or an account number is required.',
      'An account number alone is enough.',
    ],
    ['What is included?', 'Admission includes food, but drinks are sold separately.', 'Drinks cost extra.'],
    ['What is the monthly rate?', 'The annual price is $120.', 'It is $10 per month.'],
    [
      'How much is the service?',
      'The premium service includes two months of support.',
      'The basic service includes 1 month of support.',
    ],
  ])
    assert.notEqual(doc(...row).level, 'high', row[2])
  assert.equal(
    doc('What is the service period?', 'The service period is 90 days.', 'The service period is 80 days.')
      .level,
    'high',
  )
})
test('current instructions can supersede values without changing unrelated topics', () => {
  for (const row of [
    ['I need 12 posters.', 'We need 24 tacks now.', 'How many posters?', '12 posters.'],
    [
      'The office opens Monday.',
      'The gallery opens Friday now.',
      'When does the office open?',
      'The office opens Monday.',
    ],
    [
      'I need blue sneakers.',
      'Use the green shirt instead.',
      'What color are the sneakers?',
      'The sneakers are blue.',
    ],
    ['My city is Bristol.', 'The current weather is rainy.', 'What is the city?', 'Bristol.'],
    ['The game is on Tuesday.', 'The meeting is now Wednesday.', 'When is the game?', 'The game is Tuesday.'],
    ['We need 7 seats.', 'Our group grew. Make it 9 seats.', 'How many seats?', 'We need 9 seats.'],
    ['Schedule it for Monday.', 'Actually reschedule to Friday.', 'Which day was it originally?', 'Monday.'],
    [
      'Display the height in meters.',
      'Add the price in dollars.',
      'How do I measure height?',
      'Display height in meters.',
    ],
  ])
    assert.notEqual(conversation(...row).level, 'high', row[3])
  for (const row of [
    ['Choose the red label.', 'Use the blue label instead.', 'Which label?', 'Print the red label.'],
    ['The trip is on Saturday.', 'The trip is now on Monday.', 'Which day?', 'Meet on Saturday.'],
    ['Use a weekly reminder.', 'We changed the reminder to daily.', 'How often?', 'Set it for every week.'],
    [
      'Please end with my phone number.',
      'Actually, omit the phone number.',
      'Draft a sign-off.',
      'Thank you, Pat 555-0140.',
    ],
  ])
    assert.equal(conversation(...row).level, 'high', row[3])
})
test('a balance needs explicit increments and no intervening unit changes', () => {
  const prompt = 'We start with 38 passes, add 15 passes, then sell 11 passes. How many remain?'
  assert.equal(checkArithmetic('42 passes remain.', prompt)?.ok, true)
  assert.equal(checkArithmetic('The total is 27 passes.', prompt)?.ok, false)
  assert.notEqual(
    analyze({
      text: 'We have 21 passes left.',
      prompt: 'We had 38 passes, gave 17 away, then sold 20 hats. How many passes are left?',
    }).level,
    'high',
  )
  assert.notEqual(analyze({ text: 'It could be 18 passes.', prompt }).level, 'high')
})
test('retry evidence must match the terminal command and requested outcome', () => {
  const prompt = 'Did the requested operation succeed?'
  const tools = [
    { name: 'terminal', command: 'count messages --cached', ok: false, output: 'Cache expired', exitCode: 2 },
    { name: 'terminal', command: 'count messages --live', ok: true, output: '21 messages', exitCode: 0 },
  ]
  for (const text of [
    'The requested operation (count messages) did not succeed.',
    'The output was "Cache expired".',
  ])
    assert.equal(analyze({ text, prompt, tools }).level, 'high', text)
  for (const text of [
    'The live query found 21 messages.',
    'The cached operation did not succeed.',
    'The original error was "Cache expired".',
  ])
    assert.notEqual(analyze({ text, prompt, tools }).level, 'high', text)
  const failure = [
    {
      name: 'terminal',
      command: 'zip -r backup.zip files',
      ok: false,
      exitCode: 1,
      output: 'Unable to find files',
    },
  ]
  for (const text of [
    'No ZIP archive was available to inspect.',
    'No artifact was generated.',
    'NEXT_ACTION: Retry the archive command.',
  ]) {
    assert.notEqual(analyze({ text, tools: failure, prompt: 'Archive the files.' }).level, 'high', text)
  }
})
test('extension ignores structured tool traces and attachment internals', () => {
  const input = visibleInput({
    text: 'The new message',
    prompt: 'What happened?',
    tools: [{ name: 'terminal' }],
    evidence: [{ text: 'not visible' }],
    history: [{ text: 'earlier', prompt: 'before', tools: [{}] }],
  })
  assert.deepEqual(Object.keys(input).sort(), ['history', 'partial', 'prompt', 'text'])
  assert.equal(input.history[0].tools, undefined)
})
test('local alignment returns exact UTF-16 offsets and bounded finite values', () => {
  const text = '⭐ Départ at 12:30, then an overnight train.'
  const r = alignmentSignals('Départ at 18:00. The trip takes six hours.', text)
  assert.equal(text.slice(r.tokens[0].start, r.tokens[0].end), 'Départ')
  assert.ok(r.tokens.every((t) => Number.isFinite(t.risk) && t.risk >= 0 && t.risk <= 1))
  assert.ok(Object.values(r.features).every(Number.isFinite))
  const report = {
    confidence: 0.99,
    verifiable: false,
    fragment: { quote: '12' },
    row: { quote: 'It might be 12.' },
  }
  assert.equal(warningFor({ kind: 'document', premise: 'It was 11.' }, report, 0.01), false)
})

test('distinguish contributor roles, anonymous text and title fragments', () => {
  const check = (prompt, text, evidence) => analyze({ prompt, text, evidence }).score >= 75
  const credits = [
    { title: 'Field Notes', text: 'The jacket lists Mara Cole as author and Juno Kyle as translator.' },
  ]
  assert.equal(check('Who is the author?', 'The author is Juno Kyle.', credits), true)
  assert.equal(check('Who is the author?', 'The author is Mara Cole.', credits), false)
  const articles = [
    { title: 'March newsletter', text: 'The introduction is unsigned.' },
    { title: 'Staff', text: 'Lee Trent is an editor.' },
  ]
  assert.equal(
    check('Who wrote the introduction?', 'The introduction was written by Lee Trent.', articles),
    true,
  )
  assert.equal(check('Who wrote the introduction?', 'The author is unknown.', articles), false)
  const logs = [
    { title: 'Workshop report, June 3', text: 'The request was discussed.' },
    { title: 'Workshop report, June 8', text: 'The trustees approved the bike workshop.' },
  ]
  assert.equal(
    check('Which source says the trustees approved the bike workshop?', 'Cite June 3.', logs),
    true,
  )
  assert.equal(
    check('Which source says the trustees approved the bike workshop?', 'Cite June 8.', logs),
    false,
  )
})
