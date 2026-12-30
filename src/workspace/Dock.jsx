import React, { Suspense, lazy, useState } from 'react'
import {
  AudioLines,
  BookOpen,
  Bot,
  Braces,
  Brain,
  CalendarClock,
  ChartNoAxesCombined,
  ChevronRight,
  CodeXml,
  FolderOpen,
  Globe,
  Image,
  Keyboard,
  LayoutGrid,
  Maximize2,
  Minimize2,
  MonitorSmartphone,
  PenTool,
  Plug,
  Scan,
  Search,
  SquareDashed,
  Workflow,
  X,
} from 'lucide-react'
import { useHub, Modal, IconButton, Loader } from '../ui.jsx'

const pages = [
  [
    'Create',
    [
      ['Canvas', 'Write, edit and preview code', PenTool, 'studio', 'canvas'],
      ['File library', 'Reuse uploads and exports', FolderOpen, 'media', 'library'],
      ['Image studio', 'Generate and edit images', Image, 'media', 'image'],
      ['Data analysis', 'Explore data with Python', ChartNoAxesCombined, 'studio', 'analysis'],
    ],
  ],
  [
    'Work',
    [
      ['Search & research', 'Find sources and draft reports', Search, 'research', 'search'],
      ['Browser', 'Browse in a separate session', Globe, 'native', 'browser'],
      ['Tasks', 'Running work and schedules', CalendarClock, 'tasks', 'tasks'],
      ['Work plan', 'Complete a project in steps', Workflow, 'tasks', 'work'],
      ['Code', 'Edit files and inspect Git changes', CodeXml, 'code', 'editor'],
      ['Connectors', 'Link apps and MCP tools', Plug, 'connectors', 'connections'],
    ],
  ],
  [
    'Personalize',
    [
      ['Memory', 'Saved facts and past chats', Brain, 'personal', 'memory'],
      ['Knowledge', 'Manage project references', BookOpen, 'personal', 'knowledge'],
      ['Assistants', 'Set a role and model', Bot, 'personal', 'assistants'],
      ['Writing styles', 'Choose how replies sound', PenTool, 'personal', 'styles'],
      ['Skills', 'Install reusable workflows', Braces, 'personal', 'skills'],
      ['Temporary chat', 'Keep this chat out of history', SquareDashed, 'temporary', 'new'],
    ],
  ],
  [
    'Desktop',
    [
      ['Voice', 'Talk without sharing a screen', AudioLines, 'native', 'voice'],
      ['Screenshot', 'Select and redact a region', Scan, 'media', 'capture'],
      ['Shortcuts', 'Quick chat and dictation', Keyboard, 'native', 'shortcuts'],
      ['Devices', 'Pair a phone or another PC', MonitorSmartphone, 'devices', 'devices'],
    ],
  ],
]
const components = {
  studio: lazy(() => import('../studio/index.jsx').then((m) => ({ default: m.Studio }))),
  media: lazy(() => import('../media/index.jsx').then((m) => ({ default: m.Media }))),
  native: lazy(() => import('../native/index.jsx').then((m) => ({ default: m.Native }))),
  personal: lazy(() => import('./Personal.jsx')),
  tasks: lazy(() => import('./Tasks.jsx')),
  code: lazy(() => import('./Code.jsx')),
  research: lazy(() => import('./Research.jsx')),
  connectors: lazy(() => import('./Connectors.jsx')),
  devices: lazy(() => import('./Devices.jsx')),
}
export function Launcher() {
  const { close, openPanel, invoke } = useHub()
  const [q, set] = useState('')
  const rows = pages
    .map(([label, items]) => [
      label,
      items.filter(([name, sub]) => (name + ' ' + sub).toLowerCase().includes(q.toLowerCase().trim())),
    ])
    .filter(([, items]) => items.length)
  function run([, , , name, tab]) {
    close()
    if (name === 'temporary') return invoke('new', { temporary: true })
    openPanel(name, { tab })
  }
  return (
    <Modal title="Workspace" onClose={close} className="wsLaunch" wide>
      <div className="wsFind">
        <Search />
        <input
          data-focus
          placeholder="Find a tool…"
          value={q}
          onChange={(e) => set(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && rows.length) run(rows[0][1][0])
          }}
        />
      </div>
      <div className="wsLaunchBody">
        {rows.map(([label, items]) => (
          <section key={label}>
            <h3>{label}</h3>
            <div>
              {items.map((entry) => {
                const [name, sub, Icon] = entry
                return (
                  <button key={name} onClick={() => run(entry)}>
                    <Icon />
                    <span>
                      <b>{name}</b>
                      <small>{sub}</small>
                    </span>
                    <ChevronRight />
                  </button>
                )
              })}
            </div>
          </section>
        ))}
        {!rows.length && <p>Nothing matches that search.</p>}
      </div>
    </Modal>
  )
}

class PanelBoundary extends React.Component {
  state = { error: '' }
  static getDerivedStateFromError(error) {
    return { error: String(error?.message || error) }
  }
  render() {
    return this.state.error ? (
      <div className="wsBody" role="alert">
        <strong>Couldn’t open this tool</strong>
        <p>{this.state.error}</p>
        <button className="btn" onClick={() => this.setState({ error: '' })}>
          Try again
        </button>
      </div>
    ) : (
      this.props.children
    )
  }
}

export function Dock({ panel, onClose, suspended, full, setFull }) {
  const { open, t } = useHub()
  const Tool = components[panel.name]
  const item = pages
    .flatMap(([, items]) => items)
    .find((x) => x[3] === panel.name && x[4] === panel.initial?.tab)
  return (
    <aside className="wsDock" aria-label="Workspace panel">
      <div className="wsDockHead">
        <button onClick={() => open('workspace')} title="Switch tools">
          <LayoutGrid />
          {item?.[0] || 'Canvas'}
          <ChevronRight />
        </button>
        <div className="grow" />
        <IconButton label={full ? 'Show chat' : 'Expand panel'} onClick={() => setFull(!full)}>
          {full ? <Minimize2 /> : <Maximize2 />}
        </IconButton>
        <IconButton label="Close panel" onClick={onClose}>
          <X />
        </IconButton>
      </div>
      <div className="wsDockBody">
        <PanelBoundary key={panel.key}>
          <Suspense
            fallback={
              <div className="wsLoading">
                <Loader />
                Opening…
              </div>
            }
          >
            <Tool
              key={
                ['native', 'research', 'connectors', 'media', 'personal'].includes(panel.name)
                  ? t.id
                  : panel.key
              }
              initial={panel.initial}
              onClose={onClose}
              suspended={suspended}
            />
          </Suspense>
        </PanelBoundary>
      </div>
    </aside>
  )
}
