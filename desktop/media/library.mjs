import path from 'node:path'
import { rename, writeFile, readFile, mkdir, readdir, rm, copyFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { extractFile } from './extract.mjs'

const valid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

export function createLibrary(root) {
  const location = (id) => {
    if (!valid.test(String(id))) throw new Error('Invalid media item.')
    return path.join(root, id)
  }
  async function read(id) {
    return JSON.parse(await readFile(path.join(location(id), 'record.json'), 'utf8'))
  }
  async function list() {
    await mkdir(root, { recursive: true })
    const names = await readdir(root)
    const records = await Promise.all(
      names
        .filter((name) => valid.test(name))
        .map(async (id) => {
          try {
            return JSON.parse(await readFile(path.join(location(id), 'summary.json'), 'utf8'))
          } catch (error) {
            if (error.code !== 'ENOENT') throw error
            return null
          }
        }),
    )
    return records.filter(Boolean).sort((a, b) => b.createdAt - a.createdAt)
  }
  async function add({ name, bytes, result, purpose, parent }, config) {
    const id = randomUUID()
    const createdAt = Date.now()
    const versionOf = parent?.versionOf || parent?.id || id
    const record = {
      id,
      name,
      bytes: bytes.length,
      createdAt,
      purpose,
      versionOf,
      ...(parent ? { parentId: parent.id } : {}),
      ...(result ?? (await extractFile(name, bytes, config))),
    }
    await mkdir(root, { recursive: true })
    const scratch = path.join(root, '.incoming-' + id)
    await mkdir(scratch)
    try {
      await writeFile(path.join(scratch, 'original'), bytes, { mode: 0o600 })
      await writeFile(path.join(scratch, 'record.json'), JSON.stringify(record), { mode: 0o600 })
      const { text, images, ...summary } = record
      await writeFile(
        path.join(scratch, 'summary.json'),
        JSON.stringify({
          ...summary,
          hasText: Boolean(text),
          imageCount: images.length,
        }),
        { mode: 0o600 },
      )
      await rename(scratch, location(id))
      return record
    } finally {
      await rm(scratch, { recursive: true, force: true })
    }
  }
  async function remove(id) {
    const dir = location(id)
    await rm(dir, { recursive: true, force: true })
  }
  return {
    list,
    read,
    add,
    remove,
    original: (id) => readFile(path.join(location(id), 'original')),
    exportFile: (id, destination) => copyFile(path.join(location(id), 'original'), destination),
  }
}
