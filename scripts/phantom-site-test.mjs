import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { join, resolve, sep, extname } from 'node:path'
import { chromium } from 'playwright'
const base = resolve('site')
const folder = resolve('.test-artifacts/phantom-v2/site')
await mkdir(folder, { recursive: true })
const browser = await chromium.launch({ channel: 'chromium', executablePath: process.env.PHANTOM_CHROMIUM })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text().slice(0, 200))
  })
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.woff2': 'font/woff2',
    '.svg': 'image/svg+xml',
    '.webp': 'image/webp',
  }
  const origin = 'https://ai.bodhin.org'
  const requests = []
  await page.route('**/*', async (route) => {
    const u = new URL(route.request().url())
    requests.push(u.pathname)
    if (u.origin !== origin) {
      errors.push('Unexpected origin')
      return route.abort()
    }
    const file = resolve(base, '.' + u.pathname + (u.pathname.endsWith('/') ? 'index.html' : ''))
    if (!file.startsWith(base + sep)) return route.abort()
    try {
      await route.fulfill({ body: await readFile(file), contentType: types[extname(file)] })
    } catch {
      errors.push('Missing ' + u.pathname)
      await route.abort()
    }
  })
  for (const width of [1440, 960, 768, 390, 320]) {
    await page.setViewportSize({ width, height: width > 800 ? 950 : 880 })
    for (const path of ['/', '/hub/', '/phantom/']) {
      await page.goto(origin + path)
      await page.evaluate(() => document.fonts.ready)
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        true,
        'Overflow ' + path + ' ' + width,
      )
      if (path !== '/phantom/') {
        assert.ok(await page.locator('a[href^="/phantom/"]').count())
        continue
      }
      if ([1440, 390].includes(width))
        await page.screenshot({ path: join(folder, 'phantom-' + width + '.png') })
      // Include late font and favicon requests in navigation, then require
      // zero requests during the interactive checks.
      await page.waitForLoadState('networkidle')
      const count = requests.length
      for (const topic of ['agent', 'record', 'math']) {
        await page.locator('[data-example=' + topic + ']').click()
        assert.match(await page.locator('#status').innerText(), /High risk/, topic)
        await page.locator('#correct').click()
        assert.match(await page.locator('#status').innerText(), /Low risk/, topic)
      }
      await page.locator('#reply').fill('I do not know.')
      assert.match(await page.locator('#status').innerText(), /Unchecked/)
      const settings = page.getByRole('group', { name: 'Try an alert threshold' })
      assert.equal(await settings.getByRole('radio').count(), 6)
      const expected = [
        [75, 80, 26],
        [50, 126, 61],
        [60, 86, 29],
        [85, 52, 9],
        [90, 42, 5],
        [95, 2, 2],
      ]
      for (const [level, tp, fp] of expected) {
        const radio = settings.getByRole('radio', { name: String(level), exact: true })
        if (level === 75) assert.equal(await radio.isChecked(), true)
        else await radio.check()
        assert.equal(await page.locator('#caught').evaluate((e) => e.value), tp)
        assert.equal(await page.locator('#false').evaluate((e) => e.value), fp)
        assert.match(await page.locator('#hits').innerText(), new RegExp('^' + tp + ' of 247'))
        assert.match(await page.locator('#false-alarms').innerText(), new RegExp('^' + fp + ' of 293'))
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true)
        if (level === 85) {
          assert.match(
            await page.locator('#delta').innerText(),
            /28 fewer errors and triggers 17 fewer false alarms/,
          )
          if ([1440, 390, 320].includes(width)) {
            await page.emulateMedia({ reducedMotion: 'reduce' })
            await page
              .locator('#results')
              .screenshot({ path: join(folder, 'results-' + width + '.png'), animations: 'disabled' })
            await page.emulateMedia({ reducedMotion: 'no-preference' })
          }
        }
      }
      await settings.getByRole('radio', { name: '95', exact: true }).press('ArrowLeft')
      assert.equal(await page.locator('#caught').evaluate((e) => e.value), 42)
      assert.deepEqual(requests.slice(count), [], 'Interaction requested ' + requests.slice(count).join(', '))
      assert.equal(await page.locator('a[href$="Phantom-Browser.zip"]').count(), 1)
      assert.equal(await page.locator('a[href$=".tgz"]').count(), 1)
    }
    console.log('Layout and local interaction OK at', width)
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
