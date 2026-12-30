import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const exec = promisify(execFile)
const inputOptions = (protocol) => [
  '-protocol_whitelist',
  protocol,
  '-format_whitelist',
  'aac,aiff,asf,avi,flac,matroska,webm,mov,mp3,mpeg,mpegts,ogg,wav',
]

function runPiped(program, args, input, maxBuffer, timeout) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      program,
      args,
      {
        encoding: 'buffer',
        windowsHide: true,
        maxBuffer,
        timeout,
        killSignal: 'SIGKILL',
      },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    )
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}

function timestamp(seconds) {
  const whole = Math.floor(seconds)
  const hours = Math.floor(whole / 3600)
  const minutes = Math.floor(whole / 60) % 60
  const format = (value) => String(value).padStart(2, '0')
  return (hours ? format(hours) + ':' : '') + format(minutes) + ':' + format(whole % 60)
}

export function frameTimes(duration) {
  if (!(duration > 0) || !Number.isFinite(duration)) return [0]
  const count = Math.min(10, Math.max(1, Math.ceil(duration / 2)))
  return Array.from({ length: count }, (_, index) => Math.round(((index * duration) / count) * 1000) / 1000)
}

function frameText(images) {
  return (
    'Sampled video frames (in attachment order)\n' +
    images.map((frame, index) => 'Frame ' + (index + 1) + ' at ' + timestamp(frame.timestamp)).join('\n')
  )
}

async function extractPiped(bytes, video, config) {
  const warnings = []
  const images = []
  let text = ''
  const input = [...inputOptions('pipe'), '-i', 'pipe:0']
  if (video) {
    let duration = 0
    try {
      const probe = path.join(path.dirname(config.ffmpeg), 'ffprobe' + path.extname(config.ffmpeg))
      const stdout = await runPiped(
        probe,
        [
          '-v',
          'error',
          ...inputOptions('pipe'),
          '-show_entries',
          'format=duration',
          '-of',
          'default=noprint_wrappers=1:nokey=1',
          'pipe:0',
        ],
        bytes,
        1024 * 1024,
        12000,
      )
      duration = Number(stdout.toString('utf8').trim())
    } catch {
      warnings.push('FFprobe could not read the recording stream. AI Hub tried the first frame.')
    }
    for (const seconds of frameTimes(duration)) {
      try {
        const jpeg = await runPiped(
          config.ffmpeg,
          [
            '-v',
            'error',
            ...input,
            '-ss',
            String(seconds),
            '-frames:v',
            '1',
            '-vf',
            'scale=960:960:force_original_aspect_ratio=decrease',
            '-c:v',
            'mjpeg',
            '-f',
            'image2pipe',
            'pipe:1',
          ],
          bytes,
          8 * 1024 * 1024,
          15000,
        )
        if (!jpeg.length) throw new Error('No frame')
        images.push({ mime: 'image/jpeg', data: jpeg.toString('base64'), timestamp: seconds })
      } catch {
        warnings.push('Could not extract a streamed frame at ' + timestamp(seconds) + '.')
        if (!images.length) break
      }
    }
    if (images.length) text = frameText(images)
  }
  if (config.whisper && config.whisperModel) {
    try {
      const wav = await runPiped(
        config.ffmpeg,
        [
          '-v',
          'error',
          ...input,
          '-t',
          '1800',
          '-vn',
          '-ar',
          '16000',
          '-ac',
          '1',
          '-c:a',
          'pcm_s16le',
          '-f',
          'wav',
          'pipe:1',
        ],
        bytes,
        60 * 1024 * 1024,
        45000,
      )
      const stdout = await runPiped(
        config.whisper,
        ['-m', config.whisperModel, '-f', '-'],
        wav,
        2 * 1024 * 1024,
        900000,
      )
      const spoken = stdout
        .toString('utf8')
        .split(/\r?\n/)
        .filter((line) => /^\[\d+:\d+:\d+\.\d+\s+-->\s+\d+:\d+:\d+\.\d+\]/.test(line.trim()))
        .join('\n')
      if (spoken)
        text = [text, 'Transcript (first 30 minutes at most)\n' + spoken].filter(Boolean).join('\n\n')
      else warnings.push('No speech was detected in the streamed recording.')
    } catch {
      warnings.push(
        'Could not transcribe this recording as a stream. Check that your FFmpeg and whisper.cpp builds support piped input.',
      )
    }
  } else if (process.platform === 'win32') {
    text = [text, await speechFromFFmpeg(bytes, config, warnings)].filter(Boolean).join('\n\n')
  } else {
    warnings.push('Set a local whisper.cpp executable and model in Media settings for speech transcription.')
  }
  return { text, images, warnings }
}

export function timedSpeech(segments) {
  if (!segments.length) return ''
  const time = (seconds) => {
    const ms = Math.round(seconds * 1000)
    return timestamp(Math.floor(ms / 1000)) + '.' + String(ms % 1000).padStart(3, '0')
  }
  return (
    'Transcript · Windows speech (' +
    segments[0].language +
    ')\n' +
    segments
      .map(
        (item) =>
          '[' +
          time(item.start) +
          ' --> ' +
          time(item.end) +
          '] ' +
          (item.confidence < 0.5 ? '[uncertain] ' : '') +
          item.text,
      )
      .join('\n')
  )
}
async function speech(pcm, warnings) {
  try {
    const { transcribePcm } = await import('../native/windows.mjs')
    const segments = await transcribePcm(pcm)
    if (!segments.length)
      warnings.push('No speech was recognized. Check the Windows speech language or use whisper.cpp.')
    else
      warnings.push(
        'Automatic transcript from Windows speech. Check names and uncertain phrases before relying on it.',
      )
    return timedSpeech(segments)
  } catch (e) {
    warnings.push('Windows could not transcribe this recording. ' + String(e.message || '').slice(0, 170))
    return ''
  }
}
async function builtIn(bytes, extension, video) {
  try {
    const { decodeRecording } = await import('./decoder.mjs')
    const { images, pcm, warnings } = await decodeRecording(bytes, extension, video, frameTimes)
    const text = [images.length ? frameText(images) : '', pcm ? await speech(pcm, warnings) : '']
      .filter(Boolean)
      .join('\n\n')
    return { images, text, warnings }
  } catch {
    return {
      images: [],
      text: '',
      warnings: [
        'This recording could not be decoded locally. Check the format or set an FFmpeg path in Media settings.',
      ],
    }
  }
}
async function speechFromFFmpeg(bytes, config, warnings) {
  try {
    const pcm = await runPiped(
      config.ffmpeg,
      [
        '-v',
        'error',
        ...inputOptions('pipe'),
        '-i',
        'pipe:0',
        '-t',
        '1800',
        '-vn',
        '-ar',
        '16000',
        '-ac',
        '1',
        '-f',
        's16le',
        'pipe:1',
      ],
      bytes,
      57600000,
      45000,
    )
    if (pcm.length) return await speech(pcm, warnings)
  } catch {}
  warnings.push('FFmpeg did not return a readable audio track.')
  return ''
}

export async function extractRecording(bytes, extension, video, config) {
  const warnings = []
  const images = []
  let text = ''
  if (!config.ffmpeg) return builtIn(bytes, extension, video)
  if (config.temporary) return extractPiped(bytes, video, config)
  const dir = await mkdtemp(path.join(tmpdir(), 'aihub-media-'))
  const run = (program, args, timeout = 45000) =>
    exec(program, args, {
      cwd: dir,
      windowsHide: true,
      timeout,
      maxBuffer: 1024 * 1024,
      killSignal: 'SIGKILL',
    })
  try {
    const input = path.join(dir, 'input' + extension)
    await writeFile(input, bytes)
    if (video) {
      let duration = 0
      const probe = path.join(path.dirname(config.ffmpeg), 'ffprobe' + path.extname(config.ffmpeg))
      try {
        const { stdout } = await run(probe, [
          '-v',
          'error',
          ...inputOptions('file'),
          '-show_entries',
          'format=duration',
          '-of',
          'default=noprint_wrappers=1:nokey=1',
          input,
        ])
        duration = Number(stdout.trim())
      } catch {
        warnings.push('FFprobe could not read the duration. AI Hub tried the first video frame.')
      }
      for (const seconds of frameTimes(duration)) {
        const output = path.join(dir, 'frame-' + seconds + '.jpg')
        try {
          await run(
            config.ffmpeg,
            [
              '-nostdin',
              '-v',
              'error',
              ...inputOptions('file'),
              '-ss',
              String(seconds),
              '-i',
              input,
              '-frames:v',
              '1',
              '-vf',
              'scale=960:960:force_original_aspect_ratio=decrease',
              '-y',
              output,
            ],
            15000,
          )
          images.push({
            mime: 'image/jpeg',
            data: (await readFile(output)).toString('base64'),
            timestamp: seconds,
          })
        } catch {
          warnings.push('Could not extract the frame at ' + timestamp(seconds) + '.')
          if (!images.length) break
        }
      }
      if (images.length) text = frameText(images)
    }
    if (config.whisper && config.whisperModel) {
      const wav = path.join(dir, 'speech.wav')
      const transcript = path.join(dir, 'transcript')
      try {
        await run(config.ffmpeg, [
          '-nostdin',
          '-v',
          'error',
          ...inputOptions('file'),
          '-i',
          input,
          '-t',
          '1800',
          '-vn',
          '-ar',
          '16000',
          '-ac',
          '1',
          '-c:a',
          'pcm_s16le',
          '-y',
          wav,
        ])
        await run(config.whisper, ['-m', config.whisperModel, '-f', wav, '-osrt', '-of', transcript], 900000)
        const spoken = (await readFile(transcript + '.srt', 'utf8')).trim()
        if (spoken)
          text = [text, 'Transcript (first 30 minutes at most)\n' + spoken].filter(Boolean).join('\n\n')
        else warnings.push('No speech was detected.')
      } catch {
        warnings.push('Speech transcription failed. Check the recording, whisper.cpp path, and model.')
      }
    } else if (process.platform === 'win32') {
      try {
        const pcm = await runPiped(
          config.ffmpeg,
          [
            '-nostdin',
            '-v',
            'error',
            ...inputOptions('file'),
            '-i',
            input,
            '-t',
            '1800',
            '-vn',
            '-ar',
            '16000',
            '-ac',
            '1',
            '-f',
            's16le',
            'pipe:1',
          ],
          Buffer.alloc(0),
          57600000,
          45000,
        )
        if (!pcm.length) throw new Error('No audio')
        text = [text, await speech(pcm, warnings)].filter(Boolean).join('\n\n')
      } catch {
        warnings.push('FFmpeg did not return a readable audio track.')
      }
    } else {
      warnings.push(
        'Set a local whisper.cpp executable and model in Media settings for speech transcription.',
      )
    }
    return { text, images, warnings }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
