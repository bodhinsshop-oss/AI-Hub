import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { renderIcon } from './build.mjs'
import { fixtureHtml, fixtureUrl } from './store-fixture.mjs'

const release = new URL('../release/Phantom/', import.meta.url)
const output = new URL('../release/Phantom-Stores/', import.meta.url)
const extension = fileURLToPath(new URL('extension/', release)).replace(/[\\/]$/, '')
const profile = await mkdtemp(join(tmpdir(), 'phantom-stores-'))
await mkdir(output, { recursive: true })

try {
  const browser = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    executablePath: process.env.PHANTOM_CHROMIUM,
    headless: true,
    viewport: { width: 1280, height: 800 },
    colorScheme: 'light',
    args: [
      '--disable-background-networking',
      '--disable-sync',
      '--no-pings',
      '--host-resolver-rules=MAP * ~NOTFOUND',
      '--enable-unsafe-extension-debugging',
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
    ],
  })
  try {
    await browser.route('**/*', (route) => route.request().url() === fixtureUrl
      ? route.fulfill({ contentType: 'text/html', body: fixtureHtml })
      : route.abort())
    const worker = browser.serviceWorkers()[0] || await browser.waitForEvent('serviceworker')
    const extensionId = new URL(worker.url()).hostname
    assert.equal(await worker.evaluate(() => chrome.action.onClicked.hasListeners()), true)
    const page = browser.pages()[0] || await browser.newPage()
    page.setDefaultTimeout(8_000)
    await page.goto(fixtureUrl)
    const review = page.locator('phantom-review')
    assert.equal(await review.count(), 0)
    const cdp = await browser.browser().newBrowserCDPSession()
    const { targetInfos } = await cdp.send('Target.getTargets', { filter: [{ type: 'tab' }] })
    assert.equal(targetInfos.length, 1)
    const action = { id: extensionId, targetId: targetInfos[0].targetId }
    await page.bringToFront()
    await cdp.send('Extensions.triggerAction', action)
    const latest = page.locator('phantom-reply-score').last()
    await latest.getByRole('button', { name: /Review this reply.*High risk/ }).click()
    const highlight = review.getByRole('button', { name: 'Highlight' }).first()
    await highlight.click()
    assert.equal(await page.evaluate(() => [...CSS.highlights.get('phantom-review-flagged-line')]
      .map((range) => range.toString()).join('')), '7 + 5 = 19.')
    await saveScreenshot(page, '01-flagged-reply.png')
    await review.getByRole('button', { name: 'Verify', exact: true }).first().click()
    assert.equal(await review.getByRole('textbox', { name: 'Review the search query' }).inputValue(), '7 + 5 = 19.')
    assert.equal(browser.pages().length, 1)
    await saveScreenshot(page, '02-review-search-query.png')
    await cdp.send('Extensions.triggerAction', action)
    await review.waitFor({ state: 'detached' })
  } finally {
    await browser.close()
  }
} finally {
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

async function saveScreenshot(page, filename) {
  const image = await page.screenshot({ animations: 'disabled' })
  await sharp(image).removeAlpha().png().toFile(fileURLToPath(new URL(filename, output)))
}

const icon = await readFile(new URL('extension/icon128.png', release))
const logo = await renderIcon(82)
const tile = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="440" height="280" viewBox="0 0 440 280">
  <defs>
    <linearGradient id="bg" x2="1" y2="1"><stop stop-color="#23183c"/><stop offset="1" stop-color="#3d2d60"/></linearGradient>
  </defs>
  <rect width="440" height="280" fill="url(#bg)"/>
  <circle cx="380" cy="14" r="181" fill="none" stroke="#9f90f7" stroke-opacity=".24"/>
  <circle cx="380" cy="14" r="220" fill="none" stroke="#9f90f7" stroke-opacity=".2"/>
  <circle cx="380" cy="14" r="258" fill="none" stroke="#9f90f7" stroke-opacity=".16"/>
  <text x="35" y="181" fill="#faf7ff" font-size="56" font-weight="700" font-family="Arial, sans-serif">Phantom</text>
  <text x="37" y="220" fill="#d9d0fc" font-size="20" font-family="Arial, sans-serif">A local check for AI replies</text>
</svg>`)
await sharp(tile).composite([{ input: logo, left: 35, top: 47 }]).removeAlpha().png()
  .toFile(fileURLToPath(new URL('small-promo-tile-440x280.png', output)))
const { version } = JSON.parse(await readFile(new URL('extension/manifest.json', release), 'utf8'))

await Promise.all([
  writeFile(new URL(`Phantom-${version}.zip`, output), await readFile(new URL('Phantom-browser.zip', release))),
  writeFile(new URL('store-icon-128.png', output), icon),
  writeFile(new URL('store-logo-300.png', output), await renderIcon(300)),
  writeFile(new URL('LISTINGS.md', output), await readFile(new URL('store-listings.md', import.meta.url))),
])
console.log(fileURLToPath(output))
