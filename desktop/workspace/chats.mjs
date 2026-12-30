import { makeThread, uid } from '../policy.mjs'

// Failed attempts, side questions and receipts remain inspectable. Only adjacent,
// action-free retries of the same prompt can replace one another in context.
export function versionGroups(thread, end = thread.turns.length) {
  const groups = []
  for (let i = 0; i < end; i++) {
    const turn = thread.turns[i]
    const last = groups.at(-1)
    if (
      turn.retryOf &&
      turn.kind === 'main' &&
      !turn.actions?.length &&
      last?.id === turn.retryOf &&
      last.items[0].kind === 'main' &&
      !last.items[0].actions?.length &&
      last.items[0].text === turn.text
    ) {
      last.items.push(turn)
      last.current = turn
    } else groups.push({ id: turn.id, items: [turn], current: turn })
  }
  for (const group of groups) {
    const selected = thread.versions?.[group.id]
    if (selected) group.current = group.items.find((t) => t.id === selected) || group.current
  }
  return groups
}

export function chosenTurns(thread, end) {
  return versionGroups(thread, end).map(({ items, current }) =>
    current.status === 'done' ? current : items.findLast((t) => t.status === 'done') || current,
  )
}

export function selectVersion(thread, id) {
  const group = versionGroups(thread).find((g) => g.items.some((x) => x.id === id))
  if (!group || group.items.length < 2) throw new Error('This response has no other versions.')
  thread.versions ??= {}
  thread.versions[group.id] = id
}

export function branchThread(source, turnId, edit = false) {
  const index = source.turns.findIndex((t) => t.id === turnId)
  if (index < 0) throw new Error('The source message is no longer available.')
  const turn = source.turns[index]
  const split = edit ? source.turns.findIndex((t) => t.id === (turn.retryOf || turn.id)) : index + 1
  if (
    split < 0 ||
    source.turns.slice(0, split).some((t) => ['running', 'paused', 'clarify'].includes(t.status))
  )
    throw new Error('Finish or stop the original request before branching.')
  const copy = makeThread(source.projectId)
  for (const k of ['mode', 'selected', 'localOnly', 'temporary', 'assistantId', 'styleId', 'skillIds'])
    if (k in source) copy[k] = structuredClone(source[k])
  copy.origin = { thread: source.id, turn: turnId }
  copy.title = ((edit ? 'Edit · ' : 'Branch · ') + source.title.replace(/^(?:Branch|Edit) · /, '')).slice(
    0,
    100,
  )
  const ids = new Map()
  copy.turns = structuredClone(source.turns.slice(0, split))
  for (const item of copy.turns) {
    ids.set(item.id, uid())
    item.id = ids.get(item.id)
    if (item.parent) item.parent = ids.get(item.parent)
    if (item.retryOf) item.retryOf = ids.get(item.retryOf)
    for (const reply of item.replies) reply.id = uid()
    for (const action of item.actions) action.id = uid()
  }
  copy.versions = Object.fromEntries(
    Object.entries(source.versions || {})
      .filter(([a, b]) => ids.has(a) && ids.has(b))
      .map(([a, b]) => [ids.get(a), ids.get(b)]),
  )
  if (!edit && turn.retryOf && ids.has(turn.retryOf)) copy.versions[ids.get(turn.retryOf)] = ids.get(turn.id)
  return copy
}

export function searchChats(
  threads,
  { query = '', model = '', project = '', attachment = '', since = '', until = '', scope = 'active' } = {},
) {
  const needle = query.trim().toLocaleLowerCase()
  const start = since ? new Date(since + 'T00:00:00').getTime() : -Infinity
  const end = until ? new Date(until + 'T23:59:59.999').getTime() : Infinity
  const results = []
  for (const thread of threads) {
    if (thread.temporary || (scope !== 'all' && !!thread.archived !== (scope === 'archive'))) continue
    if (project && (thread.projectId || 'none') !== project) continue
    if (!thread.turns.length && thread.title === 'New chat' && !thread.starred && !thread.archived) continue
    const title = thread.title.toLocaleLowerCase().includes(needle)
    const entries = thread.turns.length ? thread.turns : [{ created: thread.updated }]
    for (let i = entries.length - 1; i >= 0; --i) {
      const t = entries[i]
      if ((t.created ?? thread.updated) < start || (t.created ?? thread.updated) > end) continue
      if (model && !t.replies?.some((r) => r.key === model)) continue
      const files = (t.files || []).map((f) => f.name)
      if (attachment && !files.some((f) => f.toLowerCase().includes(attachment.toLowerCase()))) continue
      const parts = [t.text, ...(t.changes || []), ...files, ...(t.replies || []).map((r) => r.text)].filter(
        Boolean,
      )
      const hit = parts.find((s) => s.toLocaleLowerCase().includes(needle))
      if (!hit && !title) continue
      const at = Math.max(0, (hit || '').toLocaleLowerCase().indexOf(needle) - 45)
      results.push({ thread, turn: t.id, snippet: (at ? '…' : '') + (hit || '').slice(at, at + 170) })
      break
    }
  }
  return results.sort((a, b) => b.thread.updated - a.thread.updated)
}

export function chatTranscript(thread) {
  // Explicit allowlist keeps hidden instructions, provider details, file bytes,
  // approval history and background tool results out of shared copies.
  return {
    title: thread.title,
    messages: chosenTurns(thread).flatMap((t) => [
      { role: 'user', text: [t.text, ...(t.changes || [])].join('\n\n') },
      ...t.replies
        .filter((r) => r.text && ['answer', 'comparison', 'synthesis', 'helper'].includes(r.purpose))
        .map((r) => ({ role: 'assistant', model: r.model, text: r.text })),
      ...(t.receipt ? [{ role: 'assistant', text: t.receipt }] : []),
    ]),
  }
}
const escapeHtml = (s) =>
  String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c])
export function renderTranscript(thread, format) {
  const { title, messages } = chatTranscript(thread)
  if (format === 'json') return JSON.stringify({ title, messages }, null, 2)
  const label = (m) => (m.role === 'user' ? 'You' : m.model || 'AI Hub')
  if (format === 'md')
    return '# ' + title + '\n\n' + messages.map((m) => '## ' + label(m) + '\n\n' + m.text).join('\n\n')
  if (format !== 'html') throw new Error('Unsupported transcript format.')
  return (
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><title>' +
    escapeHtml(title) +
    '</title><style>body{font:16px/1.65 system-ui;color:#212236;margin:6vw auto;max-width:760px;padding:0 5%;overflow-wrap:anywhere}h2{font-size:15px;color:#5038bb}section{border-top:1px solid #dedfe6;white-space:pre-wrap;margin:24px 0}small{color:#646473}</style><small>AI Hub · Conversation</small><h1>' +
    escapeHtml(title) +
    '</h1>' +
    messages
      .map((m) => '<section><h2>' + escapeHtml(label(m)) + '</h2>' + escapeHtml(m.text) + '</section>')
      .join('') +
    '</html>'
  )
}
