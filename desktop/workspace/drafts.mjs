import { uid } from '../policy.mjs'
import { recognize } from '../media/extract.mjs'

// Drafts live only in the main process. IPC state snapshots contain metadata.
// Each inspection edits its own copy, never an original library record.
export function createDraftFiles() {
  const drafts = new Map()
  const summary = (id, file) => ({
    id,
    name: file.name,
    size: file.text?.length || 0,
    warnings: file.warnings || [],
    images: file.images?.length || 0,
    textOnly: !!file.textOnly,
  })
  function stage(files, { temporary = false } = {}) {
    return files.map((file) => {
      const id = uid()
      const item = { ...file, temporary: !!(temporary || file.temporary) }
      drafts.set(id, item)
      return summary(id, item)
    })
  }
  function find(id, thread) {
    const item = drafts.get(id)
    if (!item) throw new Error('A file is no longer available. Attach it again.')
    if (item.temporary && !thread.temporary) throw new Error('Temporary attachments stay in temporary chats.')
    return item
  }
  function sent(thread, d) {
    const turn = thread.turns.find((turn) => turn.id === d.turn)
    const file = Number.isInteger(d.index) && turn?.files?.[d.index]
    if (!file) throw new Error('That attachment is no longer available.')
    return file
  }
  function inspect(thread, d) {
    const f = d.turn ? sent(thread, d) : find(d.file, thread)
    return {
      name: f.name,
      text: f.text || '',
      images: f.images || [],
      warnings: f.warnings || [],
      textOnly: !!f.textOnly,
    }
  }
  async function ocr(thread, d) {
    const f = find(d.file, thread)
    if (!f.images?.[0]) throw new Error('No image was found.')
    const image = f.images[d.index || 0]
    if (!image) throw new Error('That frame was not found.')
    const result = await recognize(Buffer.from(image.data, 'base64'))
    if (!result) throw new Error('No English text was found in this image.')
    return result.slice(0, 400000)
  }
  function update(thread, d) {
    const f = find(d.file, thread)
    if (typeof d.text !== 'string' || d.text.length > 400000)
      throw new Error('Keep attachment text under 400,000 characters.')
    if ((d.textOnly || !f.images?.length) && !d.text.trim())
      throw new Error('Keep readable text or an image in this attachment.')
    const updated = { ...f, text: d.text, textOnly: !!d.textOnly }
    drafts.set(d.file, updated)
    return summary(d.file, updated)
  }
  function read(thread, ids) {
    return ids.map((id) => {
      const f = find(id, thread)
      if (!f.text?.trim() && (f.textOnly || !f.images?.length))
        throw new Error(
          f.name +
            ' has no readable content. ' +
            (f.warnings?.[0] || 'Remove it or export it to a supported format.'),
        )
      const { textOnly, ...file } = f
      if (textOnly) file.images = []
      return file
    })
  }
  function reuse(thread, d) {
    return stage([sent(thread, d)], { temporary: !!thread.temporary })
  }
  return {
    stage,
    read,
    inspect,
    update,
    reuse,
    ocr,
    delete: (id) => drafts.delete(id),
    clear: () => drafts.clear(),
  }
}
