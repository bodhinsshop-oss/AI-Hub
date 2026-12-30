import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  FileCode2,
  Folder,
  FolderOpen,
  GitBranch,
  Save,
  Terminal,
} from 'lucide-react'
import * as monaco from 'monaco-editor/editor/editor.api.js'
import 'monaco-editor/basic-languages/monaco.contribution.js'
import 'monaco-editor/editor/contrib/find/browser/findController.js'
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker&inline'
import { useHub } from '../ui.jsx'
import './code.css'

globalThis.MonacoEnvironment = { getWorker: () => new EditorWorker() }

const drafts = new Map()
const draftKey = (scope, filename) => scope.id + '\0' + filename
const tabNames = ['editor', 'git', 'checkpoints', 'tests']

function useCode() {
  const { invoke } = useHub()
  const latest = useRef(invoke)
  latest.current = invoke
  return useRef((op, data) => latest.current('code:' + op, data)).current
}

function useEditorTheme(data) {
  const [system, setSystem] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  useEffect(() => {
    const preference = matchMedia('(prefers-color-scheme: dark)')
    const apply = () => setSystem(preference.matches)
    preference.addEventListener('change', apply)
    return () => preference.removeEventListener('change', apply)
  }, [])
  return data?.settings.theme === 'dark' || (data?.settings.theme === 'system' && system) ? 'vs-dark' : 'vs'
}

function Editor({ file, initialText, handleChange, handleSave, theme, readOnly }) {
  const container = useRef(null)
  const editor = useRef(null)
  const callbacks = useRef({})
  callbacks.current = { handleChange, handleSave }
  useLayoutEffect(() => {
    const model = monaco.editor.createModel(initialText, undefined, monaco.Uri.file('/editor/' + file.path))
    const instance = monaco.editor.create(container.current, {
      model,
      theme,
      readOnly,
      automaticLayout: true,
      fontSize: 13,
      minimap: { enabled: false },
      smoothScrolling: false,
      scrollBeyondLastLine: false,
      tabSize: 2,
      accessibilitySupport: 'auto',
    })
    editor.current = instance
    const updated = model.onDidChangeContent(() =>
      callbacks.current.handleChange(model.getValue(undefined, true)),
    )
    instance.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => callbacks.current.handleSave())
    return () => {
      updated.dispose()
      instance.dispose()
      model.dispose()
      editor.current = null
    }
  }, [file.path])
  useEffect(() => {
    monaco.editor.setTheme(theme)
  }, [theme])
  useEffect(() => {
    editor.current?.updateOptions({ readOnly })
  }, [readOnly])
  return <div className="codeMonaco" ref={container} aria-label="Source editor" />
}

function CheckpointDiff({ preview, theme, filename }) {
  const container = useRef(null)
  useLayoutEffect(() => {
    const original = monaco.editor.createModel(
      preview.current.text,
      undefined,
      monaco.Uri.file('/comparison/current/' + filename),
    )
    const modified = monaco.editor.createModel(
      preview.saved.text,
      undefined,
      monaco.Uri.file('/comparison/saved/' + filename),
    )
    const editor = monaco.editor.createDiffEditor(container.current, {
      theme,
      automaticLayout: true,
      readOnly: true,
      originalEditable: false,
      minimap: { enabled: false },
      renderSideBySide: true,
      useInlineViewWhenSpaceIsLimited: true,
      scrollBeyondLastLine: false,
    })
    editor.setModel({ original, modified })
    return () => {
      editor.dispose()
      original.dispose()
      modified.dispose()
    }
  }, [preview, filename])
  useEffect(() => {
    monaco.editor.setTheme(theme)
  }, [theme])
  return (
    <div
      className="codeMonaco codeDiff"
      ref={container}
      aria-label="Current file and saved checkpoint comparison"
    />
  )
}

function FolderTree({ listing, folders, openFolders, toggle, openFile, activeFile, nesting = 0 }) {
  if (!listing) return <p className="codeNote">Loading files…</p>
  return (
    <ul className="codeTree">
      {listing.items.map((item) => {
        const expanded = !!openFolders[item.path]
        const Icon = item.directory ? (expanded ? FolderOpen : Folder) : FileCode2
        const Chevron = expanded ? ChevronDown : ChevronRight
        return (
          <li key={item.path}>
            <button
              type="button"
              className={!item.directory && activeFile === item.path ? 'codeItemActive' : ''}
              aria-expanded={item.directory ? expanded : undefined}
              aria-current={!item.directory && activeFile === item.path ? 'true' : undefined}
              title={item.path}
              style={{ paddingInlineStart: 8 + 12 * Math.min(nesting, 10) }}
              onClick={() => (item.directory ? toggle(item.path) : openFile(item.path))}
            >
              {item.directory && <Chevron size={12} />}
              <Icon size={14} />
              <span>{item.name}</span>
            </button>
            {item.directory && expanded && (
              <FolderTree
                listing={folders[item.path]}
                folders={folders}
                openFolders={openFolders}
                toggle={toggle}
                openFile={openFile}
                activeFile={activeFile}
                nesting={nesting + 1}
              />
            )}
          </li>
        )
      })}
      {!listing.items.length && <li className="codeNote">Folder is empty.</li>}
      {listing.truncated && <li className="codeNote">Folder preview limit reached.</li>}
    </ul>
  )
}

function GitPatch({ label, patch }) {
  if (!patch) return null
  const lines = patch.split('\n')
  return (
    <>
      <h3>{label}</h3>
      <pre tabIndex="0">
        {lines.map((line, index) => (
          <span key={index} className={line[0] === '+' ? 'codeAdd' : line[0] === '-' ? 'codeDelete' : ''}>
            {line}
            {'\n'}
          </span>
        ))}
      </pre>
    </>
  )
}

export default function Code({ initial, onClose, suspended }) {
  const { data, project, prefillTerminal } = useHub()
  const call = useCode()
  const theme = useEditorTheme(data)
  const initialTab = tabNames.includes(initial?.tab) ? initial.tab : 'editor'
  const [tab, setTab] = useState(initialTab)
  const [overview, setOverview] = useState(null)
  const [folders, setFolders] = useState({})
  const [openFolders, setOpenFolders] = useState({})
  const [file, setFile] = useState(null)
  const [revision, setRevision] = useState(0)
  const [edited, setEdited] = useState(null)
  const [status, setStatus] = useState('')
  const [working, setWorking] = useState(false)
  const [git, setGit] = useState(null)
  const [patch, setPatch] = useState(null)
  const [history, setHistory] = useState(null)
  const [checkpoint, setCheckpoint] = useState(null)
  const [label, setLabel] = useState('')
  const [command, setCommand] = useState('')
  const scope = overview?.folder
  const pathToken = useRef(0)
  const listingToken = useRef(0)
  const gitToken = useRef(0)
  const latestScope = useRef(null)
  latestScope.current = scope
  const dirty = edited !== null

  useEffect(() => {
    setTab(initialTab)
  }, [initialTab])
  useEffect(() => {
    let active = true
    void call('scope').then((next) => {
      if (active && next) setOverview(next)
    })
    return () => {
      active = false
    }
  }, [call, project?.id, project?.root])
  useEffect(() => {
    const epoch = ++listingToken.current
    pathToken.current++
    gitToken.current++
    setFolders({})
    setOpenFolders({})
    setFile(null)
    setEdited(null)
    setStatus('')
    setGit(null)
    setPatch(null)
    setHistory(null)
    setCheckpoint(null)
    if (scope?.id) {
      void call('list', { scope: scope.id, path: '' }).then((listing) => {
        if (listing && epoch === listingToken.current) setFolders({ '': listing })
      })
    }
  }, [call, scope?.id])
  useEffect(() => {
    if (tab !== 'checkpoints' || !file || !scope) return
    let active = true
    setHistory(null)
    void call('checkpoint:list', { scope: scope.id, path: file.path }).then((next) => {
      if (active && next) setHistory(next)
    })
    return () => {
      active = false
    }
  }, [call, tab, scope?.id, file?.path])

  async function choose(op) {
    if (working) return
    setWorking(true)
    try {
      const next = await call(op)
      if (next) setOverview(next)
    } finally {
      setWorking(false)
    }
  }
  async function expand(path) {
    const opened = !!openFolders[path]
    setOpenFolders((previous) => ({ ...previous, [path]: !opened }))
    if (opened || folders[path]) return
    const id = scope.id
    const listing = await call('list', { scope: id, path })
    if (latestScope.current?.id === id) {
      if (listing) setFolders((previous) => ({ ...previous, [path]: listing }))
      else setOpenFolders((previous) => ({ ...previous, [path]: false }))
    }
  }
  async function refreshTree() {
    if (!scope || working) return
    setWorking(true)
    const id = scope.id
    const selection = [...new Set(['', ...Object.keys(openFolders).filter((key) => openFolders[key])])]
    try {
      const listings = await Promise.all(
        selection.map(async (path) => [path, await call('list', { scope: id, path })]),
      )
      if (latestScope.current?.id === id)
        setFolders(Object.fromEntries(listings.filter(([, listing]) => listing)))
    } finally {
      setWorking(false)
    }
  }
  async function read(path, retainDraft = true) {
    if (!scope || working) return
    const token = ++pathToken.current
    const id = scope.id
    const result = await call('read', { scope: id, path })
    if (!result || token !== pathToken.current || latestScope.current?.id !== id) return
    const key = draftKey(scope, path)
    if (!retainDraft) drafts.delete(key)
    const draft = drafts.get(key)
    setFile(draft ? { ...result, version: draft.version } : result)
    setEdited(draft?.text ?? null)
    setRevision((value) => value + 1)
    setCheckpoint(null)
    setStatus(
      draft && draft.version !== result.version
        ? 'This file changed on disk. Your earlier draft is open.'
        : '',
    )
    setTab('editor')
  }
  function edit(text) {
    const key = draftKey(scope, file.path)
    if (text === file.text) {
      drafts.delete(key)
      setEdited(null)
    } else {
      drafts.set(key, { text, version: file.version })
      setEdited(text)
    }
    setStatus('')
  }
  async function save() {
    if (!file || !scope || !dirty || suspended || working) return
    setWorking(true)
    const id = scope.id
    const key = draftKey(scope, file.path)
    const text = edited
    try {
      const result = await call('save', { scope: id, path: file.path, text, version: file.version })
      if (!result) return
      const current = drafts.get(key)
      if (!current || current.text === text) drafts.delete(key)
      else drafts.set(key, { ...current, version: result.version })
      if (latestScope.current?.id !== id) return
      setFile(result)
      setEdited(drafts.get(key)?.text ?? null)
      setStatus('Saved to disk.')
    } finally {
      setWorking(false)
    }
  }
  async function refreshGit() {
    if (!scope) return
    const token = ++gitToken.current
    setGit(null)
    setPatch(null)
    const result = await call('git-status', { scope: scope.id })
    if (token === gitToken.current) setGit(result || false)
  }
  async function showPatch(path) {
    const token = ++gitToken.current
    setPatch({ path })
    const result = await call('git-diff', { scope: scope.id, path })
    if (token === gitToken.current) setPatch({ path, result })
  }
  async function saveCheckpoint(event) {
    event.preventDefault()
    if (!file || working || dirty) return
    setWorking(true)
    try {
      const result = await call('checkpoint:create', {
        scope: scope.id,
        path: file.path,
        label,
        version: file.version,
      })
      if (result) {
        setHistory((previous) => [result, ...(previous || [])])
        setLabel('')
        setStatus('Checkpoint saved.')
      }
    } finally {
      setWorking(false)
    }
  }
  async function previewCheckpoint(record) {
    setWorking(true)
    try {
      const result = await call('checkpoint:preview', {
        scope: scope.id,
        path: file.path,
        checkpoint: record.id,
      })
      if (result) setCheckpoint({ record, result })
    } finally {
      setWorking(false)
    }
  }
  async function restoreCheckpoint() {
    if (!checkpoint || dirty || working) return
    setWorking(true)
    try {
      const result = await call('checkpoint:restore', {
        scope: scope.id,
        path: file.path,
        checkpoint: checkpoint.record.id,
        version: checkpoint.result.current.version,
      })
      if (!result || result.cancelled) return
      drafts.delete(draftKey(scope, file.path))
      setFile(result)
      setEdited(null)
      setCheckpoint(null)
      setRevision((value) => value + 1)
      setStatus('Checkpoint restored.')
      const next = await call('checkpoint:list', { scope: scope.id, path: file.path })
      if (next) setHistory(next)
    } finally {
      setWorking(false)
    }
  }
  function openTerminal(event) {
    event.preventDefault()
    if (!scope?.terminal || !project?.root) return
    prefillTerminal(command.trim())
    onClose()
  }

  return (
    <section className="codePanel" aria-label="Code workspace">
      <header className="codeToolbar">
        <button
          className="btn"
          disabled={!overview?.projectAvailable || working}
          onClick={() => choose('open-project')}
          type="button"
        >
          <FolderOpen size={15} />
          Open project
        </button>
        <button className="btn" disabled={working} onClick={() => choose('choose-folder')} type="button">
          <Folder size={15} />
          Choose folder
        </button>
        {scope && (
          <span className="codeScope" title={scope.root}>
            {scope.root}
          </span>
        )}
      </header>
      {!scope && <p className="codeNote codePadded">Open a project folder to browse and edit its files.</p>}
      {scope && (
        <>
          <nav className="codeNav" aria-label="Code tools">
            {tabNames.map((name) => (
              <button
                key={name}
                type="button"
                aria-pressed={tab === name}
                onClick={() => {
                  setTab(name)
                  if (name === 'git' && git === null) void refreshGit()
                }}
              >
                {{ editor: 'Editor', git: 'Git', checkpoints: 'Checkpoints', tests: 'Tests' }[name]}
              </button>
            ))}
          </nav>
          <div className="codeContent">
            <aside className="codeFiles" aria-label="Project files">
              <div>
                <strong>Files</strong>
                <button type="button" className="btn plain" disabled={working} onClick={refreshTree}>
                  Refresh
                </button>
              </div>
              <FolderTree
                listing={folders['']}
                folders={folders}
                openFolders={openFolders}
                toggle={expand}
                openFile={read}
                activeFile={file?.path}
              />
            </aside>
            <div className="codeMain">
              {tab === 'editor' &&
                (file ? (
                  <>
                    <div className="codeActions">
                      <strong title={file.path}>{file.path}</strong>
                      {dirty && <span className="codeNote">Unsaved</span>}
                      <button
                        className="btn"
                        type="button"
                        disabled={!dirty || working || suspended}
                        onClick={save}
                      >
                        <Save size={14} />
                        Save
                      </button>
                      {dirty && (
                        <button
                          className="btn plain"
                          type="button"
                          disabled={working}
                          onClick={() => {
                            if (window.confirm('Discard this draft and reload the file from disk?'))
                              void read(file.path, false)
                          }}
                        >
                          Discard draft
                        </button>
                      )}
                    </div>
                    <Editor
                      key={scope.id + '/' + revision}
                      file={file}
                      initialText={edited ?? file.text}
                      handleChange={edit}
                      handleSave={save}
                      theme={theme}
                      readOnly={working || suspended}
                    />
                  </>
                ) : (
                  <p className="codeNote codePadded">Select a UTF-8 text file from the tree.</p>
                ))}
              {tab === 'git' && (
                <div className="codeScroll">
                  <div className="codeActions">
                    <strong>
                      <GitBranch size={14} />
                      Git changes
                    </strong>
                    <button className="btn" type="button" onClick={refreshGit}>
                      Refresh Git
                    </button>
                  </div>
                  {git === null && (
                    <p className="codeNote">Select Refresh Git to list working tree changes.</p>
                  )}
                  {git === false && <p className="codeNote">Git changes are unavailable for this folder.</p>}
                  {git && !git.length && <p className="codeNote">No changes to show.</p>}
                  {!!git?.length && (
                    <ul className="codeGit">
                      {git.map((entry) => (
                        <li key={entry.path}>
                          <button
                            className={patch?.path === entry.path ? 'codeItemActive' : ''}
                            type="button"
                            title={entry.from || entry.path}
                            onClick={() => showPatch(entry.path)}
                          >
                            <code>{entry.status.replace(/ /g, '·')}</code>
                            <span>{entry.path}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {patch && (
                    <>
                      <h2>{patch.path}</h2>
                      {patch.result === false && <p className="codeNote">This diff is unavailable.</p>}
                      {patch.result && !Object.values(patch.result).some(Boolean) && (
                        <p className="codeNote">No text changes to show.</p>
                      )}
                      <GitPatch label="Staged" patch={patch.result?.staged} />
                      <GitPatch label="Working tree" patch={patch.result?.working} />
                      <GitPatch label="Untracked file" patch={patch.result?.untracked} />
                    </>
                  )}
                </div>
              )}
              {tab === 'checkpoints' && (
                <div className="codeScroll codeHistory">
                  {!file ? (
                    <p className="codeNote">Open a file to see its checkpoints.</p>
                  ) : (
                    <>
                      <div className="codeActions">
                        <strong title={file.path}>{file.path}</strong>
                      </div>
                      <form className="codeActions" onSubmit={saveCheckpoint}>
                        <input
                          aria-label="Checkpoint name"
                          placeholder="Name this checkpoint"
                          maxLength={100}
                          value={label}
                          onChange={(event) => setLabel(event.target.value)}
                        />
                        <button className="btn" type="submit" disabled={working || dirty}>
                          Create checkpoint
                        </button>
                      </form>
                      {dirty && (
                        <p className="codeNote">
                          Save or discard your draft before creating or restoring a checkpoint.
                        </p>
                      )}
                      {history?.length === 0 && <p className="codeNote">No checkpoints for this file.</p>}
                      {!!history?.length && (
                        <ul className="codeGit">
                          {history.map((record) => (
                            <li key={record.id}>
                              <button
                                type="button"
                                disabled={working}
                                onClick={() => previewCheckpoint(record)}
                              >
                                <span>{record.label}</span>
                                <small>{new Date(record.created).toLocaleString()}</small>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                      {checkpoint && (
                        <>
                          <p className="codeNote">Current file compared with {checkpoint.record.label}.</p>
                          <CheckpointDiff preview={checkpoint.result} theme={theme} filename={file.path} />
                          <button
                            className="btn"
                            type="button"
                            disabled={working || dirty || suspended}
                            onClick={restoreCheckpoint}
                          >
                            Restore checkpoint
                          </button>
                        </>
                      )}
                    </>
                  )}
                </div>
              )}
              {tab === 'tests' && (
                <form className="codeScroll codeTest" onSubmit={openTerminal}>
                  <h2>
                    <Terminal size={16} />
                    Run tests in Terminal
                  </h2>
                  {scope.terminal ? (
                    <>
                      <label htmlFor="code-test-command">Test command</label>
                      <input
                        id="code-test-command"
                        placeholder="npm test"
                        value={command}
                        maxLength={4000}
                        onChange={(event) => setCommand(event.target.value)}
                      />
                      <button type="submit" className="btn">
                        Open command in Terminal
                      </button>
                      <p className="codeNote">Review the command in Terminal and run it when ready.</p>
                    </>
                  ) : (
                    <p className="codeNote">
                      Choose this folder as the current chat’s project to open its Terminal here.
                    </p>
                  )}
                </form>
              )}
              {status && (
                <p className="codeStatus" role="status">
                  {status}
                </p>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  )
}
