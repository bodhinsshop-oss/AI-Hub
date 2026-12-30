import { launchWorkspace } from './workspace-launch.mjs'
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { freshState } from '../desktop/store.mjs'

if (process.platform !== 'win32') throw new Error('The recording test uses Windows speech.')
const root = await mkdtemp(join(tmpdir(), 'aihub-offline-voice-'))
let app
try {
  const profile = join(root, 'private')
  await mkdir(profile)
  const state = freshState()
  state.providers.forEach((p) => (p.enabled = false))
  await writeFile(join(profile, 'workspace.json'), JSON.stringify(state))
  const wave = join(root, 'sample.wav')
  const code = [
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.Speech',
    '$speech=[System.Speech.Synthesis.SpeechSynthesizer]::new()',
    '$speech.SetOutputToWaveFile($env:HUB_FIXTURE_WAV)',
    '$speech.SpeakSsml(\'<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="en-US">The meeting is on Tuesday morning. Please bring the final report.<break time="2800ms"/>The meeting is on Tuesday morning. Please bring the final report.</speak>\')',
    '$speech.Dispose()',
  ].join('\n')
  execFileSync(
    join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(code, 'utf16le').toString('base64')],
    { windowsHide: true, env: { ...process.env, HUB_FIXTURE_WAV: wave }, stdio: 'pipe' },
  )
  app = await launchWorkspace(root)
  const page = await app.firstWindow()
  await page.waitForSelector('.composer')
  const result = await page.evaluate(
    async (data) => {
      const run = async (op, input) => {
        const reply = await window.hub.invoke(op, input)
        if (!reply.ok) throw new Error(reply.error)
        return reply.value
      }
      const bytes = Uint8Array.fromBase64(data)
      const drop = async (temporary, name) => run('media:drop', { temporary, files: [{ name, bytes }] })
      await drop(false, 'fixture.wav')
      const id = (await run('media:list')).find((i) => i.name === 'fixture.wav').id
      const { text, warnings } = await run('media:preview', { id })
      await run('new', { temporary: true })
      const [temp] = await drop(true, 'private-test.wav')
      const count = (await run('media:list')).length
      return { temp, count, text, warnings }
    },
    (await readFile(wave)).toString('base64'),
  )
  assert.match(result.text, /Transcript .* Windows speech/, result.warnings?.join(' '))
  const starts = Array.from(
    result.text.matchAll(/\[(\d\d):(\d\d\.\d+) -->/g),
    (m) => Number(m[1]) * 60 + Number(m[2]),
  )
  assert.ok(starts.length >= 2 && starts.at(-1) > 6 && starts.at(-1) < 10, result.text)
  assert.match(result.text, /meeting|Tuesday|report/i)
  assert.ok(result.temp.size > 40)
  assert.equal(result.count, 1)
  console.log(
    'PASS Windows speech, second phrase at ' + starts.at(-1) + 's, temporary recording excluded from library',
  )
  const video = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 160
    canvas.height = 90
    const ctx = canvas.getContext('2d')
    const stream = canvas.captureStream(10)
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' })
    const chunks = []
    const complete = new Promise((resolve) => {
      recorder.ondataavailable = (e) => chunks.push(e.data)
      recorder.onstop = resolve
    })
    recorder.start()
    for (let index = 0; index < 20; index++) {
      ctx.fillStyle = index < 10 ? '#40d043' : '#8052ff'
      ctx.fillRect(0, 0, 160, 90)
      await new Promise((resolve) => setTimeout(resolve, 120))
    }
    recorder.stop()
    await complete
    stream.getTracks().forEach((t) => t.stop())
    const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer())
    const result = await window.hub.invoke('media:drop', {
      temporary: true,
      files: [{ name: 'clip.webm', bytes }],
    })
    return result.value?.[0] || result
  })
  assert.ok(video.images > 0, JSON.stringify(video))
  console.log(
    'PASS local sandbox sampled ' + video.images + ' frame(s) from synthetic WebM, no system display capture',
  )
} finally {
  await app?.close().catch(() => {})
  await rm(root, { recursive: true, force: true, maxRetries: 5 })
}
