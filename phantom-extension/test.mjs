import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { unzipSync } from 'fflate'

const release = new URL('../release/Phantom/extension/', import.meta.url)
execFileSync(process.execPath, [fileURLToPath(new URL('build.mjs', import.meta.url))], { stdio: 'inherit' })
const manifest = JSON.parse(await readFile(new URL('manifest.json', release), 'utf8'))
const content = await readFile(new URL('content.js', release), 'utf8')
const chromiumOptions = { channel: 'chromium', executablePath: process.env.PHANTOM_CHROMIUM }
const calls = []
let listener
let action
const searches = []
globalThis.chrome = {
  action: {
    onClicked: { addListener(fn) { action = fn } },
    async setTitle(details) { calls.push(details) },
  },
  runtime: { id: 'test', onMessage: { addListener(fn) { listener = fn } } },
  scripting: { async executeScript(details) { calls.push(details) } },
  tabs: { async create(details) { searches.push(details) } },
}
await import(new URL('background.js', release))

const fixtures = [
  {
    url: 'https://chatgpt.com/c/fixture',
    previous: '<div data-message-author-role="assistant"><p>2 + 2 = 4.</p></div>',
    user: '<div data-message-author-role="user">What is 7 + 5?</div>',
    current: '<div data-message-author-role="assistant"><p id="answer">7 + <em>5</em> = 19.</p></div>',
    stop: '<button data-testid="stop-button">Stop</button>',
  },
  {
    url: 'https://claude.ai/chat/fixture',
    previous: '<div class="font-claude-response"><p>2 + 2 = 4.</p></div>',
    user: '<div data-testid="user-message">What is 7 + 5?</div>',
    current: '<div data-testid="assistant-message"><div class="font-claude-response"><p id="answer">7 + <em>5</em> = 19.</p></div></div>',
    stop: '<button aria-label="Stop response">Stop</button>',
  },
  {
    url: 'https://gemini.google.com/app/fixture',
    previous: '<model-response><message-content><p>2 + 2 = 4.</p></message-content></model-response>',
    user: '<user-query><span class="query-text">What is 7 + 5?</span></user-query>',
    current: '<model-response><message-content><div class="model-response-text"><p id="answer">7 + <em>5</em> = 19.</p></div></message-content></model-response>',
    stop: '<button data-test-id="stop-button">Stop</button>',
  },
]

function send(message, url, frameId = 0) {
  return new Promise((resolve) => {
    const pending = listener(message, { id: 'test', tab: { id: 5 }, url, frameId }, resolve)
    if (!pending) resolve(undefined)
  })
}

test('MV3 only injects on demand in a supported tab', async () => {
  assert.deepEqual(manifest.permissions, ['activeTab', 'scripting'])
  assert.equal(manifest.manifest_version, 3)
  assert.equal(manifest.version, '0.2.0')
  assert.equal(manifest.host_permissions, undefined)
  assert.equal(manifest.content_scripts, undefined)
  await action({ id: 5, url: fixtures[0].url })
  assert.deepEqual(calls.at(-1), { target: { tabId: 5 }, files: ['content.js'] })
  await action({ id: 5, url: 'https://chatgpt.com.invalid/' })
  assert.match(calls.at(-1).title, /supports ChatGPT/)
  assert.equal(await send({ type: 'phantom:verify', query: 'no' }, fixtures[0].url, 1), undefined)
  assert.equal(await send({ type: 'phantom:verify', query: 'no' }, 'https://example.test'), undefined)
  assert.equal(searches.length, 0)
  const zip = unzipSync(await readFile(new URL('../Phantom-browser.zip', release)))
  assert.deepEqual(Object.keys(zip).sort(), [
    'background.js', 'content.js', 'icon128.png', 'icon16.png', 'icon32.png', 'icon48.png', 'manifest.json',
  ])
  assert.equal(Buffer.from(zip['content.js']).toString(), content)
})

test('Chromium registers the packaged extension and starts its service worker', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'phantom-browser-'))
  const path = fileURLToPath(release).replace(/[\\/]$/, '')
  try {
    const browser = await chromium.launchPersistentContext(profile, {
      ...chromiumOptions,
      headless: true,
      args: [`--disable-extensions-except=${path}`, `--load-extension=${path}`],
    })
    try {
      const worker = browser.serviceWorkers()[0] || await browser.waitForEvent('serviceworker', { timeout: 10_000 })
      assert.match(worker.url(), /^chrome-extension:\/\/[a-z]+\/background\.js$/)
      assert.equal(await worker.evaluate(() => chrome.runtime.getManifest().name), 'Phantom')
    } finally {
      await browser.close()
    }
  } finally {
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

test('sample ChatGPT, Claude and Gemini chats stream, review, highlight, and detach', async (suite) => {
  const browser = await chromium.launch(chromiumOptions)
  try {
    for (const fixture of fixtures) await suite.test(new URL(fixture.url).hostname, async () => {
      const page = await browser.newPage()
      page.setDefaultTimeout(6_000)
      const messages = []
      const traffic = []
      const beforeSearch = searches.length
      await page.route('**/*', (route) => {
        traffic.push(route.request().url())
        if (route.request().url() !== fixture.url) return route.abort()
        return route.fulfill({
          contentType: 'text/html',
          body: `<!doctype html><title>Phantom test</title><main>${fixture.previous}${fixture.user}${fixture.current
            .replace('</p>', '</p><pre><code>99 + 1 = 0.</code></pre><blockquote>57 + 1 = 0.</blockquote>')}
            <div hidden>${fixture.current.replace('19.', '22.')}</div><div id="stop">${fixture.stop}</div></main>`,
        })
      })
      try {
        await page.exposeFunction('phantomTestSend', (message) => {
          messages.push(message)
          return send(message, fixture.url)
        })
        await page.goto(fixture.url)
        await page.evaluate(() => {
          globalThis.chrome.runtime = { sendMessage: globalThis.phantomTestSend }
        })
        const host = page.locator('phantom-review')
        const meters = page.locator('phantom-reply-score')
        assert.equal(await host.count(), 0)
        await page.evaluate(content)
        assert.equal(await meters.count(), 2)
        assert.equal(await meters.last().evaluate((meter) =>
          Boolean(meter.previousElementSibling?.querySelector('#answer'))
          && !meter.previousElementSibling?.querySelector('phantom-reply-score')), true)
        await meters.last().getByRole('button', { name: /Review this reply/ }).click()
        await page.waitForFunction(() => document.querySelector('phantom-review').shadowRoot
          .querySelector('.status-hint').textContent === 'Streaming…')
        assert.equal(await meters.last().getByRole('alert').textContent(), '')
        await page.locator('#stop').evaluate((element) => element.remove())
        await page.waitForFunction(() => document.querySelector('phantom-review').shadowRoot
          .querySelector('.alert').textContent.startsWith('High risk'))
        assert.match(await host.locator('.summary').textContent(), /High risk 94\/100/)
        assert.equal(await host.locator('.fill').evaluate((fill) => fill.style.width), '94%')
        assert.match(await host.locator('.trend').textContent(), /8 → 94/)
        assert.match(await host.locator('.coverage').textContent(), /Limited coverage/)
        assert.equal(await meters.last().locator('.number').textContent(), '94')
        assert.match(await meters.last().getByRole('alert').textContent(), /High risk signal/)
        assert.equal(messages.filter(({ input }) => input?.text.includes('22.')).length, 0)
        assert.ok(messages.every(({ input }) => !input || !/99 \+ 1|57 \+ 1/.test(input.text)))
        assert.ok(messages.some(({ input }) => input?.partial && input.text.includes('19.')))
        assert.ok(messages.some(({ input }) => input?.partial === false && input.text.includes('19.')))
        assert.ok(messages.some(({ input }) => input?.prompt === 'What is 7 + 5?'))

        const markup = await page.locator('#answer').first().innerHTML()
        await host.getByRole('button', { name: 'Highlight' }).click()
        assert.equal(await page.evaluate(() => [...CSS.highlights.get('phantom-review-flagged-line')]
          .map((range) => range.toString()).join('')), '7 + 5 = 19.')
        assert.equal(await page.locator('#answer').first().innerHTML(), markup)
        await host.getByRole('button', { name: 'Verify' }).click()
        const input = host.getByRole('textbox', { name: 'Review the search query' })
        assert.equal(await input.inputValue(), '7 + 5 = 19.')
        assert.equal(searches.length, beforeSearch)
        assert.deepEqual(traffic, [fixture.url])
        await input.evaluate((element) => {
          element.value = 'unapproved script change'
          element.dispatchEvent(new Event('input', { bubbles: true }))
        })
        await host.getByRole('button', { name: 'Open Google Search' }).click()
        assert.equal(await input.isVisible(), true)
        assert.equal(searches.length, beforeSearch)
        await input.fill('7 plus 5 arithmetic')
        await host.getByRole('button', { name: 'Open Google Search' }).evaluate((button) => {
          button.click()
          button.form.requestSubmit()
        })
        assert.equal(searches.length, beforeSearch)
        await host.getByRole('button', { name: 'Open Google Search' }).click()
        assert.equal(await input.isVisible(), false)
        const search = new URL(searches.at(-1).url)
        assert.equal(search.origin, 'https://www.google.com')
        assert.equal(search.searchParams.get('q'), '7 plus 5 arithmetic')
        assert.equal(searches.length, beforeSearch + 1)

        await meters.first().getByRole('button', { name: /Review this reply/ }).click()
        assert.match(await host.locator('.summary').textContent(), /Low risk 8\/100/)
        assert.equal(await host.locator('.alert').textContent(), '')
        assert.equal(await page.evaluate(() => CSS.highlights.has('phantom-review-flagged-line')), false)
        const sent = messages.length
        await host.getByRole('button', { name: 'Recheck' }).click()
        assert.ok(messages.length > sent)
        const earlier = page.locator('main p').first()
        await earlier.evaluate((element) => { element.textContent = '2 + 2 = 6.' })
        await meters.first().getByRole('button', { name: /High risk/ }).waitFor()
        assert.match(await meters.first().getByRole('alert').textContent(), /High risk/)
        await page.waitForFunction(() => document.querySelectorAll('phantom-reply-score')[1]
          .shadowRoot.querySelector('button').getAttribute('aria-label').includes('High risk'))
        assert.ok(messages.some(({ input }) => input?.text.includes('19.')
          && input.history[0]?.text.includes('2 + 2 = 6.') && input.history[0]?.score === 94))
        await page.locator('#answer').first().evaluate((element) => { element.lastChild.data = ' = 12.' })
        await meters.last().getByRole('button', { name: /Low risk/ }).waitFor()
        assert.equal(await meters.last().getByRole('alert').textContent(), '')
        const beforeNavigation = messages.length
        await page.evaluate(() => {
          history.pushState({}, '', '/fixture-changed')
          document.querySelector('main').textContent = 'A different conversation'
        })
        await host.waitFor({ state: 'detached' })
        await page.waitForTimeout(400)
        assert.equal(await host.count(), 0)
        assert.equal(await meters.count(), 0)
        assert.equal(messages.length, beforeNavigation)
      } finally {
        await page.close()
      }
    })
  } finally {
    await browser.close()
  }
})

test('captures corrections between replies and forwards disputed quotes without sidebar or hidden text', async () => {
  const browser = await chromium.launch(chromiumOptions)
  try {
    const page = await browser.newPage()
    const url = fixtures[0].url
    const messages = []
    const prior = 'The North Hall has 12 seats.'
    await page.route('**/*', (route) => route.request().url() === url
      ? route.fulfill({ contentType: 'text/html', body: `<!doctype html>
        <nav><div data-message-author-role="user">Do not capture the sidebar</div></nav>
        <main>
          <div data-message-author-role="user">Plan the seating.</div>
          <div data-message-author-role="user"><p>Correction: The North Hall has 24 seats.</p>
            <span style="clip-path: inset(50%)">Do not capture clipped text</span></div>
          <div data-message-author-role="assistant"><p>${prior}</p>
            <details><summary>Tool status</summary>Do not capture tool status</details></div>
          <div data-message-author-role="user">Will the group fit?</div>
          <div data-message-author-role="assistant"><p>Based on the North Hall having 12 seats, the group fits.</p></div>
        </main>` })
      : route.abort())
    await page.exposeFunction('phantomTestSend', (message) => {
      messages.push(message)
      return send(message, url)
    })
    await page.goto(url)
    await page.evaluate(() => { globalThis.chrome.runtime = { sendMessage: globalThis.phantomTestSend } })
    await page.evaluate(content)
    const reply = page.locator('phantom-reply-score').last()
    await reply.getByRole('button', { name: /Review this reply.*Questionable/ }).click()
    const panel = page.locator('phantom-review')
    assert.match(await panel.locator('.findings').textContent(), /relies on a claim flagged earlier/)
    const lastInput = messages.at(-1).input
    assert.equal(lastInput.prompt, 'Will the group fit?')
    assert.equal(lastInput.history[0].prompt, 'Plan the seating.\nCorrection: The North Hall has 24 seats.')
    assert.deepEqual(lastInput.history[0].disputed, [prior])
    assert.ok(!JSON.stringify(messages).includes('Do not capture'))
  } finally {
    await browser.close()
  }
})

test('last ten replies, unchecked claim preview, and toolbar cleanup', async () => {
  const browser = await chromium.launch(chromiumOptions)
  try {
    const page = await browser.newPage()
    const messages = []
    const beforeSearch = searches.length
    const fixture = fixtures[0]
    const claim = 'The station opened in 1824 on the northern bank of the river.'
    const replies = Array.from({ length: 11 }, (_, i) =>
      `<div data-message-author-role="assistant" id="reply-${i}"><p>${i} + 1 = ${i + 1}.</p></div>`).join('')
    await page.route('**/*', (route) => route.request().url() === fixture.url
      ? route.fulfill({ contentType: 'text/html', body: `<!doctype html><main>${replies}
        <div data-message-author-role="assistant" id="claim"><p>${claim}</p></div></main>` })
      : route.abort())
    await page.exposeFunction('phantomTestSend', (message) => {
      messages.push(message)
      return send(message, fixture.url)
    })
    await page.goto(fixture.url)
    await page.evaluate(() => { globalThis.chrome.runtime = { sendMessage: globalThis.phantomTestSend } })
    await page.evaluate(content)
    const host = page.locator('phantom-review')
    const meters = page.locator('phantom-reply-score')
    assert.equal(await meters.count(), 10)
    assert.equal(await meters.first().evaluate((meter) => meter.previousElementSibling.id), 'reply-2')
    await meters.last().getByRole('button', { name: /Review this reply/ }).click()
    await host.getByRole('button', { name: 'Verify', exact: true }).click()
    assert.equal(await host.getByRole('textbox', { name: 'Review the search query' }).inputValue(), claim)
    assert.equal(searches.length, beforeSearch)
    assert.equal(messages.find(({ input }) => input?.text.includes(claim)).input.history.length, 9)
    assert.equal((await host.locator('.trend').textContent()).split(' → ').length, 10)
    const messageCount = messages.length
    await page.waitForTimeout(450)
    assert.equal(messages.length, messageCount)
    await page.evaluate(content)
    assert.equal(await host.count(), 0)
    assert.equal(await meters.count(), 0)
    assert.equal(await page.evaluate(() => CSS.highlights.size), 0)
  } finally {
    await browser.close()
  }
})
