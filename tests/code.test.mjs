import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createCode, parseGitStatus, projectParts } from '../desktop/workspace/code.mjs'

const command = (root, ...args) => execFileSync('git', args, { cwd: root, windowsHide: true, stdio: 'pipe' })

async function setup(t) {
  const location = await mkdtemp(join(tmpdir(), 'ai-hub-code-unit-'))
  t.after(() => rm(location, { recursive: true, force: true }))
  const root = join(location, 'repo')
  const profile = join(location, 'profile')
  const external = join(location, 'external')
  await mkdir(root)
  await mkdir(profile)
  await mkdir(external)
  const store = {
    state: {
      current: 'thread',
      threads: [{ id: 'thread', projectId: 'test' }],
      projects: [{ id: 'test', root }],
    },
  }
  let response = 1
  const editor = createCode({
    store,
    win: {},
    app: { getPath: () => profile },
    dialog: {
      showMessageBox: async () => ({ response }),
      showOpenDialog: async () => ({ filePaths: [root] }),
    },
  })
  const opened = await editor.handle('open-project')
  return {
    root,
    external,
    store,
    chooseResponse: (value) => {
      response = value
    },
    run: (op, data = {}) => editor.handle(op, { scope: opened.folder.id, ...data }),
  }
}

test('relative paths exclude traversal, credentials, generated files and Git internals', () => {
  assert.deepEqual(projectParts('lib/utils.js'), ['lib', 'utils.js'])
  for (const input of [
    '../x',
    'folder/../../x',
    'C:/x',
    'folder\\..\\x',
    'a/.git/config',
    '.env.production',
    '.npmrc',
    'token.key',
    'NUL.txt',
    'test/node_modules/x',
  ]) {
    assert.throws(() => projectParts(input), input)
  }
  assert.deepEqual(parseGitStatus('R  new.js\0old.js\0?? nested/start.js\0?? .env\0'), [
    { path: 'new.js', status: 'R ', from: 'old.js' },
    { path: 'nested/start.js', status: '??', from: null },
  ])
})

test('editor rejects out-of-scope, linked, binary and stale files and requires an approved scope', async (t) => {
  const { root, external, store, run } = await setup(t)
  await writeFile(join(root, 'main.js'), 'let ourFixture = true;\r\n')
  await writeFile(join(root, '.env'), 'fixture value')
  await writeFile(join(root, 'binary'), Buffer.from([0, 255, 0]))
  await writeFile(join(external, 'outside.txt'), 'outside')
  await symlink(external, join(root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir')
  await link(join(external, 'outside.txt'), join(root, 'hardlinked.txt'))
  const entries = (await run('list')).items.map((item) => item.name)
  assert.ok(!entries.includes('.env') && !entries.includes('linked'))
  await assert.rejects(run('read', { path: 'linked/outside.txt' }), /Linked/)
  await assert.rejects(run('read', { path: 'hardlinked.txt' }), /unlinked/)
  await assert.rejects(run('read', { path: '../external/outside.txt' }), /scope/)
  await assert.rejects(run('read', { path: '.env' }), /scope/)
  await assert.rejects(run('read', { path: 'binary' }), /UTF-8/)
  const before = await run('read', { path: 'main.js' })
  assert.equal(before.text, 'let ourFixture = true;\r\n')
  await writeFile(join(root, 'main.js'), 'external edit\n')
  await assert.rejects(
    run('save', { path: 'main.js', version: before.version, text: 'old draft' }),
    /changed on disk/,
  )
  assert.equal(await readFile(join(root, 'main.js'), 'utf8'), 'external edit\n')
  store.state.current = 'different'
  await assert.rejects(run('read', { path: 'main.js' }), /current project changed/)
})

test('save versions, checkpoint approval, restoration and Git diffs use the selected file', async (t) => {
  const { root, run, chooseResponse } = await setup(t)
  command(root, 'init', '-q')
  await writeFile(join(root, 'main.js'), 'const x = 1;\n')
  command(root, 'add', 'main.js')
  command(
    root,
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.invalid',
    'commit',
    '-qm',
    'fixture',
  )
  const original = await run('read', { path: 'main.js' })
  const checkpoint = await run('checkpoint:create', {
    path: 'main.js',
    label: 'Before edit',
    version: original.version,
  })
  const current = await run('save', { path: 'main.js', text: 'const x = 2;\n', version: original.version })
  await assert.rejects(
    run('checkpoint:create', { path: 'main.js', version: original.version }),
    /changed on disk/,
  )
  const changes = await run('git-status')
  assert.ok(changes.some((item) => item.path === 'main.js' && item.status === ' M'))
  const patch = await run('git-diff', { path: 'main.js' })
  assert.match(patch.working, /-const x = 1;\n\+const x = 2;/)
  const preview = await run('checkpoint:preview', { path: 'main.js', checkpoint: checkpoint.id })
  assert.equal(preview.current.version, current.version)
  assert.equal(preview.saved.text, original.text)
  const restore = { path: 'main.js', checkpoint: checkpoint.id, version: preview.current.version }
  chooseResponse(0)
  assert.deepEqual(await run('checkpoint:restore', restore), { cancelled: true })
  assert.equal(await readFile(join(root, 'main.js'), 'utf8'), 'const x = 2;\n')
  chooseResponse(1)
  await assert.rejects(
    run('checkpoint:restore', { ...restore, version: original.version }),
    /since the preview/,
  )
  await run('checkpoint:restore', restore)
  assert.equal(await readFile(join(root, 'main.js'), 'utf8'), original.text)
  assert.equal((await run('checkpoint:list', { path: 'main.js' }))[0].label, 'Before restoring Before edit')
  assert.deepEqual(await run('git-status'), [])
})
