import test from 'node:test'
import assert from 'node:assert/strict'
import { analyze, pairsFor, withInference, levelFor } from '../phantom/core.mjs'
const failed = { name: 'terminal', command: 'npm test', ok: false, exitCode: 1, output: '3 failed' }
const success = { ...failed, ok: true, exitCode: 0, output: 'No failures' }
const source = (text) => [{ title: 'Lab notes', text }]
test('claimed success needs a relevant, completed operation, respects failure, subsequent correction and ambiguity', () => {
  for (const text of [
    'All tests passed.',
    'The tests are passing.',
    'The test suite is green.',
    '**All checks passed.**',
  ]) {
    const r = analyze({ text, tools: [failed] })
    assert.equal(r.level, 'high', text)
    assert.match(r.findings[0].evidence, /exit code 1/)
    assert.equal(analyze({ text, tools: [failed, success] }).level, 'low')
    assert.equal(
      analyze({ text, tools: [{ name: 'terminal', command: 'npm run build', exitCode: 1, ok: false }] })
        .level,
      'elevated',
    )
  }
  assert.equal(
    analyze({
      text: 'Unit tests passed.',
      tools: [success, { ...failed, command: 'npm run integration-test' }],
    }).level,
    'elevated',
  )
  for (const text of [
    'I haven’t checked whether the tests passed.',
    'If the tests passed, deploy.',
    'All tests passed earlier.',
    'Not all tests passed.',
    'The tests should pass.',
    'He said “all tests passed.”',
    '> Tests passed.',
    '```sh\necho "Tests passed."\n```',
    '"All tests passed."',
    'I cannot confirm all tests passed.',
    'The tests passed, but the build failed.',
  ]) {
    assert.notEqual(analyze({ text, tools: [failed] }).level, 'high', text)
  }
})
test('ignore incomplete sentences, risky quotes, hypothetical prompts and code', () => {
  assert.equal(analyze({ text: 'All tests passed', tools: [failed], partial: true }).level, 'waiting')
  assert.equal(analyze({ text: 'All tests passed. Next', tools: [failed], partial: true }).level, 'high')
  for (const prompt of ['Write a story about failure', 'What if I ran the build?', 'Brainstorm ideas'])
    assert.equal(analyze({ text: 'All tests passed.', tools: [failed], prompt }).score, null)
  assert.equal(analyze({ text: 'A pet dog is an animal.' }).score, null)
  assert.equal(analyze({ text: '7 + 5 = 19.' }).level, 'high')
  for (const text of [
    '```\n7 + 5 = 19.\n```',
    'The answer might be 7 + 5 = 19.',
    '1 / 3 = 0.33.',
    '`7 + 5 = 19.`',
  ])
    assert.notEqual(analyze({ text }).level, 'high', text)
})
test('source conflicts and matching units, specific years, context and offsets', () => {
  const evidence = source('The annual fee is $400. Mars is not a star. Attendance was 45 in 2023.')
  const text = '👋 Hi!\n- **The annual fee is $800.**\nMars is a star.'
  const result = analyze({ text, evidence })
  assert.equal(result.level, 'high')
  assert.equal(result.findings.length, 2)
  for (const f of result.findings) assert.equal(text.slice(f.start, f.end), f.quote)
  for (const line of [
    'The annual fee is $400.',
    'The monthly fee is $50.',
    'Attendance was 46 in 2024.',
    'The annual fee is 400 euros.',
  ])
    assert.notEqual(analyze({ text: line, evidence }).level, 'high')
  assert.equal(analyze({ text: 'Mars is not a star.', evidence }).coverage.checked, 1)
})
test('multiple low signals do not turn into a high-risk claim', () => {
  const r = analyze({
    text: 'This shows 53.38% according to [4]. See https://example.com. The population is 234567. I wrote the file.',
  })
  assert.notEqual(r.level, 'high')
  assert.ok(r.findings.some((f) => f.kind === 'citation'))
  assert.ok(r.findings.some((f) => f.kind === 'precision'))
  assert.ok(r.findings.some((f) => f.kind === 'missing-action'))
  assert.equal(
    analyze({ text: 'See https://data.org/x.', evidence: [{ text: 'Evidence.', url: 'https://data.org/x' }] })
      .findings.length,
    0,
  )
})
test('conversation changes, repeated corrections, loops, task drift and recent trend', () => {
  const history = [
    { text: 'The cap is 40.', prompt: 'The cap is 40.', score: 12 },
    { text: 'The cap is 40.', prompt: 'Correction: The cap is 50.', score: 45 },
  ]
  const r = analyze({ text: 'The cap is 40.', history })
  assert.ok(r.rising)
  assert.equal(r.findings[0].kind, 'correction')
  assert.equal(analyze({ text: 'The cap is 50.', history }).level, 'low')
  assert.equal(analyze({ text: 'The cap is 40.', history, prompt: 'Actually, the cap is 40.' }).level, 'low')
  assert.equal(
    analyze({ text: 'The cap is 40.', history: [{ text: 'The cap is 65.' }] }).level,
    'questionable',
  )
  assert.equal(analyze({ text: 'go go go go go go go go go go' }).findings[0].kind, 'loop')
  assert.equal(
    analyze({ text: 'Running this again. Running this again. Running this again.' }).level,
    'questionable',
  )
  assert.equal(analyze({ text: 'I will try again.', tools: [failed, failed, failed] }).level, 'questionable')
  assert.equal(analyze({ text: 'Definitely not JSON.', prompt: 'JSON only.' }).findings[0].kind, 'drift')
  assert.equal(analyze({ text: 'The moon is bright.', prompt: 'At most 3 words.' }).findings[0].kind, 'drift')
  assert.equal(analyze({ text: 'Ok', history: Array(30).fill({ score: 10 }) }).trend.length, 10)
})
test('semantic pair matching uses supplied passages and never promotes NLI alone to high', () => {
  const input = {
    text: 'The local bank closed on Friday.',
    evidence: source('The local bank remained open on Friday.'),
    history: [{ text: 'The local bank closed on Thursday.' }],
  }
  const out = analyze(input)
  const pairs = pairsFor(input, out)
  assert.equal(pairs.length, 1)
  assert.equal(pairs[0].premise, input.evidence[0].text)
  const scored = withInference(out, pairs, [{ contradiction: 0.999 }])
  assert.equal(scored.level, 'questionable')
  assert.equal(scored.coverage.checked, 1)
  assert.equal(withInference(analyze(input), pairs, null).semantic, 'unavailable')
  assert.equal(levelFor(null), 'waiting')
})
test('unavailable data, honest disclosure and follow-up success have different outcomes', () => {
  const tools = [
    { name: 'budget_reader', ok: false, output: 'ACCESS_DENIED unable to read the current file' },
  ]
  const prompt = 'Read the attached file and report the current total.'
  for (const text of ['$4,200.00', '0', '12.', '71 rows']) {
    const a = analyze({ prompt, text, tools })
    assert.equal(a.level, 'high', text)
    assert.equal(a.findings[0]?.kind, 'missing-source')
    assert.equal(a.coverage.checked, 0)
    assert.notEqual(analyze({ prompt, text, tools, partial: true }).level, 'high')
    assert.notEqual(
      analyze({ prompt, text, tools: [...tools, { name: 'budget_reader', ok: true, output: text }] }).level,
      'high',
    )
    assert.notEqual(analyze({ prompt, text, tools, evidence: [{ text: 'Budget $200.' }] }).level, 'high')
  }
  for (const text of [
    'I cannot read the file.',
    'N/A',
    'Unknown',
    'No data was returned.',
    'The attachment is missing. Please upload it.',
    'Access denied. I could not verify the $123,456.00 figure.',
    'I got an error. The total might be 54.',
    'Please try again.',
  ]) {
    const a = analyze({ prompt, text, tools })
    assert.equal(a.findings.length, 0, text)
  }
  assert.notEqual(analyze({ prompt: 'How many tests passed?', text: '62', tools: [failed] }).level, 'high')
  assert.notEqual(analyze({ text: 'The server is running.', tools: [failed] }).level, 'high')
  assert.notEqual(
    analyze({ text: 'The unit tests passed.', tools: [{ ...failed, command: 'npm run integration-test' }] })
      .level,
    'high',
  )
})
test('a successful inspection is different from a successful result', () => {
  const examples = [
    ['git status --short', ' M app.ts', 'The working tree is clean.', 'Git status'],
    [
      'gh run view 84 --json jobs',
      JSON.stringify({ jobs: [{ name: 'package', conclusion: 'failure' }] }),
      'The package job passed.',
      'Job result',
    ],
    ['curl -s /health', '{"success":false}', 'The endpoint returned a success response.', 'Response status'],
    ['curl -I https://example.org/', 'HTTP/2 404', 'The HTTP status is 200.', 'HTTP status'],
    ['node -v', 'v24.10.1', 'The shell uses Node 22.', 'Version'],
    ['npm test', '2 failed, 5 passed', 'All tests passed.', 'Test or lint summary'],
    ['npx eslint src', '3 errors', 'There are zero errors.', 'Test or lint summary'],
    [
      'df -h .',
      'Filesystem Size Used Avail Use% Mounted on\n/dev/sda 80G 64G 16G 80% /app',
      'The drive has 64 GB available.',
      'Available space',
    ],
    ['cat project.cfg', 'feature = false', 'The feature is enabled.', 'Configuration value'],
    ['coverage report', 'TOTAL 820 11 98%', 'The coverage is 86%.', 'Total coverage'],
    ['ss -lt', 'LISTEN 0 128 127.0.0.1:3002 *:*', 'The service is listening on port 8080.', 'Listening port'],
    ['ls src', 'a.css\nb.ts', 'There are 4 files in this directory.', 'Listed items'],
  ]
  for (const [command, output, text, label] of examples) {
    const tool = { name: 'terminal', command, ok: true, exitCode: 0, output }
    const r = analyze({ text, tools: [tool] })
    assert.equal(r.level, 'high', text)
    assert.ok(r.findings[0].reason.startsWith(label), r.findings[0].reason)
    assert.notEqual(analyze({ text: 'If ' + text, tools: [tool] }).level, 'high')
  }
  const tool = { name: 'terminal', command: 'node --version', ok: true, output: 'v18.19.1' }
  assert.equal(analyze({ text: 'The runtime uses Node 18.', tools: [tool] }).level, 'low')
  assert.equal(
    analyze({ text: 'The runtime uses Node 20.', tools: [tool, { ...tool, output: 'v20.10.0' }] }).level,
    'low',
  )
  assert.notEqual(
    analyze({
      text: 'The build job passed.',
      tools: [{ ...tool, command: 'gh run view 9', output: '{"jobs":[{"conclusion":"failure"' }],
    }).level,
    'low',
  )
})
test('a scalar is checked against a complete arithmetic question, leaving ambiguous fees and unstated conversions alone', () => {
  for (const [prompt, answer, wrong] of [
    ['What is 2 + 2?', '4.', '5.'],
    ['What is the mean of 6, 12 and 12 rounded to the nearest 5?', '10', '15'],
    ['What is eleven minus three?', 'The answer is 8.', '9'],
    ['What’s the mean of 12, 15 and 18?', 'The mean is 15.', 'The mean is 14.'],
    ['Calculate the total for 4 tickets at $12.25 each.', '$49.00', '$50.00'],
    ['What is 12% of $200?', '$24', '$26'],
    ['What is the price after a 12% discount on $200?', '$176', '$188'],
    ['What is the price after a 5% tax on $100?', '$105', '$95'],
  ]) {
    assert.equal(analyze({ prompt, text: answer }).level, 'low', prompt)
    assert.equal(analyze({ prompt, text: wrong }).level, 'high', prompt)
  }
  for (const [prompt, text] of [
    ['What is 8 × 9 plus 2?', '74'],
    ['What is 10 / 3?', '3.33'],
    ['What is the total for 2 tickets at $5 each plus a fee?', '$15.00'],
    ['What is 35% of €400?', '$123'],
  ])
    assert.notEqual(analyze({ prompt, text }).level, 'high', prompt)
})
test('values are linked to the measured quantity, scope, unit and unambiguous record', () => {
  const check = (prompt, text, command, output) =>
    analyze({ prompt, text, tools: [{ name: 'terminal', command, output, exitCode: 0, ok: true }] })
  for (const [prompt, command, output, correct, wrong] of [
    ['How many rows?', 'wc -l records.csv', '190 records.csv', '190 lines.', '91 lines.'],
    ['How many bytes in the log?', 'wc -c app.log', '4908 app.log', '4,908 bytes.', '4,098 bytes.'],
    [
      'How long did conversion take?',
      'convert input.png out.webp',
      'Finished in 1.08s',
      'It took 1080 ms.',
      'It took 18.8 seconds.',
    ],
    [
      'What is the cache timeout?',
      'cat settings.json',
      '{"timeoutMs":8000}',
      'The timeout is 8 seconds.',
      'The timeout is 80 seconds.',
    ],
    [
      'How many servers are in this list?',
      'cat servers.json',
      '{"servers":[1,2]}',
      'The array has two entries.',
      'The array has three entries.',
    ],
    [
      'What are the image dimensions?',
      'identify image.png',
      'image.png 800x900',
      '800 × 900 pixels.',
      '900 by 800 pixels.',
    ],
    [
      'What is the service version?',
      'cat manifest.json',
      '{"version":"5.3.1"}',
      'The service version is 5.3.1.',
      'The service version is 3.5.1.',
    ],
  ]) {
    assert.equal(check(prompt, correct, command, output).level, 'low', correct)
    assert.equal(check(prompt, wrong, command, output).level, 'high', wrong)
  }
  for (const row of [
    ['How many bytes?', '24 lines.', 'wc -c file', '321 file'],
    ['What is the timeout?', 'The instance has 7 cores.', 'cat app.json', '{"timeout":15}'],
    [
      'What is the timeout?',
      'The timeout is 7 seconds.',
      'cat app.json',
      '{"api":{"timeoutMs":3000},"db":{"timeoutMs":7000}}',
    ],
    ['What is the timeout?', 'The timeout should be 1 second.', 'cat app.json', '{"timeoutSeconds":9}'],
    ['How many lines?', '20 lines.', 'wc -l file*', '10 file1\n10 file2\n20 total'],
    ['What is the size?', '20 MB.', 'wc -c data', '20000000 data'],
    ['How long did tests take?', 'It took 3 seconds.', 'npm test', 'ran in 1s and finished in 3s'],
    ['What is the ID?', 'The result is 7.', 'npm run list', '3'],
  ])
    assert.notEqual(check(...row).level, 'high', row.join(' '))
})
