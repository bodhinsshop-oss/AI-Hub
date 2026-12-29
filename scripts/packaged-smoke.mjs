import { _electron as electron } from 'playwright'
import { resolve, join } from 'node:path'
import { mkdtemp, mkdir, writeFile, readFile, unlink } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
const dir = process.env.AI_HUB_UPGRADE_PROFILE || (await mkdtemp(join(tmpdir(), 'aihub-packaged-')))
const output = resolve('.test-artifacts')
await mkdir(output, { recursive: true })
const normalEnv = { ...process.env }
for (const key of Object.keys(normalEnv)) {
  if (key.toLowerCase() === 'path') {
    normalEnv[key] = normalEnv[key]
      .split(';')
      .filter((p) => !p.includes('OpenAI.Codex_') && !p.toLowerCase().includes('codex'))
      .join(';')
  }
  if (/^CODEX_|^AI_HUB_|^ELECTRON_RUN_AS_NODE|^OPENAI_/.test(key)) delete normalEnv[key]
}
const app = await electron.launch({
  executablePath: resolve(process.argv[2]),
  args: ['--user-data-dir=' + dir],
  env: normalEnv,
  timeout: 30000,
})
try {
  const w = await app.firstWindow()
  const appInfo = await app.evaluate(({ app }) => [app.isPackaged, app.getVersion(), app.getPath('userData')])
  console.log('Packaged', appInfo[0], appInfo[1], 'isolated profile', appInfo[2] === dir)
  assert.equal(appInfo[0], true)
  assert.equal(appInfo[2], dir)
  await w.locator('.composer').waitFor({ timeout: 10000 })
  const get = () => w.evaluate(async () => (await window.hub.invoke('view')).value)
  const deadline = Date.now() + 20000
  let d = await get()
  while (Date.now() < deadline && d.providers.some((p) => p.status === 'checking')) {
    await w.waitForTimeout(250)
    d = await get()
  }
  console.log(
    'Available',
    d.providers.filter((p) => p.status === 'ready').map((p) => [p.name, p.models.length]),
  )
  assert.ok(d.providers.find((p) => p.type === 'ollama').models.length > 0)
  if (process.argv.includes('--seed-upgrade')) {
    const fixture = await w.evaluate(async () => {
      await window.hub.invoke('settings', {
        memory: 'Synthetic upgrade check',
        permissions: { browser: 'deny', app: 'ask' },
        paidCap: 0.73,
        sliders: { intelligence: 40 },
      })
      const current = (await window.hub.invoke('view')).value.current
      await window.hub.invoke('thread', {
        id: current,
        title: 'Migration fixture',
        localOnly: true,
        mode: 'manual',
        selected: ['ollama::llama3.2:1b'],
        starred: true,
      })
      const sent = await window.hub.invoke('send', {
        id: current,
        text: 'Reply with the word ready.',
        files: [],
      })
      if (!sent.ok) throw Error(sent.error)
      return current
    })
    const until = Date.now() + 90000
    let completed
    do {
      await w.waitForTimeout(250)
      d = await get()
      completed = d.threads.find((t) => t.id === fixture)?.turns.at(-1)
    } while (Date.now() < until && (!completed || d.running.length || completed.status === 'running'))
    assert.equal(d.running.length, 0)
    assert.equal(completed.status, 'done', completed.error)
    assert.ok(completed.replies[0]?.text.trim())
    await w.evaluate(() => window.hub.invoke('new', {}))
    console.log('PASS: seeded old version with local reply, star, model choice, grants, budget and memory')
  }
  if (!process.argv.includes('--seed-upgrade')) {
    if (process.argv.includes('--verify-upgrade')) {
      assert.equal(d.settings.memory, 'Synthetic upgrade check')
      const prior = d.threads.find((t) => t.title === 'Migration fixture')
      assert.ok(prior?.starred && prior.localOnly && prior.mode === 'manual')
      assert.equal(prior.selected[0], 'ollama::llama3.2:1b')
      assert.equal(prior.turns[0].status, 'done')
      assert.ok(prior.turns[0].replies[0].text.length > 0)
      assert.equal(prior.turns[0].sliders, undefined)
      assert.equal(d.settings.paidCap, 0.73)
      assert.equal(d.settings.permissions.browser, 'deny')
      assert.equal(d.settings.autoGB, undefined)
      assert.equal(d.settings.sliders, undefined)
      await w.evaluate((id) => window.hub.invoke('thread', { id, localOnly: false }), d.current)
      console.log('PASS: prior settings retained and new defaults applied')
    }
    if (d.providers.find((p) => p.id === 'codex').status !== 'ready')
      console.log('Codex:', d.providers.find((p) => p.id === 'codex').error)
    await w.waitForFunction(() => Number(getComputedStyle(document.querySelector('.welcome')).opacity) > 0.98)
    await w.waitForTimeout(800)
    await w.screenshot({ path: join(output, 'packaged.png') })
    await w.locator('.composer textarea').fill('Design a small app with local AI and project folders.')
    await w.locator('.previewRoute').waitFor({ timeout: 5000 })
    await w.waitForTimeout(350)
    await w.screenshot({ path: join(output, 'preview.png') })
    assert.equal(await w.locator('input[type=range], .modeRow, .modelButton, .controlDialog').count(), 0)
    assert.equal(d.usage.requests, (await get()).usage.requests)
    const predicted = await w.locator('.previewRoute').innerText()
    assert.match(predicted, /Likely route/)
    console.log('Route', predicted.replaceAll('\n', ' '))
    const type = (text) => w.locator('.composer textarea').fill(text)
    const waitForRoute = (label) =>
      w.locator('.previewRoute').filter({ hasText: label }).waitFor({ timeout: 5000 })
    if (d.providers.find((p) => p.id === 'codex').models.some((m) => m.id === 'gpt-6.3-astra')) {
      await type('Please use GPT 6.3 Astra for this: hi')
      await waitForRoute('GPT-6.3 Astra')
      await type('Ask ChatGPT and Ollama to draft independent answers.')
      await waitForRoute('Compare')
      await type('Ask ChatGPT and Ollama to work together on one answer.')
      await waitForRoute('Team')
    }
    await type('Use a local model only: Design a complex database migration.')
    await w.locator('.previewRoute[title*="Local"]').waitFor({ timeout: 5000 })
    await type('Use Gemini for this: hi')
    await waitForRoute('Gemini unavailable')
    await type('Design a small app with local AI and project folders.')
    await waitForRoute('Likely route')
    console.log('PASS: per-request model selection, local requests, unavailable model and named groups')
    await w.locator('.chatTitle').click()
    await w.getByRole('button', { name: 'Chat mode', exact: true }).click()
    await w.locator('.chatModeGrid').waitFor()
    await w.waitForTimeout(350)
    await w.screenshot({ path: join(output, 'packaged-modes.png') })
    await w.keyboard.press('Escape')
    await w.locator('.privacy').click()
    await w.locator('.previewRoute[title*="Local"]').waitFor({ timeout: 5000 })
    assert.equal((await get()).usage.requests, d.usage.requests)
    console.log('PASS: real connections, local encoder, live route preview, modes, local-only preview')
    if (process.argv.includes('--local-app')) {
      assert.equal(process.platform, 'win32')
      assert.equal((await get()).threads.find((t) => t.id === d.current).localOnly, true)
      // A private test app leaves one receipt then exits. Never approve a
      // different target, a web request or an arbitrary shell command.
      const folder = await mkdtemp(join(tmpdir(), 'HubLaunch-'))
      const exe = join(folder, 'Workshop.exe')
      const cs = join(folder, 'Workshop.cs')
      const receipt = join(folder, 'opened.txt')
      const content =
        'using System.IO; using System; class Workshop { static void Main(){ File.AppendAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"opened.txt"),"opened"); } }'
      await writeFile(cs, content)
      try {
        execFileSync(
          join(process.env.WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
          ['/nologo', '/target:winexe', '/out:' + exe, cs],
          { windowsHide: true },
        )
        const ollama = d.providers.find((p) => p.id === 'ollama')
        const pin = ollama.models.find((m) => m.id === 'qwen3-vl:4b-instruct')
        assert.ok(pin?.local)
        await w.evaluate(
          async ({ id, selected }) => window.hub.invoke('thread', { id, mode: 'manual', selected }),
          { id: d.current, selected: ['ollama::' + pin.id] },
        )
        await w.getByRole('button', { name: 'Tools', exact: true }).click()
        await type('Launch the app at ' + exe + ' using the app tool.')
        await waitForRoute(pin.id)
        await w.getByRole('button', { name: 'Send message' }).click()
        const end = Date.now() + 95000
        let turn,
          opened = ''
        while (Date.now() < end) {
          const cur = await get()
          const pending = cur.prompts[0]
          turn = cur.threads.find((t) => t.id === d.current).turns.at(-1)
          opened = await readFile(receipt, 'utf8').catch(() => '')
          if (pending) {
            assert.equal(pending.type, 'action')
            assert.equal(pending.action.type, 'app')
            assert.equal(pending.action.path, exe)
            assert.equal(opened, '')
            await w.getByRole('button', { name: 'Allow once', exact: true }).click()
          }
          if (turn && !cur.running.length && (opened || turn.status !== 'done' || !turn.actions.length)) break
          await w.waitForTimeout(160)
        }
        assert.equal(turn?.status, 'done', turn?.error)
        assert.equal(turn.actions.length, 1)
        assert.equal(turn.actions[0].status, 'done')
        assert.equal(turn.replies.length, 1)
        assert.equal(turn.replies[0].billing, 'local')
        assert.equal(opened, 'opened')
        console.log('PASS: Local only launched one approved Windows test app and confirmed its receipt')
        if (process.argv.includes('--local-web')) {
          await w.evaluate(async () => window.hub.invoke('new', {}))
          d = await get()
          await w.getByRole('switch', { name: 'Local only', checked: false }).click()
          await w.getByRole('switch', { name: 'Local only', checked: true }).waitFor()
        }
      } finally {
        for (const file of [exe, cs, receipt]) await unlink(file).catch(() => {})
      }
    }
    if (process.argv.includes('--local-web')) {
      const code = randomBytes(5).toString('hex')
      let hits = 0
      const site = createServer((_request, res) => {
        hits++
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        res.end('<h1>Workshop</h1><p>The check-in word is ' + code + '</p>')
      })
      await new Promise((r) => site.listen(0, '127.0.0.1', r))
      const url = 'http://127.0.0.1:' + site.address().port + '/workshop'
      try {
        assert.equal((await get()).threads.find((t) => t.id === d.current).localOnly, true)
        await w.getByRole('button', { name: 'Tools', exact: true }).click()
        await w.locator('.toolButton[aria-pressed="true"]').waitFor({ timeout: 5000 })
        const chatId = d.current
        if (process.argv.includes('--greet-first')) {
          await type('hi')
          await waitForRoute('llama3.2:1b')
          await w.getByRole('button', { name: 'Send message' }).click()
          const end = Date.now() + 50000
          let greeting
          while (Date.now() < end) {
            const cur = await get()
            assert.equal(cur.current, chatId)
            assert.equal(cur.prompts.length, 0)
            greeting = cur.threads.find((t) => t.id === chatId).turns.at(-1)
            if (greeting?.text === 'hi' && !cur.running.length) break
            await w.waitForTimeout(120)
          }
          assert.equal(greeting?.status, 'done', greeting?.error)
          assert.equal(greeting.tools, true)
          assert.equal(greeting.profile.toolPrompt, false)
          assert.deepEqual(greeting.actions, [])
          assert.equal(greeting.replies[0].model, 'llama3.2:1b')
          assert.equal(greeting.replies[0].billing, 'local')
          assert.doesNotMatch(greeting.replies[0].text, /can(?:not|'t|’t)|aiHubAction|unable to/i)
          assert.equal(await w.locator('.toolButton').getAttribute('aria-pressed'), 'true')
          console.log('PASS: Local only greeting with Tools on, continuing in the same chat')
        }
        const priorCount = (await get()).threads.find((t) => t.id === chatId).turns.length
        await type(
          'Use qwen3-vl:4b-instruct for this: Use the web tool to read ' +
            url +
            ' and tell me the check-in word exactly.',
        )
        await waitForRoute('qwen3-vl:4b-instruct')
        await w.getByRole('button', { name: 'Send message' }).click()
        const until = Date.now() + 100000
        let turn
        while (Date.now() < until) {
          const cur = await get()
          const pending = cur.prompts[0]
          assert.equal(cur.current, chatId)
          turn = cur.threads.find((t) => t.id === chatId).turns[priorCount]
          if (pending) {
            assert.equal(pending.type, 'action')
            assert.equal(pending.action.type, 'web')
            assert.equal(pending.action.url, url)
            assert.equal(hits, 0)
            await w.getByRole('button', { name: 'Allow once', exact: true }).click()
          }
          if (turn && !cur.running.length) break
          await w.waitForTimeout(140)
        }
        assert.equal(turn?.status, 'done', turn?.error)
        assert.equal(hits, 1)
        assert.equal(turn.tools, true)
        assert.equal(turn.profile.toolPrompt, true)
        assert.equal(turn.actions[0]?.status, 'done')
        assert.ok(turn.replies.every((r) => r.billing === 'local'))
        assert.ok(turn.replies.at(-1).text.toLowerCase().includes(code))
        await w.waitForTimeout(420)
        await w.screenshot({ path: join(output, 'packaged-web.png') })
        console.log(
          'PASS: installed Local only + Tools, one approved web read, correct fresh word, all inference local',
        )
      } finally {
        site.closeAllConnections()
        site.close()
      }
    }
  }
} finally {
  const w = app.windows()[0]
  if (w)
    await w
      .evaluate(async () => {
        const result = await window.hub.invoke('view')
        for (const id of result.value.running) await window.hub.invoke('control', { id, action: 'stop' })
      })
      .catch(() => {})
  await app.close()
}
