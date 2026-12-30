import React, { useEffect, useState, useRef } from 'react'
import {
  Plus,
  ArrowUpRight,
  Plug,
  Search,
  Wrench,
  Trash2,
  Paperclip,
  ShieldCheck,
  RefreshCw,
  X,
} from 'lucide-react'
import { useHub, IconButton } from '../ui.jsx'

const names = {
  drive: 'Google Drive',
  gmail: 'Gmail',
  calendar: 'Google Calendar',
  github: 'GitHub',
  notion: 'Notion',
  http: 'MCP · HTTP',
  stdio: 'MCP · Local',
}
const hints = {
  drive: 'Find Docs, Sheets, Slides or plain text by filename.',
  gmail: 'Search messages using Gmail search terms.',
  calendar: 'Search upcoming events on your primary calendar.',
  github: 'Find issues and pull requests, e.g. repo:owner/name is:open.',
  notion: 'Find pages shared with this Notion integration by title.',
}
const isMcp = (k) => k === 'stdio' || k === 'http'
const isGoogle = (k) => ['gmail', 'drive', 'calendar'].includes(k)
const blank = { kind: 'drive', name: 'Google Drive', token: '', endpoint: '', args: '[]', oauth: true }

export default function Connectors() {
  const { t } = useHub()
  return t.temporary ? (
    <div className="wsBody">
      <div className="wsEmpty">Open a regular chat to access connectors.</div>
    </div>
  ) : (
    <Connections key={t.id} />
  )
}
function Connections() {
  const { invoke, t, addFiles, notify } = useHub()
  const [list, saveList] = useState([]),
    [active, pick] = useState('')
  const [form, set] = useState(null),
    [busy, wait] = useState(false),
    [remove, ask] = useState('')
  const [items, results] = useState([]),
    [preview, show] = useState(null),
    [query, search] = useState('')
  const [tool, setTool] = useState(null),
    [args, update] = useState('{}'),
    [enabled, enable] = useState([])
  const alive = useRef(true)
  const act = (op, d = {}) => invoke('connectors:' + op, { id: active, ...d, threadId: t.id })
  async function refresh() {
    const v = await act('list')
    if (Array.isArray(v)) saveList(v)
  }
  useEffect(() => {
    refresh()
    return () => {
      alive.current = false
    }
  }, [])
  const selected = list.find((x) => x.id === active)
  const field = (k) => ({ value: form[k], onChange: (e) => set({ ...form, [k]: e.target.value }) })
  function reset() {
    show(null)
    results([])
    search('')
    setTool(null)
    update('{}')
    enable([])
    ask('')
  }
  async function run(fn) {
    if (busy) return
    try {
      wait(true)
      await fn()
    } finally {
      wait(false)
    }
  }
  async function save(e) {
    e.preventDefault()
    await run(async () => {
      const id = await act('add', form)
      if (id) {
        set(null)
        reset()
        await refresh()
        pick(id)
      }
    })
  }
  async function find(e) {
    e?.preventDefault()
    await run(async () => {
      const tools = isMcp(selected.kind)
      results([])
      show(null)
      setTool(null)
      enable([])
      const data = await act(tools ? 'tools' : 'search', { query })
      if (Array.isArray(data)) {
        results(data)
        if (!data.length) notify(tools ? 'No tools were returned.' : 'No matching results.')
      }
    })
  }
  async function call() {
    let parsed
    try {
      parsed = JSON.parse(args)
    } catch {
      notify('Enter arguments as valid JSON.')
      return
    }
    await run(async () => {
      const value = await act('call', { tool: tool.name, args: parsed })
      if (value) show({ title: tool.name, text: value.text })
    })
  }
  return (
    <div className="wsBody">
      <div className="wsStack">
        <div className="wsRow">
          <h2>Connected apps</h2>
          <div className="grow" />
          {!form && (
            <button
              className="btn primary"
              disabled={busy}
              onClick={() => {
                set(blank)
                reset()
                pick('')
              }}
            >
              <Plus />
              Add connection
            </button>
          )}
        </div>
        <p>
          Search your apps, inspect an excerpt and choose what to include in chat. The operating system
          protects credentials stored on this PC.
        </p>
        {form ? (
          <form onSubmit={save} className="wsCard">
            <label>
              Service
              <select
                aria-label="Service"
                disabled={busy}
                value={form.kind}
                onChange={(e) => set({ ...blank, kind: e.target.value, name: names[e.target.value] })}
              >
                {Object.entries(names).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Display name
              <input required maxLength={100} {...field('name')} />
            </label>
            {form.kind === 'http' && (
              <label>
                Streamable HTTP endpoint
                <input required type="url" placeholder="https://example.org/mcp" {...field('endpoint')} />
              </label>
            )}
            {isGoogle(form.kind) && (
              <>
                <label className="wsCheck">
                  <input
                    type="checkbox"
                    checked={form.oauth}
                    onChange={(e) => set({ ...form, oauth: e.target.checked, token: '' })}
                  />
                  Sign in with a Google Desktop OAuth client
                </label>
                {form.oauth && (
                  <p>
                    Choose your downloaded client JSON file. Your browser will open Google to request read
                    access to this service only.
                  </p>
                )}
              </>
            )}
            {form.kind === 'stdio' ? (
              <>
                <label>
                  Arguments as JSON
                  <input placeholder='["C:\\server\\index.js"]' {...field('args')} />
                </label>
                <small>
                  Choose an existing executable. Only use a server you trust. Connecting launches it with your
                  account’s access.
                </small>
              </>
            ) : (
              (!isGoogle(form.kind) || !form.oauth) && (
                <label>
                  {form.kind === 'http' ? 'Bearer token (optional)' : 'Access token'}
                  <input
                    required={form.kind !== 'http'}
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    {...field('token')}
                  />
                  <small>
                    Use the least access needed. Never put a secret in the display name or endpoint.
                  </small>
                </label>
              )
            )}
            <div className="wsRow">
              <button type="button" className="btn" disabled={busy} onClick={() => set(null)}>
                Cancel
              </button>
              <button className="btn primary" disabled={busy}>
                {form.kind === 'stdio'
                  ? 'Choose application'
                  : isGoogle(form.kind) && form.oauth
                    ? 'Choose client and sign in'
                    : 'Save connection'}
              </button>
            </div>
          </form>
        ) : list.length ? (
          <label>
            Connection
            <select
              value={active}
              disabled={busy}
              onChange={(e) => {
                reset()
                pick(e.target.value)
              }}
            >
              <option value="">Choose a connection</option>
              {list.map((x) => (
                <option value={x.id} key={x.id}>
                  {x.name}
                  {x.enabled ? ' · Enabled in chat' : ''}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <div className="wsEmpty">
            Connect Google Drive, Gmail, Calendar, GitHub, Notion or an MCP server.
          </div>
        )}
        {busy && (
          <div className="wsRow">
            <span>Waiting for the connection…</span>
            <button className="btn" onClick={() => act('cancel')}>
              Cancel requests
            </button>
          </div>
        )}
        {selected && (
          <>
            <div className="wsRow">
              <Plug />
              <strong>{names[selected.kind]}</strong>
              <IconButton label="Disconnect" disabled={busy} onClick={() => ask(selected.id)}>
                <Trash2 />
              </IconButton>
            </div>
            {remove && (
              <div className="wsCard">
                <p>
                  Delete the connection and its credentials from this computer? Revoke account access
                  separately at the service.
                </p>
                <div className="wsRow">
                  <button className="btn" onClick={() => ask('')}>
                    Keep
                  </button>
                  <button
                    className="btn danger"
                    onClick={async () => {
                      if (await act('remove')) {
                        pick('')
                        reset()
                        await refresh()
                      }
                    }}
                  >
                    Disconnect
                  </button>
                </div>
              </div>
            )}
            {isMcp(selected.kind) ? (
              <>
                <p className="wsInfo">
                  Review tools before enabling them. Selected names, descriptions and schemas can go to the
                  chat model when Tools is on. Every call asks for approval. Chat access resets on restart.
                </p>
                <div className="wsRow">
                  <button className="btn" disabled={busy} onClick={() => find()}>
                    <RefreshCw />
                    Load tools
                  </button>
                  {selected.enabled && (
                    <button
                      className="btn"
                      onClick={async () => {
                        await act('enable', { tools: [] })
                        enable([])
                        await refresh()
                      }}
                    >
                      Disable in chat
                    </button>
                  )}
                </div>
                {items.map((item) => (
                  <div className="wsCard" key={item.name}>
                    <div className="wsRow">
                      <label className="wsCheck">
                        <input
                          type="checkbox"
                          checked={enabled.includes(item.name)}
                          onChange={(e) =>
                            enable(
                              e.target.checked
                                ? [...enabled, item.name]
                                : enabled.filter((n) => n !== item.name),
                            )
                          }
                        />
                        {item.name}
                      </label>
                      <button
                        className="btn"
                        onClick={() => {
                          setTool(item)
                          show(null)
                          update('{}')
                        }}
                      >
                        <Wrench />
                        Inspect
                      </button>
                    </div>
                    <small>{item.description}</small>
                  </div>
                ))}
                {!!items.length && (
                  <button
                    className="btn primary"
                    disabled={busy || !enabled.length || enabled.length > 6}
                    onClick={async () => {
                      if (await act('enable', { tools: enabled })) {
                        await refresh()
                        notify('Tool selection saved. Turn on Tools before sending a request.')
                      }
                    }}
                  >
                    Use selected tools in this chat ({enabled.length}/6)
                  </button>
                )}
                {tool && (
                  <div className="wsCard">
                    <h3>{tool.name}</h3>
                    <pre>{tool.schema}</pre>
                    <label>
                      Arguments
                      <textarea
                        rows={5}
                        value={args}
                        spellCheck={false}
                        onChange={(e) => update(e.target.value)}
                      />
                    </label>
                    <button className="btn" disabled={busy} onClick={call}>
                      <ShieldCheck />
                      Review call
                    </button>
                  </div>
                )}
              </>
            ) : (
              <>
                <form onSubmit={find}>
                  <small>{hints[selected.kind]}</small>
                  <div className="wsRow">
                    <input
                      aria-label="Search connected app"
                      placeholder="Search…"
                      value={query}
                      onChange={(e) => search(e.target.value)}
                    />
                    <button className="btn" disabled={busy}>
                      <Search />
                      Search
                    </button>
                  </div>
                </form>
                {!preview &&
                  items.map((item) => (
                    <div key={item.key} className="wsCard">
                      <strong>{item.title}</strong>
                      <small>{item.summary}</small>
                      <div className="wsRow">
                        <button
                          className="btn"
                          disabled={busy}
                          onClick={() =>
                            run(async () => {
                              const text = await act('read', { key: item.key })
                              if (typeof text === 'string') show({ title: item.title, text })
                            })
                          }
                        >
                          Preview
                        </button>
                        {item.url && (
                          <button className="wsLink" onClick={() => invoke('link', { url: item.url })}>
                            Open source
                            <ArrowUpRight size={13} />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
              </>
            )}
            {preview && (
              <div className="wsCard">
                <div className="wsRow">
                  <strong>{preview.title}</strong>
                  <IconButton label="Close preview" onClick={() => show(null)}>
                    <X />
                  </IconButton>
                </div>
                <label>
                  Review and redact before attaching
                  <textarea
                    rows={10}
                    value={preview.text}
                    onChange={(e) => show({ ...preview, text: e.target.value })}
                  />
                </label>
                <small>
                  When you send, this excerpt becomes part of the chat and may go to approved models. The
                  library won’t save a separate copy.
                </small>
                <button
                  className="btn primary"
                  disabled={!preview.text.trim()}
                  onClick={async () => {
                    const files = await act('attach', preview)
                    if (alive.current && files) {
                      addFiles(files)
                      notify('Attached to the draft.')
                    }
                  }}
                >
                  <Paperclip />
                  Attach excerpt
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
