import { execFile, spawn } from 'node:child_process'
import { lstat, readFile, readdir, realpath } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { canopyAccess } from './canopy-policy.mjs'

const product = 'Canopy-9c572952-4f41-44be-bff3-e6c91465f4a8'
const versionName = /^v-[0-9a-f]{32}$/i
const idPattern = /^[0-9a-f]{32}$/i
const lower = (s) => (process.platform === 'win32' ? s.toLowerCase() : s)

async function regular(path) {
  try {
    const stat = await lstat(path)
    return stat.isFile() && lower(await realpath(path)) === lower(resolve(path))
  } catch {
    return false
  }
}

async function installation(root, legacy) {
  const app = join(root, 'app')
  const runtime = legacy ? join(root, 'runtime', 'Scripts') : join(root, 'runtime')
  const python = join(runtime, 'python.exe')
  const gui = join(runtime, 'pythonw.exe')
  const entry = join(app, 'canopy.pyw')
  const files = [
    entry,
    python,
    gui,
    ...['desktop', 'voice', 'feed', 'routing', 'parallel', 'pointer'].map((m) => join(app, m + '.py')),
  ]
  if ((await Promise.all(files.map(regular))).every(Boolean)) return { app, python, gui, entry }
}

async function registeredVersion() {
  const reg = join(process.env.SystemRoot, 'System32', 'reg.exe')
  const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\' + product
  const { stdout } = await promisify(execFile)(reg, ['query', key, '/v', 'InstallLocation'], {
    windowsHide: true,
    timeout: 2500,
  })
  return stdout.match(/\\(v-[a-f0-9]{32})\s*$/im)?.[1]
}

// Never accept an install directory, program, window handle or command line from a renderer.
export async function findCanopy(local = process.env.LOCALAPPDATA, registered = registeredVersion) {
  if (!local || !isAbsolute(local)) return
  const root = join(local, 'Programs', 'Bodhin Industries', 'Canopy')
  const owner = join(root, 'canopy.owner')
  const versions = join(root, 'versions')
  try {
    if ((await regular(owner)) && (await readFile(owner, 'utf8')).trim() === product) {
      const dirs = (await readdir(versions, { withFileTypes: true }))
        .filter((d) => d.isDirectory() && versionName.test(d.name))
        .map((d) => d.name)
      const name = dirs.length === 1 ? dirs[0] : await registered()
      if (name && dirs.includes(name)) {
        const folder = join(versions, name)
        const receipt = join(folder, 'canopy.files')
        if (
          (await regular(receipt)) &&
          (await readFile(receipt, 'utf8')).split(/\r?\n/)[0].trim() === product + ' ' + name
        ) {
          const found = await installation(folder, false)
          if (found) return found
        }
      }
    }
  } catch {
    // A partial update must not send us looking through PATH or running a staging build.
  }
  return installation(join(local, 'Canopy'), true)
}

const messages = {
  key: 'Reconnect Gemini in the Canopy overlay, then refresh.',
  live: 'Live stopped. Check Canopy’s Gemini key, network, audio device and selected screen.',
  changed: 'The source changed. Refresh and choose it again.',
  ocr: 'Windows couldn’t read this view. Restore the window or check your Windows OCR language.',
  host: 'Canopy couldn’t start. Check the installation, then try again.',
  hooks: 'Canopy couldn’t enable its emergency stop. Restart Canopy before sharing.',
  update: 'This Canopy version lacks multi-display support. Update Canopy, then try again.',
  timeout: 'Canopy didn’t respond in time. Try again.',
  closed: 'Canopy stopped unexpectedly. Your screen and mic are off.',
}
const wire = (value, max = 200) => (typeof value === 'string' ? value.slice(0, max) : '')
const active = (s) => ['connecting', 'live'].includes(s.phase)
const disabled = () => {
  throw new Error('Canopy is unavailable for this chat.')
}
const requestText = (text) => {
  if (typeof text !== 'string' || text.length > 4000)
    throw new Error('Use up to 4,000 characters for Canopy.')
  return text.trim()
}
function childOptions(install) {
  const env = {}
  for (const name of [
    'SystemRoot',
    'WINDIR',
    'SystemDrive',
    'TEMP',
    'TMP',
    'USERPROFILE',
    'LOCALAPPDATA',
    'APPDATA',
    'ProgramFiles',
    'ProgramFiles(x86)',
    'ProgramData',
    'PROCESSOR_ARCHITECTURE',
    'NUMBER_OF_PROCESSORS',
  ]) {
    if (process.env[name]) env[name] = process.env[name]
  }
  if (env.SystemRoot) env.PATH = join(env.SystemRoot, 'System32') + ';' + env.SystemRoot
  return { cwd: install.app, env, windowsHide: true, shell: false }
}

export function startHost(install, script) {
  return spawn(install.python, ['-I', '-B', '-u', script, String(process.pid)], {
    ...childOptions(install),
    stdio: ['pipe', 'pipe', 'ignore'],
  })
}
function openOverlay(install) {
  return new Promise((accept, reject) => {
    const proc = spawn(install.gui, ['-E', '-s', '-B', install.entry, '--idle'], {
      ...childOptions(install),
      detached: true,
      stdio: 'ignore',
    })
    proc.on('error', () => reject(new Error('Canopy couldn’t open. Check the installation.')))
    proc.once('spawn', () => {
      proc.unref()
      accept(true)
    })
  })
}

// The panel has its own short-lived state. It never enters workspace.json, model previews or logs.
export class Canopy {
  constructor({
    state,
    script,
    send,
    confirm,
    hide,
    open,
    onClose,
    locate = findCanopy,
    start = startHost,
    overlay = openOverlay,
  }) {
    Object.assign(this, { state, script, send, confirm, hide, open, onClose, locate, start, overlay })
  }
  sync() {
    const s = this.session
    if (!s) return
    const access = canopyAccess(this.state, s.thread)
    if (!access.current) return this.close()
    if (access.blocked || (!access.live && (active(s) || s.phase === 'consent')))
      this.close('Canopy stopped because access changed.')
  }
  notify(s, changes) {
    if (s !== this.session) return
    Object.assign(s, changes)
    const { id, phase, sources, configured, text, origin, mic, muted, audio, error, note, review, selected } =
      s
    this.send({
      id,
      phase,
      sources,
      configured,
      text,
      origin,
      mic,
      muted,
      audio,
      error,
      note,
      review,
      selected,
    })
  }
  timeout(s, ms) {
    clearTimeout(s.timer)
    if (ms) s.timer = setTimeout(() => this.stop(s, 'timeout'), ms)
  }
  release(s) {
    this.timeout(s, 0)
    s.restore?.()
    s.restore = null
    const proc = s.proc
    if (!proc) return
    s.proc = null
    // EOF is a second stop signal, including when AI Hub itself exits.
    if (proc.stdin.writable) proc.stdin.end('{"op":"stop"}\n')
    const force = setTimeout(() => {
      if (proc.exitCode == null) proc.kill()
    }, 650)
    force.unref()
    proc.once('close', () => clearTimeout(force))
  }
  stop(s, reason) {
    if (!s || s !== this.session) return
    this.release(s)
    this.notify(s, {
      phase: reason ? 'error' : 'stopped',
      mic: false,
      muted: false,
      audio: false,
      review: null,
      note: '',
      error: reason ? messages[reason] || messages.closed : '',
    })
  }
  close(reason) {
    const s = this.session
    if (!s) return
    this.session = null
    this.release(s)
    this.onClose?.()
    if (reason) this.send({ id: s.id, phase: 'stopped', error: reason })
  }
  write(s, packet) {
    if (s !== this.session || !s.proc?.stdin.writable) return this.stop(s, 'closed')
    s.proc.stdin.write(JSON.stringify(packet) + '\n')
  }
  async connect(thread, id) {
    this.close()
    const s = (this.session = { id, thread, phase: 'starting' })
    this.notify(s)
    this.timeout(s, 15000)
    try {
      const install = await this.locate()
      if (this.session !== s || s.phase !== 'starting') return
      if (!install) {
        this.timeout(s, 0)
        return this.notify(s, { phase: 'missing' })
      }
      if (canopyAccess(this.state, thread).blocked) return this.close('Canopy access changed.')
      s.install = install
      const proc = (s.proc = this.start(install, this.script))
      const failed = () => {
        if (proc === s.proc) this.stop(s, 'closed')
      }
      proc.once('error', failed)
      proc.once('close', failed)
      proc.stdin.on('error', failed)
      proc.stdout.on('error', failed)
      proc.stdout.setEncoding('utf8')
      let buffer = ''
      proc.stdout.on('data', (data) => {
        if (s.proc !== proc) return
        buffer += data
        if (buffer.length > 524288) return failed()
        let pos
        while (s.proc === proc && (pos = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, pos)
          buffer = buffer.slice(pos + 1)
          try {
            this.event(s, JSON.parse(line))
          } catch {
            return failed()
          }
        }
      })
    } catch {
      this.stop(s, 'host')
    }
  }
  event(s, msg) {
    if (s !== this.session) return
    if (msg.event === 'error') return this.stop(s, Object.hasOwn(messages, msg.code) ? msg.code : 'host')
    if (msg.event === 'ready' && s.phase === 'starting') {
      const sources = msg.sources.slice(0, 132).map(({ id, kind, label }) => {
        if (!idPattern.test(id) || !['all', 'display', 'window'].includes(kind)) throw new Error()
        return { id, kind, label: wire(label, 160) }
      })
      if (!sources.length) return this.stop(s, 'host')
      this.timeout(s, 0)
      return this.notify(s, { phase: 'ready', sources, configured: msg.configured === true })
    }
    if (s.phase === 'reading' && ['captured', 'text'].includes(msg.event)) {
      s.restore?.()
      s.restore = null
      if (msg.event === 'captured') return this.notify(s, { note: 'Recognizing text on this PC…' })
      this.timeout(s, 0)
      return this.notify(s, {
        phase: 'ready',
        text: wire(msg.text, 32000),
        origin: 'local',
        note: !msg.text
          ? 'No readable text found. Try a different window.'
          : msg.truncated
            ? 'Showing the first 32,000 characters.'
            : '',
      })
    }
    if (!active(s)) return
    switch (msg.event) {
      case 'connected':
        this.timeout(s, 0)
        return this.notify(s, { phase: 'live', note: '' })
      case 'ended':
        return this.stop(s)
      case 'reply':
        return this.notify(s, { text: wire(msg.text, 16000), origin: 'live', note: '' })
      case 'muted':
        return this.notify(s, { muted: !!msg.muted && s.mic })
      case 'audio':
        return this.notify(s, {
          audio: !!msg.enabled,
          note: msg.unavailable ? 'Audio output unavailable. Replies will appear as text.' : '',
        })
      case 'paused':
        return this.notify(s, { note: 'Paused. Give Canopy a new instruction.' })
      case 'busy':
        return this.notify(s, { note: 'Canopy is busy. Try your last question again.' })
      case 'acted':
        return this.notify(s, { note: 'Action completed in the selected window.' })
      case 'reviewEnd':
        return this.notify(s, { review: null })
      case 'review':
        if (
          !['window', 'all'].includes(s.selected?.kind) ||
          !s.sources.some((item) => item.kind === 'window' && item.id === msg.source) ||
          (s.selected.kind === 'window' && s.selected.id !== msg.source) ||
          !idPattern.test(msg.id) ||
          !msg.command ||
          typeof msg.command !== 'string' ||
          msg.command.length > 1500 ||
          s.review
        )
          return this.stop(s, 'closed')
        return this.notify(s, { review: { id: msg.id, title: wire(msg.title, 160), command: msg.command } })
    }
  }
  async handle(d) {
    const { action, thread, id } = d
    if (typeof id !== 'string' || !idPattern.test(id)) return disabled()
    const s = this.session
    const match = s?.id === id && s.thread === thread
    if (action === 'close' || action === 'stop') {
      if (match) action === 'close' ? this.close() : this.stop(s)
      return
    }
    const access = canopyAccess(this.state, thread)
    if (!access.current) return disabled()
    if (action === 'guide' && access.browser) return this.open('https://bodhin.org/canopy/setup.html')
    if (action === 'install' && access.browser) return this.open('https://bodhin.org/canopy/')
    if (access.blocked) return disabled()
    if (action === 'open') return this.connect(thread, id)
    if (!match) return disabled()
    if (action === 'overlay' && s.install && !active(s) && s.phase !== 'consent')
      return this.overlay(s.install)
    if (action === 'refresh' && !active(s) && !['reading', 'consent', 'starting'].includes(s.phase)) {
      return this.connect(thread, id)
    }
    if (s.phase === 'ready' && ['read', 'live'].includes(action)) {
      const selected = s.sources.find((x) => x.id === d.source)
      if (!selected) throw new Error('Refresh and choose a source again.')
      if (action === 'read') {
        this.notify(s, { selected, phase: 'reading', note: 'Reading on this PC…', text: '' })
        this.timeout(s, 25000)
        const hide = selected.kind !== 'window'
        if (hide) s.restore = this.hide()
        this.write(s, { op: 'read', source: selected.id, hide })
        return
      }
      if (!access.live || !s.configured) return disabled()
      const text = requestText(d.text)
      const mic = d.mic === true
      const audio = d.audio === true
      if (!text && !mic) throw new Error('Enter a question or select the microphone.')
      this.notify(s, { phase: 'consent', selected })
      let allowed = false
      try {
        allowed = await this.confirm(selected, mic)
      } finally {
        if (!allowed && this.session === s && s.phase === 'consent') this.notify(s, { phase: 'ready' })
      }
      if (!allowed || s !== this.session || s.phase !== 'consent' || !canopyAccess(this.state, thread).live)
        return false
      this.notify(s, {
        phase: 'connecting',
        mic,
        audio,
        muted: false,
        text: '',
        note: 'Connecting to Gemini Live…',
      })
      this.timeout(s, 35000)
      this.write(s, { op: 'live', source: selected.id, text, mic, audio })
      return true
    }
    if (s.phase === 'live' && access.live) {
      if (action === 'say' && !s.review) {
        const text = requestText(d.text)
        if (!text) return false
        this.write(s, { op: 'say', text })
        return true
      }
      if (action === 'mute' && s.mic) {
        this.write(s, { op: 'mute', muted: d.muted === true })
        return
      }
      if (action === 'audio') {
        this.write(s, { op: 'audio', enabled: d.enabled === true })
        return
      }
      if (action === 'decision' && s.review?.id && s.review.id === d.review) {
        const token = s.review.id
        this.notify(s, {
          review: null,
          note: d.allow === true ? 'Running approved action…' : 'Action declined.',
        })
        this.write(s, { op: 'decision', id: token, allow: d.allow === true })
        return
      }
    }
    return disabled()
  }
}
