import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const commands = new Map()
const windows = process.platform === 'win32'

function start(name, input = '') {
  if (!windows) throw new Error('Windows speech and dictation are unavailable on this platform.')
  if (!commands.has(name)) {
    const script = readFileSync(new URL(name + '.ps1', import.meta.url), 'utf8').replace(/^\uFEFF/, '')
    commands.set(name, Buffer.from(script, 'utf16le').toString('base64'))
  }
  const executable = join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  )
  const child = spawn(
    executable,
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', commands.get(name)],
    {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  )
  child.stdin.on('error', () => {})
  child.stdin.end(input, 'utf8')
  return child
}

export function listen({ event, finish }) {
  const child = start('listen')
  const lines = createInterface({ input: child.stdout })
  child.stderr.resume()
  let stopped = false
  let startup = setTimeout(() => {
    dispose()
    finish(
      'Windows speech recognition did not start. Check microphone access and your installed speech language.',
    )
  }, 12000)
  function dispose() {
    stopped = true
    clearTimeout(startup)
    lines.close()
    child.kill()
  }
  lines.on('line', (line) => {
    if (stopped) return
    let message
    try {
      message = JSON.parse(line)
    } catch {
      return
    }
    if (message.ready || message.error) {
      clearTimeout(startup)
      startup = null
    }
    if (message.error) {
      dispose()
      finish(String(message.error).slice(0, 260))
    } else event(message)
  })
  child.once('error', () => {
    if (stopped) return
    dispose()
    finish('Windows speech recognition could not start.')
  })
  child.once('exit', () => {
    if (stopped) return
    dispose()
    finish('Windows speech recognition stopped.')
  })
  return dispose
}

export function speak(text, finish) {
  const child = start('speak', text.slice(0, 6400))
  child.stdout.resume()
  child.stderr.resume()
  let stopped = false
  const dispose = () => {
    if (stopped) return
    stopped = true
    clearTimeout(timeout)
    child.kill()
  }
  const timeout = setTimeout(() => {
    dispose()
    finish('Read-aloud timed out.')
  }, 180000)
  child.once('error', () => {
    if (stopped) return
    dispose()
    finish('Windows read-aloud could not start.')
  })
  child.once('exit', (code) => {
    if (stopped) return
    stopped = true
    clearTimeout(timeout)
    finish(code === 0 ? '' : 'Windows read-aloud was unavailable.')
  })
  return dispose
}

export function dictation(request) {
  return new Promise((resolve, reject) => {
    const child = start('dictation', JSON.stringify(request))
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (data) => {
      stdout = (stdout + data).slice(0, 5000)
    })
    child.stderr.setEncoding('utf8').on('data', (data) => {
      stderr = (stderr + data).slice(0, 5000)
    })
    const timeout = setTimeout(() => {
      child.kill()
      reject(new Error('Windows did not respond.'))
    }, 8000)
    child.once('error', () => {
      clearTimeout(timeout)
      reject(new Error('Windows dictation could not start.'))
    })
    child.once('close', (code) => {
      clearTimeout(timeout)
      if (code === 0) {
        try {
          return resolve(JSON.parse(stdout))
        } catch {
          /* Invalid response */
        }
      }
      const detail = stderr
        .match(/<S S="Error">(.*?)<\/S>/)?.[1]
        ?.replace(/_x000D__x000A_/g, '')
        .trim()
      reject(
        new Error(
          detail?.slice(0, 180) ||
            (request.mode === 'insert'
              ? 'Windows could not confirm insertion. Check the original window or use Copy.'
              : 'Windows could not identify the original text field.'),
        ),
      )
    })
  })
}

// Input is signed, little-endian, 16 kHz mono PCM. It is never interpreted
// as command text or saved to a file, including in a temporary chat.
export function transcribePcm(pcm) {
  if (!Buffer.isBuffer(pcm) || !pcm.length || pcm.length % 2 || pcm.length > 57600000)
    throw new Error('Invalid speech sample.')
  return new Promise((resolve, reject) => {
    const child = start('transcribe', pcm)
    const lines = createInterface({ input: child.stdout })
    child.stderr.resume()
    const segments = []
    let problem = ''
    const timer = setTimeout(
      () => {
        problem = 'Windows speech recognition timed out.'
        child.kill()
      },
      Math.min(900000, 30000 + pcm.length / 32),
    )
    lines.on('line', (line) => {
      let item
      try {
        item = JSON.parse(line)
      } catch {
        return
      }
      if (item.error) {
        problem = String(item.error).slice(0, 300)
        return
      }
      if (
        !Number.isFinite(item.start) ||
        !Number.isFinite(item.end) ||
        item.start < 0 ||
        item.end < item.start ||
        !item.text
      )
        return
      if (segments.length >= 8000) {
        problem = 'Recording contains too many phrases.'
        child.kill()
        return
      }
      segments.push({
        start: item.start,
        end: item.end,
        confidence: Number(item.confidence),
        language: String(item.language).slice(0, 20),
        text: String(item.text).slice(0, 8000),
      })
    })
    child.once('error', () => {
      clearTimeout(timer)
      reject(new Error('Windows speech recognition is unavailable.'))
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      if (code !== 0 || problem) reject(new Error(problem || 'Windows speech recognition stopped.'))
      else resolve(segments)
    })
  })
}
