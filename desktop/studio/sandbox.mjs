import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'

const require = createRequire(import.meta.url)
const origin = 'https://studio-runtime.invalid'
const runtimeFiles = {
  'pyodide.mjs': 'text/javascript',
  'pyodide.asm.mjs': 'text/javascript',
  'pyodide.asm.wasm': 'application/wasm',
  'pyodide-lock.json': 'application/json',
  'python_stdlib.zip': 'application/zip',
}
const preferences = {
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  nodeIntegrationInWorker: false,
  nodeIntegrationInSubFrames: false,
  webSecurity: true,
  webviewTag: false,
  navigateOnDragDrop: false,
  spellcheck: false,
  devTools: false,
}
const deniedPolicy = [
  'camera=()',
  'microphone=()',
  'geolocation=()',
  'display-capture=()',
  'clipboard-read=()',
  'clipboard-write=()',
  'usb=()',
  'serial=()',
  'hid=()',
  'payment=()',
  'publickey-credentials-get=()',
].join(', ')
const previewCsp = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  'media-src data: blob:',
  "connect-src 'none'",
  "worker-src 'none'",
  "frame-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')
const pythonCsp = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "connect-src 'self'",
  "worker-src 'self'",
  "frame-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')
const previewDocument =
  '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/preview.css"><script defer src="/preview.js"></script><body><iframe title="Isolated web app output" sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe>'
const previewStyles =
  'html,body,iframe{margin:0;width:100%;height:100%;border:0;display:block;color-scheme:light;background:white}'
const previewBootstrap = `globalThis.studioShow = (html) => {
  const oldFrame = document.querySelector('iframe');
  const frame = oldFrame.cloneNode(false);
  frame.removeAttribute('srcdoc');
  frame.srcdoc = ${JSON.stringify('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="' + previewCsp + '">')} + html;
  oldFrame.replaceWith(frame);
};`
const pythonDocument = '<!doctype html><meta charset="utf-8"><script defer src="/analysis.js"></script>'
const pythonBootstrap = `globalThis.studioRun = (request) => new Promise((resolve) => {
  const worker = new Worker('/analysis-worker.mjs', { type: 'module' });
  const finish = (result) => { clearTimeout(timeout); worker.terminate(); resolve(result); };
  const timeout = setTimeout(() => finish({ error: 'Python exceeded the 20-second time limit.' }), 20000);
  worker.onmessage = ({ data }) => {
    const cleanText = (value, limit) => typeof value === 'string' ? value.slice(0, limit) : '';
    const chart = data?.chart;
    const cleanChart = Array.isArray(chart?.labels) && Array.isArray(chart?.values)
      && chart.labels.length === chart.values.length && chart.labels.length <= 100
      && chart.labels.every((label) => typeof label === 'string')
      && chart.values.every((value) => typeof value === 'number' && Number.isFinite(value))
      ? { title: cleanText(chart.title, 100), labels: chart.labels.map((value) => cleanText(value, 100)), values: chart.values }
      : null;
    finish({ output: cleanText(data?.output, 50000), error: cleanText(data?.error, 12000), chart: cleanChart });
  };
  worker.onerror = () => finish({ error: 'The local Python worker stopped.' });
  worker.postMessage(request);
});`
const analysisWorker = String.raw`
import { loadPyodide } from '/runtime/pyodide.mjs'

const helpers = [
  'import json as _studio_json',
  'import math as _studio_math',
  '_studio_chart = None',
  'def chart(labels, values, title="Chart"):',
  '    """Display a bar chart with up to 100 labels and finite values."""',
  '    global _studio_chart',
  '    from itertools import islice',
  '    labels = [str(label)[:100] for label in islice(labels, 101)]',
  '    values = [float(value) for value in islice(values, 101)]',
  '    if not 1 <= len(labels) == len(values) <= 100 or not all(map(_studio_math.isfinite, values)):',
  '        raise ValueError("Supply 1 to 100 labels and the same number of finite values.")',
  '    _studio_chart = _studio_json.dumps({"labels": labels, "values": values, "title": str(title)[:100]})',
].join('\n')

self.onmessage = async ({ data }) => {
  let output = ''
  let error = ''
  let chart = null
  function append(value) {
    if (output.length < 50000) output += (String(value) + '\n').slice(0, 50000 - output.length)
  }
  try {
    const py = await loadPyodide({
      indexURL: '/runtime/',
      stdout: append,
      stderr: append,
      jsglobals: Object.freeze(Object.create(null)),
    })
    if (typeof data.csv === 'string') {
      py.FS.mkdirTree('/workspace')
      py.FS.writeFile('/workspace/data.csv', new TextEncoder().encode(data.csv))
      py.FS.chdir('/workspace')
    }
    py.runPython(helpers)
    try {
      const returned = await py.runPythonAsync(data.code)
      if (returned !== undefined && returned !== null) append(returned)
      returned?.destroy?.()
    } catch (failure) {
      error = String(failure)
    }
    const chartJson = py.globals.get('_studio_chart')
    if (typeof chartJson === 'string' && chartJson.length < 40000) chart = JSON.parse(chartJson)
  } catch (failure) {
    error = String(failure)
  }
  self.postMessage({ output: output.trimEnd(), error: error.slice(0, 12000), chart })
}
`

function guardedSession(session, kind) {
  const isolated = session.fromPartition('studio-' + kind + '-' + randomUUID(), { cache: false })
  isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  isolated.setPermissionCheckHandler(() => false)
  isolated.on('will-download', (event) => event.preventDefault())
  const routes =
    kind === 'preview'
      ? new Map([
          ['/preview.html', ['text/html', previewDocument]],
          ['/preview.js', ['text/javascript', previewBootstrap]],
          ['/preview.css', ['text/css', previewStyles]],
        ])
      : new Map([
          ['/analysis.html', ['text/html', pythonDocument]],
          ['/analysis.js', ['text/javascript', pythonBootstrap]],
          ['/analysis-worker.mjs', ['text/javascript', analysisWorker]],
          ...Object.entries(runtimeFiles).map(([name, type]) => ['/runtime/' + name, [type, null, name]]),
        ])
  isolated.webRequest.onBeforeRequest((request, callback) => {
    const url = new URL(request.url)
    const local = url.origin === origin && routes.has(url.pathname) && !url.search && request.method === 'GET'
    callback({ cancel: !local })
  })
  isolated.protocol.handle('https', async (request) => {
    const url = new URL(request.url)
    const route = routes.get(url.pathname)
    if (url.origin !== origin || !route || url.search || request.method !== 'GET') {
      return new Response('Unavailable', { status: 403 })
    }
    const [type, source, asset] = route
    const body = asset ? await readFile(require.resolve('pyodide/' + asset)) : source
    return new Response(body, {
      headers: {
        'Content-Type': type,
        'Content-Security-Policy':
          kind === 'preview'
            ? "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; frame-src about:; base-uri 'none'; form-action 'none'"
            : pythonCsp,
        'Cache-Control': 'no-store',
        'Permissions-Policy': deniedPolicy,
        'X-Content-Type-Options': 'nosniff',
        'X-DNS-Prefetch-Control': 'off',
        'Referrer-Policy': 'no-referrer',
      },
    })
  })
  // Browser requests are denied by the interceptors above. A dead proxy keeps speculative
  // transports from connecting directly, including implicit loopback destinations.
  const ready = isolated.setProxy({ proxyRules: 'http://127.0.0.1:1', proxyBypassRules: '<-loopback>' })
  return { isolated, ready }
}

function restrictContents(contents, preview = false) {
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-attach-webview', (event) => event.preventDefault())
  contents.on('will-navigate', (event) => event.preventDefault())
  contents.on('will-frame-navigate', (event) => {
    if (!preview || event.isMainFrame || event.url !== 'about:srcdoc') event.preventDefault()
  })
  contents.on('will-redirect', (event) => event.preventDefault())
}

function scriptArg(value) {
  return JSON.stringify(value)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

export function createSandboxes({ win, session, WebContentsView, BrowserWindow }) {
  let previewSession
  let pythonSession
  let preview
  let previewReady
  let previewSource
  let previewEpoch = 0
  let analysis

  function hidePreview() {
    previewEpoch++
    preview?.setVisible(false)
  }

  async function showPreview(payload) {
    if (!payload?.bounds) {
      hidePreview()
      return
    }
    const { x, y, width, height } = payload.bounds
    if (![x, y, width, height].every(Number.isFinite)) throw new Error('Invalid preview position.')
    const host = win.getContentBounds()
    const left = Math.max(0, Math.ceil(x))
    const top = Math.max(0, Math.ceil(y))
    const right = Math.min(host.width, Math.floor(x + width))
    const bottom = Math.min(host.height, Math.floor(y + height))
    if (right - left < 32 || bottom - top < 32) {
      hidePreview()
      return
    }
    const epoch = ++previewEpoch
    if (!preview || preview.webContents.isDestroyed()) {
      previewSession ??= guardedSession(session, 'preview')
      preview = new WebContentsView({ webPreferences: { ...preferences, session: previewSession.isolated } })
      restrictContents(preview.webContents, true)
      preview.setVisible(false)
      preview.setBackgroundColor('#FFFFFF')
      win.contentView.addChildView(preview)
      const view = preview
      previewSource = undefined
      previewReady = previewSession.ready.then(() => view.webContents.loadURL(origin + '/preview.html'))
      previewReady.catch(() => {
        if (preview === view) closePreview()
      })
    }
    const view = preview
    await previewReady
    if (epoch !== previewEpoch) return
    if (typeof payload.html === 'string' && previewSource !== payload.html) {
      await view.webContents.executeJavaScript('globalThis.studioShow(' + scriptArg(payload.html) + ')')
      if (epoch !== previewEpoch) return
      previewSource = payload.html
    }
    view.setBounds({ x: left, y: top, width: right - left, height: bottom - top })
    view.setVisible(true)
  }

  function closePreview() {
    hidePreview()
    if (!preview) return
    if (!win.isDestroyed()) win.contentView.removeChildView(preview)
    if (!preview.webContents.isDestroyed()) preview.webContents.close({ waitForBeforeUnload: false })
    preview = undefined
  }

  function cancelPython() {
    const running = analysis
    analysis = undefined
    if (running && !running.isDestroyed()) running.destroy()
  }

  async function runPython(code, csv) {
    if (analysis) throw new Error('Python is already running.')
    pythonSession ??= guardedSession(session, 'python')
    const running = new BrowserWindow({
      show: false,
      webPreferences: { ...preferences, session: pythonSession.isolated },
    })
    analysis = running
    restrictContents(running.webContents)
    let timer
    try {
      const operation = (async () => {
        await pythonSession.ready
        await running.loadURL(origin + '/analysis.html')
        return running.webContents.executeJavaScript('globalThis.studioRun(' + scriptArg({ code, csv }) + ')')
      })()
      return await Promise.race([
        operation,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('Python exceeded the 25-second time limit.')), 25000)
        }),
        new Promise((_, reject) => running.once('closed', () => reject(new Error('Python stopped.')))),
      ])
    } finally {
      clearTimeout(timer)
      if (analysis === running) cancelPython()
    }
  }

  return {
    showPreview,
    hidePreview,
    closePreview,
    runPython,
    cancelPython,
    close() {
      closePreview()
      cancelPython()
    },
  }
}
