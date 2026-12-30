import { BrowserWindow, clipboard, globalShortcut, ipcMain } from 'electron'
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createBrowser } from './browser.mjs'
import { accelerator, allowedAddress } from './policy.mjs'
import * as windows from './windows.mjs'

const companionPage = new URL('./companion.html', import.meta.url)
const shortcutDefaults = {
  companion: { enabled: true, accelerator: 'Control+Alt+Space' },
  dictation: { enabled: false, accelerator: 'Control+Alt+D' },
}
const windowsSupported = process.platform === 'win32'
const isolatedRun = !!process.env.AI_HUB_TEST_PROFILE
const nativeChannel = 'hub:native-companion'
const maxTranscript = 4000

function readSettings(path) {
  let saved
  try {
    saved = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return structuredClone(shortcutDefaults)
  }
  return Object.fromEntries(
    Object.entries(shortcutDefaults).map(([name, fallback]) => {
      try {
        return [name, { enabled: !!saved[name].enabled, accelerator: accelerator(saved[name].accelerator) }]
      } catch {
        return [name, { ...fallback }]
      }
    }),
  )
}

function plainSpeech(text) {
  return text
    .replace(/\x60{3}[^\n]*\n[\s\S]*?\x60{3}/g, ' Code block. ')
    .replace(/!?\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/[^\s>]+/g, ' link ')
    .replace(/^\s{0,3}[#>*-]+\s+/gm, '')
    .replace(/[*_`]/g, '')
    .trim()
}

export function createNative({ win, app, dialog, send, view }) {
  const settingsPath = join(app.getPath('userData'), 'private', 'native-shortcuts.json')
  let settings = readSettings(settingsPath)
  const registrations = new Map()
  const warnings = {}
  let companion
  let companionMode = 'chat'
  let companionWork
  let browserWork
  let capturePending = false
  let dictationTarget
  let dictationBusy = false
  let dictationText = ''
  let dictationStatus = ''
  let mic
  let microphone = ''
  let speaker
  let closed = false
  let voiceWork
  let voiceThread
  const voice = {
    enabled: false,
    speaking: false,
    starting: false,
    language: '',
    transcript: '',
    reply: '',
    error: '',
    autoSend: false,
    readAloud: true,
    waiting: false,
  }
  const browser = createBrowser({ win, dialog })

  function turnFor(work, data = view()) {
    if (!work?.threadId || !work?.turnId) return null
    return data.threads
      .find((thread) => thread.id === work.threadId)
      ?.turns.find((turn) => turn.id === work.turnId)
  }
  function answerFor(turn) {
    return (
      turn?.replies?.findLast((reply) => !['action', 'contributor'].includes(reply.purpose) && reply.text)
        ?.text || ''
    )
  }
  function outgoing(text) {
    const trimmed = String(text ?? '').trim()
    if (!trimmed) throw new Error('Enter a message.')
    if (trimmed.length > 20000) throw new Error('This message exceeds 20,000 characters.')
    return send(trimmed)
  }
  function mainWindow() {
    if (win.isDestroyed()) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  }
  function showCompanion(mode, focusReview = false) {
    if (closed) return
    companionMode = mode
    if (!companion || companion.isDestroyed()) {
      const panel = new BrowserWindow({
        parent: win,
        title: 'AI Hub companion',
        show: false,
        width: 420,
        height: 490,
        minWidth: 340,
        minHeight: 340,
        alwaysOnTop: true,
        backgroundColor: '#15171d',
        autoHideMenuBar: true,
        skipTaskbar: true,
        webPreferences: {
          preload: fileURLToPath(new URL('./companion.cjs', import.meta.url)),
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          webSecurity: true,
          webviewTag: false,
          devTools: false,
          spellcheck: false,
        },
      })
      companion = panel
      panel.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      panel.webContents.on('will-navigate', (event) => event.preventDefault())
      panel.webContents.on('will-attach-webview', (event) => event.preventDefault())
      panel.on('closed', () => {
        if (companion === panel) companion = undefined
        if (companionMode === 'dictation' && !dictationBusy) cancelDictation()
      })
      panel.once('ready-to-show', () => {
        if (companion !== panel) return
        if (companionMode === 'dictation' && !focusReview) panel.showInactive()
        else panel.show()
      })
      void panel.loadFile(fileURLToPath(companionPage))
      return
    }
    if (mode === 'dictation' && !focusReview) companion.showInactive()
    else {
      companion.show()
      companion.focus()
    }
  }

  function releaseMic() {
    mic?.()
    mic = undefined
    microphone = ''
    voice.starting = false
  }
  function stopSpeaker() {
    speaker?.()
    speaker = undefined
    voice.speaking = false
  }
  function stopVoice() {
    voice.enabled = false
    voice.autoSend = false
    if (microphone === 'voice') releaseMic()
    stopSpeaker()
  }
  function startMic(mode) {
    if (!windowsSupported) throw new Error('Local voice input is available on Windows.')
    if (microphone) throw new Error('Finish the existing recording first.')
    microphone = mode
    if (mode === 'voice') voice.starting = true
    const failed = (error) => {
      releaseMic()
      if (mode === 'voice') {
        voice.enabled = false
        voice.error = error
      } else {
        dictationStatus = error
        showCompanion('dictation', true)
      }
    }
    try {
      mic = windows.listen({
        event(message) {
          if (mode !== microphone || closed) return
          if (message.ready) {
            voice.language = String(message.ready).slice(0, 24)
            if (mode === 'voice') voice.starting = false
            else dictationStatus = 'Listening. Press your shortcut again to review.'
          }
          if (typeof message.text !== 'string') return
          const text = message.text.trim()
          if (!text) return
          if (mode === 'dictation')
            dictationText = (dictationText + ' ' + text).trim().slice(0, maxTranscript)
          else {
            voice.transcript = (voice.transcript + ' ' + text).trim().slice(0, maxTranscript)
            if (voice.autoSend && !voice.waiting && !view().running.includes(voiceThread)) {
              try {
                sendVoice(voice.transcript)
              } catch (error) {
                voice.error = error.message
              }
            }
          }
        },
        finish: failed,
      })
    } catch (error) {
      failed(String(error.message || error))
    }
  }
  function startVoice() {
    if (microphone === 'dictation' || capturePending || dictationTarget)
      throw new Error('Finish dictation first.')
    if (voice.enabled) return
    voice.enabled = true
    voice.error = ''
    voiceThread = view().current
    try {
      startMic('voice')
    } catch (error) {
      voice.enabled = false
      throw error
    }
  }
  function sendVoice(text) {
    const data = view()
    if (voice.enabled && data.current !== voiceThread) {
      stopVoice()
      throw new Error('The active chat changed. Review the transcript and start the microphone again.')
    }
    if (data.running.includes(data.current))
      throw new Error('Wait for the active reply before sending this transcript.')
    voiceThread = data.current
    const result = outgoing(text)
    voiceWork = result
    voice.waiting = !!result?.turnId
    voice.transcript = ''
    voice.error = ''
    return result
  }
  function checkVoiceReply(data) {
    if (voiceThread && data.current !== voiceThread) {
      const wasListening = voice.enabled
      stopVoice()
      voiceWork = undefined
      voiceThread = undefined
      Object.assign(voice, {
        waiting: false,
        transcript: '',
        reply: '',
        error: wasListening ? 'The microphone stopped because the active chat changed.' : '',
      })
    }
    if (!voiceWork?.turnId) return
    const turn = turnFor(voiceWork, data)
    if (!turn || ['running', 'paused'].includes(turn.status)) return
    const text = answerFor(turn)
    voiceWork = null
    voice.waiting = false
    if (turn.status !== 'done' || !text) {
      voice.error = turn.error || 'No spoken reply is available for this turn.'
      return
    }
    voice.reply = text
    if (!voice.enabled || !voice.readAloud) return
    releaseMic()
    const cleaned = plainSpeech(text)
    if (!cleaned) {
      startMic('voice')
      return
    }
    voice.speaking = true
    try {
      speaker = windows.speak(cleaned, (error) => {
        stopSpeaker()
        if (error) voice.error = error
        if (voice.enabled && !closed) startMic('voice')
      })
    } catch (error) {
      stopSpeaker()
      voice.error = error.message
      if (voice.enabled) startMic('voice')
    }
  }

  function cancelDictation() {
    if (microphone === 'dictation') releaseMic()
    dictationTarget = undefined
    dictationText = ''
    dictationStatus = ''
  }
  function finishDictation() {
    if (microphone === 'dictation') releaseMic()
    dictationStatus = dictationText
      ? 'Review the text before inserting or copying it.'
      : 'No speech was recognized. Edit the text or try again.'
    showCompanion('dictation', true)
  }
  async function toggleDictation() {
    if (closed || dictationBusy || capturePending || !settings.dictation.enabled) return
    if (microphone === 'dictation') {
      finishDictation()
      return
    }
    if (dictationTarget && companionMode === 'dictation' && companion?.isVisible()) return
    capturePending = true
    stopVoice()
    cancelDictation()
    dictationStatus = 'Starting the microphone…'
    try {
      const target = await windows.dictation({ mode: 'capture' })
      if (closed || !settings.dictation.enabled) return
      const aiPid = process.pid
      if (target.processId === aiPid)
        throw new Error('Focus a text field in another app before using dictation.')
      dictationTarget = target
      showCompanion('dictation')
      startMic('dictation')
    } catch (error) {
      if (closed || !settings.dictation.enabled) return
      dictationStatus = String(error.message || error)
      showCompanion('dictation', true)
    } finally {
      capturePending = false
    }
  }
  const shortcutActions = {
    companion: () => {
      if (companionMode === 'dictation' && (dictationTarget || microphone === 'dictation' || dictationBusy)) {
        showCompanion('dictation', true)
      } else if (companion?.isFocused()) {
        companion.hide()
      } else showCompanion('chat')
    },
    dictation: () => {
      void toggleDictation()
    },
  }
  function register(name, entry) {
    if (isolatedRun || !entry.enabled || (name === 'dictation' && !windowsSupported)) return
    if (!globalShortcut.register(entry.accelerator, shortcutActions[name])) {
      throw new Error(entry.accelerator + ' is already in use. Choose a different shortcut.')
    }
    registrations.set(name, entry.accelerator)
  }
  function unregister(name) {
    if (registrations.has(name)) globalShortcut.unregister(registrations.get(name))
    registrations.delete(name)
  }
  for (const [name, entry] of Object.entries(settings)) {
    try {
      register(name, entry)
    } catch (error) {
      warnings[name] = error.message
    }
  }
  function configure(name, input) {
    if (!Object.hasOwn(shortcutDefaults, name)) throw new Error('Unknown shortcut.')
    if (name === 'dictation' && !windowsSupported)
      throw new Error('System-wide dictation is available on Windows.')
    const entry = { enabled: !!input.enabled, accelerator: accelerator(input.accelerator) }
    unregister(name)
    try {
      register(name, entry)
      const next = { ...settings, [name]: entry }
      mkdirSync(dirname(settingsPath), { recursive: true })
      writeFileSync(settingsPath + '.tmp', JSON.stringify(next, null, 2), 'utf8')
      renameSync(settingsPath + '.tmp', settingsPath)
      settings = next
      delete warnings[name]
      if (name === 'dictation' && !entry.enabled) {
        cancelDictation()
        if (companionMode === 'dictation') companion?.hide()
      }
    } catch (error) {
      unregister(name)
      try {
        register(name, settings[name])
      } catch (failed) {
        warnings[name] = failed.message
      }
      throw error
    }
    return shortcuts()
  }
  function shortcuts() {
    return { settings: structuredClone(settings), warnings: { ...warnings }, windowsSupported, isolatedRun }
  }
  function dictationState() {
    return {
      mode: companionMode,
      listening: microphone === 'dictation',
      busy: dictationBusy,
      text: dictationText,
      status: dictationStatus,
      target: dictationTarget?.name,
      shortcut: settings.dictation.accelerator,
    }
  }
  function companionState() {
    if (companionMode === 'dictation') return dictationState()
    const data = view()
    const turn = companionWork?.threadId === data.current ? turnFor(companionWork, data) : null
    return {
      mode: companionMode,
      threadId: data.current,
      title: data.threads.find((thread) => thread.id === data.current)?.title,
      status: turn?.status,
      text: answerFor(turn),
      error: turn?.error,
      waiting: !!turn && ['running', 'paused'].includes(turn.status),
    }
  }
  ipcMain.handle(nativeChannel, async (event, op, payload) => {
    try {
      if (
        !companion ||
        companion.isDestroyed() ||
        event.sender !== companion.webContents ||
        event.senderFrame !== companion.webContents.mainFrame ||
        event.senderFrame.url !== companionPage.href
      ) {
        throw new Error('Untrusted companion window.')
      }
      if (op === 'state') return { ok: true, value: companionState() }
      if (op === 'main') {
        mainWindow()
        companion.hide()
        return { ok: true }
      }
      if (op === 'close') {
        companion.close()
        return { ok: true }
      }
      if (op === 'send' && companionMode === 'chat') {
        if (payload?.threadId !== view().current)
          throw new Error('The chat changed. Check the title and try again.')
        if (view().running.includes(view().current))
          throw new Error('Wait for the active reply before sending another message.')
        companionWork = outgoing(payload?.text)
        return { ok: true, value: companionState() }
      }
      if (companionMode !== 'dictation') throw new Error('Open dictation first.')
      if (op === 'stop') {
        if (microphone === 'dictation') finishDictation()
        return { ok: true, value: companionState() }
      }
      if (microphone === 'dictation' || dictationBusy || !settings.dictation.enabled) {
        throw new Error('Stop recording before reviewing the transcript.')
      }
      const text = String(payload?.text ?? '')
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .trim()
        .slice(0, maxTranscript)
      if (!text) throw new Error('There is no text to use.')
      if (op === 'copy') {
        clipboard.writeText(text)
        dictationStatus = 'Copied to the clipboard.'
      } else if (op === 'insert') {
        if (!dictationTarget) throw new Error('The original text field is unavailable.')
        const target = dictationTarget
        dictationBusy = true
        companion.hide()
        try {
          await windows.dictation({ mode: 'insert', target, text })
          cancelDictation()
          companion.close()
        } catch (error) {
          if (settings.dictation.enabled && !closed) {
            dictationStatus = String(error.message || error)
            showCompanion('dictation', true)
          }
          throw error
        } finally {
          dictationBusy = false
        }
      } else throw new Error('Unknown companion operation.')
      return { ok: true, value: companionState() }
    } catch (error) {
      return { ok: false, error: String(error.message || error).slice(0, 300) }
    }
  })

  const suggestedLinks = () => {
    if (!browserWork?.turnId || browserWork.threadId !== view().current) return []
    const turn = turnFor(browserWork)
    if (turn?.status !== 'done') return []
    const urls = answerFor(turn).match(/https?:\/\/[^\s<>\x60"\])]+/g) || []
    return [
      ...new Set(urls.map((url) => allowedAddress(url.replace(/[.,;!?]+$/, ''))).filter(Boolean)),
    ].slice(0, 5)
  }
  async function handle(op, input) {
    if (closed) throw new Error('The desktop controls are closed.')
    const data = input && typeof input === 'object' ? input : {}
    if (
      ['browser:share', 'voice:send', 'voice:start'].includes(op) &&
      data.threadId &&
      data.threadId !== view().current
    )
      throw new Error('Chat changed. Review this in the intended chat.')
    if (op.startsWith('browser:')) {
      if (op === 'browser:state') return { ...(await browser.handle('state', data)), links: suggestedLinks() }
      if (op === 'browser:follow') {
        const before = await browser.handle('state', {})
        if (before.takeover) throw new Error('End manual control to open a suggested address.')
        if (!suggestedLinks().includes(data.url)) throw new Error('This suggestion expired.')
        const { response } = await dialog.showMessageBox(win, {
          type: 'question',
          title: 'Open suggested address',
          message: 'Open this address in the browser?',
          detail: data.url,
          buttons: ['Cancel', 'Open'],
          defaultId: 0,
          cancelId: 0,
        })
        if (response !== 1) return
        const after = await browser.handle('state', {})
        if (after.takeover || after.active !== before.active || !suggestedLinks().includes(data.url))
          throw new Error('The browser changed. Open the suggestion again.')
        return browser.handle('navigate', data)
      }
      return browser.handle(op.slice(8), data, (text) => {
        if (view().running.includes(view().current))
          throw new Error('Wait for the active reply before sharing the page.')
        browserWork = outgoing(text)
        return browserWork
      })
    }
    switch (op) {
      case 'shortcuts:state':
        return shortcuts()
      case 'shortcuts:configure':
        return configure(data.name, data)
      case 'companion:show':
        shortcutActions.companion()
        break
      case 'voice:state':
        if (voice.enabled || voiceWork?.turnId) checkVoiceReply(view())
        break
      case 'voice:start':
        startVoice()
        break
      case 'voice:stop':
        stopVoice()
        break
      case 'voice:clear':
        voice.transcript = ''
        break
      case 'voice:send':
        sendVoice(data.text)
        break
      case 'voice:interrupt':
        stopSpeaker()
        if (voice.enabled && !microphone) startMic('voice')
        break
      case 'voice:options':
        voice.autoSend = voice.enabled && !!data.autoSend
        voice.readAloud = !!data.readAloud
        if (!voice.readAloud && voice.speaking) {
          stopSpeaker()
          if (voice.enabled && !microphone) startMic('voice')
        }
        break
      default:
        throw new Error('Unknown desktop operation.')
    }
    return { ...voice, supported: windowsSupported }
  }

  return {
    handle,
    publish(data) {
      if (!closed) checkVoiceReply(data)
    },
    close() {
      if (closed) return
      closed = true
      ipcMain.removeHandler(nativeChannel)
      for (const name of registrations.keys()) unregister(name)
      stopVoice()
      cancelDictation()
      if (companion && !companion.isDestroyed()) companion.destroy()
      browser.close()
    },
  }
}
