import { app, BrowserWindow, dialog, ipcMain, powerMonitor, screen } from 'electron'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Canopy } from './canopy.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const indicatorPage = join(here, 'canopy-indicator.html')

export function createCanopy(state, main, open) {
  const root = app.getAppPath()
  let indicator,
    status,
    indicatorLoaded = false
  const closeIndicator = () => {
    const previous = indicator
    indicator = status = undefined
    indicatorLoaded = false
    if (previous && !previous.isDestroyed()) previous.destroy()
  }
  const focus = () => {
    const win = main()
    if (!win || win.isDestroyed()) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  }
  function updateIndicator() {
    const win = main()
    if (!win || win.isDestroyed() || !status) return
    if (win.isFocused() && !win.isMinimized()) return indicator?.hide()
    if (!indicator) {
      const area = screen.getDisplayMatching(win.getBounds()).workArea
      const width = 286
      const bar = (indicator = new BrowserWindow({
        width,
        height: 50,
        x: Math.round(area.x + (area.width - width) / 2),
        y: area.y + 14,
        show: false,
        frame: false,
        transparent: true,
        hasShadow: false,
        resizable: false,
        backgroundColor: '#00000000',
        alwaysOnTop: true,
        skipTaskbar: true,
        focusable: false,
        webPreferences: {
          preload: join(here, 'canopy-indicator.cjs'),
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          devTools: false,
        },
      }))
      bar.setContentProtection(true)
      bar.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      bar.webContents.on('will-navigate', (e) => e.preventDefault())
      const failed = () => {
        if (bar === indicator) controller.close('The sharing indicator closed. Canopy stopped.')
      }
      bar.on('closed', failed)
      bar.webContents.on('render-process-gone', failed)
      bar.webContents.once('did-finish-load', () => {
        if (bar !== indicator) return
        indicatorLoaded = true
        updateIndicator()
      })
      void bar.loadFile(indicatorPage).catch(failed)
      return
    }
    if (!indicatorLoaded) return
    indicator.webContents.send('canopy:indicator', status)
    if (!indicator.isVisible()) indicator.showInactive()
  }
  const controller = new Canopy({
    state,
    open,
    onClose: closeIndicator,
    script: join(root.endsWith('.asar') ? root + '.unpacked' : root, 'desktop', 'canopy_host.py'),
    send: (packet) => {
      const win = main()
      if (!win || win.isDestroyed()) return
      if (packet.phase === 'live' || packet.phase === 'connecting') {
        status = { live: packet.phase === 'live', mic: packet.mic && !packet.muted, review: !!packet.review }
        updateIndicator()
      } else closeIndicator()
      if (!win.webContents.isCrashed()) win.webContents.send('canopy:state', packet)
    },
    hide: () => {
      const win = main()
      if (!win?.isVisible() || win.isMinimized()) return
      win.hide()
      return () => {
        if (!win.isDestroyed() && main() === win) win.show()
      }
    },
    confirm: async (source, mic) => {
      const pinned = source.kind === 'window'
      const result = await dialog.showMessageBox(main(), {
        type: 'question',
        title: 'Canopy · Gemini Live',
        message: mic ? 'Share this view and microphone with Google?' : 'Share this view with Google?',
        detail:
          (pinned ? 'Window only · ' : '') +
          source.label +
          '\n\n' +
          (pinned
            ? 'Canopy can see this window even if covered. You approve each action separately.'
            : source.kind === 'all'
              ? 'All visible displays are shared, including AI Hub. You approve each action in a visible window separately.'
              : 'Everything on this display is shared, including AI Hub if visible. This view is read-only.') +
          '\n\nGoogle receives live images, your questions, Canopy instructions and action results' +
          (mic ? ', plus microphone audio' : '') +
          ' until you stop. Keep private content out of view. ' +
          'Canopy uses its own Gemini key, outside AI Hub’s usage limits. Google API charges may apply.' +
          '\n\nPress Escape twice anywhere to stop.',
        buttons: ['Cancel', mic ? 'Share with microphone' : 'Share without microphone'],
        cancelId: 0,
        defaultId: 0,
        noLink: true,
      })
      return result.response === 1
    },
  })
  ipcMain.on('canopy:indicator-action', (e, action) => {
    if (
      !indicator ||
      e.sender !== indicator.webContents ||
      e.senderFrame !== e.sender.mainFrame ||
      e.senderFrame.url !== pathToFileURL(indicatorPage).href
    )
      return
    if (action === 'stop') controller.stop(controller.session)
    if (action === 'focus') focus()
  })
  const lock = () => controller.close('Sharing stopped when Windows locked or went to sleep.')
  powerMonitor.on('lock-screen', lock)
  powerMonitor.on('suspend', lock)
  controller.attach = (win) => {
    for (const event of ['blur', 'focus', 'minimize', 'restore']) win.on(event, updateIndicator)
    win.on('closed', () => controller.close())
    win.on('unresponsive', () => controller.close('Canopy stopped while AI Hub was unresponsive.'))
    win.webContents.on('did-start-loading', () => controller.close())
  }
  return controller
}
