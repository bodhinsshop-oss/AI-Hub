import React, { useState, useEffect } from 'react'
import {
  Plus,
  PenLine,
  Trash2,
  Upload,
  Play,
  Check,
  ArchiveRestore,
  ChevronRight,
  BookOpen,
} from 'lucide-react'
import { useHub, IconButton, Toggle, Row } from '../ui.jsx'

const tabs = {
  memory: 'Memory',
  knowledge: 'Knowledge',
  assistants: 'Assistants',
  styles: 'Styles',
  skills: 'Skills',
}
const single = { assistants: 'assistant', styles: 'style', skills: 'skill' }
function Memory({ act }) {
  const { t, project, data, invoke, jumpTo, closePanel, open } = useHub()
  const settings = data.settings
  const access = settings.recallProviders || []
  const [form, set] = useState({ text: '' })
  const [query, search] = useState('')
  const [results, show] = useState(null)
  const list = (data.memories || []).filter((m) => (m.projectId || null) === (t.projectId || null))
  return (
    <div className="wsStack">
      <div>
        <h2>{project ? project.name : 'Personal'} memory</h2>
        <p>Saved facts and past chats stay in their own project. Temporary chats skip all memory.</p>
      </div>
      <div className="wsCard">
        <Row
          title="Learn preferences"
          hint="Save direct statements like “I prefer short answers” locally after a reply. Check saved facts for mistakes."
        >
          <Toggle
            label="Learn preferences"
            checked={settings.learnFacts}
            onChange={(learnFacts) => act('settings', { learnFacts })}
          />
        </Row>
        <Row
          title="Recall related chats"
          hint="Use local semantic search across recent conversations. Archived chats stay out."
        >
          <Toggle
            label="Recall related chats"
            checked={settings.recallChats}
            onChange={(recallChats) => act('settings', { recallChats })}
          />
        </Row>
        <details>
          <summary>Who can use retrieved context?</summary>
          <p>
            Local models can use facts, chat excerpts and knowledge files. Allow other providers here to
            include those details in their requests. Your existing connection permissions still apply.
          </p>
          {data.providers
            .filter((p) => p.enabled && !['ollama', 'lmstudio'].includes(p.type))
            .map((p) => (
              <label key={p.id} className="wsCheck">
                <input
                  type="checkbox"
                  checked={access.includes(p.id)}
                  onChange={(e) =>
                    act('settings', {
                      recallProviders: e.target.checked
                        ? [...access, p.id]
                        : access.filter((x) => x !== p.id),
                    })
                  }
                />
                {p.name}
              </label>
            ))}
          <p>
            Manual preferences, selected skills and assistant instructions follow the current chat’s sharing
            settings.
          </p>
          <button className="wsLink" onClick={() => open('settings', 'General')}>
            Edit manual preferences
            <ChevronRight />
          </button>
        </details>
      </div>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          if (await act('remember', form)) {
            set({ text: '' })
            show(null)
          }
        }}
      >
        <label>
          {form.item ? 'Edit fact' : 'Remember a fact'}
          <textarea
            maxLength={800}
            value={form.text}
            onChange={(e) => set({ ...form, text: e.target.value })}
            placeholder="Use metric measurements in my project estimates."
          />
        </label>
        <div className="wsRow">
          {form.item && (
            <button type="button" className="btn" onClick={() => set({ text: '' })}>
              Cancel
            </button>
          )}
          <button className="btn primary" disabled={!form.text.trim()}>
            Save fact
          </button>
        </div>
      </form>
      <div className="wsLabel">Saved here · {list.length}</div>
      {!list.length && <div className="wsEmpty">No saved facts in this space.</div>}
      {list.map((m) => (
        <div key={m.id} className="wsCard">
          <div>{m.text}</div>
          <div className="wsRow">
            {m.threadId ? (
              <button
                className="wsLink"
                onClick={async () => {
                  if (await invoke('select', { id: m.threadId })) {
                    jumpTo(m.threadId, m.turnId)
                    closePanel()
                  }
                }}
              >
                View source
              </button>
            ) : (
              <small>Added manually</small>
            )}
            <div className="grow" />
            <IconButton label="Edit fact" onClick={() => set({ item: m.id, text: m.text })}>
              <PenLine />
            </IconButton>
            <button
              className="wsLink"
              onClick={async () => {
                if (await act('forget', { item: m.id })) {
                  if (form.item === m.id) set({ text: '' })
                  show(null)
                }
              }}
            >
              Forget
            </button>
          </div>
        </div>
      ))}
      <div className="wsCard">
        <h3>Check a prompt locally</h3>
        <p>See which references match before you send.</p>
        <input
          aria-label="Memory preview"
          placeholder="What did we decide?"
          value={query}
          onChange={(e) => {
            search(e.target.value)
            show(null)
          }}
        />
        <button
          className="btn"
          disabled={!query.trim()}
          onClick={async () => show(await act('preview', { query }))}
        >
          Preview references
        </button>
        {results?.length === 0 && <small>No matching references.</small>}
        {Array.isArray(results) &&
          results.map((x, i) => (
            <details key={i}>
              <summary>
                {x.kind} · {x.title}
              </summary>
              <p>{x.text}</p>
            </details>
          ))}
      </div>
    </div>
  )
}
function Knowledge({ act, assistantId }) {
  const { project, data, invoke, openPanel, t } = useHub()
  const [files, setFiles] = useState([])
  const [picked, pick] = useState([])
  const [busy, setBusy] = useState(false)
  async function refresh() {
    const result = await invoke('media:list')
    if (Array.isArray(result)) setFiles(result)
  }
  useEffect(() => {
    refresh()
  }, [])
  const list = (data.knowledge || []).filter((x) =>
    assistantId ? x.assistantId === assistantId : !x.assistantId && x.projectId === project?.id,
  )
  if (!assistantId && !project)
    return (
      <div className="wsStack">
        <h2>Project knowledge</h2>
        <p>
          Open a project to give its chats a private collection of reference files. You can also add files
          directly to an assistant.
        </p>
        <button className="btn primary" onClick={() => invoke('addProject')}>
          Open project folder
        </button>
      </div>
    )
  async function index() {
    setBusy(true)
    if (await act('addKnowledge', { assistantId, ids: picked })) pick([])
    setBusy(false)
  }
  return (
    <div className="wsStack">
      <div>
        <h3>{assistantId ? 'Assistant references' : project.name + ' references'}</h3>
        <p>
          Index local copies of extracted text. Only relevant passages go to eligible models. Remove copies
          here separately from the file library.
        </p>
      </div>
      {list.map((x) => (
        <div className="wsRow" key={x.id}>
          <BookOpen />
          <strong>{x.name}</strong>
          <small>{x.size.toLocaleString()} characters</small>
          <IconButton
            label={'Remove reference ' + x.name}
            onClick={() => act('removeKnowledge', { item: x.id })}
          >
            <Trash2 />
          </IconButton>
        </div>
      ))}
      <div className="wsCard">
        <div className="wsRow">
          <strong>From your library</strong>
          <button
            className="btn"
            onClick={async () => {
              setBusy(true)
              await invoke('media:import', { temporary: t.temporary })
              await refresh()
              setBusy(false)
            }}
            disabled={busy}
          >
            <Upload />
            Import files
          </button>
        </div>
        <div className="wsFileList">
          {files.map((f) => (
            <label className="wsCheck" key={f.id}>
              <input
                type="checkbox"
                checked={picked.includes(f.id)}
                onChange={(e) =>
                  pick(e.target.checked ? [...picked, f.id] : picked.filter((x) => x !== f.id))
                }
              />
              {f.name}
            </label>
          ))}
        </div>
        {!files.length && <small>No files yet. Import a document to get started.</small>}
        <button
          className="btn primary"
          disabled={busy || !picked.length || picked.length > 8}
          onClick={index}
        >
          {busy ? 'Reading…' : 'Index selected files'}
        </button>
      </div>
      <button className="wsLink" onClick={() => openPanel('personal', { tab: 'memory' })}>
        Manage which providers can use references
      </button>
    </div>
  )
}
function Records({ type, act }) {
  const { data, t, models, running, notify } = useHub()
  const [form, set] = useState(null)
  const [removing, remove] = useState(null)
  const [result, show] = useState(null)
  const [busy, setBusy] = useState(false)
  const list = data[type] || []
  const isSkill = type === 'skills',
    isRole = type === 'assistants'
  const field = (k) => ({ value: form[k] || '', onChange: (e) => set({ ...form, [k]: e.target.value }) })
  const active = (id) => (isSkill ? t.skillIds?.includes(id) : t[isRole ? 'assistantId' : 'styleId'] === id)
  const label = single[type]
  async function apply(id, newChat = false) {
    const selected = active(id) && !isSkill && !newChat
    if (await act('apply', { type, item: selected ? null : id, newChat }))
      notify(newChat ? 'New chat started.' : 'Chat preferences updated.')
  }
  return (
    <div className="wsStack">
      <div>
        <h2>{isRole ? 'Your assistants' : isSkill ? 'Reusable skills' : 'Writing styles'}</h2>
        <p>
          {isRole
            ? 'Give an assistant instructions, reference files and a preferred model.'
            : isSkill
              ? 'Review a Markdown or JSON workflow before adding it. Activate up to three skills in this chat. Commands run only when you choose Run.'
              : 'Save a voice for different kinds of writing and switch whenever you want.'}
        </p>
      </div>
      {!form && (
        <div className="wsRow">
          <button className="btn primary" onClick={() => set({})}>
            <Plus />
            New {label}
          </button>
          {isSkill && (
            <button
              className="btn"
              onClick={async () => {
                const v = await act('importSkill')
                if (v) set(v)
              }}
            >
              <Upload />
              Review file
            </button>
          )}
        </div>
      )}
      {form && (
        <form
          className="wsCard"
          onSubmit={async (e) => {
            e.preventDefault()
            if (await act('save', { type, item: form.id, value: form })) set(null)
          }}
        >
          <label>
            Name
            <input autoFocus maxLength={72} required {...field('name')} />
          </label>
          <label>
            Instructions
            <textarea
              rows={6}
              required
              maxLength={8000}
              placeholder={
                isRole
                  ? 'Review my work for gaps. Ask about assumptions before changing them.'
                  : isSkill
                    ? 'Start by reading the requirements. Return a checklist with evidence.'
                    : 'Write in concise, everyday language. Preserve exact numbers.'
              }
              {...field('instructions')}
            />
          </label>
          {isSkill && (
            <label>
              Optional project command
              <textarea rows={2} maxLength={5000} placeholder="npm test" {...field('command')} />
            </label>
          )}
          {isRole && (
            <>
              <label>
                Preferred model
                <select {...field('model')}>
                  <option value="">Auto</option>
                  {form.model && !models.some((m) => m.key === form.model) && (
                    <option value={form.model}>Offline · {form.model}</option>
                  )}
                  {models.map((m) => (
                    <option key={m.key} value={m.key}>
                      {m.name} · {m.providerName}
                    </option>
                  ))}
                </select>
              </label>
              <label className="wsCheck">
                <input
                  type="checkbox"
                  checked={!!form.tools}
                  onChange={(e) => set({ ...form, tools: e.target.checked })}
                />
                Start with computer tools enabled
              </label>
            </>
          )}
          <div className="wsRow">
            <button type="button" className="btn" onClick={() => set(null)}>
              Cancel
            </button>
            <button className="btn primary" disabled={!form.name?.trim() || !form.instructions?.trim()}>
              Save {label}
            </button>
          </div>
        </form>
      )}
      {!list.length && !form && (
        <div className="wsEmpty">Create your first {label} to use it in any chat.</div>
      )}
      {list.map((item) => (
        <div key={item.id} className="wsCard">
          <div className="wsRow">
            <strong>{item.name}</strong>
            {active(item.id) && <small>Active here</small>}
            <IconButton label={'Edit ' + item.name} onClick={() => set({ ...item })}>
              <PenLine />
            </IconButton>
            <IconButton label={'Delete ' + item.name} onClick={() => remove(item.id)}>
              <Trash2 />
            </IconButton>
          </div>
          {removing === item.id && (
            <div className="wsInfo">
              <p>
                Remove {item.name} from every chat{isRole ? ' and delete its indexed references' : ''}?
              </p>
              <div className="wsRow">
                <button className="btn" onClick={() => remove(null)}>
                  Keep
                </button>
                <button
                  className="btn danger"
                  onClick={async () => {
                    if (await act('remove', { type, item: item.id })) {
                      remove(null)
                      set(null)
                    }
                  }}
                >
                  Remove
                </button>
              </div>
            </div>
          )}
          <details>
            <summary>Instructions</summary>
            <pre>{item.instructions}</pre>
          </details>
          {isRole && (
            <details>
              <summary>Reference files</summary>
              <Knowledge act={act} assistantId={item.id} />
            </details>
          )}
          <div className="wsRow">
            <button className="btn" disabled={running} onClick={() => apply(item.id)}>
              {active(item.id) ? 'Turn off' : 'Use in this chat'}
            </button>
            {isRole && (
              <button className="btn primary" disabled={running} onClick={() => apply(item.id, true)}>
                Start new chat
              </button>
            )}
          </div>
          {isSkill && item.command && (
            <>
              <pre>{item.command}</pre>
              <button
                className="btn"
                disabled={busy}
                onClick={async () => {
                  setBusy(true)
                  const text = await act('run', { type, item: item.id })
                  setBusy(false)
                  if (text) show({ id: item.id, text })
                }}
              >
                <Play />
                Review and run
              </button>
              {result?.id === item.id && <pre>{result.text}</pre>}
            </>
          )}
        </div>
      ))}
    </div>
  )
}
export default function Personal({ initial }) {
  const { invoke, t } = useHub()
  const [tab, set] = useState(initial?.tab || 'memory')
  const act = (op, d = {}) => invoke('personal:' + op, { ...d, id: t.id })
  return (
    <>
      <div className="wsTabs">
        {Object.keys(tabs).map((k) => (
          <button aria-pressed={k === tab} key={k} onClick={() => set(k)}>
            {tabs[k]}
          </button>
        ))}
      </div>
      <div key={tab + t.id} className="wsBody">
        {t.temporary ? (
          <div className="wsEmpty">
            Personalization stays off in a temporary chat. Open a regular chat to manage it.
          </div>
        ) : tab === 'memory' ? (
          <Memory act={act} />
        ) : tab === 'knowledge' ? (
          <Knowledge act={act} />
        ) : (
          <Records type={tab} act={act} />
        )}
      </div>
    </>
  )
}
