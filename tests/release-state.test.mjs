import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createStore, freshState } from '../desktop/store.mjs'

async function profile(t) {
  const root = await mkdtemp(join(tmpdir(), 'aihub-recovery-'))
  t.after(() => rm(root, { force: true, recursive: true }))
  return [root, join(root, 'workspace.json')]
}

for (const [kind, contents] of [
  ['truncated', '{"version":1,"threads":['],
  ['newer', JSON.stringify({ ...freshState(), version: 2, fieldFromFutureApp: 'keep this' })],
]) {
  test('opening a ' + kind + ' profile preserves the original and a recoverable copy', async (t) => {
    const [dir, path] = await profile(t)
    await writeFile(path, contents)
    assert.throws(() => createStore(dir), /Could not read the saved workspace/)
    const copies = (await readdir(dir)).filter((name) => name.startsWith('workspace.json.unreadable-'))
    assert.equal(copies.length, 1)
    assert.equal(await readFile(path, 'utf8'), contents)
    assert.equal(await readFile(join(dir, copies[0]), 'utf8'), contents)
  })
}
test('a partial next write never shadows a valid saved workspace', async (t) => {
  const [dir, path] = await profile(t)
  const store = createStore(dir)
  Object.assign(store.state.settings, { preflight: false, name: '', tokenCap: 0, paidCap: 0 })
  store.state.threads[0].title = 'Saved before interruption'
  store.state.extensionData = { preserved: true }
  store.save()
  await writeFile(path + '.next', '{"threads":[')
  const reopened = createStore(dir)
  assert.equal(reopened.state.threads[0].title, 'Saved before interruption')
  assert.equal(reopened.state.settings.preflight, false)
  assert.equal(reopened.state.settings.paidCap, 0)
  assert.equal(reopened.state.settings.tokenCap, 0)
  assert.equal(reopened.state.settings.name, '')
  reopened.save()
  assert.equal((await readdir(dir)).includes('workspace.json.next'), false)
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')).extensionData, { preserved: true })
})
