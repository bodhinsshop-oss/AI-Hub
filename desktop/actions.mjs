import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, opendir, realpath, rename, unlink } from 'node:fs/promises'
import path from 'node:path'

import { readWebPage } from './web.mjs'

const windows = process.platform === 'win32'
const textLimit = 64 * 1024
const privateName =
  /^(?:\.env(?:$|[.\-])|\.git$|\.npmrc$|\.netrc$|\.ssh$|\.gnupg$|credentials(?:[.\-]|$)|secrets?(?:[.\-]|$)|id_(?:rsa|ed25519)(?:\.|$))|\.(?:pem|key|pfx|p12|kdbx)$/i
const windowsDevice = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$)(?: *\.|$)/i

function pathSegments(value, allowRoot = false) {
  if (allowRoot && (value === undefined || value === '' || value === '.')) return []
  if (typeof value !== 'string' || !value || value.length > 2048)
    throw new Error('Enter a project-relative path.')
  const parts = value.split(/[\\/]/)
  if (
    parts.some(
      (part) =>
        !part ||
        part === '.' ||
        part === '..' ||
        /[\u0000-\u001f:*?"<>|]/.test(part) ||
        /[. ]$/.test(part) ||
        windowsDevice.test(part) ||
        privateName.test(part),
    )
  ) {
    throw new Error('This path is outside the permitted project file scope.')
  }
  return parts
}

async function projectPath(root, parts, missingLeaf = false) {
  let target = root
  for (const [index, part] of parts.entries()) {
    target = path.join(target, part)
    const last = index === parts.length - 1
    const info = await lstat(target).catch((error) => {
      if (last && missingLeaf && error.code === 'ENOENT') return null
      throw error
    })
    if (!info) return { target, info }
    if (
      info.isSymbolicLink() ||
      path.relative(target, await realpath(target)) !== '' ||
      (!last && !info.isDirectory())
    ) {
      throw new Error('Linked paths and paths outside the project are unavailable.')
    }
    if (last) return { target, info }
  }
  return { target, info: await lstat(root) }
}

function ensureFile(info) {
  if (!info?.isFile() || info.nlink !== 1)
    throw new Error('Only regular, unlinked project files are supported.')
}

async function readProjectFile(target, expected, signal) {
  const handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const actual = await handle.stat()
    ensureFile(actual)
    if (
      actual.dev !== expected.dev ||
      actual.ino !== expected.ino ||
      path.relative(target, await realpath(target)) !== ''
    ) {
      throw new Error('The file changed while preparing the read. Try again.')
    }
    const bytes = Buffer.alloc(textLimit + 1)
    let length = 0
    while (length < bytes.length) {
      signal?.throwIfAborted()
      const { bytesRead } = await handle.read(bytes, length, bytes.length - length)
      if (!bytesRead) break
      length += bytesRead
    }
    if (length > textLimit) throw new Error('This file exceeds the 64 KiB text limit.')
    const contents = bytes.subarray(0, length)
    if (contents.includes(0)) throw new Error('Only UTF-8 text files are supported.')
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(contents)
    } catch {
      throw new Error('Only UTF-8 text files are supported.')
    }
  } finally {
    await handle.close()
  }
}

async function writeProjectFile(root, parts, content, signal) {
  const { target, info } = await projectPath(root, parts, true)
  if (info) ensureFile(info)
  const temp = path.join(path.dirname(target), '.ai-hub-' + randomUUID() + '.tmp')
  const handle = await open(temp, 'wx', 0o600)
  try {
    try {
      await handle.writeFile(content, 'utf8')
    } finally {
      await handle.close()
    }
    const current = await projectPath(root, parts, true)
    if (current.info) ensureFile(current.info)
    if (info?.ino !== current.info?.ino || info?.mtimeMs !== current.info?.mtimeMs) {
      throw new Error('The file changed while preparing the write. Try again.')
    }
    signal?.throwIfAborted()
    await rename(temp, target)
  } finally {
    await unlink(temp).catch(() => {})
  }
  return 'Saved ' + parts.join('/')
}

async function listProjectDirectory(target, signal) {
  const names = []
  const directory = await opendir(target)
  let visited = 0
  for await (const entry of directory) {
    signal?.throwIfAborted()
    if (++visited > 2048 || names.length >= 200) {
      names.push('[Listing truncated]')
      break
    }
    if (entry.isSymbolicLink() || (!entry.isDirectory() && !entry.isFile())) continue
    try {
      pathSegments(entry.name)
    } catch {
      continue
    }
    names.push(entry.name + (entry.isDirectory() ? '/' : ''))
  }
  return names.sort().join('\n') || 'This folder is empty.'
}

function commandEnvironment() {
  const names =
    /^(?:path|pathext|systemroot|windir|systemdrive|comspec|programfiles(?:\(x86\))?|programdata|temp|tmp|tmpdir|home|userprofile|username|localappdata|appdata|lang|lc_all|term)$/i
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => names.test(key)))
}

function runTerminal(command, root, signal) {
  signal?.throwIfAborted()
  const systemDirectory = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
  const executable = windows
    ? path.join(systemDirectory, 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    : '/bin/sh'
  const encoded = windows
    ? Buffer.from(
        "$ProgressPreference = 'SilentlyContinue'\n[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)\n" +
          command,
        'utf16le',
      ).toString('base64')
    : null
  const args = windows
    ? ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded]
    : ['-c', command]
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      cwd: root,
      env: commandEnvironment(),
      windowsHide: true,
      detached: !windows,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let size = 0
    const chunks = []
    let tail = Buffer.alloc(0)
    let settled = false
    let interruption
    const cancel = () => interrupt(signal.reason ?? new Error('Terminal command cancelled.'))

    function finish(error, result) {
      if (settled) return
      settled = true
      signal?.removeEventListener('abort', cancel)
      if (error) reject(error)
      else resolve(result)
    }

    function interrupt(error) {
      if (settled || interruption) return
      interruption = error
      if (child.pid) {
        if (windows) {
          const killer = spawn(
            path.join(systemDirectory, 'taskkill.exe'),
            ['/pid', String(child.pid), '/t', '/f'],
            {
              windowsHide: true,
              stdio: 'ignore',
            },
          )
          const fallback = () => {
            if (child.exitCode === null) child.kill()
          }
          killer.on('error', fallback)
          killer.on('exit', (code) => {
            if (code !== 0) fallback()
          })
        } else {
          try {
            process.kill(-child.pid, 'SIGKILL')
          } catch {}
        }
      }
      child.stdout.destroy()
      child.stderr.destroy()
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) finish(error)
    }

    const collect = (chunk) => {
      if (settled || interruption) return
      size += chunk.length
      // Keep a head and tail for the chat. Drain excess output without
      // terminating an otherwise successful long-running command.
      if (size <= textLimit && !tail.length) chunks.push(chunk)
      else {
        const bytes = tail.length ? Buffer.concat([tail, chunk]) : Buffer.concat([...chunks, chunk])
        if (!tail.length) chunks.splice(0, chunks.length, Buffer.from(bytes.subarray(0, textLimit / 2)))
        tail = Buffer.from(bytes.subarray(-textLimit / 2))
      }
    }
    child.stdout.on('data', collect)
    child.stderr.on('data', collect)
    child.on('error', (error) => finish(interruption ?? error))
    child.on('close', (code, terminatedBy) => {
      if (interruption) {
        finish(interruption)
        return
      }
      const output = (
        Buffer.concat(chunks).toString('utf8') +
        (tail.length ? '\n[Output shortened]\n' + tail.toString('utf8') : '')
      ).trimEnd()
      if (code === 0) finish(null, output || 'Command completed.')
      else
        finish(
          null,
          'Command ended with ' + (terminatedBy ?? 'exit code ' + code) + (output ? '\n' + output : ''),
        )
    })
    signal?.addEventListener('abort', cancel, { once: true })
    if (signal?.aborted) cancel()
  })
}

function boundedText(value, maximum, name) {
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > maximum || value.includes('\0')) {
    throw new Error('Invalid ' + name + ' or size limit exceeded.')
  }
  return value
}

export async function runAction(action, { root, signal, authorize, openExternal, openApp } = {}) {
  signal?.throwIfAborted()
  const type = action?.type
  if (!['list', 'read', 'write', 'terminal', 'browser', 'web', 'app'].includes(type))
    throw new Error('Unknown desktop action.')
  let request = { type }
  let parts
  if (['list', 'read', 'write'].includes(type)) {
    parts = pathSegments(action.path, type === 'list')
    request.path = parts.join('/') || '.'
    if (type === 'write') request.content = boundedText(action.content, textLimit, 'file content')
  } else if (type === 'terminal') {
    request.command = boundedText(action.command, 8 * 1024, 'command')
    if (!request.command.trim()) throw new Error('Enter a terminal command.')
  } else if (type === 'browser' || type === 'web') {
    const value = boundedText(action.url, 2048, 'URL')
    let url
    try {
      url = new URL(value)
    } catch {
      throw new Error('Enter a valid HTTP or HTTPS URL.')
    }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
      throw new Error('Enter an HTTP or HTTPS URL without credentials.')
    if (type === 'web') url.hash = ''
    request.url = url.href
  } else {
    request.path = boundedText(action.path, 2048, 'app path')
    const absoluteApp = windows ? /^[A-Za-z]:[\\/]/.test(request.path) : path.isAbsolute(request.path)
    if (!absoluteApp || request.path.startsWith('//'))
      throw new Error('Enter the absolute path to a local app.')
    if (windows) pathSegments(request.path.slice(3))
  }
  request = Object.freeze(request)
  if (typeof authorize !== 'function' || (await authorize(request)) !== true)
    throw new Error('Desktop action denied.')
  signal?.throwIfAborted()
  if (type === 'web') return readWebPage(request.url, signal, { authorize })
  if (type === 'browser' || type === 'app') {
    const launch = type === 'browser' ? openExternal : openApp
    if (typeof launch !== 'function') throw new Error('This desktop action is unavailable.')
    await launch(type === 'browser' ? request.url : request.path)
    return type === 'browser' ? 'Opened in the browser.' : 'Opened the app.'
  }
  if (typeof root !== 'string' || !path.isAbsolute(root)) throw new Error('Choose a project folder first.')
  const canonicalRoot = await realpath(root)
  if (!(await lstat(canonicalRoot)).isDirectory()) throw new Error('Choose a project folder first.')
  signal?.throwIfAborted()
  if (type === 'terminal') return runTerminal(request.command, canonicalRoot, signal)
  if (type === 'write') return writeProjectFile(canonicalRoot, parts, request.content, signal)
  const { target, info } = await projectPath(canonicalRoot, parts)
  signal?.throwIfAborted()
  if (type === 'list') {
    if (!info.isDirectory()) throw new Error('Choose a project folder to list.')
    return listProjectDirectory(target, signal)
  }
  ensureFile(info)
  return readProjectFile(target, info, signal)
}
