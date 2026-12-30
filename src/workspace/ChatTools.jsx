import React, { useEffect, useRef, useState } from 'react'
import {
  Archive,
  ChevronLeft,
  ChevronRight,
  CornerDownRight,
  FileDown,
  GitBranch,
  Highlighter,
  MessageCircle,
  PenLine,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import { Modal, useHub, IconButton } from '../ui.jsx'
import { searchChats } from '../../desktop/workspace/chats.mjs'

function Highlight({ text, query }) {
  const start = text.toLocaleLowerCase().indexOf(query.toLocaleLowerCase())
  if (!query || start < 0) return text
  return (
    <>
      {text.slice(0, start)}
      <mark>{text.slice(start, start + query.length)}</mark>
      {text.slice(start + query.length)}
    </>
  )
}

export function SearchDialog() {
  const { data, invoke, close, modal, jumpTo } = useHub()
  const [options, set] = useState({ query: '', scope: modal.arg === 'archive' ? 'archive' : 'active' })
  const [expanded, expand] = useState(false)
  const field = (k) => ({
    value: options[k] || '',
    onChange: (e) => set({ ...options, [k]: e.target.value }),
  })
  const models = new Map()
  for (const chat of data.threads)
    if (!chat.temporary)
      for (const t of chat.turns) for (const r of t.replies) if (r.key) models.set(r.key, r.model)
  const results = searchChats(data.threads, options)
  const choose = async (item) => {
    if (!item) return
    const { thread, turn } = item
    if (!(await invoke('select', { id: thread.id }))) return
    if (turn) jumpTo(thread.id, turn)
    close()
  }
  return (
    <Modal title="Search chats" onClose={close} className="searchDialog wsSearch">
      <div className="searchInput">
        <Search />
        <input
          data-focus
          placeholder="Search titles and messages"
          {...field('query')}
          onKeyDown={(e) => e.key === 'Enter' && choose(results[0])}
        />
        <IconButton label="Search filters" aria-expanded={expanded} onClick={() => expand(!expanded)}>
          <SlidersHorizontal />
        </IconButton>
      </div>
      <div className="wsFilters">
        <select aria-label="Chat status" {...field('scope')}>
          <option value="active">Active chats</option>
          <option value="archive">Archived</option>
          <option value="all">All chats</option>
        </select>
        <select aria-label="Project filter" {...field('project')}>
          <option value="">All projects</option>
          <option value="none">Outside projects</option>
          {data.projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        {expanded && (
          <>
            <select aria-label="Model filter" {...field('model')}>
              <option value="">Any model</option>
              {Array.from(models, ([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </select>
            <input
              placeholder="Attachment name or .ext"
              aria-label="Attachment filter"
              {...field('attachment')}
            />
            <label>
              From <input type="date" {...field('since')} />
            </label>
            <label>
              Through <input type="date" {...field('until')} />
            </label>
            <button className="btn" onClick={() => set({ query: '', scope: 'active' })}>
              Clear filters
            </button>
          </>
        )}
      </div>
      <div className="results">
        {results.map((item) => {
          const c = item.thread
          return (
            <button key={c.id} onClick={() => choose(item)}>
              {c.archived ? <Archive /> : <MessageCircle />}
              <span>
                <strong>
                  <Highlight text={c.title} query={options.query.trim()} />
                </strong>
                {item.snippet && (
                  <span>
                    <Highlight text={item.snippet} query={options.query.trim()} />
                  </span>
                )}
              </span>
              <small>{new Date(c.updated).toLocaleDateString()}</small>
            </button>
          )
        })}
        {!results.length && <p>No matching chats. Try changing your filters.</p>}
      </div>
    </Modal>
  )
}
export function ExportDialog() {
  const { data, modal, close, invoke, notify } = useHub()
  const t = data.threads.find((c) => c.id === modal.arg)
  const [format, set] = useState('md')
  const [busy, setBusy] = useState(false)
  async function save() {
    setBusy(true)
    const saved = await invoke('exportChat', { id: t.id, format })
    setBusy(false)
    if (saved?.saved) {
      close()
      notify('Conversation saved.')
    }
  }
  return (
    <Modal
      title="Export conversation"
      onClose={close}
      footer={
        <>
          <button className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || !t} onClick={save}>
            <FileDown />
            Save a copy
          </button>
        </>
      }
    >
      <div className="dialogBody">
        <b>{t?.title}</b>
        <p>
          Includes your messages and the selected replies. Excludes hidden instructions, tool logs and
          original files. Check the copy before sharing it.
        </p>
        <select aria-label="Export format" value={format} onChange={(e) => set(e.target.value)}>
          <option value="md">Markdown</option>
          <option value="pdf">PDF</option>
          <option value="html">Standalone HTML</option>
          <option value="json">JSON</option>
        </select>
        {t?.temporary && <p>Saving creates a permanent copy of this temporary chat.</p>}
      </div>
    </Modal>
  )
}

export function TurnTools({ group }) {
  const { invoke, running, t } = useHub()
  const turn = group.current
  const [edit, set] = useState(null)
  const [busy, setBusy] = useState(false)
  const branch = async (text) => {
    if (busy) return
    setBusy(true)
    await invoke('branch', { id: t.id, turn: turn.id, text })
    setBusy(false)
  }
  const idx = group.items.indexOf(turn)
  const move = (dir) => invoke('version', { id: t.id, turn: group.items[idx + dir].id })
  return (
    <div className="wsTurnTools">
      {group.items.length > 1 && (
        <>
          <IconButton label="Previous response" disabled={running || idx === 0} onClick={() => move(-1)}>
            <ChevronLeft />
          </IconButton>
          <span aria-live="polite">
            {idx + 1} / {group.items.length}
          </span>
          <IconButton
            label="Next response"
            disabled={running || idx === group.items.length - 1}
            onClick={() => move(1)}
          >
            <ChevronRight />
          </IconButton>
        </>
      )}
      <IconButton label="Edit message" disabled={running || busy} onClick={() => set(turn.text)}>
        <PenLine />
      </IconButton>
      <IconButton label="Branch from here" disabled={running || busy} onClick={() => branch()}>
        <GitBranch />
      </IconButton>
      {edit !== null && (
        <div className="wsEdit">
          <textarea
            autoFocus
            aria-label="Edit prompt"
            rows={5}
            value={edit}
            onChange={(e) => set(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                set(null)
              }
            }}
          />
          <small>This starts a new branch with the original attachments. Tools start off.</small>
          <div>
            <button className="btn" onClick={() => set(null)}>
              Cancel
            </button>{' '}
            <button
              className="btn primary"
              disabled={!edit.trim() || busy || running}
              onClick={() => branch(edit)}
            >
              Send edited message
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export function SelectionReply() {
  const { insertDraft, t, openPanel } = useHub()
  const [selection, set] = useState(null)
  const ref = useRef(null)
  useEffect(() => {
    function update() {
      const s = window.getSelection()
      const anchor = s?.anchorNode?.parentElement?.closest('.turn')
      if (!anchor || !anchor.contains(s.focusNode) || s.isCollapsed || !s.toString().trim()) return set(null)
      const r = s.getRangeAt(0).getBoundingClientRect()
      set({
        text: s.toString(),
        x: Math.max(10, Math.min(innerWidth - 240, r.left)),
        y: Math.max(58, r.top - 45),
      })
    }
    const clear = () => set(null)
    document.addEventListener('selectionchange', update)
    document.addEventListener('scroll', clear, true)
    return () => {
      document.removeEventListener('selectionchange', update)
      document.removeEventListener('scroll', clear, true)
    }
  }, [t.id])
  if (!selection) return null
  return (
    <div
      ref={ref}
      className="wsQuote"
      style={{ left: selection.x, top: selection.y }}
      onMouseDown={(e) => e.preventDefault()}
    >
      <button
        onClick={() => {
          insertDraft(
            selection.text
              .split(/\r?\n/)
              .map((l) => '> ' + l)
              .join('\n') + '\n\n',
          )
          set(null)
        }}
      >
        <CornerDownRight />
        Reply
      </button>
      <button
        onClick={() => {
          openPanel('studio', { text: selection.text, language: 'markdown', title: 'Selection' })
          set(null)
        }}
      >
        <Highlighter />
        Canvas
      </button>
      <IconButton label="Dismiss selection" onClick={() => set(null)}>
        <X />
      </IconButton>
    </div>
  )
}

export function ThreadNotice() {
  const { t, data, invoke, open, jumpTo } = useHub()
  const parent = data.threads.find((c) => c.id === t.origin?.thread)
  const children = data.threads.filter((c) => c.origin?.thread === t.id)
  const assistant = data.assistants?.find((c) => c.id === t.assistantId)
  const style = data.styles?.find((c) => c.id === t.styleId)
  const skills = data.skills?.filter((c) => t.skillIds?.includes(c.id)) || []
  const { openPanel } = useHub()
  if (!parent && !children.length && !t.temporary && !t.archived && !assistant && !style && !skills.length)
    return null
  return (
    <div className="wsNotice">
      {t.temporary && (
        <>
          <span>Temporary · No saved history or memory. Providers may retain data.</span>
          <button onClick={() => open('delete', t.id)}>End chat</button>
        </>
      )}
      {t.archived && (
        <button onClick={() => invoke('thread', { id: t.id, archived: false })}>
          <Archive />
          Restore archived chat
        </button>
      )}
      {parent && (
        <button
          title={parent.title}
          onClick={async () => {
            await invoke('select', { id: parent.id })
            jumpTo(parent.id, t.origin.turn)
          }}
        >
          <GitBranch />
          Original chat
        </button>
      )}
      {children.length > 0 && (
        <select
          value=""
          aria-label="Open a branch"
          onChange={(e) => invoke('select', { id: e.target.value })}
        >
          <option value="" disabled>
            {children.length} {children.length > 1 ? 'branches' : 'branch'}
          </option>
          {children.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </select>
      )}
      {assistant && (
        <button onClick={() => openPanel('personal', { tab: 'assistants' })}>{assistant.name}</button>
      )}
      {style && <button onClick={() => openPanel('personal', { tab: 'styles' })}>{style.name}</button>}
      {skills.map((s) => (
        <button key={s.id} onClick={() => openPanel('personal', { tab: 'skills' })}>
          {s.name}
        </button>
      ))}
    </div>
  )
}
