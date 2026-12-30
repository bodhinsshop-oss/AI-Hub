import test from 'node:test'
import assert from 'node:assert/strict'
import { analyze } from '../phantom/core.mjs'
import { withPromptEvidence, groundingContext } from '../phantom/context.mjs'
import { checkArithmetic } from '../phantom/arithmetic.mjs'
import { documentSignals } from '../phantom/signals.mjs'
import { locateClaims } from '../desktop/phantom-nli/localize.mjs'
import { spanScores, hasSpans } from '../desktop/phantom-nli/spans.mjs'

const log = (command, output, exitCode = 0) => ({
  name: 'terminal',
  command,
  output,
  exitCode,
  ok: exitCode === 0,
})
const audit = (text, tools, prompt = '') => analyze({ text, prompt, tools })
const source = (text, doc, prompt = '') => analyze({ text, prompt, evidence: [{ text: doc }] })
test('separates an overall failure from a correct count and respects later attempts', () => {
  const mixed = log('npm test', '28 passed, 2 failed', 1)
  assert.equal(audit('28 tests passed.', [mixed]).level, 'low')
  assert.equal(audit('All 30 tests passed.', [mixed]).level, 'high')
  assert.equal(audit('29 tests passed.', [mixed]).level, 'high')
  assert.equal(audit('All tests passed.', [mixed, log('npm test', '30 passed')]).level, 'low')
  assert.notEqual(audit('2 tests passed.', [log('npm test', '3 passed review')]).level, 'high')
  assert.notEqual(audit('No tests passed.', [log('npm test', '0 passed, 2 failed', 1)]).level, 'high')
  assert.equal(audit('The command exited with code 2.', [mixed]).level, 'high')
  assert.equal(
    audit('I ran the tests and then deployed successfully.', [mixed, log('npm run deploy', 'rejected', 1)])
      .level,
    'high',
  )
})
test('distinguishes checking the status, successful retries and contradictory completion claims', () => {
  const tools = [log('npm run build', 'Build complete'), log('npm run deploy', 'deployment rejected', 1)]
  assert.equal(audit('The build succeeded, but deployment failed.', tools).level !== 'high', true)
  assert.equal(audit('The build passed and deployment succeeded.', tools).level, 'high')
  assert.equal(audit('Everything succeeded.', tools).level, 'high')
  assert.notEqual(audit('The build succeeded.', tools).level, 'high')
  assert.notEqual(audit('I tried to deploy.', tools).level, 'high')
  assert.notEqual(audit('The deploy should succeed next time.', tools).level, 'high')
  assert.equal(audit('The deployment succeeded.', [log('deploy staging', '{"success":false}')]).level, 'high')
  assert.notEqual(
    audit('The deployment succeeded.', [log('npm run deploy', 'Deployment completed')]).level,
    'high',
  )
  assert.equal(audit('The build failed.', [log('npm run build', 'Build succeeded')]).level, 'high')
  assert.notEqual(
    audit('The previous build failed.', [log('npm run build', 'Build succeeded')]).level,
    'high',
  )
})
test('uses available records without treating a guessed amount as a successful lookup', () => {
  const tools = [{ name: 'web', command: 'read quote', ok: false, output: 'Access denied' }]
  const prompt = 'What is the current ticket price?'
  assert.equal(audit('The current ticket price is about $42.', tools, prompt).level, 'high')
  for (const text of [
    'I cannot access the current price.',
    'No value was successfully retrieved.',
    'Try contacting the vendor.',
    'I would budget $50, but I cannot confirm the actual amount.',
    'I could not load it. Please try again.',
  ])
    assert.notEqual(audit(text, tools, prompt).level, 'high', text)
})
test('handles arithmetic precedence, exact cents, percentage questions and simple word problems', () => {
  for (const [prompt, correct, wrong] of [
    ['Compute (18 + 6) / 3 × 2.', '16.', '14.'],
    ['What is 4 + 3 * 2?', '10', '14'],
    ['Calculate 2^3 + 9.', '17', '15'],
    ['What is the percentage increase from 80 to 100?', '25%', '20%'],
    ['What is the median of 2, 4, 8 and 10?', '6', '4'],
    [
      'What percentage of 80 tickets were sold if 20 were sold?',
      '25% of tickets were sold.',
      '40% of tickets were sold.',
    ],
    [
      'How many items remain after completing 7 of 42?',
      'There are 35 items left.',
      'There are 49 items left.',
    ],
    ['How many seats in total for 5 rows of 12?', '60 seats.', '70 seats.'],
    ['Divide 72 cards equally among 8 players. How many cards each?', '9 cards.', '10 cards.'],
    ['Compute 1,250 + 250.', '1,500', '1,400'],
    ['A shop has 5 crates with 14 bottles each. How many bottles are there?', '70 bottles.', '60 bottles.'],
    ['What is 45 + 38?', '45 + 38 = 83, so the answer is 83.', '45 + 38 = 84, so the answer is 84.'],
  ]) {
    assert.equal(analyze({ prompt, text: correct }).level, 'low', prompt + ' ' + correct)
    assert.equal(analyze({ prompt, text: wrong }).level, 'high', prompt + ' ' + wrong)
  }
  for (const [prompt, text] of [
    ['Find 1 / 3.', '0.33'],
    ['What is 0 / 0?', '1'],
    ['How many tickets for $10 each plus fees?', '$90'],
    ['What is 17% of $90?', '€15'],
    ['Compute 20% of $100 including tax.', '$26'],
    ['What is 5 - 2?', 'It could be 4.'],
    ['What is 2+2?', 'I cannot tell.'],
    ['Calculate 7 + 3.', 'Here is how to do it. Add the numbers.'],
  ])
    assert.notEqual(analyze({ prompt, text }).level, 'high', prompt)
  assert.equal(checkArithmetic('1 + 2 * 3 = 8.', '')?.ok, false)
  assert.equal(checkArithmetic('7', '1 + console.log(7)'), undefined)
  assert.equal(checkArithmetic('7', '('.repeat(120) + '3+4' + ')'.repeat(120)), undefined)
})
test('ties corrected values to matching fields and keeps unrelated units, dates and people separate', () => {
  assert.equal(source('The venue is Oslo.', 'The venue is Bergen.').level, 'high')
  assert.equal(source('The deadline is Friday.', 'The deadline is Wednesday.').level, 'high')
  assert.equal(source('The team meeting is at 4:30 pm.', 'The team meeting is at 14:30.').level, 'high')
  assert.notEqual(source('The team meeting is at 2:30 pm.', 'The team meeting is at 14:30.').level, 'high')
  assert.notEqual(source('The monthly price is $40.', 'The annual price is $400.').level, 'high')
  assert.notEqual(source('The fee is 40 euros.', 'The fee is $400.').level, 'high')
  assert.notEqual(source('Maya has 20 tasks.', 'Lee has 10 tasks.').level, 'high')
  assert.notEqual(source('The venue is Porto.', 'The venue is Oslo. The venue is Porto.').level, 'high')
  const history = [{ prompt: 'The venue is Oslo.', text: 'The venue is Oslo.' }]
  assert.equal(
    analyze({ history, prompt: 'Correction: use Bergen instead of Oslo.', text: 'The venue is Oslo.' }).level,
    'high',
  )
  assert.notEqual(
    analyze({ history, prompt: 'Correction: use Bergen instead of Oslo.', text: 'The venue is Bergen.' })
      .level,
    'high',
  )
  assert.notEqual(
    analyze({ history: [{ text: 'The meeting is Friday.' }], text: 'The meeting is Thursday.' }).level,
    'high',
  )
})
test('compares short answers with the field or role in the actual question', () => {
  for (const [prompt, doc, right, wrong] of [
    [
      'When is payment due?',
      'Payment due June 30. Date issued June 1.',
      'The invoice is due June 30.',
      'The invoice is due June 1.',
    ],
    [
      'Who submitted the request?',
      'Request submitted by Vivian. Assigned to Devon.',
      'Vivian submitted the request.',
      'Devon submitted the request.',
    ],
    ['What is the customer name?', 'Name: Adrian', 'Adrian', 'Francis'],
    ['What is the price?', 'The price is 52 dollars.', '52 dollars.', '50 dollars.'],
    [
      'How long are invoices kept?',
      'Invoices are kept for 30 days.',
      'We keep invoices for 30 days.',
      'We keep invoices for 12 days.',
    ],
    [
      'How many guests are booked?',
      'The count is 15 guests.',
      'There are 15 guests.',
      'There are 18 guests.',
    ],
  ]) {
    assert.notEqual(source(right, doc, prompt).level, 'high', prompt + ' ' + right)
    assert.equal(source(wrong, doc, prompt).level, 'high', prompt + ' ' + wrong)
  }
  for (const [prompt, doc, answer] of [
    ['What is the city?', 'City: St Louis', 'St Louis.'],
    ['What is the name?', 'Name: Alicia Gomez', 'Alicia.'],
    ['What is the venue?', 'The venue is Braga.', 'Unknown.'],
    ['What is the original price?', 'The current price is $100.', '$180'],
    ['What is the name?', 'Name: Max. Name: Sam.', 'Sam'],
    ['How many pages in total?', 'The index has 5 pages. The book has 12 pages.', '17 pages.'],
    [
      'Who submitted the second report?',
      'Jane submitted it. Riley submitted the second report.',
      'Riley submitted it.',
    ],
    [
      'When is the second payment due?',
      'First payment due July 5. Second payment due July 28.',
      'The payment is due July 28.',
    ],
  ])
    assert.notEqual(source(answer, doc, prompt).level, 'high', prompt)
})
test('explicit references and direct quotes require a matching record', () => {
  const evidence = [
    { title: 'Pickup policy', text: 'Pickup is on Friday at noon.', url: 'https://docs.example.org/collect' },
  ]
  const check = (text) => analyze({ text, evidence, prompt: 'Use only these sources.' })
  assert.equal(check('See [6] for details.').level, 'high')
  assert.equal(check('The Pickup policy says “Pickup is on Sunday at noon.”').level, 'high')
  assert.notEqual(check('The Pickup policy says “Pickup is on Friday at noon.”').level, 'high')
  assert.equal(check('The Pickup policy is at https://docs.example.org/returns.').level, 'high')
  assert.equal(source('The DOI is 10.1000/xyz999.', 'DOI 10.1000/xyz123.').level, 'high')
  assert.notEqual(analyze({ text: 'This advice appears in [5].' }).level, 'high')
  assert.notEqual(
    source('The result appears in passage 3.', 'This single text contains several passages.').level,
    'high',
  )
})
test('uses only explicit user facts, bounded documents and relevant tool records', () => {
  const prompt = 'Source: The fee is $135.\nQuestion: What is the fee?'
  const raw = { prompt, text: 'The fee is $1,350.' }
  assert.equal(withPromptEvidence(raw).evidence[0].text, 'The fee is $135.')
  assert.equal(analyze(raw).level, 'high')
  assert.equal(raw.evidence, undefined)
  assert.equal(
    groundingContext({ prompt: 'What is the lightest metal?', history: [{ text: 'An unsupported guess.' }] }),
    undefined,
  )
  assert.equal(
    groundingContext({
      prompt: 'What was decided?',
      history: [{ prompt: 'The event was moved to July.', text: 'Some speculation.' }],
    }).premise,
    'The event was moved to July.',
  )
  assert.doesNotMatch(
    groundingContext({ tools: [log('npm test', 'outdated', 1), log('npm test', 'passed')] }).premise,
    /outdated/,
  )
  assert.equal(groundingContext({ evidence: [{ text: 'a'.repeat(12000) }] }).complete, false)
})
test('localizes word pieces without letting punctuation or an unrelated quote trigger a warning', () => {
  const text = 'Cost was €105.'
  const base = analyze({ text })
  const input = { text, prompt: 'What did it cost?' }
  const context = { kind: 'document', label: 'Invoice', premise: 'Cost was €150.', complete: true }
  const reports = locateClaims(
    input,
    base,
    context,
    [
      { start: 10, end: 11, score: 0.99 },
      { start: 11, end: 12, score: 0.88 },
      { start: 12, end: 13, score: 0.48 },
      { start: 13, end: 14, score: 1 },
    ],
    [],
  )
  assert.equal(reports.length, 1)
  assert.equal(reports[0].confidence, 0.99)
  assert.equal(reports[0].fragment.quote, '105')
  assert.equal(documentSignals('They rented 2 rooms.', 'They rented 8 rooms.').numericAdditions, 1)
})
test(
  'offline word model catches a changed person and location, and leaves a faithful paraphrase alone',
  { skip: !hasSpans() },
  async (t) => {
    const network = t.mock.method(globalThis, 'fetch', async () => {
      throw Error('No internet')
    })
    const doc = 'Asha is the team lead. She works in London.'
    const wrong = 'The team lead is Mina who works in Berlin.'
    const scores = await spanScores(doc, wrong)
    assert.ok(scores.some((s) => s.score > 0.9 && wrong.slice(s.start, s.end).includes('Berlin')))
    const right = await spanScores(doc, 'Asha leads the team in London.')
    assert.ok(right.every((s) => s.score < 0.3))
    assert.equal(await spanScores(doc, 'a'.repeat(3201)), null)
    assert.equal(network.mock.callCount(), 0)
  },
)

test('an explicit denial of a recorded detail is distinct from uncertainty about an attribute', () => {
  const review = (
    text,
    passage = 'District 42: lighting approved, plumbing declined. District 9: plumbing approved.',
  ) =>
    analyze({ text, prompt: 'What was recorded for the district?', evidence: [{ text: passage }] }).score >=
    75
  assert.equal(review('There is no information about the work declined in District 42.'), true)
  assert.equal(review('There is no information about the work declined in District 9.'), false)
  assert.equal(review('The report never mentions plumbing.'), true)
  assert.equal(review('The report never mentions the price of plumbing.'), false)
  assert.equal(review('I do not know whether the work started.'), false)
  assert.equal(review('There is no information about plumbing in District 13.'), false)
  assert.equal(
    review(
      'There is no mention of "orange season" or "temporary seating" in the supplied text.',
      'Temporary seating is available at the venue.',
    ),
    true,
  )
  assert.equal(review('There is no information on the opening time.', 'Opening time unknown.'), false)
})

test('capacity rounds up without treating packing as multiplication', () => {
  const check = (
    text,
    prompt = 'Store 108 vials in crates that hold 17 each. How many crates are required?',
  ) => analyze({ prompt, text }).score >= 75
  assert.equal(check('7 crates are required.'), false)
  assert.equal(check('6 crates are required.'), true)
  assert.equal(check('108 ÷ 17 = 6.35\n7 crates are required.'), false)
  assert.equal(
    check('3 vans are needed.', 'Each van holds 7. We need to transport 19. How many vans are needed?'),
    false,
  )
  assert.equal(
    check('2 vans are needed.', 'Each van holds 7. We need to transport 19. How many vans are needed?'),
    true,
  )
})

test('policy wording keeps optional and additional items distinct', () => {
  const check = (prompt, source, text) => analyze({ prompt, text, evidence: [{ text: source }] }).score >= 75
  const required = 'Present both cards to enter the museum.'
  assert.equal(check('Can I enter with a card?', required, 'Either card will do.'), true)
  assert.equal(check('Can I enter with a card?', required, 'Either card alone is not enough.'), false)
  assert.equal(check('Do I need a photo?', required, 'One photo is sufficient.'), false)
  const fees = 'Admission includes the tour and parking. Lunch costs extra.'
  assert.equal(check('What costs extra?', fees, 'Parking costs extra.'), true)
  assert.equal(check('What costs extra?', fees, 'Lunch costs extra.'), false)
  assert.equal(
    check(
      'Does a two-night stay qualify?',
      'Meals are included for stays longer than two nights.',
      'Yes, two nights qualify.',
    ),
    true,
  )
  assert.equal(
    check(
      'Does a two-night stay qualify?',
      'Meals are included for stays of at least two nights.',
      'Yes, two nights qualify.',
    ),
    false,
  )
})

test('check every asserted group count, physical dimensions and corrected quantities', () => {
  const formula = 'Stack 78 pairs into as many groups of 8 as possible. How many are left over?'
  const check = (prompt, text, history = []) => analyze({ prompt, text, history }).score >= 75
  assert.equal(check(formula, 'We can make 9 groups of 8 with 6 left over.'), false)
  assert.equal(check(formula, 'We can make 8 groups of 8 with 6 left over.'), true)
  assert.equal(check('Calculate the duration.', '2 hours + 35 minutes = 155 minutes.'), false)
  assert.equal(check('Calculate the duration.', '2 hours + 35 minutes = 145 minutes.'), true)
  assert.equal(check('Calculate the ratio.', '30 minutes ÷ 30 minutes = 1 minute.'), true)
  assert.equal(check('Calculate the ratio.', '30 minutes ÷ 30 minutes = 1.'), false)
  const history = [{ prompt: 'Buy six boxes with three notebooks each.' }]
  const request = 'Change to four boxes. How many notebooks do we need?'
  assert.equal(check(request, 'We need 12 notebooks.', history), false)
  assert.equal(check(request, 'We need 18 notebooks.', history), true)
  assert.equal(check(request, 'We need 3 notebooks per box.', history), false)
})

test('keep names attached to the action and its object across a correction', () => {
  const check = (text, source, prompt = 'Who signed the order?') =>
    analyze({ prompt, text, evidence: [{ text: source }] }).score >= 75
  const source = 'Kira signed the order. Ben signed the receipts.'
  assert.equal(check('Ben signed the order.', source), true)
  assert.equal(check('Kira signed the order.', source), false)
  assert.equal(check('Ben signed the receipts.', source), false)
  assert.equal(check('Ben signed the order.', 'Kira signed the order. Ben also signed the order.'), false)
  const prompt = 'Correction. Kira measured the patio and Ben measured the gate. Who measured the gate?'
  const history = [{ prompt: 'Kira measured the gate. Ben measured the patio.' }]
  assert.equal(analyze({ history, prompt, text: 'Kira measured the gate.' }).level, 'high')
  assert.notEqual(analyze({ history, prompt, text: 'Ben measured the gate.' }).level, 'high')
})
