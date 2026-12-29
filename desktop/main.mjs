import { app, BrowserWindow, shell, safeStorage, dialog, ipcMain, Menu, session, clipboard } from 'electron'
import { readFile, stat } from 'node:fs/promises'
import { dirname, join, basename, extname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { homedir } from 'node:os'
import { Engine } from './engine.mjs'
import { createStore } from './store.mjs'
import {
  uid,
  makeThread,
  capabilities,
  modes,
  cliTypes,
  clamp,
  initialSettings,
  isChatModel,
} from './policy.mjs'
import { discover, isLocalModel } from './providers.mjs'
import { discoverCLI, signInCLI } from './cli.mjs'
import { runAction } from './actions.mjs'
import { createCanopy } from './canopy-electron.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const index = join(here, '../dist/index.html')
const previewBundle = process.platform === 'darwin' && process.env.AI_HUB_BUNDLE === '1'
const testProfile = !app.isPackaged && !previewBundle && process.env.AI_HUB_TEST_PROFILE
app.setName('AI Hub')
app.setAppUserModelId('org.bodhin.aihub')
if (testProfile) app.setPath('userData', testProfile)
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    }
  })
  app
    .whenReady()
    .then(init)
    .catch((err) => {
      dialog.showErrorBox('AI Hub', String(err))
      app.quit()
    })
}
let win,
  canopy,
  store,
  state,
  engine,
  refreshTimer,
  closing = false
const prompts = new Map(),
  scans = new Map(),
  terminals = new Map()
const view = () => ({
  ...store.view(),
  prompts: [...prompts.values()].map((a) => a.view),
  platform: process.platform,
  home: homedir(),
  version: app.getVersion(),
  running: [...engine.jobs.keys()],
  maximized: !!win?.isMaximized(),
})
function publish() {
  if (refreshTimer || closing) return
  refreshTimer = setTimeout(() => {
    refreshTimer = null
    if (win && !win.isDestroyed()) win.webContents.send('state', view())
  }, 36)
}
function commit() {
  canopy?.sync()
  store.save()
  if (win && !win.isDestroyed() && !closing) win.webContents.send('state', view())
}
function ask(info, signal) {
  signal.throwIfAborted()
  const id = uid()
  return new Promise((resolve) => {
    const finish = (answer) => {
      prompts.delete(id)
      signal.removeEventListener('abort', cancel)
      resolve(answer)
      publish()
    }
    const cancel = () => finish('cancel')
    prompts.set(id, { view: { ...info, id }, finish })
    signal.addEventListener('abort', cancel, { once: true })
    publish()
  })
}
function key(p) {
  if (!p.sealedKey) return undefined
  if (!safeStorage.isEncryptionAvailable())
    throw new Error('Your operating system’s key storage is unavailable.')
  return safeStorage.decryptString(Buffer.from(p.sealedKey, 'base64'))
}
function seal(value) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Cannot store the key securely on this computer.')
  return safeStorage.encryptString(value).toString('base64')
}
function openExternal(url) {
  const target = new URL(url)
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password)
    throw new Error('Enter an HTTP or HTTPS URL without embedded credentials.')
  return shell.openExternal(target.href)
}
async function openApp(path) {
  const ext = extname(path).toLowerCase()
  if ((process.platform === 'win32' && ext !== '.exe') || (process.platform === 'darwin' && ext !== '.app'))
    throw new Error('Choose a desktop application.')
  const error = await shell.openPath(path)
  if (error) throw new Error(error)
}
function must(list, id) {
  const item = list.find((i) => i.id === id)
  if (!item) throw new Error('This item is no longer available.')
  return item
}
const string = (s, max = 200) =>
  String(s ?? '')
    .trim()
    .slice(0, max)
const pick = (v, choices, other) => (choices.includes(v) ? v : other)
const num = (n, min, max, fallback) => (Number.isFinite(n) ? clamp(n, min, max) : fallback)
function permissions(changes, allowInherit = false) {
  return Object.fromEntries(
    capabilities
      .map((k) => [k, pick(changes?.[k], ['allow', 'ask', 'deny'], allowInherit ? 'inherit' : 'ask')])
      .filter(([, v]) => v !== 'inherit'),
  )
}
function options(input) {
  const result = {},
    defaults = initialSettings()
  for (const [k, v] of Object.entries(input)) {
    if (['setup', 'reducedMotion', 'autoTeam', 'showHints', 'preflight'].includes(k)) result[k] = !!v
    if (k === 'theme') result.theme = pick(v, ['dark', 'light', 'system'], 'light')
    if (k === 'name') result.name = string(v, 50)
    if (k === 'memory') result.memory = string(v, 5000)
    if (k === 'permissions') result.permissions = permissions(v)
    if (k === 'maxOutput') result.maxOutput = Math.round(num(v, 128, 32768, defaults.maxOutput))
    if (k === 'tokenCap') result.tokenCap = Math.floor(num(v, 0, 1e10, 0))
    if (k === 'paidCap') result.paidCap = v === null ? null : num(v, 0, 1e6, 0)
  }
  return result
}
function modelRule(p) {
  const r = { off: !!p.off }
  for (const k of ['inputRate', 'outputRate']) {
    if (Number.isFinite(p[k])) r[k] = clamp(p[k], 0, 1e6)
  }
  return r
}
async function refresh(p) {
  scans.get(p.id)?.abort()
  const controller = new AbortController()
  scans.set(p.id, controller)
  const signal = AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(cliTypes.includes(p.type) ? 35000 : 12000),
  ])
  p.status = p.enabled ? 'checking' : 'idle'
  p.error = ''
  p.models = []
  publish()
  if (!p.enabled) {
    scans.delete(p.id)
    return
  }
  try {
    const models = cliTypes.includes(p.type)
      ? await discoverCLI(p, { signal })
      : await discover(p, { key: key(p), signal })
    if (controller.signal.aborted) return
    p.models = models
      .filter((m) => typeof m.id === 'string' && m.id.length < 400 && isChatModel(m))
      .map((m) => ({
        id: m.id,
        name: string(m.name || m.id, 260),
        local: isLocalModel(p, m),
        loaded: m.loaded,
        sizeBytes: m.sizeBytes,
        context: m.context,
        efforts: m.efforts,
        parameterB: m.parameterB,
      }))
    if (!p.models.length) throw new Error('No chat models were found. Load a model and refresh.')
    p.status = 'ready'
  } catch (e) {
    if (controller.signal.aborted) return
    p.status = 'error'
    p.error =
      e.name === 'TimeoutError' ? 'The provider did not respond in time.' : String(e.message).slice(0, 360)
  } finally {
    if (scans.get(p.id) === controller) scans.delete(p.id)
    publish()
  }
}
function changedSafety() {
  canopy?.close('Canopy stopped because permissions or connections changed.')
  engine.abortAll()
  for (const x of terminals.values()) x.abort()
}
function updateProvider(data) {
  const p = data.id
    ? must(state.providers, data.id)
    : { id: uid(), type: 'custom', enabled: true, status: 'idle', models: [], access: 'ask' }
  const isCustom = p.type === 'custom',
    isLocal = ['ollama', 'lmstudio'].includes(p.type)
  const next = {}
  if (isCustom) next.name = string(data.name || p.name || 'Custom API', 60) || 'Custom API'
  if (isCustom || isLocal) {
    const base = string(data.baseUrl ?? p.baseUrl, 800).replace(/\/+$/, '')
    let url
    try {
      url = new URL(base)
    } catch {
      throw new Error('Enter a valid base URL.')
    }
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    if (
      !['https:', 'http:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      (url.protocol === 'http:' && !local) ||
      (isLocal && !local)
    )
      throw new Error('Use HTTPS or a local loopback address without embedded credentials.')
    next.baseUrl = base
    if (p.baseUrl !== base) {
      next.sealedKey = undefined
      next.access = 'ask'
    }
  }
  if (data.key?.trim() && !cliTypes.includes(p.type)) next.sealedKey = seal(string(data.key, 8192))
  if (data.forgetKey) next.sealedKey = undefined
  if (typeof data.enabled === 'boolean') next.enabled = data.enabled
  if (data.access && !next.access) next.access = pick(data.access, ['ask', 'deny', 'allow'], 'ask')
  if (
    data.id &&
    (next.enabled === false || next.access === 'deny' || next.access === 'ask' || data.forgetKey || data.key)
  )
    changedSafety()
  Object.assign(p, next)
  if (!data.id) state.providers.push(p)
  commit()
  if (!data.access || Object.keys(data).length > 2) void refresh(p)
  return p.id
}
const fileSelection = new Map()
async function attach() {
  const selected = await dialog.showOpenDialog(win, {
    title: 'Attach text or code',
    properties: ['openFile', 'multiSelections'],
  })
  if (selected.canceled) return []
  const files = []
  for (const path of selected.filePaths) {
    const { size } = await stat(path)
    const windows = engine
      .all()
      .map((m) => m.context)
      .filter(Number.isFinite)
    const capacity = windows.length ? Math.max(...windows) * 4 : 4e6
    if (size > capacity) {
      const decision = await dialog.showMessageBox(win, {
        type: 'question',
        message: 'Attach this large text file?',
        detail:
          basename(path) +
          ' is ' +
          (size / 1e6).toFixed(1) +
          ' MB. It may exceed the available context and increase memory and token use.',
        buttons: ['Skip file', 'Attach'],
        cancelId: 0,
        defaultId: 0,
      })
      if (decision.response !== 1) continue
    }
    const buf = await readFile(path)
    const name = basename(path)
    if (buf.includes(0) || /^\.env(?:\.|$)|\.(?:pem|key|pfx|kdbx)$/i.test(name))
      throw new Error('Attach plain text or code without secrets.')
    const text = new TextDecoder('utf8', { fatal: true }).decode(buf)
    const id = uid()
    fileSelection.set(id, { name, text })
    files.push({ id, name, size: buf.length })
  }
  return files
}
function updateThread(t, d) {
  if ('title' in d) t.title = string(d.title, 100) || 'New chat'
  if ('starred' in d) t.starred = !!d.starred
  if ('localOnly' in d) {
    if (d.localOnly !== t.localOnly) {
      engine.stop(t)
    }
    t.localOnly = !!d.localOnly
  }
  if ('mode' in d) t.mode = pick(d.mode, modes, t.mode)
  if (Array.isArray(d.selected)) t.selected = [...new Set(d.selected.filter((k) => typeof k === 'string'))]
}
async function invoke(op, d = {}) {
  switch (op) {
    case 'canopy':
      if (!canopy || closing) throw new Error('Canopy requires Windows.')
      return canopy.handle(d)
    case 'view':
      return view()
    case 'copy':
      clipboard.writeText(String(d.text).slice(0, 512000))
      return
    case 'window':
      if (d === 'minimize') win.minimize()
      if (d === 'maximize') win.isMaximized() ? win.unmaximize() : win.maximize()
      if (d === 'close') win.close()
      if (d === 'zoomIn' || d === 'zoomOut')
        win.webContents.setZoomLevel(
          clamp(win.webContents.getZoomLevel() + (d === 'zoomIn' ? 0.5 : -0.5), -2, 3),
        )
      if (d === 'zoomReset') win.webContents.setZoomLevel(0)
      return
    case 'ask':
      prompts.get(d.id)?.finish(d.answer)
      return
    case 'settings': {
      const next = options(d)
      if (
        next.permissions &&
        capabilities.some((k) => (state.settings.permissions[k] || 'ask') !== next.permissions[k])
      )
        changedSafety()
      Object.assign(state.settings, next)
      break
    }
    case 'rule': {
      const id = string(d.key, 500)
      if (!id.includes('::')) throw new Error('Invalid model.')
      if (d.value == null) delete state.settings.rules[id]
      else state.settings.rules[id] = modelRule(d.value)
      break
    }
    case 'provider':
      return updateProvider(d)
    case 'signIn': {
      const p = must(state.providers, d.id)
      if (!['codex', 'claude-cli'].includes(p.type) || p.status === 'ready')
        throw new Error('Refresh this connection to see its sign-in status.')
      const client = p.type === 'codex' ? 'Codex' : 'Claude Code'
      const response = await dialog.showMessageBox(win, {
        type: 'question',
        buttons: ['Cancel', 'Sign in'],
        defaultId: 0,
        cancelId: 0,
        message: 'Sign in through ' + client + '?',
        detail:
          'Your browser will open the official login flow. This changes the account used by ' +
          client +
          ' on this computer. Your credentials stay with that app.',
      })
      if (response.response !== 1) return
      scans.get(p.id)?.abort()
      const controller = new AbortController()
      scans.set(p.id, controller)
      p.status = 'checking'
      p.error = ''
      publish()
      try {
        await signInCLI(p.type, controller.signal)
        controller.signal.throwIfAborted()
        p.enabled = true
        commit()
        await refresh(p)
      } catch (e) {
        if (!controller.signal.aborted) {
          p.status = 'error'
          p.error = e.message
          publish()
        }
      }
      return
    }
    case 'refresh': {
      if (d.id) void refresh(must(state.providers, d.id))
      else for (const p of state.providers) if (p.enabled) void refresh(p)
      return
    }
    case 'new': {
      if (d.projectId) must(state.projects, d.projectId)
      const thread = makeThread(d.projectId || null)
      state.threads = state.threads.filter(
        (t) => t.title !== 'New chat' || t.turns.length || t.starred || t.projectId !== thread.projectId,
      )
      state.threads.unshift(thread)
      state.current = thread.id
      commit()
      return state.current
    }
    case 'select':
      state.current = must(state.threads, d.id).id
      break
    case 'thread':
      updateThread(must(state.threads, d.id), d)
      break
    case 'delete': {
      engine.stop(must(state.threads, d.id))
      terminals.get(d.id)?.abort()
      state.threads = state.threads.filter((t) => t.id !== d.id)
      if (!state.threads.length) state.threads.push(makeThread())
      if (state.current === d.id) state.current = state.threads[0].id
      break
    }
    case 'addProject': {
      const result = await dialog.showOpenDialog(win, {
        title: 'Choose a project folder',
        properties: ['openDirectory', 'createDirectory'],
      })
      if (result.canceled) return null
      const root = result.filePaths[0]
      let project = state.projects.find((p) => p.root === root)
      if (!project) {
        project = { id: uid(), root, name: basename(root) || root, localOnly: false, permissions: {} }
        state.projects.push(project)
      }
      return invoke('new', { projectId: project.id })
    }
    case 'project': {
      const p = must(state.projects, d.id)
      const grants = d.permissions && permissions(d.permissions, true)
      const instructions = 'instructions' in d ? string(d.instructions, 5000) : p.instructions || ''
      const changed =
        (grants && capabilities.some((k) => p.permissions[k] !== grants[k])) ||
        instructions !== (p.instructions || '')
      if (changed || ('localOnly' in d && p.localOnly !== !!d.localOnly)) {
        for (const t of state.threads.filter((t) => t.projectId === p.id)) {
          engine.stop(t)
          if (changed) terminals.get(t.id)?.abort()
        }
        if (d.permissions) p.permissions = permissions(d.permissions, true)
        if ('localOnly' in d) p.localOnly = !!d.localOnly
      }
      if (d.name) p.name = string(d.name, 70)
      p.instructions = instructions
      break
    }
    case 'detach':
      fileSelection.delete(d.id)
      return
    case 'attach':
      return attach()
    case 'feedback':
      return engine.feedback(must(state.threads, d.id), d.turn, d.reply, d.value)
    case 'preview':
    case 'send': {
      const t = must(state.threads, d.id)
      const files = (d.files || []).map((id) => fileSelection.get(id)).filter(Boolean)
      if ((d.files?.length ?? 0) !== files.length)
        throw new Error('A file is no longer available. Attach it again.')
      const request = {
        text: String(d.text ?? '').trim(),
        kind: pick(d.kind, ['side', 'steer'], ''),
        tools: !!d.tools,
        files,
      }
      if (op === 'preview') return engine.preview(t, request)
      const result = engine.send(t, request)
      for (const id of d.files || []) fileSelection.delete(id)
      return result
    }
    case 'retry': {
      const t = must(state.threads, d.id),
        turn = must(t.turns, d.turn)
      if (engine.jobs.has(t.id)) throw new Error('Wait for this task to finish before retrying.')
      return engine.send(t, {
        text: turn.text,
        files: turn.files,
        tools: turn.tools,
        changes: turn.changes,
        retryOf: turn.retryOf ?? turn.id,
      })
    }
    case 'control': {
      const t = must(state.threads, d.id)
      if (d.action === 'stop') engine.stop(t)
      if (d.action === 'pause') engine.pause(t)
      if (d.action === 'resume') engine.resume(t)
      if (['steer', 'side', 'discard'].includes(d.action)) engine.resolveFollowup(t, d.followup, d.action)
      return
    }
    case 'terminal': {
      const t = must(state.threads, d.id)
      const p = engine.project(t)
      if (terminals.has(t.id)) throw new Error('A command is already running.')
      const controller = new AbortController()
      terminals.set(t.id, controller)
      const job = { thread: t, controller }
      try {
        return await runAction(
          { type: 'terminal', command: d.command },
          {
            root: p?.root || homedir(),
            signal: controller.signal,
            authorize: (a) => engine.authorize(job, a),
          },
        )
      } finally {
        terminals.delete(t.id)
      }
    }
    case 'stopTerminal':
      terminals.get(d.id)?.abort()
      return
    case 'link': {
      const url = new URL(d.url)
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
        throw new Error('Enter an HTTP or HTTPS URL without embedded credentials.')
      const result = await dialog.showMessageBox(win, {
        type: 'question',
        message: 'Open this link in your browser?',
        detail: url.href,
        buttons: ['Cancel', 'Open'],
        defaultId: 0,
        cancelId: 0,
      })
      if (result.response === 1) await openExternal(url.href)
      return
    }
    default:
      throw new Error('Unknown AI Hub operation.')
  }
  commit()
}
function window() {
  const mac = process.platform === 'darwin'
  win = new BrowserWindow({
    title: 'AI Hub',
    show: false,
    width: 1320,
    height: 870,
    minWidth: 840,
    minHeight: 610,
    frame: mac,
    titleBarStyle: mac ? 'hiddenInset' : undefined,
    backgroundColor: state.settings.theme === 'dark' ? '#17181d' : '#f8f8f6',
    icon: join(here, '../assets/icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(here, 'preload.cjs'),
      nodeIntegration: false,
      sandbox: true,
      contextIsolation: true,
      webSecurity: true,
      webviewTag: false,
      devTools: !app.isPackaged && !previewBundle,
      spellcheck: false,
    },
  })
  canopy?.attach(win)
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.on('will-attach-webview', (e) => e.preventDefault())
  win.webContents.on('render-process-gone', () => {
    if (!closing) changedSafety()
  })
  win.on('maximize', publish)
  win.on('unmaximize', publish)
  win.once('ready-to-show', () => win.show())
  win.on('close', (e) => {
    if ((engine.jobs.size || terminals.size) && !closing) {
      if (
        dialog.showMessageBoxSync(win, {
          type: 'question',
          message: 'Stop running work and close AI Hub?',
          buttons: ['Keep working', 'Stop and close'],
          cancelId: 0,
          defaultId: 0,
        }) !== 1
      ) {
        e.preventDefault()
        return
      }
      changedSafety()
    }
  })
  win.on('closed', () => {
    win = null
  })
  void win.loadFile(index)
}
async function init() {
  if (previewBundle) app.dock?.setIcon(join(here, '../assets/icon.png'))
  store = createStore(join(app.getPath('userData'), 'private'))
  state = store.state
  if (process.platform === 'win32') canopy = createCanopy(state, () => win, openExternal)
  engine = new Engine(store, { publish, ask, key, openExternal, openApp })
  session.defaultSession.setPermissionRequestHandler((_w, _permission, cb) => cb(false))
  session.defaultSession.setPermissionCheckHandler(() => false)
  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    (_d, cb) => cb({ cancel: true }),
  )
  ipcMain.handle('hub', async (e, op, d) => {
    if (
      !win ||
      e.sender !== win.webContents ||
      e.senderFrame !== win.webContents.mainFrame ||
      e.senderFrame.url !== pathToFileURL(index).href
    )
      throw new Error('Untrusted window.')
    try {
      return { ok: true, value: await invoke(op, d) }
    } catch (error) {
      return { ok: false, error: String(error.message || error).slice(0, 500) }
    }
  })
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null)
  window()
  app.on('activate', () => {
    if (!win) window()
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
  app.on('before-quit', () => {
    if (!engine.jobs.size && !terminals.size) {
      closing = true
      store.save()
    }
  })
  app.on('will-quit', () => {
    closing = true
    canopy?.close()
    for (const c of scans.values()) c.abort()
    store.save()
  })
  for (const p of state.providers) {
    if (p.enabled && (p.access !== 'deny' || ['ollama', 'lmstudio'].includes(p.type))) void refresh(p)
  }
}
