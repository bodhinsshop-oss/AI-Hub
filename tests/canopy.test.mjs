import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { mkdir, mkdtemp, symlink, writeFile, unlink, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { freshState } from '../desktop/store.mjs'
import { Canopy, findCanopy } from '../desktop/canopy.mjs'
import { canopyAccess } from '../desktop/canopy-policy.mjs'

const id = 'a'.repeat(32)
const scope = '1'.repeat(32)
const pin = '2'.repeat(32)
const review = '3'.repeat(32)
const ready = {
  event: 'ready',
  configured: true,
  sources: [
    { id: scope, kind: 'all', label: 'All displays (3)', hwnd: 123 },
    { id: pin, kind: 'window', label: 'Example' },
  ],
}
const tick = () => new Promise((resolve) => setImmediate(resolve))
function fixture(confirm = async () => true) {
  const state = freshState()
  const thread = state.current
  const events = [],
    processes = [],
    sent = [],
    opened = []
  const hidden = { value: false, restored: 0 }
  const controller = new Canopy({
    state,
    confirm,
    send: (event) => events.push(event),
    locate: async () => ({ app: 'fixed', python: 'fixed.exe' }),
    open: (url) => opened.push(url),
    overlay: (install) => opened.push(install.app),
    hide: () => {
      hidden.value = true
      return () => {
        hidden.value = false
        hidden.restored++
      }
    },
    start: () => {
      const proc = Object.assign(new EventEmitter(), {
        stdout: new PassThrough(),
        stdin: new PassThrough(),
        exitCode: null,
        kill() {
          this.exitCode = 1
        },
      })
      proc.stdin.on('data', (chunk) => sent.push(JSON.parse(chunk)))
      proc.stdin.on('finish', () => {
        proc.exitCode = 0
        proc.emit('close')
      })
      processes.push(proc)
      return proc
    },
  })
  const handle = (action, extra) => controller.handle({ id, thread, action, ...extra })
  const emit = (value) => processes.at(-1).stdout.write(JSON.stringify(value) + '\n')
  const begin = async () => {
    await handle('open')
    emit(ready)
  }
  const live = async (source = pin, mic = false) => {
    await begin()
    await handle('live', { text: 'Read this', mic, source })
    emit({ event: 'connected' })
  }
  return {
    state,
    thread,
    controller,
    events,
    processes,
    sent,
    opened,
    hidden,
    handle,
    emit,
    begin,
    live,
    last: () => events.at(-1),
  }
}

test('Canopy stays off on startup and opening never reads a frame, opens the mic or sends a prompt', async () => {
  const f = fixture()
  assert.equal(f.processes.length, 0)
  await f.begin()
  assert.equal(f.last().phase, 'ready')
  assert.equal(f.sent.length, 0)
  assert.equal(f.last().sources[0].hwnd, undefined)
  await f.handle('overlay', { command: 'ignored' })
  assert.deepEqual(f.opened, ['fixed'])
  await f.handle('close')
  assert.deepEqual(f.sent, [{ op: 'stop' }])
})

test('Deny at global or project level wins. Local-only or blocked Gemini still allows OCR', async () => {
  for (const level of ['project', 'global', 'chat', 'local-project', 'provider']) {
    const f = fixture()
    const project = { id: 'p', permissions: { app: 'allow' } }
    f.state.projects.push(project)
    f.state.threads[0].projectId = project.id
    if (level === 'project') project.permissions.app = 'deny'
    if (level === 'global') f.state.settings.permissions.app = 'deny'
    if (level === 'chat') f.state.threads[0].localOnly = true
    if (level === 'local-project') project.localOnly = true
    if (level === 'provider') f.state.providers.find((p) => p.type === 'gemini').access = 'deny'
    assert.equal(canopyAccess(f.state, f.thread).live, false)
    if (['project', 'global'].includes(level)) {
      await assert.rejects(f.handle('open'), /unavailable/)
      assert.equal(f.processes.length, 0)
    } else {
      await f.begin()
      await assert.rejects(f.handle('live', { source: scope, text: 'test' }), /unavailable/)
      await f.handle('read', { source: pin })
      assert.equal(f.sent[0].op, 'read')
      assert.equal(f.hidden.value, false)
      f.controller.close()
    }
  }
})

test('All-display OCR is transient, the main window returns on capture or failure, and results stay out of saved state', async () => {
  const f = fixture()
  const before = JSON.stringify(f.state)
  await f.begin()
  await f.handle('read', { source: scope })
  assert.equal(f.hidden.value, true)
  f.emit({ event: 'captured' })
  assert.equal(f.hidden.value, false)
  f.emit({ event: 'text', text: 'local-only example' })
  assert.equal(f.last().text, 'local-only example')
  assert.equal(f.hidden.restored, 1)
  assert.equal(before, JSON.stringify(f.state))
  await f.handle('read', { source: scope })
  f.processes[0].stdout.emit('error', new Error('private provider information'))
  assert.equal(f.last().phase, 'error')
  assert.equal(f.hidden.restored, 2)
  assert.doesNotMatch(JSON.stringify(f.events), /provider information/)
})

test('A stale window id, stale UI, empty prompt and unrecognized command cannot reach the host', async () => {
  const f = fixture()
  await f.begin()
  for (const [action, d] of [
    ['read', { source: '888' }],
    ['say', { text: 'test' }],
    ['live', { source: scope, text: '  ' }],
    ['live', { source: scope, text: 'x'.repeat(4001) }],
    ['live', { source: scope, mic: 'true', text: '' }],
    ['open', { thread: 'stale' }],
    ['read', { id: pin, source: scope }],
    ['run', { cmd: 'unknown' }],
  ])
    await assert.rejects(f.handle(action, d))
  assert.equal(f.sent.length, 0)
  f.controller.close()
})

test('Cancel and changing the thread or privacy during the native dialog cannot start sharing', async () => {
  for (const change of ['decline', 'privacy', 'thread', 'close', 'new panel']) {
    let resolve
    const f = fixture(
      () =>
        new Promise((r) => {
          resolve = r
        }),
    )
    await f.begin()
    const waiting = f.handle('live', { source: pin, text: 'sample' })
    assert.equal(f.last().phase, 'consent')
    assert.equal(f.sent.length, 0)
    if (change === 'privacy') f.state.threads[0].localOnly = true
    if (change === 'thread') f.state.current = 'other'
    if (change === 'close') await f.handle('close')
    if (change === 'new panel') await f.handle('open', { id: pin })
    f.controller.sync()
    resolve(change !== 'decline')
    assert.equal(await waiting, false)
    assert.ok(f.sent.every((packet) => packet.op === 'stop'))
    f.controller.close()
  }
})

test('Mic selection is explicit, responses are streamed and only the current pinned action can be approved once', async () => {
  const f = fixture()
  await f.live()
  assert.deepEqual(f.sent[0], { op: 'live', source: pin, text: 'Read this', mic: false, audio: false })
  await assert.rejects(f.handle('mute', { muted: false }))
  f.emit({ event: 'reply', text: 'Sample output', key: 'private-key' })
  assert.equal(f.last().text, 'Sample output')
  assert.doesNotMatch(JSON.stringify(f.events), /private-key/)
  f.emit({ event: 'review', id: review, source: pin, title: 'Sample', command: 'click Example' })
  assert.equal(f.last().review.command, 'click Example')
  await assert.rejects(f.handle('decision', { review: 'stale', allow: true }))
  await assert.rejects(f.handle('say', { text: 'Other task' }))
  await f.handle('decision', { review, allow: true, command: 'cannot replace reviewed step' })
  assert.deepEqual(f.sent.at(-1), { op: 'decision', id: review, allow: true })
  await assert.rejects(f.handle('decision', { review, allow: true }))
  await f.handle('stop')
  assert.equal(f.last().text, 'Sample output')
  assert.equal(f.last().phase, 'stopped')
  f.emit({ event: 'reply', text: 'too late' })
  assert.equal(f.last().text, 'Sample output')
  await f.live(scope, true)
  await f.handle('mute', { muted: true })
  f.emit({ event: 'muted', muted: true })
  assert.equal(f.last().muted, true)
  f.emit({ event: 'review', id: review, title: 'Sample', command: 'click Example' })
  assert.equal(f.last().phase, 'error')
  f.controller.close()
})

test('A partial or missing install shows recovery, external links use fixed destinations and obey browser deny', async () => {
  const f = fixture()
  f.controller.locate = async () => undefined
  await f.handle('open')
  assert.equal(f.last().phase, 'missing')
  await f.handle('install', { url: 'https://example.com/' })
  await f.handle('guide')
  assert.deepEqual(f.opened, ['https://bodhin.org/canopy/', 'https://bodhin.org/canopy/setup.html'])
  f.state.settings.permissions.browser = 'deny'
  await assert.rejects(f.handle('install'))
  f.controller.close()
})

test('A stale host cannot send into a new panel, even across 200 rapid open/read/stop cycles', async () => {
  const f = fixture()
  for (let i = 0; i < 200; i++) {
    await f.begin()
    await f.handle('read', { source: scope })
    const old = f.processes.at(-1)
    await f.handle('close')
    old.stdout.write('{"event":"text","text":"stale"}\n')
    assert.equal(f.controller.session, null)
    assert.equal(f.hidden.value, false)
  }
  await tick()
  assert.equal(f.processes.length, 200)
  assert.ok(f.processes.every((p) => p.exitCode === 0))
  assert.doesNotMatch(JSON.stringify(f.events), /stale/)
})

test('Canopy finds both install layouts, ignores staging and unexpected registry values, and rejects incomplete installs', async (t) => {
  const local = await mkdtemp(join(tmpdir(), 'hub-canopy-'))
  t.after(() => rm(local, { recursive: true, force: true }))
  const product = 'Canopy-9c572952-4f41-44be-bff3-e6c91465f4a8'
  const root = join(local, 'Programs', 'Bodhin Industries', 'Canopy')
  const name = 'v-' + scope
  const current = join(root, 'versions', name)
  const write = async (path, text = '') => {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, text)
  }
  const install = async (base, legacy = false) => {
    for (const f of [
      'canopy.pyw',
      'desktop.py',
      'routing.py',
      'voice.py',
      'feed.py',
      'parallel.py',
      'pointer.py',
    ])
      await write(join(base, 'app', f))
    for (const f of ['python.exe', 'pythonw.exe'])
      await write(join(base, 'runtime', legacy ? 'Scripts' : '', f))
  }
  await write(join(root, 'canopy.owner'), product)
  await install(join(root, 'versions', 'stage-' + id))
  assert.equal(await findCanopy(local, async () => '../unsafe'), undefined)
  await install(current)
  assert.equal(await findCanopy(local), undefined)
  await write(join(current, 'canopy.files'), product + ' ' + name + '\r\nD app\r\n')
  assert.equal((await findCanopy(local)).app, join(current, 'app'))
  await install(join(root, 'versions', 'v-' + pin))
  assert.equal(await findCanopy(local, async () => '../unsafe'), undefined)
  assert.equal((await findCanopy(local, async () => name)).app, join(current, 'app'))
  await unlink(join(current, 'app', 'desktop.py'))
  await install(join(local, 'Canopy'), true)
  assert.equal((await findCanopy(local, async () => name)).app, join(local, 'Canopy', 'app'))
  await unlink(join(local, 'Canopy', 'app', 'desktop.py'))
  if (process.platform !== 'win32') {
    await symlink(join(current, 'app', 'feed.py'), join(local, 'Canopy', 'app', 'desktop.py'))
  }
  assert.equal(await findCanopy(local, async () => name), undefined)
})
