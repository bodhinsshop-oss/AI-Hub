import React, { useState, useEffect, useLayoutEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  PanelLeft,
  SquarePen,
  Search,
  Folder,
  FolderPlus,
  Settings,
  ChevronDown,
  Plus,
  Minus,
  Square,
  Copy,
  X,
  MoreHorizontal,
  Star,
  Trash2,
  PenLine,
  LockKeyhole,
  Terminal,
  MessageCircle,
  Plug,
  Layers,
} from 'lucide-react'
import {
  Context,
  useHub,
  Brand,
  RouteSignal,
  cx,
  IconButton,
  Dot,
  Modal,
  permissionNames,
  Loader,
} from './ui.jsx'
import { catalog } from '../desktop/policy.mjs'
import { ChatMode, Composer } from './Composer.jsx'
import { Conversation, TerminalPanel } from './Conversation.jsx'
import { SettingsPanel, ProjectSettings } from './Settings.jsx'
import './style.css'
import './panels.css'

function WindowControls() {
  const { data, invoke } = useHub()
  if (data.platform === 'darwin') return null
  return (
    <div className="windowControls">
      <IconButton label="Minimize" onClick={() => invoke('window', 'minimize')}>
        <Minus />
      </IconButton>
      <IconButton
        label={data.maximized ? 'Restore' : 'Maximize'}
        onClick={() => invoke('window', 'maximize')}
      >
        {data.maximized ? <Copy /> : <Square />}
      </IconButton>
      <IconButton label="Close window" onClick={() => invoke('window', 'close')}>
        <X />
      </IconButton>
    </div>
  )
}
function Sidebar() {
  const { data, t, project, invoke, open, newChat, setSidebar, menu, setMenu } = useHub()
  const sorted = data.threads
    .filter((item) => item.turns.length || item.starred || item.title !== 'New chat')
    .sort((a, b) => Number(b.starred) - Number(a.starred) || b.updated - a.updated)
  const ready = data.providers.filter((p) => p.status === 'ready')
  const shortcut = data.platform === 'darwin' ? '⌘' : 'Ctrl'
  const name = data.settings.name || 'You'
  return (
    <aside className="sidebar">
      <header className="sideHead drag">
        <Brand />
        <strong>AI Hub</strong>
        <span className="betaBadge">Beta</span>
        <IconButton label="Collapse sidebar" onClick={() => setSidebar(false)}>
          <PanelLeft />
        </IconButton>
      </header>
      <div className="sideNav">
        <button className="newChat" onClick={() => newChat()}>
          <SquarePen />
          New chat<kbd>{shortcut} N</kbd>
        </button>
        <button onClick={() => open('search')}>
          <Search />
          Search chats<kbd>{shortcut} K</kbd>
        </button>
      </div>
      <div className="history">
        <div className="sectionTitle">
          Projects
          <IconButton label="New project" onClick={() => invoke('addProject')}>
            <Plus />
          </IconButton>
        </div>
        {!data.projects.length ? (
          <button className="navItem quiet" onClick={() => invoke('addProject')}>
            <FolderPlus />
            Open folder
          </button>
        ) : (
          data.projects.map((p) => (
            <div className={cx('navLine', p.id === project?.id && 'chosen')} key={p.id}>
              <button
                className="navItem"
                title={p.root}
                onClick={() => {
                  const recent = data.threads
                    .filter((c) => c.projectId === p.id)
                    .sort((a, b) => b.updated - a.updated)[0]
                  recent ? invoke('select', { id: recent.id }) : newChat(p.id)
                }}
              >
                <Folder />
                <span>{p.name}</span>
              </button>
              <IconButton label={'New chat in ' + p.name} onClick={() => newChat(p.id)}>
                <Plus />
              </IconButton>
            </div>
          ))
        )}
        <div className="sectionTitle recent">Recent chats</div>
        {sorted.length ? (
          sorted.map((c) => (
            <div key={c.id} className={cx('navLine chatLine', c.id === t.id && 'chosen')}>
              <button className="navItem" onClick={() => invoke('select', { id: c.id })} title={c.title}>
                {c.starred ? (
                  <Star className="star" />
                ) : data.running.includes(c.id) ? (
                  <Loader />
                ) : c.projectId ? (
                  <Folder />
                ) : (
                  <MessageCircle />
                )}
                <span>{c.title}</span>
              </button>
              <IconButton
                label={'Options for ' + c.title}
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect()
                  setMenu(
                    menu
                      ? null
                      : { id: c.id, x: r.left, y: Math.min(r.bottom + 3, window.innerHeight - 192) },
                  )
                }}
              >
                <MoreHorizontal />
              </IconButton>
            </div>
          ))
        ) : (
          <p className="noChats">Your chats will appear here.</p>
        )}
      </div>
      <div className="sideFoot">
        <button className="navItem connections" onClick={() => open('settings', 'Connections')}>
          <Plug />
          Connections
          <span className="count">
            <Dot status={ready.length ? 'ready' : 'idle'} />
            {ready.length}
          </span>
        </button>
        <button className="profile" onClick={() => open('settings', 'General')}>
          <span className="avatar">{name.charAt(0).toUpperCase()}</span>
          <span>
            <b>{name}</b>
            <small>Personal workspace</small>
          </span>
          <Settings />
        </button>
      </div>
    </aside>
  )
}
function TopBar() {
  const {
    data,
    t,
    project,
    sidebar,
    setSidebar,
    open,
    local,
    thread,
    menu,
    setMenu,
    terminal,
    setTerminal,
    invoke,
  } = useHub()
  return (
    <div className="topBar drag">
      {!sidebar && (
        <>
          <IconButton label="Open sidebar" onClick={() => setSidebar(true)}>
            <PanelLeft />
          </IconButton>
          <IconButton label="New chat" onClick={() => invoke('new', {})}>
            <SquarePen />
          </IconButton>
        </>
      )}
      {project && (
        <>
          <button className="projectTitle" onClick={() => open('project')}>
            <Folder />
            {project.name}
          </button>
          <span className="crumb">/</span>
        </>
      )}
      <button
        className="chatTitle"
        onClick={(e) => {
          let r = e.currentTarget.getBoundingClientRect()
          setMenu(menu ? null : { id: t.id, x: r.left, y: r.bottom + 3 })
        }}
      >
        <span>{t.title}</span>
        <ChevronDown />
      </button>
      <div className="grow" />
      <button
        className={cx('privacy', local && 'local')}
        title={
          project?.localOnly
            ? 'Edit local model settings for this project'
            : 'Use only models on this computer. Tools can still use the internet.'
        }
        role="switch"
        aria-checked={local}
        onClick={() => (project?.localOnly ? open('project') : thread({ localOnly: !local }))}
      >
        <LockKeyhole />
        Local only
        <ToggleVisual on={local} />
      </button>
      <IconButton
        label="Terminal"
        className={cx(terminal && 'selected')}
        onClick={() => setTerminal(!terminal)}
      >
        <Terminal />
      </IconButton>
      {!sidebar && (
        <IconButton label="Settings" onClick={() => open('settings', 'General')}>
          <Settings />
        </IconButton>
      )}
      <WindowControls />
    </div>
  )
}
function ToggleVisual({ on }) {
  return (
    <span className={cx('miniToggle', on && 'on')}>
      <i />
    </span>
  )
}
function Menu() {
  const { menu, data, setMenu, invoke, open } = useHub()
  const t = data.threads.find((t) => t.id === menu.id)
  if (!t) return null
  const close = () => setMenu(null)
  return (
    <div className="menuCover" onClick={close}>
      <div className="floatingMenu" style={{ left: menu.x, top: menu.y }}>
        <button onClick={() => open('mode', t.id)}>
          <Layers />
          Chat mode
        </button>
        <button onClick={() => open('rename', t.id)}>
          <PenLine />
          Rename
        </button>
        <button onClick={() => invoke('thread', { id: t.id, starred: !t.starred })}>
          <Star />
          {t.starred ? 'Unstar' : 'Star chat'}
        </button>
        <button className="dangerText" onClick={() => open('delete', t.id)}>
          <Trash2 />
          Delete chat
        </button>
      </div>
    </div>
  )
}
function SearchDialog() {
  const { data, invoke, close } = useHub()
  const [q, set] = useState('')
  const text = q.toLowerCase().trim()
  const list = data.threads
    .filter(
      (t) =>
        (t.turns.length || t.title !== 'New chat') &&
        (t.title.toLowerCase().includes(text) ||
          t.turns.some(
            (a) =>
              a.text.toLowerCase().includes(text) ||
              a.replies.some((r) => r.text.toLowerCase().includes(text)),
          )),
    )
    .sort((a, b) => b.updated - a.updated)
  const jump = (id) => {
    invoke('select', { id })
    close()
  }
  return (
    <Modal title="Search chats" onClose={close} className="searchDialog">
      <div className="searchInput">
        <Search />
        <input
          data-focus
          placeholder="Search titles and messages"
          value={q}
          onChange={(e) => set(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && list.length) jump(list[0].id)
          }}
        />
      </div>
      <div className="results">
        {list.length ? (
          list.map((t) => (
            <button key={t.id} onClick={() => jump(t.id)}>
              <MessageCircle />
              <span>{t.title}</span>
              <small>{new Date(t.updated).toLocaleDateString()}</small>
            </button>
          ))
        ) : (
          <p>{q ? 'No matching chats.' : 'Start a conversation to search it here.'}</p>
        )}
      </div>
    </Modal>
  )
}
function Dialogs() {
  const { modal, close, open, data, invoke } = useHub()
  const [value, set] = useState(data.threads.find((t) => t.id === modal?.arg)?.title || '')
  const id = modal?.arg
  if (!modal) return null
  switch (modal.name) {
    case 'settings':
      return <SettingsPanel initial={modal.arg} />
    case 'project':
      return <ProjectSettings />
    case 'search':
      return <SearchDialog />
    case 'mode': {
      const chat = data.threads.find((t) => t.id === id)
      return chat && <ChatMode chat={chat} close={close} />
    }
    case 'delete':
      return (
        <Modal
          title="Delete this chat?"
          onClose={close}
          footer={
            <>
              <button className="btn" onClick={close}>
                Cancel
              </button>
              <button
                className="btn danger"
                onClick={() => {
                  invoke('delete', { id })
                  close()
                }}
              >
                Delete chat
              </button>
            </>
          }
        >
          <p className="dialogBody">
            This removes the conversation and its attachments from AI Hub on this computer. Usage totals stay
            in your budget.
          </p>
        </Modal>
      )
    case 'rename': {
      const apply = () => {
        if (value.trim()) {
          invoke('thread', { id, title: value.trim() })
          close()
        }
      }
      return (
        <Modal
          title="Rename chat"
          onClose={close}
          footer={
            <>
              <button className="btn" onClick={close}>
                Cancel
              </button>
              <button className="btn primary" onClick={apply}>
                Save
              </button>
            </>
          }
        >
          <div className="dialogBody">
            <input
              data-focus
              value={value}
              maxLength="100"
              onFocus={(e) => e.target.select()}
              onChange={(e) => set(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') apply()
              }}
            />
          </div>
        </Modal>
      )
    }
  }
}
function PreflightApproval({ prompt: p, decide }) {
  const [edited, setEdited] = useState(p.proposed)
  return (
    <Modal
      title="Review PreFlight rewrite"
      onClose={() => decide('cancel')}
      className="permissionDialog preflightDialog"
      footer={
        <>
          <button className="btn plain" onClick={() => decide('cancel')}>
            Cancel
          </button>
          <button className="btn primary" onClick={() => decide('original')}>
            Send original
          </button>
          <button className="btn" disabled={!edited.trim()} onClick={() => decide({ text: edited })}>
            {edited === p.proposed ? 'Send rewrite' : 'Send edit'}
          </button>
        </>
      }
    >
      <div className="dialogBody">
        {(p.chat || p.model) && <p className="subtle">{[p.model, p.chat].filter(Boolean).join(' · ')}</p>}
        {p.reason && <p>{p.reason}</p>}
        <p className="subtle">
          Editing changes the prompt only. Your selected models and tools stay the same.
        </p>
        <div className="preflightMessages">
          <label>
            Original message
            <textarea rows={7} readOnly value={p.original} />
          </label>
          <label>
            Proposed rewrite
            <textarea rows={7} value={edited} onChange={(e) => setEdited(e.target.value)} />
          </label>
        </div>
      </div>
    </Modal>
  )
}

function Approval({ prompt: p }) {
  const { invoke } = useHub()
  const decide = (answer) => invoke('ask', { id: p.id, answer })
  if (p.type === 'preflight') return <PreflightApproval prompt={p} decide={decide} />
  if (p.type === 'context')
    return (
      <Modal
        title="This request may be too long"
        onClose={() => decide('cancel')}
        className="permissionDialog"
        footer={
          <>
            <button className="btn" onClick={() => decide('cancel')}>
              Cancel
            </button>
            <button className="btn primary" onClick={() => decide('continue')}>
              Send anyway
            </button>
          </>
        }
      >
        <div className="dialogBody">
          <p>
            {p.model} reports a context window of {p.window.toLocaleString()} tokens. The request is roughly{' '}
            {p.input.toLocaleString()} tokens even without older messages.
          </p>
          <p>The model may skip some text or reject your request.</p>
        </div>
      </Modal>
    )
  const sharing = p.type === 'sharing'
  const a = p.action
  return (
    <Modal
      title={
        sharing
          ? 'Share with ' + p.provider + '?'
          : p.repeat
            ? 'Repeat this action?'
            : permissionNames[a.type] + '?'
      }
      onClose={() => decide('cancel')}
      className="permissionDialog"
      footer={
        sharing ? (
          <>
            <button className="btn plain" onClick={() => decide('deny')}>
              Block provider
            </button>
            <button className="btn" onClick={() => decide('cancel')}>
              Cancel
            </button>
            <button className="btn primary" onClick={() => decide('allow')}>
              Allow & remember
            </button>
          </>
        ) : (
          <>
            <button className="btn" onClick={() => decide('cancel')}>
              Deny
            </button>
            {p.canRemember && (
              <button className="btn" onClick={() => decide('project')}>
                Allow for project
              </button>
            )}
            <button className="btn primary" onClick={() => decide('once')}>
              Allow once
            </button>
          </>
        )
      }
    >
      <div className="dialogBody">
        <p className="subtle">{p.chat}</p>
        {sharing ? (
          <>
            <p>{p.includes}</p>
            <div className="infoBox">
              {p.model}
              {p.endpoint && <small>{p.endpoint}</small>}
            </div>
            <p className="subtle">
              Your choice applies to this provider across chats. You can change it in Connections.
            </p>
          </>
        ) : (
          <>
            <p>
              {p.project && p.project + ' · '}
              {p.root}
            </p>
            {p.repeat && <p>The same action already completed. The model is asking to run it again.</p>}
            <pre>
              {a.path || a.command || a.url}
              {a.content != null ? '\n\n' + a.content : ''}
            </pre>
            <p>
              {
                {
                  terminal:
                    'A command runs with your user privileges. It can change files and access the network.',
                  write: 'This can create or replace a file. Review the full content first.',
                  app: 'This opens an application with its own permissions.',
                  browser: 'This opens a website in your browser.',
                  web: 'This fetches text from the URL and shares the result with the active model.',
                  read: 'The active model will receive the text of this file.',
                  list: 'The active model will receive the directory listing.',
                }[a.type]
              }
            </p>
          </>
        )}
      </div>
    </Modal>
  )
}
function App() {
  const [data, setData] = useState(null),
    [modal, setModal] = useState(null),
    [sidebar, setSidebar] = useState(true),
    [menu, setMenu] = useState(null),
    [canopyThread, setCanopyThread] = useState(null),
    [terminal, setTerminal] = useState(false)
  const [toast, setToast] = useState(''),
    toastRef = useRef(),
    [osDark, setOsDark] = useState(matchMedia('(prefers-color-scheme:dark)').matches)
  const notify = (msg) => {
    clearTimeout(toastRef.current)
    setToast(msg)
    toastRef.current = setTimeout(() => setToast(''), 4700)
  }
  async function invoke(op, payload, { quiet = false } = {}) {
    try {
      const result = await window.hub.invoke(op, payload)
      if (!result.ok) throw new Error(result.error)
      return result.value === undefined ? true : result.value
    } catch (error) {
      if (!quiet) notify(error.message)
      return false
    }
  }
  useEffect(() => {
    const off = window.hub.listen(setData)
    invoke('view').then((v) => {
      if (v) setData((prev) => prev || v)
    })
    const query = matchMedia('(prefers-color-scheme:dark)'),
      fn = () => setOsDark(query.matches)
    query.addEventListener('change', fn)
    return () => {
      off()
      query.removeEventListener('change', fn)
    }
  }, [])
  const t = data?.threads.find((t) => t.id === data.current),
    project = data?.projects.find((p) => p.id === t?.projectId)
  const local = !!(t?.localOnly || project?.localOnly)
  const models = data ? catalog(data.providers, data.settings, data.observations) : []
  const running = data?.running.includes(data.current)
  const canopy = !!t && canopyThread === t.id && data.platform === 'win32'
  const setCanopy = (show) => setCanopyThread(show ? t.id : null)
  useEffect(() => {
    setCanopyThread(null)
  }, [t?.id])
  const open = (name, arg) => {
    if (name === 'settings') setCanopy(false)
    setMenu(null)
    setModal({ name, arg })
  }
  const close = () => setModal(null)
  const newChat = (projectId) => {
    invoke('new', { projectId: projectId || null })
    setTerminal(false)
    close()
  }
  const thread = (d) => invoke('thread', { ...d, id: t.id })
  const settings = (d) => invoke('settings', d)
  const prompt = data?.prompts[0]
  useEffect(() => {
    const hotkey = (e) => {
      const k = e.key.toLowerCase(),
        ctrl = e.metaKey || e.ctrlKey
      if (k === 'escape') {
        if (prompt) invoke('ask', { id: prompt.id, answer: 'cancel' })
        else if (menu) setMenu(null)
        else if (modal) close()
        else if (terminal) setTerminal(false)
        return
      }
      if (!ctrl || prompt) return
      if (k === 'y' && e.shiftKey && !e.altKey && !modal && data?.platform === 'win32') {
        e.preventDefault()
        setMenu(null)
        setCanopy(true)
        return
      }
      if (['n', 'k', ',', 'b', '+', '=', '-', '0', '\x60'].includes(k)) e.preventDefault()
      if (k === 'k') open('search')
      if (k === 'n') newChat()
      if (k === ',') open('settings', 'General')
      if (k === 'b') setSidebar((v) => !v)
      if (k === '\x60') setTerminal((v) => !v)
      if (['+', '=', '-', '0'].includes(k))
        invoke('window', k === '0' ? 'zoomReset' : k === '-' ? 'zoomOut' : 'zoomIn')
    }
    window.addEventListener('keydown', hotkey)
    return () => window.removeEventListener('keydown', hotkey)
  })
  const dark = data?.settings.theme === 'dark' || (data?.settings.theme === 'system' && osDark)
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('dark', !!dark)
    document.documentElement.classList.toggle('reduce', !!data?.settings.reducedMotion)
  }, [dark, data?.settings.reducedMotion])
  if (!data || !t)
    return (
      <div className="loadingPage">
        <Brand className="spin" />
        {toast || 'Opening AI Hub…'}
      </div>
    )
  const ctx = {
    data,
    t,
    project,
    models,
    local,
    running,
    invoke,
    thread,
    settings,
    notify,
    open,
    close,
    modal,
    menu,
    setMenu,
    sidebar,
    setSidebar,
    canopy,
    setCanopy,
    terminal,
    setTerminal,
    newChat,
  }
  const empty = t.turns.length === 0
  return (
    <Context.Provider value={ctx}>
      <div className={cx('app', !sidebar && 'collapsed', data.platform === 'darwin' && 'mac')}>
        <Sidebar />
        <main>
          <TopBar />
          <section className={cx('workspace', empty && 'empty', terminal && 'withTerminal')}>
            {empty ? <Welcome /> : <Conversation key={t.id} />}
            <Composer key={'composer' + t.id} />
          </section>
          {terminal && <TerminalPanel key={t.id} />}
        </main>
      </div>
      {menu && <Menu />}
      <Dialogs key={modal?.name + '-' + modal?.arg} />
      {prompt && <Approval key={prompt.id} prompt={prompt} />}
      {toast && (
        <button className="toast" role="status" onClick={() => setToast('')}>
          {toast}
          <X />
        </button>
      )}
    </Context.Provider>
  )
}
function Welcome() {
  const { data, project } = useHub()
  const hour = new Date().getHours()
  const greeting =
    hour < 5 ? 'Hello' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
  const name = data.settings.name?.split(' ')[0]
  return (
    <div className="welcome">
      <RouteSignal />
      <h1>
        {project ? (
          <>
            {'Working in '}
            <em>{project.name}</em>
          </>
        ) : name ? (
          <>
            {greeting}, <em>{name}</em>
          </>
        ) : (
          <>
            What’s on <em>your mind?</em>
          </>
        )}
      </h1>
    </div>
  )
}
createRoot(document.querySelector('#root')).render(<App />)
