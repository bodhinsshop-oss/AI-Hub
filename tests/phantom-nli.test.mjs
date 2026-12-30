import assert from 'node:assert/strict'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { available, inferPairs } from '../desktop/phantom-nli/index.mjs'

test('offline NLI returns null when the optional bundle is missing', async () => {
  const tempRoot = resolve(tmpdir())
  const directory = await mkdtemp(join(tempRoot, 'phantom-nli-test-'))
  try {
    const entry = join(directory, 'index.mjs')
    await copyFile(new URL('../desktop/phantom-nli/index.mjs', import.meta.url), entry)
    const isolated = await import(pathToFileURL(entry).href)
    assert.equal(isolated.available(), false)
    assert.equal(await isolated.inferPairs([]), null)
  } finally {
    if (dirname(resolve(directory)) === tempRoot) {
      await rm(directory, { recursive: true, force: true })
    }
  }
})

test('offline NLI classifies evidence and claims without network', { skip: !available() }, async (t) => {
  const offlineFetch = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Offline NLI should not use fetch')
  })
  const cases = [
    ['The office is open on Saturdays.', 'The office is closed on Saturdays.', 'contradiction'],
    [
      'The notebook connects to a display through its HDMI port.',
      'The notebook has an HDMI port.',
      'entailment',
    ],
    [
      'The notebook connects to a display through its HDMI port.',
      'The notebook weighs two pounds.',
      'neutral',
    ],
    ['Mia left her keys inside the house.', 'Mia took her keys with her.', 'contradiction'],
    ['Two buses stopped on Main Street.', 'There were buses on Main Street.', 'entailment'],
    ['Two buses stopped on Main Street.', 'The buses had Wi-Fi.', 'neutral'],
  ]
  const results = await inferPairs(cases.map(([premise, hypothesis]) => ({ premise, hypothesis })))
  assert.equal(results.length, cases.length)
  for (const [index, result] of results.entries()) {
    assert.deepEqual(Object.keys(result).sort(), ['contradiction', 'entailment', 'neutral'])
    const entries = Object.entries(result)
    const predicted = entries.reduce((best, entry) => (entry[1] > best[1] ? entry : best))[0]
    assert.equal(predicted, cases[index][2], cases[index][1])
    for (const probability of Object.values(result)) assert.ok(probability >= 0 && probability <= 1)
    assert.ok(Math.abs(Object.values(result).reduce((sum, probability) => sum + probability, 0) - 1) < 1e-6)
  }
  assert.equal(offlineFetch.mock.callCount(), 0)
})
