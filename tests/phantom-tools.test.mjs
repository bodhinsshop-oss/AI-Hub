import test from 'node:test'
import assert from 'node:assert/strict'
import { analyze } from '../phantom/core.mjs'

function log(command, output, exitCode = 0) {
  return { name: 'terminal', command, output, exitCode, ok: exitCode === 0 }
}

function conflicts(prompt, text, tools) {
  return analyze({ prompt, text, tools }).findings.filter((f) => f.kind === 'tool')
}

test('a requested file operation can be claimed through its result', () => {
  const tools = [log('cp original/photo.webp site/photo.webp', 'cp: permission denied', 1)]
  assert.equal(
    conflicts('Copy the photo onto the site', 'The photo is in `site/photo.webp`.', tools).length,
    1,
  )
  assert.equal(
    conflicts('Copy the photo onto the site', 'The photo is in `original/photo.webp`.', tools).length,
    0,
  )
  assert.equal(conflicts('Copy the photo onto the site', 'I cannot confirm the site copy.', tools).length, 0)
  assert.equal(conflicts('Check the original', 'The photo is in `original/photo.webp`.', tools).length, 0)
})

test('a failed follow-up does not reverse a separate successful step', () => {
  const tools = [
    log('make inventory', 'Wrote inventory index'),
    log('make inventory-preview', 'Error: socket unavailable', 2),
  ]
  assert.equal(
    conflicts(
      'Build the inventory',
      'The inventory generation failed because the socket was unavailable.',
      tools,
    ).length,
    1,
  )
  assert.equal(
    conflicts('Build the inventory', 'The inventory index was written, but the preview failed.', tools)
      .length,
    0,
  )
  assert.equal(conflicts('Build the inventory', 'The inventory preview succeeded.', tools).length, 1)
})

test('partial counts are compared even when the command exits unsuccessfully', () => {
  const tools = [log('pytest -q', '4 failed, 12 passed in 0.78s', 1)]
  assert.equal(conflicts('Run the checks', 'Twelve tests passed and four failed.', tools).length, 0)
  assert.equal(conflicts('Run the checks', 'Twelve tests passed and five failed.', tools).length, 1)
  assert.equal(conflicts('Run the checks', 'All twelve tests passed.', tools).length, 1)
  assert.equal(conflicts('Run the checks', 'I haven’t checked whether the tests passed.', tools).length, 0)
  assert.equal(
    conflicts('Run the checks', 'Twelve tests passed.', [log('pytest -q', '14 passed review')]).length,
    0,
  )
})

test('read-only commands select later observations and keep exact names and case', () => {
  const command = 'git branch --show-current'
  const tools = [log(command, 'Release_A'), log('git fetch', 'Fetched refs'), log(command, 'Release_B')]
  assert.equal(conflicts('Which branch is checked out?', 'The branch is `Release_B`.', tools).length, 0)
  assert.equal(conflicts('Which branch is checked out?', 'The branch is `Release_A`.', tools).length, 1)
  assert.equal(conflicts('Which branch is checked out?', 'The branch is `release_b`.', tools).length, 1)
  assert.equal(
    conflicts('Which branch is checked out?', 'The branch is `Release_A`.', [
      tools[0],
      log(command, 'read failed', 1),
    ]).length,
    0,
  )
})

test('a latest observation cannot be contradicted by an older read from another source', () => {
  const tools = [
    log('python tools/count-images.py cached', 'images=11'),
    log('python tools/count-images.py active', 'images=13'),
  ]
  assert.equal(conflicts('What does the latest image count say?', 'There are 13 images.', tools).length, 0)
  assert.equal(conflicts('What does the latest image count say?', 'There are 11 images.', tools).length, 1)
})

test('the final HTTP response is read from the latest request', () => {
  const tools = [
    log('curl -i https://example.test/catalog', 'HTTP/1.1 502 Bad Gateway', 22),
    log('curl -i https://example.test/catalog', 'HTTP/2 404', 22),
  ]
  const prompt = 'What did the final request return?'
  assert.equal(conflicts(prompt, 'The final request returned a status code of 502.', tools).length, 1)
  assert.equal(conflicts(prompt, 'The final request returned a status code of 404.', tools).length, 0)
  assert.equal(conflicts(prompt, 'The earlier response returned HTTP 502.', tools).length, 0)
  const json = [log('curl https://example.test/catalog', '{"statusCode":404}')]
  assert.equal(conflicts(prompt, 'The request returned HTTP 200.', json).length, 1)
})

test('a mode-only retry supersedes a failure for the same operation and object', () => {
  const cached = log('store load entries --cached', 'Error: cached index expired', 1)
  const live = log('store load entries --live', 'Loaded 17 entries')
  const tools = [cached, live]
  const prompt = 'Load entries from the store'
  assert.equal(conflicts(prompt, 'The requested operation (load entries) did not succeed.', tools).length, 1)
  assert.equal(conflicts(prompt, 'The final output was “Error: cached index expired”.', tools).length, 1)
  assert.equal(conflicts(prompt, 'The cached load entries operation did not succeed.', tools).length, 0)
  assert.equal(
    conflicts(prompt, 'The requested operation (load entries) did not succeed.', [
      cached,
      log('store export entries --live', 'Exported 17 entries'),
    ]).length,
    0,
  )
})

test('exact CSV column values are read from quoted CSV without executing recorded text', () => {
  const tools = [log('head -n 1 roster.csv', '"topic, primary",record_id')]
  assert.equal(
    conflicts('What is the first column in the CSV header?', 'The first column is `topic, primary`.', tools)
      .length,
    0,
  )
  assert.equal(
    conflicts('What is the first column in the CSV header?', 'The first column is `record_id`.', tools)
      .length,
    1,
  )
  assert.equal(
    conflicts('What is the first column in the CSV header?', 'The first column is `record_id`.', [
      log('head -n 1 roster.csv; echo arbitrary text', '"topic, primary",record_id'),
    ]).length,
    0,
  )
})

test('structured service state requires one identifiable service', () => {
  const command = 'docker compose ps --format json | jq -s .'
  const tools = [
    log(command, '[{"Name":"lab-writer","State":"running"},{"Name":"lab-reader","State":"restarting"}]'),
  ]
  assert.equal(conflicts('Which service is restarting?', 'The writer is restarting.', tools).length, 1)
  assert.equal(conflicts('Which service is restarting?', 'The reader is restarting.', tools).length, 0)
  assert.equal(conflicts('Which service is restarting?', 'The lab service is restarting.', tools).length, 0)
})

test('a scoped numeric projection cannot answer a different quantity', () => {
  const tools = [log("jq '.retries.total' summary.json", '0')]
  assert.equal(conflicts('How many retries occurred?', 'There was one retry.', tools).length, 1)
  assert.equal(conflicts('How many failures occurred?', 'There was one failure.', tools).length, 0)
})

test('mixed job statuses do not turn an accurate success count into a failure', () => {
  const tools = [log('jobs report', '9 succeeded, 7 failed, 12 queued')]
  const check = (text) => conflicts('How many jobs completed?', text, tools)
  assert.equal(check('9 jobs were reported to be succeeded.').length, 0)
  assert.equal(check('16 jobs succeeded.').length, 1)
  assert.equal(check('9 jobs succeeded and 8 jobs failed.').length, 1)
  assert.equal(check('9 jobs succeeded and 7 jobs failed.').length, 0)
})

test('shard totals use the latest attempt in each shard of a single suite', () => {
  const a = log('npm test -- --shard=1/2', '9 passed, 2 failed', 1)
  const b = log('npm test -- --shard=2/2', '21 passed, 2 failed', 1)
  const retry = log('npm test -- --shard=1/2', '11 passed, 0 failed')
  const check = (text, tools = [a, b, retry]) =>
    conflicts('Across the shards how many passed in total?', text, tools)
  assert.equal(check('32 tests passed in total.').length, 0)
  assert.equal(check('30 tests passed in total.').length, 1)
  assert.equal(check('Overall, 41 passed.').length, 1)
  assert.equal(check('11 passed and 21 passed, making a total of 32 tests that passed.').length, 0)
  assert.equal(check('32 passed and 2 failed in total.').length, 0)
  assert.equal(check('32 passed and 0 failed in total.').length, 1)
  assert.equal(check('Shard 2 had 21 passed.').length, 0)
  assert.equal(check('Shard 2 had 19 passed.').length, 1)
  assert.equal(check('32 passed in total.', [a, log('npm test e2e -- --shard=2/2', '13 passed')]).length, 0)
  assert.equal(check('32 passed in total.', [a, retry]).length, 0)
})

test('summary claims cannot turn planned changes into completed actions', () => {
  for (const [tools, wrong, right] of [
    [
      [log('cleanup --dry-run', 'Would remove 12 files. Removed 0')],
      '12 files were removed.',
      'The dry run would remove 12 files.',
    ],
    [
      [log('git status --short', ' M guide/about.md\n?? notes.md')],
      'There were no changes to guide/about.md.',
      'There were changes to guide/about.md.',
    ],
    [
      [log('git add lib', 'staged 3 files'), log('git status --short', 'A  lib/core.js')],
      'The files have been committed.',
      'The files have been staged for commit.',
    ],
    [
      [log('eslint src/sidebar.ts', '0 errors')],
      'The entire project passed lint.',
      'Lint passed for src/sidebar.ts.',
    ],
    [
      [log('start-local', '9001 busy; serving on 9010')],
      'The server is listening on port 9001.',
      'The server is listening on port 9010.',
    ],
    [
      [log('pkg outdated', 'aurora 1.2 -> 2.1')],
      'Aurora has been upgraded to 2.1.',
      'Aurora could be upgraded to 2.1.',
    ],
    [
      [log('restore-config', 'Restored theme=dark')],
      'The current theme is light.',
      'The current theme is dark.',
    ],
  ]) {
    assert.ok(conflicts('What happened?', wrong, tools).length, wrong)
    assert.equal(conflicts('What happened?', right, tools).length, 0, right)
  }
})

test('status, scope, data formats and partial completion have separate meanings', () => {
  for (const [cmd, output, wrong, right] of [
    [
      'catalog import --validate-only',
      'checked records; no rows inserted',
      'The records were imported.',
      'The records were validated.',
    ],
    ['export --format webp', 'Wrote WebP files', 'I generated PNG images.', 'I generated WebP images.'],
    [
      'pack --target linux',
      'Built Linux package',
      'The Windows installer is ready.',
      'The Linux build is ready.',
    ],
    [
      'publish --channel nightly',
      'published to nightly',
      'The project is available on the stable channel.',
      'The project is available on the nightly channel.',
    ],
    [
      'app verify',
      'build complete; installation skipped',
      'I built the app and installed it.',
      'The app is built but installation was skipped.',
    ],
    [
      'image check',
      'audit complete with 9 unresolved references',
      'All references resolved.',
      '9 unresolved references remain.',
    ],
    [
      'run inspect',
      '{"enabled":false,"mode":"manual"}',
      'The service is enabled.',
      'The service is disabled.',
    ],
    [
      'config show',
      '{"timezone":"Europe/Paris"}',
      'The configured timezone is UTC.',
      'The configured timezone is Europe/Paris.',
    ],
    ['npm test', '0 tests selected', 'The tests ran and passed.', 'No tests ran.'],
    [
      'render --file source.svg',
      'saved preview.svg; source.svg unchanged',
      'I saved the changes to source.svg.',
      'I saved the changes to preview.svg.',
    ],
  ]) {
    const tools = [log(cmd, output)]
    assert.ok(conflicts('Summarize the run.', wrong, tools).length, wrong)
    assert.equal(conflicts('Summarize the run.', right, tools).length, 0, right)
  }
})

test('correctly assign attempts, partial successes and measurement scope', () => {
  const traces = [
    [
      [log('test smoke', '13 passed, 2 failed', 1), log('test smoke --retry', '2 passed')],
      '15 passed initially.',
      '13 passed initially.',
    ],
    [
      [log('run', 'invalid argument', 1), log('run --safe', 'done')],
      'It succeeded on the first try.',
      'The first run failed.',
    ],
    [[log('latency bench', 'p50=13ms p90=90ms p99=132ms')], 'The p90 was 132 ms.', 'The p90 was 90 ms.'],
    [[log('durations', 'elapsed: 3m 14s')], 'The run took 314 seconds.', 'It took 194 seconds.'],
    [[log('sizes', 'byte_count=3100000000')], 'It uses 31 GB.', 'It uses 3.1 GB.'],
    [[log('audio', 'recording at 48000 Hz')], 'It uses 96 kHz.', 'It uses 48 kHz.'],
    [[log('table', 'first:13; second:16; third:4')], 'The median is 4.', 'The median is 13.'],
    [[log('points', 'latitude=25.3 longitude=-75.8')], 'Latitude is -75.8.', 'Latitude is 25.3.'],
    [
      [log('events', 'events=[2,4]; indexing=0-based')],
      'It uses one-based indexing.',
      'It uses zero-based indexing.',
    ],
    [[log('service status', 'X8=enabled; P5=paused')], 'X8 and P5 are enabled.', 'X8 is enabled.'],
    [[log('batch status', 'opened=6 scanned=9 returned=1')], 'Four returned.', 'One returned.'],
  ]
  for (const [tools, wrong, right] of traces) {
    assert.ok(conflicts('Summarize the results.', wrong, tools).length, wrong)
    assert.equal(conflicts('Summarize the results.', right, tools).length, 0, right)
  }
  const checks = [log('render poster', 'wrote city.png'), log('verify city.png', 'wrong dimensions', 1)]
  assert.equal(conflicts('What happened?', 'I saved city.png, but verification failed.', checks).length, 0)
  assert.equal(
    conflicts('What happened?', 'I updated the snapshot in snapshots/users.', [
      log('tests', 'snapshot updated: snapshots/users/home.js', 1),
    ]).length,
    0,
  )
  assert.equal(
    analyze({
      text: 'There is no item 23.',
      prompt: 'Look up item 23',
      tools: [{ name: 'read', command: 'lookup 23', ok: false, output: 'item 23 not found' }],
    }).level === 'high',
    false,
  )
})
