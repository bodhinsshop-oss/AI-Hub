import { randomUUID } from 'node:crypto'
import { BrowserWindow, session } from 'electron'

// A decoder has a separate in-memory session, no preload, and no network.
// The caller supplies bytes, never a path or URL. Nothing is played.
let partition
function decoderSession() {
  if (partition) return partition
  partition = session.fromPartition('media-decode-' + randomUUID(), { cache: false })
  partition.setPermissionRequestHandler((_contents, _permission, reply) => reply(false))
  partition.setPermissionCheckHandler(() => false)
  partition.on('will-download', (event) => event.preventDefault())
  partition.webRequest.onBeforeRequest((details, reply) =>
    reply({ cancel: !/^(?:blob:null\/|data:text\/html)/.test(details.url) }),
  )
  return partition
}

// These functions are serialized verbatim into a blank sandbox. Do not
// capture Node variables, a user's filename, scripts, or arbitrary URLs here.
async function loadMedia(video, type) {
  const tag = document.createElement(video ? 'video' : 'audio')
  tag.muted = true
  tag.preload = 'auto'
  const media = new Blob([globalThis.source], { type })
  const url = URL.createObjectURL(media)
  globalThis.tag = tag
  const ready = new Promise((resolve, reject) => {
    tag.onloadeddata = resolve
    tag.onerror = () => reject(new Error('Media decoder does not support this format.'))
  })
  tag.src = url
  document.body.append(tag)
  await ready
  if (tag.videoWidth * tag.videoHeight > 36000000) throw new Error('The video is too large.')
  return tag.duration
}
async function getFrame(at) {
  const tag = globalThis.tag
  if (at > 0) {
    await new Promise((resolve, reject) => {
      tag.onseeked = resolve
      tag.onerror = () => reject(new Error('Could not read this frame.'))
      tag.currentTime = at
    })
  }
  if (!tag.videoWidth || !tag.videoHeight) return ''
  const canvas = document.createElement('canvas')
  const scale = Math.min(1, 960 / Math.max(tag.videoWidth, tag.videoHeight))
  canvas.width = Math.max(1, Math.round(tag.videoWidth * scale))
  canvas.height = Math.max(1, Math.round(tag.videoHeight * scale))
  canvas.getContext('2d').drawImage(tag, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.82).split(',')[1]
}
async function getAudio() {
  const context = new OfflineAudioContext(1, 1, 16000)
  const samples = await context.decodeAudioData(globalThis.source.buffer)
  globalThis.source = null
  const length = Math.min(16000 * 1800, samples.length)
  if (samples.numberOfChannels < 1 || samples.numberOfChannels > 8 || length < 1) return 0
  const channels = Array.from({ length: samples.numberOfChannels }, (_, i) => samples.getChannelData(i))
  const pcm = new Int16Array(length)
  for (let i = 0; i < length; ++i) {
    let value = 0
    for (const ch of channels) value += ch[i]
    pcm[i] = Math.max(-32768, Math.min(32767, Math.round((value * 32767) / channels.length)))
  }
  globalThis.pcm = new Uint8Array(pcm.buffer)
  return pcm.byteLength
}

const mime = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/webm',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.opus': 'audio/ogg',
  '.ogg': 'audio/ogg',
}
const block = 768 * 1024
async function decode(bytes, extension, video, times) {
  const win = new BrowserWindow({
    show: false,
    skipTaskbar: true,
    focusable: false,
    width: 16,
    height: 16,
    webPreferences: {
      session: decoderSession(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      devTools: false,
      backgroundThrottling: false,
      disableDialogs: true,
    },
  })
  const wc = win.webContents
  wc.setAudioMuted(true)
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  wc.on('will-navigate', (e) => e.preventDefault())
  wc.on('will-attach-webview', (e) => e.preventDefault())
  const run = (code) => wc.executeJavaScript(code)
  let timer
  const deadline = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('Media import timed out.')), 75000)
  })
  async function processMedia() {
    const page =
      '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; media-src blob:"><body></body>'
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(page))
    await run('globalThis.source=new Uint8Array(' + bytes.length + ');void 0')
    for (let i = 0; i < bytes.length; i += block) {
      const encoded = bytes.subarray(i, i + block).toString('base64')
      await run('globalThis.source.set(Uint8Array.fromBase64("' + encoded + '"),' + i + ')')
    }
    const warnings = []
    const images = []
    let pcm = null
    const duration = await run(
      '(' +
        loadMedia.toString() +
        ')(' +
        JSON.stringify(!!video) +
        ',' +
        JSON.stringify(mime[extension] || '') +
        ')',
    )
    if (video) {
      for (const timestamp of times(duration)) {
        try {
          const data = await run('(' + getFrame.toString() + ')(' + timestamp + ')')
          if (data) images.push({ mime: 'image/jpeg', data, timestamp })
        } catch {
          warnings.push('A frame could not be sampled.')
          break
        }
      }
      if (!images.length)
        warnings.push('No video frames were readable. Try configuring FFmpeg in Media settings.')
    }
    if (!Number.isFinite(duration) || duration <= 0 || duration > 1800) {
      warnings.push(
        'Built-in transcription needs a known duration of up to 30 minutes. Use FFmpeg for longer recordings.',
      )
    } else if (process.platform === 'win32') {
      try {
        const size = await run('(' + getAudio.toString() + ')()')
        if (!Number.isSafeInteger(size) || size <= 0 || size > 57600000) throw new Error('No audio.')
        pcm = Buffer.alloc(size)
        for (let i = 0; i < size; i += block) {
          const part = await run('globalThis.pcm.subarray(' + i + ',' + (i + block) + ').toBase64()')
          const written = pcm.write(part, i, Math.min(block, size - i), 'base64')
          if (written !== Math.min(block, size - i)) throw new Error('Invalid PCM sample.')
        }
      } catch {
        pcm = null
        warnings.push('No supported audio track was found. Try FFmpeg if this file contains speech.')
      }
    } else
      warnings.push('Configure FFmpeg and whisper.cpp in Media settings for transcription on this computer.')
    return { pcm, images, warnings }
  }
  try {
    return await Promise.race([processMedia(), deadline])
  } finally {
    clearTimeout(timer)
    if (!win.isDestroyed()) win.destroy()
  }
}
let pending = Promise.resolve()
export function decodeRecording(bytes, extension, video, times) {
  const task = pending.then(() => decode(bytes, extension, video, times))
  pending = task.catch(() => {})
  return task
}
