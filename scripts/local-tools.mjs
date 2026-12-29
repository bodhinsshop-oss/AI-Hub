/** Live, local-only inference with a temporary page and test-only launch callbacks. */
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { strict as assert } from 'node:assert'
import { tmpdir } from 'node:os'
import { mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import { freshState } from '../desktop/store.mjs'
import { Engine } from '../desktop/engine.mjs'
import { discover } from '../desktop/providers.mjs'

const value = randomBytes(4).toString('hex')
const site = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html;charset=utf-8' })
  res.end('<html><body><h1>Test workshop</h1><p>The check-in word is ' + value + '</p></body></html>')
})
await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve))
try {
  const address = 'http://127.0.0.1:' + site.address().port + '/workshop'
  const root = await mkdtemp(join(tmpdir(), 'aihub-check-'))
  const state = freshState()
  const p = state.providers.find((p) => p.id === 'ollama')
  p.models = (await discover(p)).filter((m) =>
    ['qwen3-vl:4b-instruct', 'llama3.2:1b', 'llama3.2:3b'].includes(m.id),
  )
  p.status = 'ready'
  assert.equal(p.models.length, 3)
  state.settings.maxOutput = 320
  const thread = state.threads[0]
  thread.localOnly = true
  thread.projectId = 'test'
  state.projects.push({ id: 'test', root, permissions: {} })
  const events = []
  const app =
    process.platform === 'win32' ? 'C:\\Windows\\System32\\notepad.exe' : '/Applications/TextEdit.app'
  const engine = new Engine(
    { state, save() {}, later() {} },
    {
      publish() {},
      key() {},
      async ask(info) {
        const a = info.action
        events.push({ type: a?.type, url: a?.url, path: a?.path, repeat: info.repeat })
        if (info.type !== 'action' || info.repeat) return 'cancel'
        if (
          (a.type === 'web' && a.url === address) ||
          (a.type === 'browser' && a.url === address) ||
          (a.type === 'app' && a.path === app)
        )
          return 'once'
        return 'cancel'
      },
      async openApp(path) {
        assert.equal(path, app)
        events.push({ type: 'app-callback' })
      },
      async openExternal(url) {
        assert.equal(url, address)
        events.push({ type: 'browser-callback' })
      },
    },
  )
  for (const [type, text] of [
    ['web', 'Use the web tool to read ' + address + ' and tell me the check-in word exactly.'],
    ['browser', 'Open ' + address + ' in my browser with the browser tool.'],
    ['app', 'Launch the app at ' + app + ' using the app tool.'],
  ]) {
    thread.turns = []
    const start = events.length
    const preview = engine.preview(thread, { text, tools: true })
    engine.send(thread, { text, tools: true })
    const done = engine.jobs.get(thread.id).done
    const reset = setTimeout(() => engine.stop(thread), 90000)
    await done
    clearTimeout(reset)
    const t = thread.turns[0]
    const result = t.replies.at(-1)
    console.log(
      type,
      t.status,
      t.error || '',
      t.replies.map((r) => r.model).join(' -> '),
      events
        .slice(start)
        .map((e) => e.type)
        .join(', '),
      result?.text.slice(0, 120),
    )
    assert.equal(t.replies[0]?.model, preview.models[0]?.name)
    assert.ok(t.replies.every((r) => r.billing === 'local'))
    assert.equal(t.actions.filter((a) => a.type === type && a.status === 'done').length, 1)
    if (type === 'web') assert.ok(result.text.toLowerCase().includes(value))
    else {
      assert.ok(events.slice(start).some((e) => e.type === type + '-callback'))
      assert.equal(t.replies.length, 1)
      assert.ok(t.receipt)
    }
    assert.equal(t.status, 'done', t.error)
  }
} finally {
  site.closeAllConnections()
  site.close()
}
