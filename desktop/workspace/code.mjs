import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, opendir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'

const maximumFileBytes = 1024 * 1024
const maximumDirectoryEntries = 500
const maximumCheckpoints = 24
const maximumGitOutput = 512 * 1024
const sensitive =
  /^(?:\.env(?:$|[.\-])|\.(?:git|npmrc|netrc|pypirc|ssh|gnupg|aws|azure|kube)$|credentials(?:[.\-]|$)|secrets?(?:[.\-]|$)|(?:access|refresh)[-_]token(?:\.|$)|service[-_]account(?:[.\-]|$)|id_(?:rsa|ed25519)(?:\.|$))|\.(?:pem|key|pfx|p12|kdbx)$/i
const deviceName = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$)(?: *\.|$)/i
const generated = new Set(['node_modules', '.venv', 'venv', '__pycache__', '.next', '.cache'])
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')

export function projectParts(input, allowRoot = false) {
  if (allowRoot && input === '') return []
  if (typeof input !== 'string' || !input || input.length > 2048)
    throw new Error('Choose a relative path inside the open folder.')
  const parts = input.split('/')
  if (
    parts.some(
      (part) =>
        !part ||
        part === '..' ||
        part === '.' ||
        /[\u0000-\u001f\u007f:*?"<>|\\]/.test(part) ||
        /[. ]$/.test(part) ||
        deviceName.test(part) ||
        sensitive.test(part) ||
        generated.has(part.toLowerCase()) ||
        /^\.ai-hub-edit-/.test(part),
    )
  ) {
    throw new Error('This path is outside the editor’s file scope.')
  }
  return parts
}

function rootEqual(left, right) {
  return path.relative(left, right) === ''
}

async function canonicalRoot(folder) {
  const root = await realpath(folder)
  if (!(await lstat(root)).isDirectory()) throw new Error('Choose an existing folder.')
  return root
}

async function scopedPath(root, input, { allowRoot = false, missingLeaf = false } = {}) {
  if (!rootEqual(root, await realpath(root)))
    throw new Error('The open folder moved. Reopen it before continuing.')
  const parts = projectParts(input, allowRoot)
  let target = root
  let info = await lstat(root)
  for (const [index, part] of parts.entries()) {
    target = path.join(target, part)
    const last = index === parts.length - 1
    info = await lstat(target).catch((error) => {
      if (last && missingLeaf && error.code === 'ENOENT') return null
      throw error
    })
    if (!info) break
    if (
      info.isSymbolicLink() ||
      !rootEqual(target, await realpath(target)) ||
      (!last && !info.isDirectory())
    ) {
      throw new Error('Linked paths are unavailable in the editor.')
    }
  }
  return { target, info }
}

function plainFile(info) {
  if (!info?.isFile() || info.nlink !== 1) throw new Error('Choose a regular, unlinked file.')
}

function decode(bytes) {
  if (bytes.includes(0)) throw new Error('The editor supports UTF-8 text files.')
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    throw new Error('The editor supports UTF-8 text files.')
  }
}

async function readVersion(root, input) {
  const { target, info } = await scopedPath(root, input)
  plainFile(info)
  if (info.size > maximumFileBytes) throw new Error('The file exceeds the 1 MiB editor limit.')
  const handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const stat = await handle.stat()
    plainFile(stat)
    if (stat.ino !== info.ino || stat.dev !== info.dev || !rootEqual(target, await realpath(target))) {
      throw new Error('The file changed while opening it. Try again.')
    }
    const buffer = Buffer.alloc(maximumFileBytes + 1)
    let length = 0
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length)
      if (!bytesRead) break
      length += bytesRead
    }
    if (length > maximumFileBytes) throw new Error('The file exceeds the 1 MiB editor limit.')
    const after = await handle.stat()
    if (after.mtimeMs !== stat.mtimeMs || after.size !== stat.size || after.ctimeMs !== stat.ctimeMs) {
      throw new Error('The file changed while opening it. Try again.')
    }
    const bytes = buffer.subarray(0, length)
    return {
      path: input,
      text: decode(bytes),
      version: digest(bytes),
      mode: stat.mode,
      inode: stat.ino,
      target,
    }
  } finally {
    await handle.close()
  }
}

function publicFile(file) {
  return { path: file.path, text: file.text, version: file.version }
}

async function saveFile(root, input, text, expected) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > maximumFileBytes || text.includes('\0')) {
    throw new Error('Enter UTF-8 text under 1 MiB.')
  }
  const initial = await readVersion(root, input)
  if (initial.version !== expected) throw new Error('The file changed on disk. Reopen it before saving.')
  if (initial.text === text) return publicFile(initial)
  const temp = path.join(path.dirname(initial.target), '.ai-hub-edit-' + randomUUID() + '.tmp')
  try {
    await writeFile(temp, text, { flag: 'wx', mode: initial.mode & 0o777 })
    const current = await readVersion(root, input)
    if (current.version !== expected || current.inode !== initial.inode) {
      throw new Error('The file changed while saving. Reopen it before saving.')
    }
    await rename(temp, initial.target)
    return { path: input, text, version: digest(text) }
  } finally {
    await unlink(temp).catch(() => {})
  }
}

async function listFolder(root, relative) {
  const { target, info } = await scopedPath(root, relative, { allowRoot: true })
  if (!info.isDirectory()) throw new Error('Choose a folder in the tree.')
  const items = []
  const directory = await opendir(target)
  let visited = 0
  let truncated = false
  for await (const entry of directory) {
    if (++visited > 5000 || items.length >= maximumDirectoryEntries) {
      truncated = true
      break
    }
    if (entry.isSymbolicLink() || (!entry.isDirectory() && !entry.isFile())) continue
    const candidate = relative ? relative + '/' + entry.name : entry.name
    try {
      projectParts(candidate)
    } catch {
      continue
    }
    items.push({ name: entry.name, path: candidate, directory: entry.isDirectory() })
  }
  items.sort(
    (left, right) =>
      Number(right.directory) - Number(left.directory) ||
      left.name.localeCompare(right.name, undefined, { numeric: true }),
  )
  return { path: relative, items, truncated }
}

function gitEnvironment() {
  const keys =
    /^(?:path|pathext|systemroot|windir|systemdrive|programfiles(?:\(x86\))?|programdata|temp|tmp|tmpdir|home|userprofile|lang|lc_all)$/i
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => keys.test(key)))
  return {
    ...env,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    GIT_NO_LAZY_FETCH: '1',
    GIT_PAGER: '',
  }
}

function git(root, args, { overrides = [], allowedExit = [0] } = {}) {
  return new Promise((resolve, reject) => {
    const command = [
      '--no-optional-locks',
      '--no-pager',
      '--no-replace-objects',
      '--literal-pathspecs',
      '-C',
      root,
      '--git-dir=.git',
      '--work-tree=.',
      '-c',
      'core.fsmonitor=false',
      '-c',
      'core.untrackedCache=false',
      '-c',
      'core.quotePath=false',
      '-c',
      'submodule.recurse=false',
      '-c',
      'status.submoduleSummary=false',
      ...overrides,
      ...args,
    ]
    const process = spawn('git', command, {
      cwd: root,
      env: gitEnvironment(),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const parts = []
    let bytes = 0
    let limited = false
    process.stderr.resume()
    process.stdout.on('data', (chunk) => {
      bytes += chunk.length
      if (bytes > maximumGitOutput) {
        limited = true
        process.kill()
      } else parts.push(chunk)
    })
    const timer = setTimeout(() => {
      process.kill()
      reject(new Error('Git timed out in the open folder.'))
    }, 10000)
    process.once('error', () => {
      clearTimeout(timer)
      reject(new Error('Git is unavailable. Install Git and restart AI Hub.'))
    })
    process.once('close', (code) => {
      clearTimeout(timer)
      if (limited) reject(new Error('Git output exceeded the 512 KiB preview limit.'))
      else if (!allowedExit.includes(code)) reject(new Error('Git could not read this repository.'))
      else resolve(Buffer.concat(parts).toString('utf8'))
    })
  })
}

async function gitAccess(root) {
  const metadata = path.join(root, '.git')
  const info = await lstat(metadata).catch((error) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (!info?.isDirectory() || info.isSymbolicLink() || !rootEqual(metadata, await realpath(metadata))) {
    throw new Error('Open a repository root containing its Git directory to view changes.')
  }
  const listed = await git(
    root,
    ['config', '--null', '--name-only', '--get-regexp', '^filter\\..*\\.(clean|smudge|process|required)$'],
    { allowedExit: [0, 1] },
  )
  const filters = listed.split('\0').filter(Boolean)
  if (filters.some((name) => !/^filter\.[\w.-]{1,160}\.(clean|smudge|process|required)$/i.test(name))) {
    throw new Error('The repository uses an unsupported Git filter name.')
  }
  return filters.flatMap((name) => [
    '-c',
    name + '=' + (name.toLowerCase().endsWith('.required') ? 'false' : ''),
  ])
}

export function parseGitStatus(output) {
  const entries = []
  const records = output.split('\0')
  for (let index = 0; index < records.length && entries.length < 500; index++) {
    const entry = records[index]
    if (!entry || entry[2] !== ' ') continue
    const status = entry.slice(0, 2)
    const filename = entry.slice(3)
    const from = /[RC]/.test(status) ? records[++index] : null
    try {
      projectParts(filename)
      if (from) projectParts(from)
    } catch {
      continue
    }
    entries.push({ path: filename, status, from })
  }
  return entries
}

async function gitStatus(root) {
  const overrides = await gitAccess(root)
  return parseGitStatus(
    await git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=all'], {
      overrides,
    }),
  )
}

async function gitDiff(root, filename) {
  projectParts(filename)
  const overrides = await gitAccess(root)
  const flags = [
    '--no-ext-diff',
    '--no-textconv',
    '--no-color',
    '--no-renames',
    '--ignore-submodules=all',
    '--',
  ]
  const staged = await git(root, ['diff', '--cached', ...flags, filename], { overrides })
  const working = await git(root, ['diff', ...flags, filename], { overrides })
  for (const patch of [staged, working]) {
    const headers = patch.split('\n').filter((line) => line.startsWith('diff --git '))
    if (headers.some((line) => line !== 'diff --git a/' + filename + ' b/' + filename))
      throw new Error('This item has changes outside the selected file.')
  }
  if (staged || working) return { staged, working, untracked: '' }
  const status = parseGitStatus(
    await git(
      root,
      ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=all', '--', filename],
      { overrides },
    ),
  )
  if (!status.some((item) => item.path === filename && item.status === '??'))
    return { staged, working, untracked: '' }
  try {
    return { staged, working, untracked: (await readVersion(root, filename)).text }
  } catch {
    return { staged, working, untracked: 'File unavailable for text preview.' }
  }
}

export function createCode({ win, app, dialog, store }) {
  let scope
  let writes = Promise.resolve()
  const directory = path.join(app.getPath('userData'), 'private', 'editor-checkpoints')
  function activeProject() {
    const { current, threads, projects } = store.state
    const thread = threads.find((item) => item.id === current)
    return projects.find((item) => item.id === thread?.projectId)
  }
  async function openFolder(root, source) {
    const canonical = await canonicalRoot(root)
    if (scope && rootEqual(scope.root, canonical) && scope.source === source) return scope
    scope = { root: canonical, source, id: randomUUID() }
    return scope
  }
  async function validate(selected) {
    if (selected !== scope) throw new Error('The open folder changed. Select the file again.')
    if (selected.source === 'project') {
      const project = activeProject()
      if (!project?.root || !rootEqual(selected.root, await canonicalRoot(project.root))) {
        scope = undefined
        throw new Error('The current project changed. Open its folder from the editor.')
      }
    }
    if (!rootEqual(selected.root, await canonicalRoot(selected.root)))
      throw new Error('The open folder moved. Reopen it.')
    return selected
  }
  async function overview() {
    const active = activeProject()?.root
    const projectRoot = active ? await canonicalRoot(active).catch(() => '') : ''
    if (scope?.source === 'project' && (!projectRoot || !rootEqual(scope.root, projectRoot)))
      scope = undefined
    return {
      folder: scope ? { ...scope, terminal: !!projectRoot && rootEqual(scope.root, projectRoot) } : null,
      projectAvailable: !!projectRoot,
    }
  }
  async function serialized(selected, run) {
    const operation = writes.then(async () => {
      await validate(selected)
      return run()
    })
    writes = operation.catch(() => {})
    return operation
  }
  function checkpointPath(root) {
    return path.join(directory, digest(root) + '.json')
  }
  async function checkpoints(root) {
    try {
      const file = checkpointPath(root)
      if ((await lstat(file)).size > maximumCheckpoints * (maximumFileBytes * 6 + 2048))
        throw new Error('Checkpoint data exceeds its limit.')
      const value = JSON.parse(await readFile(file, 'utf8'))
      if (!Array.isArray(value)) throw new Error('Checkpoint data is invalid.')
      return value
    } catch (error) {
      if (error.code === 'ENOENT') return []
      throw error
    }
  }
  async function storeCheckpoints(root, items) {
    await mkdir(directory, { recursive: true })
    const target = checkpointPath(root)
    const staging = target + '.' + randomUUID() + '.tmp'
    try {
      await writeFile(staging, JSON.stringify(items.slice(0, maximumCheckpoints)), {
        mode: 0o600,
        flag: 'wx',
      })
      await rename(staging, target)
    } finally {
      await unlink(staging).catch(() => {})
    }
  }
  async function checkpoint(root, filename, label, version) {
    const file = await readVersion(root, filename)
    if (version !== undefined && file.version !== version)
      throw new Error('The file changed on disk. Reopen it before creating a checkpoint.')
    const items = await checkpoints(root)
    const record = {
      id: randomUUID(),
      path: filename,
      version: file.version,
      text: file.text,
      label:
        String(label ?? '')
          .trim()
          .slice(0, 100) || 'Checkpoint',
      created: Date.now(),
    }
    await storeCheckpoints(root, [record, ...items])
    const { text, ...summary } = record
    return summary
  }
  async function itemFor(root, input) {
    projectParts(input.path)
    const record = (await checkpoints(root)).find(
      (entry) => entry.id === input.checkpoint && entry.path === input.path,
    )
    if (!record || typeof record.text !== 'string' || digest(record.text) !== record.version) {
      throw new Error('This checkpoint is no longer available.')
    }
    return record
  }

  async function handle(op, input = {}) {
    if (op === 'scope') return overview()
    if (op === 'open-project') {
      const project = activeProject()
      if (!project?.root) throw new Error('Choose a folder for the current project first.')
      await openFolder(project.root, 'project')
      return overview()
    }
    if (op === 'choose-folder') {
      const result = await dialog.showOpenDialog(win, {
        title: 'Open folder in AI Hub',
        properties: ['openDirectory'],
      })
      if (!result.canceled && result.filePaths.length === 1) await openFolder(result.filePaths[0], 'chosen')
      return overview()
    }
    if (!scope || scope.id !== input.scope) throw new Error('Open a folder in the editor first.')
    const selected = await validate(scope)
    const { root } = selected
    switch (op) {
      case 'list':
        return listFolder(root, input.path ?? '')
      case 'read':
        return publicFile(await readVersion(root, input.path))
      case 'save':
        return serialized(selected, () => saveFile(root, input.path, input.text, input.version))
      case 'git-status':
        return gitStatus(root)
      case 'git-diff':
        return gitDiff(root, input.path)
      case 'checkpoint:list': {
        projectParts(input.path)
        return (await checkpoints(root))
          .filter((entry) => entry.path === input.path)
          .map(({ text, ...summary }) => summary)
      }
      case 'checkpoint:create': {
        if (typeof input.version !== 'string') throw new Error('Open the file before creating a checkpoint.')
        return serialized(selected, () => checkpoint(root, input.path, input.label, input.version))
      }
      case 'checkpoint:preview': {
        const current = await readVersion(root, input.path)
        const saved = await itemFor(root, input)
        return { current: publicFile(current), saved: publicFile(saved) }
      }
      case 'checkpoint:restore': {
        const saved = await itemFor(root, input)
        const result = await dialog.showMessageBox(win, {
          type: 'question',
          title: 'Restore checkpoint',
          message: 'Replace the current file with this checkpoint?',
          detail: input.path + '\n' + saved.label,
          buttons: ['Cancel', 'Restore file'],
          defaultId: 0,
          cancelId: 0,
        })
        if (result.response !== 1) return { cancelled: true }
        return serialized(selected, async () => {
          const file = await readVersion(root, input.path)
          if (file.version !== input.version)
            throw new Error('The file changed since the preview. Review it again.')
          await checkpoint(root, input.path, 'Before restoring ' + saved.label, input.version)
          return saveFile(root, input.path, saved.text, input.version)
        })
      }
      default:
        throw new Error('Unknown code editor operation.')
    }
  }
  return { handle }
}
