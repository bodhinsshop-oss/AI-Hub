#!/usr/bin/env node
import { createReadStream } from 'node:fs'
import { once } from 'node:events'
import { StringDecoder } from 'node:string_decoder'
import { analyze } from './core.mjs'
import { createAdapter } from './adapters.mjs'
import { startServer, analyzeRequest } from './server.mjs'

const MAX_LINE = 512 * 1024
const HELP = `Usage
  phantom check <file|-> [--input-json] [--plain|--json] [--fail-on-high]
  phantom review <file|-> --model <installed-ollama-tag> [--plain|--json] [--fail-on-high]
  phantom watch --codex|--claude|--stdin [--plain|--json] [--fail-on-high]
  phantom serve [--port <number>]

Use --input-json to check a reply with its prompt, history, evidence and tools.
Review accepts a completed JSON record and requests one local second opinion.
Watch passes input through unchanged and puts alerts on stderr.
Serve binds to 127.0.0.1 and requires PHANTOM_API_TOKENS.
`

function parseFlags(args, allowed) {
  const flags = new Set(args)
  for (const flag of flags) {
    if (!allowed.includes(flag)) throw new Error(`Unknown option ${flag}`)
  }
  if (flags.has('--plain') && flags.has('--json')) throw new Error('Choose either --plain or --json')
  return flags
}

function safeLine(value) {
  return String(value ?? '')
    .replace(/[\x00-\x1f\x7f-\x9f]/g, ' ')
    .slice(0, 240)
}

function writeReport(stream, report, json, label) {
  if (json) {
    stream.write(JSON.stringify(report) + '\n')
    return
  }
  const filled = Math.min(10, Math.max(0, Math.round((report.score ?? 0) / 10)))
  const bar = '[' + '#'.repeat(filled) + '.'.repeat(10 - filled) + ']'
  const score = report.score === null ? ' [..........] unchecked' : ` ${bar} ${report.score}/100`
  stream.write(
    `Phantom ${label}: ${report.level}${score}, checked ${report.coverage.checked}/${report.coverage.total}\n`,
  )
  for (const finding of report.findings) {
    stream.write(`  ${finding.severity}: ${safeLine(finding.reason)}\n`)
    if (finding.quote) stream.write(`    ${safeLine(finding.quote)}\n`)
    if (finding.evidence) stream.write(`    Evidence: ${safeLine(finding.evidence)}\n`)
  }
}

async function check(file, flags, reviewer) {
  const input = file === '-' ? process.stdin : createReadStream(file)
  const decoder = new StringDecoder('utf8')
  let text = ''
  let bytes = 0
  for await (const chunk of input) {
    bytes += chunk.length
    if (bytes > MAX_LINE) throw new Error('Input exceeds 512 KiB')
    text += decoder.write(chunk)
  }
  text += decoder.end()
  let report
  if (flags.has('--input-json')) {
    let body
    try {
      body = JSON.parse(text.replace(/^\uFEFF/, ''))
    } catch {
      throw new Error('Expected a JSON object with a text field')
    }
    report = analyzeRequest(body)
    if (reviewer) {
      const { localReview } = await import('./local-review.mjs')
      report.review = await localReview(body, reviewer)
    }
  } else report = analyze({ text })
  writeReport(process.stdout, report, flags.has('--json'), 'check')
  if (report.review && !flags.has('--json')) {
    const { verdict, name, quote, text, truncated } = report.review
    process.stdout.write(`Local opinion · ${safeLine(name)} · ${verdict}${truncated ? ' (partial)' : ''}\n`)
    if (quote) process.stdout.write(`  “${safeLine(quote)}”\n`)
    process.stdout.write(`  ${safeLine(text)}\n`)
  }
  if (flags.has('--fail-on-high') && (report.level === 'high' || report.review?.verdict === 'conflict'))
    process.exitCode = 2
}

async function watch(format, flags) {
  const adapter = createAdapter(format, (input) => {
    const report = analyze(input)
    show(report, input.partial)
    return report
  })
  const json = flags.has('--json')
  const decoder = new StringDecoder('utf8')
  let line = ''
  let lineBytes = 0
  let tooLong = false
  let malformed = 0
  let lastAlert = ''
  let liveHigh = false
  let high = false

  function show(report, partial) {
    const alreadyWarned = liveHigh
    if (!partial) liveHigh = false
    if (report.level === 'high' && !partial) high = true
    if (report.level === 'high' && partial) {
      if (alreadyWarned) return
      liveHigh = true
    }
    // Machine readers receive a distinct completed record. Human-readable
    // streams announce a high finding only once for the current reply.
    if (!json && !partial && alreadyWarned && report.level === 'high') {
      lastAlert = ''
      return
    }
    if (!['high', 'questionable', 'elevated'].includes(report.level) || !report.findings.length) {
      lastAlert = ''
      if (!partial) writeReport(process.stderr, report, json, 'final')
      return
    }
    const key = JSON.stringify([
      partial,
      report.level,
      report.findings.map((finding) => [finding.id, finding.reason]),
    ])
    if (partial && key === lastAlert) return
    lastAlert = partial ? key : ''
    if (json) process.stderr.write(JSON.stringify({ ...report, partial }) + '\n')
    else writeReport(process.stderr, report, false, partial ? 'live alert' : 'alert')
  }

  function consume(value) {
    const clean = value.endsWith('\r') ? value.slice(0, -1) : value
    if (format === 'stdin') {
      adapter.push(clean)
      return
    }
    if (!clean.trim()) return
    let event
    try {
      event = JSON.parse(clean)
    } catch {
      malformed += 1
      return
    }
    if (!event || typeof event !== 'object' || Array.isArray(event) || typeof event.type !== 'string') {
      malformed += 1
      return
    }
    if (
      event.type === 'turn.started' ||
      event.type === 'turn.failed' ||
      (event.type === 'result' && event.is_error)
    ) {
      liveHigh = false
      lastAlert = ''
    }
    adapter.push(event)
  }

  function append(segment) {
    if (tooLong) return
    lineBytes += Buffer.byteLength(segment)
    if (lineBytes > MAX_LINE) {
      line = ''
      tooLong = true
      return
    }
    line += segment
  }

  function closeLine() {
    if (tooLong) malformed += 1
    else consume(line)
    line = ''
    lineBytes = 0
    tooLong = false
  }

  function split(chunk) {
    let start = 0
    for (let index = chunk.indexOf('\n'); index !== -1; index = chunk.indexOf('\n', start)) {
      append(chunk.slice(start, index))
      closeLine()
      start = index + 1
    }
    append(chunk.slice(start))
  }

  for await (const chunk of process.stdin) {
    if (!process.stdout.write(chunk)) await once(process.stdout, 'drain')
    split(decoder.write(chunk))
  }
  split(decoder.end())
  if (line.length || tooLong) closeLine()
  adapter.end()

  if (malformed) {
    const message = `Skipped ${malformed} malformed or oversized input line(s)`
    process.stderr.write(
      json ? JSON.stringify({ type: 'warning', count: malformed, message }) + '\n' : `Phantom: ${message}\n`,
    )
  }
  if (high && flags.has('--fail-on-high')) process.exitCode = 2
}

async function main() {
  const [command, ...args] = process.argv.slice(2)
  if (command === '--help' || command === '-h' || args.includes('--help')) {
    process.stdout.write(HELP)
    return
  }
  const outputFlags = ['--plain', '--json', '--fail-on-high']
  if (command === 'review') {
    const pos = args.indexOf('--model')
    if (pos === -1 || !args[pos + 1] || args[pos + 1].startsWith('--'))
      throw Error('Choose an installed local model with --model <tag>')
    const model = args[pos + 1]
    args.splice(pos, 2)
    const positional = args.filter((arg) => !arg.startsWith('--'))
    if (positional.length !== 1) throw Error('Provide a JSON file or - for standard input')
    const flags = parseFlags(
      args.filter((arg) => arg.startsWith('--')),
      outputFlags,
    )
    flags.add('--input-json')
    await check(positional[0], flags, model)
    return
  }
  if (command === 'check') {
    const positional = args.filter((arg) => !arg.startsWith('--'))
    if (positional.length !== 1) throw new Error('Provide one file path or - for standard input')
    await check(
      positional[0],
      parseFlags(
        args.filter((arg) => arg.startsWith('--')),
        [...outputFlags, '--input-json'],
      ),
    )
    return
  }
  if (command === 'watch') {
    const formats = ['--codex', '--claude', '--stdin']
    const flags = parseFlags(args, [...outputFlags, ...formats])
    const selected = formats.filter((format) => flags.has(format))
    if (selected.length !== 1) throw new Error('Choose exactly one watch format')
    await watch(selected[0].slice(2), flags)
    return
  }
  if (command === 'serve') {
    if (args.length && (args.length !== 2 || args[0] !== '--port' || !/^\d{1,5}$/.test(args[1]))) {
      throw new Error('Pass --port followed by a port number')
    }
    const server = await startServer({ port: args.length ? Number(args[1]) : undefined })
    process.stderr.write(`Phantom listening on http://127.0.0.1:${server.address().port}\n`)
    return
  }
  throw new Error('Choose check, review, watch, or serve. Run phantom --help for usage.')
}

process.stdout.on('error', (failure) => {
  if (failure.code === 'EPIPE') process.exit(0)
  throw failure
})

main().catch((failure) => {
  process.stderr.write(`Phantom: ${safeLine(failure.message)}\n`)
  process.exitCode = 1
})
