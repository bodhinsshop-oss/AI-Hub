// Replay the public fixtures through the packaged extension, including text
// extraction, history reconstruction, the worker and the painted meter.
// The browser is disposable. All three chat pages are supplied in memory.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unzipSync } from 'fflate'
import { chromium } from 'playwright'
import { digest } from './phantom-corpus.mjs'

const zip = await readFile(process.argv[2] || 'release/Phantom/Phantom-browser.zip')
assert.equal(digest(zip), '8147d665a2377175011838e84273ea7494b319f5ef252f6d0b91b148e4934a64')
const archive = unzipSync(zip)
assert.deepEqual(Object.keys(archive).sort(), [
  'background.js',
  'content.js',
  'icon128.png',
  'icon16.png',
  'icon32.png',
  'icon48.png',
  'manifest.json',
])
const report = JSON.parse(await readFile('docs/benchmarks/phantom-0.5.1.json', 'utf8'))
const rows = []
for (const group of ['terminal', 'conversation', 'generated3b', 'generated1b']) {
  const bytes = await readFile('tests/fixtures/phantom-v2/' + group + '.json')
  assert.equal(digest(bytes), report.sampleDigests[group])
  for (const [index, r] of JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')).entries()) {
    const [id, issue, , , simulated] = report.scores[group][index]
    assert.equal(id, r.id)
    assert.equal(issue, r.issue)
    assert(r.text.trim())
    rows.push({
      id,
      issue,
      simulated,
      turns: [...(r.history || []), r].map(({ prompt, text }) => ({
        prompt: prompt || '',
        text,
      })),
    })
  }
}
assert.equal(rows.length, 540)
const pages = [
  {
    name: 'ChatGPT',
    url: 'https://chatgpt.com/c/fixture',
    user: '<div data-message-author-role="user"></div>',
    assistant: '<div data-message-author-role="assistant"><p></p></div>',
  },
  {
    name: 'Claude',
    url: 'https://claude.ai/chat/fixture',
    user: '<div data-testid="user-message"></div>',
    assistant: '<div data-testid="assistant-message"><div class="font-claude-response"><p></p></div></div>',
  },
  {
    name: 'Gemini',
    url: 'https://gemini.google.com/app/fixture',
    user: '<user-query><span class="query-text"></span></user-query>',
    assistant:
      '<model-response><message-content><div class="model-response-text"><p></p></div></message-content></model-response>',
  },
]
const base = await mkdtemp(join(tmpdir(), 'phantom-replay-'))
const extension = join(base, 'extension')
const results = {}
try {
  await mkdir(extension)
  for (const [file, bytes] of Object.entries(archive)) await writeFile(join(extension, file), bytes)
  const browser = await chromium.launchPersistentContext(join(base, 'profile'), {
    channel: 'chromium',
    executablePath: process.env.PHANTOM_CHROMIUM,
    headless: true,
    args: [
      '--disable-background-networking',
      '--disable-sync',
      '--no-pings',
      '--host-resolver-rules=MAP * ~NOTFOUND',
      '--enable-unsafe-extension-debugging',
      '--disable-extensions-except=' + extension,
      '--load-extension=' + extension,
    ],
  })
  try {
    const unexpected = []
    await browser.route('**/*', (route) => {
      if (pages.some((p) => p.url === route.request().url()) && route.request().isNavigationRequest())
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><main></main>',
        })
      unexpected.push(route.request().resourceType())
      return route.abort()
    })
    const worker = browser.serviceWorkers()[0] || (await browser.waitForEvent('serviceworker'))
    const page = browser.pages()[0] || (await browser.newPage())
    page.setDefaultTimeout(10000)
    const cdp = await browser.browser().newBrowserCDPSession()
    const { targetInfos } = await cdp.send('Target.getTargets', { filter: [{ type: 'tab' }] })
    assert.equal(targetInfos.length, 1)
    const action = { id: new URL(worker.url()).hostname, targetId: targetInfos[0].targetId }
    const toggle = () => cdp.send('Extensions.triggerAction', action)
    for (const { name, url, user, assistant } of pages) {
      await page.goto(url)
      await page.bringToFront()
      const scores = []
      for (const { turns, id } of rows) {
        // Only the two visible fields are inserted, never the label or source attachments.
        await page.evaluate(
          ({ turns, user, assistant }) => {
            const chat = document.querySelector('main')
            chat.replaceChildren()
            for (const turn of turns) {
              for (const [shell, value] of [
                [user, turn.prompt],
                [assistant, turn.text],
              ]) {
                const template = document.createElement('template')
                template.innerHTML = shell
                let leaf = template.content.firstElementChild
                while (leaf.firstElementChild) leaf = leaf.firstElementChild
                leaf.textContent = value
                chat.append(template.content)
              }
            }
          },
          { turns, user, assistant },
        )
        await toggle()
        const label = await page.waitForFunction(
          (n) => {
            const bars = document.querySelectorAll('phantom-reply-score')
            if (bars.length !== n) return false
            const text = bars[n - 1].shadowRoot?.querySelector('button')?.getAttribute('aria-label')
            return text && /(?:\/100|No score|Check failed)$/.test(text) ? text : false
          },
          Math.min(10, turns.length),
        )
        const visible = await label.jsonValue()
        await label.dispose()
        assert(!visible.endsWith('Check failed'), id)
        const score = visible.endsWith('No score') ? null : Number(visible.match(/(\d+)\/100$/)[1])
        assert.equal(visible.includes('High risk'), score >= 75)
        scores.push(score)
        await toggle()
        await page.locator('phantom-review, phantom-reply-score').first().waitFor({ state: 'detached' })
        if (scores.length % 90 === 0) console.log(name, scores.length, 'of', rows.length)
      }
      const count = (issue, high) =>
        rows.filter((r, i) => r.issue === issue && scores[i] >= 75 === high).length
      results[name] = {
        tp: count(true, true),
        fn: count(true, false),
        fp: count(false, true),
        tn: count(false, false),
        noScore: scores.filter((v) => v === null).length,
        differences: rows.flatMap((r, i) =>
          r.simulated === scores[i] ? [] : [{ id: r.id, simulated: r.simulated, rendered: scores[i] }],
        ),
      }
      console.log(name, JSON.stringify({ ...results[name], differences: results[name].differences.length }))
    }
    assert.deepEqual(unexpected, [])
    const output = {
      zip: digest(zip),
      engine: browser.browser().version(),
      method: 'Same 540 cases rendered separately in three local plain-text chat layouts. No live providers.',
      results,
    }
    const directory = process.env.PHANTOM_OUT || '.test-artifacts/phantom-v2'
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, 'browser-replay.json'), JSON.stringify(output, null, 2) + '\n')
  } finally {
    await browser.close()
  }
} finally {
  await rm(base, { recursive: true, force: true, maxRetries: 4, retryDelay: 120 })
}
