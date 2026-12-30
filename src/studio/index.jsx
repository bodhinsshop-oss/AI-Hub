import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowUpRight,
  Braces,
  Download,
  FilePlus2,
  FileText,
  FlaskConical,
  History,
  Import,
  Play,
  Square,
  X,
} from 'lucide-react'
import { useHub } from '../ui.jsx'
import { Chart, RichMessage } from './RichMessage.jsx'

export { RichMessage } from './RichMessage.jsx'

const formats = [
  ['docx', 'Word (.docx)'],
  ['pdf', 'PDF (.pdf)'],
  ['pptx', 'PowerPoint (.pptx)'],
  ['xlsx', 'Excel (.xlsx)'],
]
const languages = [
  ['markdown', 'Markdown'],
  ['text', 'Plain text'],
  ['html', 'HTML + JS'],
  ['javascript', 'JavaScript'],
  ['typescript', 'TypeScript'],
  ['python', 'Python'],
  ['json', 'JSON'],
  ['css', 'CSS'],
  ['csv', 'CSV'],
  ['mermaid', 'Mermaid'],
  ['bash', 'Shell'],
]
const analysisExample = `# Import a CSV and read it as data.csv.
# chart(labels, values, "Title") draws a bar chart.

values = [12, 19, 8]
print("Total:", sum(values))
chart(["North", "West", "South"], values, "Orders")`
const csvExample = `import csv
from collections import Counter

with open("data.csv", newline="", encoding="utf-8") as file:
    reader = csv.DictReader(file)
    first_column = reader.fieldnames[0]
    counts = Counter(row[first_column] for row in reader)
    common = counts.most_common(12)

print("Rows:", counts.total())
print("First column:", first_column)
if common:
    chart([label for label, _ in common], [count for _, count in common], "Most common values")`

async function invoke(action, payload) {
  const response = await window.hub.invoke('studio:' + action, payload)
  if (!response?.ok) throw new Error(response?.error || 'Studio could not complete this action.')
  return response.value
}

function normalizeLanguage(value) {
  const language = value?.toLowerCase() || 'markdown'
  return (
    { md: 'markdown', js: 'javascript', ts: 'typescript', htm: 'html', py: 'python', txt: 'text' }[
      language
    ] || language
  )
}

function makeDraft(initial) {
  return {
    id: globalThis.crypto.randomUUID(),
    title: initial?.title || 'Untitled',
    language: normalizeLanguage(initial?.language),
    text: String(initial?.text || '').slice(0, 200000),
    revisions: [],
  }
}

function editWithTabs(event, setter, text) {
  if (event.key !== 'Tab' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return
  const editor = event.currentTarget
  const { selectionStart, selectionEnd } = editor
  // An empty editor leaves Tab available for ordinary keyboard navigation.
  if (!text || selectionStart === selectionEnd) return
  event.preventDefault()
  setter(text.slice(0, selectionStart) + '  ' + text.slice(selectionEnd))
  requestAnimationFrame(() => editor.setSelectionRange(selectionStart + 2, selectionStart + 2))
}

function Language({ value, onChange }) {
  const options = languages.some(([id]) => id === value) ? languages : [...languages, [value, value]]
  return (
    <select aria-label="Canvas language" value={value} onChange={(event) => onChange(event.target.value)}>
      {options.map(([id, label]) => (
        <option key={id} value={id}>
          {label}
        </option>
      ))}
    </select>
  )
}

function usePreviewBounds(node, html, suspend, report) {
  const sent = useRef('')
  const mounted = useRef(false)
  useLayoutEffect(() => {
    const element = node.current
    if (!element || suspend) {
      sent.current = ''
      if (mounted.current) invoke('preview', {}).catch(() => {})
      return
    }
    mounted.current = true
    let frame
    let active = true
    let errorReported = false
    function measure() {
      const rect = element.getBoundingClientRect()
      const px = Math.max(0, rect.left)
      const py = Math.max(0, rect.top)
      const right = Math.min(window.innerWidth, rect.right)
      const bottom = Math.min(window.innerHeight, rect.bottom)
      const samples = [
        [(px + right) / 2, (py + bottom) / 2],
        [px + 2, py + 2],
        [right - 2, py + 2],
        [px + 2, bottom - 2],
        [right - 2, bottom - 2],
      ]
      const clear =
        right - px >= 32 &&
        bottom - py >= 32 &&
        !document.hidden &&
        samples.every(([x, y]) => element.contains(document.elementFromPoint(x, y)))
      const bounds = clear
        ? {
            x: Math.ceil(px),
            y: Math.ceil(py),
            width: Math.floor(right - px),
            height: Math.floor(bottom - py),
          }
        : null
      const signature = JSON.stringify([bounds, bounds && html])
      if (signature !== sent.current) {
        sent.current = signature
        invoke('preview', bounds ? { bounds, html } : {}).catch((error) => {
          if (active && !errorReported) {
            errorReported = true
            report(error.message)
          }
        })
      }
    }
    function schedule() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(measure)
    }
    const resize = new ResizeObserver(schedule)
    resize.observe(element)
    const mutations = new MutationObserver(schedule)
    mutations.observe(document.body, {
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden'],
      childList: true,
      subtree: true,
    })
    window.addEventListener('resize', schedule)
    document.addEventListener('scroll', schedule, true)
    document.addEventListener('visibilitychange', schedule)
    schedule()
    return () => {
      active = false
      cancelAnimationFrame(frame)
      resize.disconnect()
      mutations.disconnect()
      window.removeEventListener('resize', schedule)
      document.removeEventListener('scroll', schedule, true)
      document.removeEventListener('visibilitychange', schedule)
    }
  }, [node, html, suspend, report])
  useEffect(
    () => () => {
      if (mounted.current) invoke('preview-close').catch(() => {})
    },
    [],
  )
}

function WebPreview({ html, suspended, report }) {
  const viewport = useRef(null)
  const [shown, setShown] = useState(html)
  useEffect(() => {
    const timer = setTimeout(() => setShown(html), 350)
    return () => clearTimeout(timer)
  }, [html])
  usePreviewBounds(viewport, shown, suspended, report)
  return (
    <div className="studioWebViewport" ref={viewport} aria-label="Isolated web app preview">
      <span>{suspended ? 'Preview paused' : 'Preparing preview…'}</span>
    </div>
  )
}

function Canvas({ initial, hub, suspended, privateCanvas }) {
  const [draft, setDraft] = useState(() => makeDraft(initial))
  const [list, setList] = useState([])
  const [revisionId, setRevisionId] = useState('')
  const [view, setView] = useState('split')
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [format, setFormat] = useState('docx')
  const [exporting, setExporting] = useState(false)
  const [loading, setLoading] = useState(false)
  const [enabledWeb, setEnabledWeb] = useState(false)
  const [confirmSave, setConfirmSave] = useState(false)
  const persisted = useRef(null)
  const writeQueue = useRef(Promise.resolve())
  const timer = useRef(null)
  const draftRef = useRef(draft)
  const edited = useRef(!!initial?.text)
  const alive = useRef(true)

  function update(change) {
    edited.current = true
    const next = { ...draftRef.current, ...change }
    draftRef.current = next
    setDraft(next)
  }

  async function persist(next, checkpoint = false, updateView = true) {
    const { id, text, title, language } = next
    if (
      !checkpoint &&
      persisted.current?.id === id &&
      persisted.current.text === text &&
      persisted.current.language === language &&
      persisted.current.title === title
    )
      return true
    try {
      const write = writeQueue.current.then(() => invoke('put', { id, text, title, language, checkpoint }))
      writeQueue.current = write.catch(() => {})
      const saved = await write
      if (!alive.current || !updateView) return true
      setList((items) => [{ id, title: saved.title }, ...items.filter((item) => item.id !== id)])
      if (draftRef.current.id === id) {
        persisted.current = { id, text, title, language }
        const withHistory = { ...draftRef.current, revisions: saved.revisions }
        draftRef.current = withHistory
        setDraft(withHistory)
        if (
          checkpoint ||
          (withHistory.text === text && withHistory.title === title && withHistory.language === language)
        ) {
          setStatus(checkpoint ? 'Revision saved' : 'Draft saved')
        }
        setError('')
      }
      return true
    } catch (failure) {
      if (alive.current && updateView) setError(failure.message)
      return false
    }
  }

  useEffect(() => {
    alive.current = true
    if (!privateCanvas)
      invoke('list')
        .then((results) => {
          if (alive.current)
            setList((items) => [
              ...items,
              ...results.filter((item) => !items.some((existing) => existing.id === item.id)),
            ])
        })
        .catch((failure) => {
          if (alive.current) setError(failure.message)
        })
    return () => {
      alive.current = false
      clearTimeout(timer.current)
      if (!privateCanvas && edited.current) void persist(draftRef.current, false, false)
    }
  }, [])
  useEffect(() => {
    if (privateCanvas || !edited.current) return
    clearTimeout(timer.current)
    timer.current = setTimeout(() => void persist(draftRef.current), 420)
    return () => clearTimeout(timer.current)
  }, [draft.id, draft.title, draft.text, draft.language])

  async function switchTo(id) {
    clearTimeout(timer.current)
    setLoading(true)
    if (!privateCanvas && edited.current && !(await persist(draftRef.current))) {
      setLoading(false)
      return
    }
    try {
      const next = id ? await invoke('get', { id }) : makeDraft()
      draftRef.current = next
      persisted.current = id ? next : null
      edited.current = false
      setDraft(next)
      setRevisionId('')
      setConfirmSave(false)
      setEnabledWeb(false)
      setStatus('')
      setError('')
    } catch (failure) {
      setError(failure.message)
    } finally {
      setLoading(false)
    }
  }

  async function exportContent(active) {
    setError('')
    setExporting(true)
    try {
      const file = await invoke('export', { title: active.title, text: active.text, format })
      if (file) {
        setStatus('Saved ' + file.name)
        if (file.libraryError) setError(file.libraryError)
      }
    } catch (failure) {
      setError(failure.message)
    } finally {
      setExporting(false)
    }
  }

  const revision = draft.revisions.find((item) => item.id === revisionId)
  const active = revision || draft
  const hasWeb = active.language === 'html'
  const isWriting = ['markdown', 'mermaid'].includes(active.language)
  let previewText = active.text
  if (active.language === 'mermaid' || (!isWriting && active.language !== 'text')) {
    const fence = active.text.match(/`+/g)?.reduce((max, match) => Math.max(max, match.length), 2) || 2
    const tag = '`'.repeat(fence + 1)
    previewText = tag + active.language + '\n' + active.text + '\n' + tag
  }
  return (
    <div className="studioCanvas">
      <div className="studioToolbar studioCanvasPicker">
        {!privateCanvas && (
          <select
            aria-label="Saved canvases"
            value={list.some((item) => item.id === draft.id) ? draft.id : ''}
            disabled={loading}
            onChange={(event) => void switchTo(event.target.value)}
          >
            <option value="">{'New canvas'}</option>
            {list.map((item) => (
              <option value={item.id} key={item.id}>
                {item.title}
              </option>
            ))}
          </select>
        )}
        <button type="button" onClick={() => void switchTo('')} disabled={loading}>
          <FilePlus2 size={15} /> New
        </button>
        <button
          type="button"
          onClick={() => {
            clearTimeout(timer.current)
            edited.current = true
            if (privateCanvas) setConfirmSave(true)
            else void persist(draftRef.current, true)
          }}
          disabled={loading || !!revision}
        >
          <History size={15} /> {privateCanvas ? 'Save to Canvas' : 'Save revision'}
        </button>
      </div>
      {confirmSave && (
        <div
          className="studioToolbar studioPrivateSave"
          role="group"
          aria-label="Confirm saving from temporary chat"
        >
          <span>Save a copy in your regular canvases?</span>
          <button
            type="button"
            className="studioPrimary"
            onClick={() => {
              setConfirmSave(false)
              void persist(draftRef.current, true)
            }}
          >
            Save copy
          </button>
          <button type="button" onClick={() => setConfirmSave(false)}>
            Cancel
          </button>
        </div>
      )}
      <div className="studioToolbar">
        <input
          aria-label="Canvas title"
          maxLength={100}
          value={active.title}
          readOnly={!!revision}
          disabled={loading}
          onChange={(event) => update({ title: event.target.value })}
        />
        <Language
          value={active.language}
          onChange={(value) => {
            if (!revision) {
              update({ language: value })
              setEnabledWeb(false)
            }
          }}
        />
        {draft.revisions.length > 0 && (
          <select
            aria-label="Canvas revision"
            value={revisionId}
            onChange={(event) => {
              setRevisionId(event.target.value)
              setEnabledWeb(false)
            }}
          >
            <option value="">Current draft</option>
            {draft.revisions.map((item, index) => (
              <option value={item.id} key={item.id}>
                {'Revision ' +
                  (draft.revisions.length - index) +
                  ' · ' +
                  new Date(item.updated).toLocaleString()}
              </option>
            ))}
          </select>
        )}
        {revision && (
          <button
            type="button"
            disabled={loading}
            onClick={() => {
              if (privateCanvas) {
                update({ text: revision.text, language: revision.language, title: revision.title })
                setRevisionId('')
                setEnabledWeb(false)
                return
              }
              if (
                !persisted.current ||
                draft.text !== revision.text ||
                draft.language !== revision.language ||
                draft.title !== revision.title
              ) {
                setLoading(true)
                void persist(draftRef.current, true)
                  .then((ok) => {
                    if (!ok) return
                    update({ text: revision.text, language: revision.language, title: revision.title })
                    setRevisionId('')
                    setEnabledWeb(false)
                    setStatus('Revision restored to the draft')
                  })
                  .finally(() => setLoading(false))
              } else setRevisionId('')
            }}
          >
            Restore
          </button>
        )}
      </div>
      <div className="studioToolbar studioViewBar">
        <div className="studioSegments" aria-label="Canvas view">
          {[
            ['edit', 'Edit'],
            ['split', 'Split'],
            ['preview', 'Preview'],
          ].map(([id, label]) => (
            <button type="button" key={id} aria-pressed={view === id} onClick={() => setView(id)}>
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          disabled={!active.text.trim() || !hub?.insertDraft}
          onClick={() => hub.insertDraft(active.text)}
        >
          <ArrowUpRight size={15} /> To chat
        </button>
      </div>
      <div className={'studioWorkspace studioWorkspace-' + view}>
        {view !== 'preview' && (
          <textarea
            className={'studioEditor' + (isWriting ? ' studioWriting' : '')}
            spellCheck={isWriting}
            aria-label="Canvas source"
            maxLength={200000}
            readOnly={!!revision}
            disabled={loading}
            placeholder={
              active.language === 'html' ? 'Add your HTML, CSS and script here…' : 'Start writing…'
            }
            value={active.text}
            onChange={(event) => {
              if (!privateCanvas) setStatus('Saving draft…')
              update({ text: event.target.value })
            }}
            onKeyDown={(event) => {
              if (!revision && !isWriting) editWithTabs(event, (text) => update({ text }), active.text)
            }}
          />
        )}
        {view !== 'edit' && (
          <div className="studioOutput">
            {hasWeb ? (
              enabledWeb && active.text.trim() ? (
                <WebPreview html={active.text} suspended={suspended || exporting} report={setError} />
              ) : (
                <div className="studioEmpty">
                  <Braces size={23} />
                  <button type="button" disabled={!active.text.trim()} onClick={() => setEnabledWeb(true)}>
                    <Play size={14} /> Start live preview
                  </button>
                  <p>Runs locally in an isolated browser.</p>
                </div>
              )
            ) : active.text.trim() ? (
              active.language === 'text' ? (
                <div className="studioPlain">{active.text}</div>
              ) : (
                <RichMessage text={previewText} />
              )
            ) : (
              <div className="studioEmpty">
                <FileText size={23} />
                <p>Preview appears as you write.</p>
              </div>
            )}
          </div>
        )}
      </div>
      <div className="studioToolbar studioFooter">
        <select aria-label="Export format" value={format} onChange={(event) => setFormat(event.target.value)}>
          {formats.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="studioPrimary"
          disabled={exporting || !active.text.trim()}
          onClick={() => void exportContent(active)}
        >
          <Download size={15} /> {exporting ? 'Exporting…' : 'Export'}
        </button>
        <span className="studioStatus" role="status">
          {status}
        </span>
      </div>
      {error && (
        <p className="studioError" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

function Analysis({ initial, hub }) {
  const [code, setCode] = useState(
    initial?.language === 'python' && initial?.text ? initial.text : analysisExample,
  )
  const [csv, setCsv] = useState(null)
  const [busy, setBusy] = useState(false)
  const [importing, setImporting] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const running = useRef(0)
  useEffect(
    () => () => {
      if (running.current) invoke('python-cancel').catch(() => {})
    },
    [],
  )

  async function importCsv() {
    setImporting(true)
    setError('')
    try {
      const selected = await invoke('csv')
      if (selected) {
        setCsv(selected)
        if (!code.trim() || code === analysisExample) setCode(csvExample)
      }
    } catch (failure) {
      setError(failure.message)
    } finally {
      setImporting(false)
    }
  }

  async function run() {
    const id = ++running.current
    setBusy(true)
    setError('')
    setResult(null)
    try {
      const value = await invoke('python', { code, csv: csv?.text })
      if (running.current === id) setResult(value)
    } catch (failure) {
      if (running.current === id) setError(failure.message)
    } finally {
      if (running.current === id) {
        setBusy(false)
        running.current = 0
      }
    }
  }

  async function stop() {
    running.current++
    try {
      await invoke('python-cancel')
      setError('')
      setResult({ output: 'Python stopped.' })
    } catch (failure) {
      setError(failure.message)
    } finally {
      running.current = 0
      setBusy(false)
    }
  }

  return (
    <div className="studioAnalysis">
      <div className="studioToolbar">
        <button type="button" disabled={importing || busy} onClick={() => void importCsv()}>
          <Import size={15} /> {importing ? 'Importing…' : 'Import CSV'}
        </button>
        <button
          type="button"
          className="studioPrimary"
          disabled={!code.trim() || busy}
          onClick={() => void run()}
        >
          <Play size={15} /> {busy ? 'Running…' : 'Run Python'}
        </button>
        {busy && (
          <button type="button" onClick={() => void stop()}>
            <Square size={14} /> Stop
          </button>
        )}
      </div>
      {csv && (
        <details className="studioCsv">
          <summary>
            {csv.name} · {csv.rows.toLocaleString()} rows
          </summary>
          <div className="studioToolbar">
            <span>
              Available in Python as <code>data.csv</code>.
            </span>
            <button type="button" disabled={busy} onClick={() => setCsv(null)}>
              <X size={14} /> Remove
            </button>
          </div>
          <div className="tableWrap" tabIndex={0} aria-label="CSV preview">
            <table>
              <thead>
                <tr>
                  {csv.preview[0].map((cell, index) => (
                    <th scope="col" key={index}>
                      {cell}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {csv.preview.slice(1).map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    {row.map((cell, index) => (
                      <td key={index}>{cell}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
      <div className="studioWorkspace studioAnalysisGrid">
        <textarea
          className="studioEditor"
          spellCheck={false}
          aria-label="Python code"
          value={code}
          maxLength={200000}
          onChange={(event) => setCode(event.target.value)}
          onKeyDown={(event) => editWithTabs(event, setCode, code)}
        />
        <div className="studioOutput">
          {busy ? (
            <div className="studioEmpty" role="status">
              <p>Running locally…</p>
            </div>
          ) : result ? (
            <div className="studioAnalysisResult">
              {result.output && <pre>{result.output}</pre>}
              {result.chart && <Chart {...result.chart} />}
              {result.error && <pre className="studioError">{result.error}</pre>}
              {!result.output && !result.chart && !result.error && (
                <p className="studioHint">Finished. Use print() or chart() to display a result.</p>
              )}
            </div>
          ) : (
            <div className="studioEmpty">
              <FlaskConical size={23} />
              <p>Python output and charts appear here.</p>
            </div>
          )}
        </div>
      </div>
      <div className="studioToolbar studioFooter">
        <span className="studioHint">Python standard library · Offline</span>
        <button
          type="button"
          disabled={!result?.output || !hub?.insertDraft}
          onClick={() => hub.insertDraft(result.output)}
        >
          <ArrowUpRight size={15} /> Output to chat
        </button>
      </div>
      {error && (
        <p className="studioError" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

export function Studio({ initial, suspended = false }) {
  const hub = useHub()
  const [tab, setTab] = useState(initial?.tab === 'analysis' ? 'analysis' : 'canvas')
  const key = JSON.stringify([initial?.title, initial?.language, initial?.text, initial?.tab])
  useEffect(() => {
    setTab(initial?.tab === 'analysis' ? 'analysis' : 'canvas')
  }, [key])
  return (
    <section className="studio" aria-label="Studio">
      <div className="studioToolbar studioTabs" role="group" aria-label="Studio tool">
        <button type="button" aria-pressed={tab === 'canvas'} onClick={() => setTab('canvas')}>
          <Braces size={15} /> Canvas
        </button>
        <button type="button" aria-pressed={tab === 'analysis'} onClick={() => setTab('analysis')}>
          <FlaskConical size={15} /> Analysis
        </button>
      </div>
      <div className="studioTool" hidden={tab !== 'canvas'}>
        <Canvas
          key={key + (hub?.t?.temporary ? hub.t.id : '')}
          privateCanvas={!!hub?.t?.temporary}
          initial={initial?.tab === 'analysis' ? undefined : initial}
          hub={hub}
          suspended={suspended || tab !== 'canvas'}
        />
      </div>
      <div className="studioTool" hidden={tab !== 'analysis'}>
        <Analysis key={key} initial={initial} hub={hub} />
      </div>
    </section>
  )
}
