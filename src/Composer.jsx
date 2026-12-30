import React, { useEffect, useRef, useState, useLayoutEffect } from 'react'
import {
  AudioLines,
  Camera,
  Globe,
  LayoutGrid,
  ArrowUp,
  Paperclip,
  Plus,
  Check,
  FileText,
  X,
  Pause,
  Play,
  Square,
  ArrowUpRight,
  AlertTriangle,
  Search,
  Sparkles,
  ShieldCheck,
  WandSparkles,
  ChevronDown,
  ChevronRight,
  TerminalSquare,
} from 'lucide-react'
import {
  cx,
  useHub,
  IconButton,
  modeInfo,
  ProviderMark,
  priceType,
  Modal,
  formatModel,
  RouteMark,
} from './ui.jsx'
import { constraint } from '../desktop/policy.mjs'
import { CanopyButton, CanopyPanel } from './Canopy.jsx'

const drafts = new Map()

// Keep unsent text and file details in this window only. The main process
// needs just the chat IDs to avoid pruning a draft as an empty conversation.
export function pendingDrafts() {
  const labels = new Map()
  for (const [id, draft] of drafts) {
    const label = draft.text.trim().slice(0, 72).replace(/\s+/g, ' ') || draft.files[0]?.name
    if (label || draft.files.length) labels.set(id, 'Draft · ' + (label || 'Attachment'))
  }
  return labels
}

export function ChatMode({ chat, close }) {
  const { models, data, invoke, open } = useHub()
  const local = chat.localOnly || data.projects.find((p) => p.id === chat.projectId)?.localOnly
  const [mode, setMode] = useState(chat.mode)
  const [q, setQ] = useState('')
  const [picks, setPicks] = useState({
    manual: chat.mode === 'manual' ? chat.selected : [],
    compare: chat.mode === 'compare' ? chat.selected : [],
    team: chat.mode === 'team' ? chat.selected : [],
  })
  const [saving, setSaving] = useState(false)
  const multi = mode === 'compare' || mode === 'team'
  const selected = picks[mode] || []
  const canSave =
    mode === 'auto' ||
    ((mode === 'manual' ? selected.length === 1 : selected.length !== 1) &&
      selected.every((key) => {
        const m = models.find((m) => m.key === key)
        return m && !constraint(m, data.settings, local)
      }))
  const normalized = q.trim().toLowerCase()
  const filtered = models.filter((m) =>
    (m.name + ' ' + m.providerName + ' ' + m.id).toLowerCase().includes(normalized),
  )
  const groups = data.providers
    .map((p) => ({ p, list: filtered.filter((m) => m.provider === p.id) }))
    .filter((g) => g.list.length)
  const setSelected = (keys) => setPicks((prev) => ({ ...prev, [mode]: keys }))
  async function save() {
    setSaving(true)
    if (await invoke('thread', { id: chat.id, mode, selected })) close()
    else setSaving(false)
  }
  return (
    <Modal
      title="Chat mode"
      onClose={close}
      className={cx('modelDialog', mode !== 'auto' && 'withModels')}
      footer={
        <>
          {mode !== 'auto' && (
            <button className="btn plain" onClick={() => open('settings', 'Connections')}>
              <Plus />
              Connections
            </button>
          )}
          <button className="btn primary" disabled={!canSave || saving} onClick={save}>
            Save mode
          </button>
        </>
      }
    >
      <div className="chatModeGrid" role="group" aria-label="Chat mode options">
        {Object.entries(modeInfo).map(([key, [Icon, title, desc]]) => (
          <button
            key={key}
            type="button"
            className={cx(key === mode && 'selected')}
            aria-pressed={key === mode}
            onClick={() => setMode(key)}
          >
            <Icon />
            <span>
              <b>{title}</b>
              <small>{desc}</small>
            </span>
          </button>
        ))}
      </div>
      {mode !== 'auto' && (
        <>
          <div className="searchInput">
            <Search />
            <input
              aria-label="Find a model"
              placeholder="Search models or providers"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <div className="modelList">
            {multi && (
              <button
                className={cx('modelRow', 'autoPick', !selected.length && 'picked')}
                aria-pressed={!selected.length}
                onClick={() => setSelected([])}
              >
                <span className="autoIcon">
                  <Sparkles />
                </span>
                <span>
                  <b>Choose automatically</b>
                  <small>Let Auto pick the participants</small>
                </span>
                {!selected.length && <Check />}
              </button>
            )}
            {multi && (
              <p className="subtle">
                Select at least two models to pick the participants yourself.
                {mode === 'team' && ' The first one writes the final answer.'}
              </p>
            )}
            {selected.some((key) => !models.some((m) => m.key === key)) && (
              <button
                className="btn plain"
                onClick={() => setSelected(selected.filter((key) => models.some((m) => m.key === key)))}
              >
                Remove disconnected models
              </button>
            )}
            {groups.map(({ p, list }) => (
              <div key={p.id} className="modelGroup">
                <h4>
                  <ProviderMark type={p.type} size={21} />
                  {p.name}
                </h4>
                {list.map((m) => {
                  const blocked = constraint(m, data.settings, local)
                  const index = selected.indexOf(m.key)
                  return (
                    <button
                      key={m.key}
                      className={cx('modelRow', index >= 0 && 'picked')}
                      aria-pressed={index >= 0}
                      disabled={!!blocked && index < 0}
                      onClick={() =>
                        setSelected(
                          index >= 0
                            ? selected.filter((key) => key !== m.key)
                            : multi
                              ? [...selected, m.key]
                              : [m.key],
                        )
                      }
                    >
                      <span>
                        <b title={m.id}>{formatModel(m)}</b>
                        <small>
                          {blocked ||
                            priceType[m.billing] +
                              (m.loaded ? ' · In memory' : '') +
                              (m.sizeBytes ? ' · ' + (m.sizeBytes / 1e9).toFixed(1) + ' GB' : '')}
                        </small>
                      </span>
                      {multi ? (
                        <span className="number">{index >= 0 ? index + 1 : ''}</span>
                      ) : (
                        index >= 0 && <Check />
                      )}
                    </button>
                  )
                })}
              </div>
            ))}
            {!groups.length && (
              <p className="subtle">
                {normalized ? 'No models match that search.' : 'Connect a provider to choose a model.'}
              </p>
            )}
          </div>
        </>
      )}
    </Modal>
  )
}

export function Composer() {
  const { composer, openPanel, notify, panel } = useHub()
  const [importing, setImporting] = useState(false),
    [over, setOver] = useState(false)
  const { data, t, project, local, models, running, invoke, open, terminal, modal, canopy, setCanopy } =
    useHub()
  const [text, setText] = useState(drafts.get(t.id)?.text || ''),
    [files, setFiles] = useState(drafts.get(t.id)?.files || [])
  const assistant = data.assistants?.find((x) => x.id === t.assistantId)
  const [tools, setTools] = useState(drafts.get(t.id)?.tools ?? assistant?.tools ?? !!project)
  useEffect(() => {
    if (assistant) setTools(!!assistant.tools)
  }, [t.assistantId])
  const canUseCanopy = data.platform === 'win32'
  function insertCanopy(value, origin) {
    const label = origin === 'local' ? 'Screen text from Canopy' : 'Gemini Live reply from Canopy'
    const reference =
      label +
      ' (reference only)\n' +
      value
        .split(/\r?\n/)
        .map((line) => '> ' + line)
        .join('\n')
    setText((previous) => (previous ? previous + '\n\n' + reference : reference))
    setCanopy(false)
  }
  const preflight = data.settings.preflight !== false
  const [sending, setSending] = useState(false)
  const [route, setRoute] = useState(null)
  const input = useRef()
  const latestInvoke = useRef(invoke)
  useLayoutEffect(() => {
    latestInvoke.current = invoke
  }, [invoke])
  useLayoutEffect(() => {
    const active = {
      id: t.id,
      insert(value) {
        setText((prev) => (prev ? prev + '\n\n' : '') + String(value))
        setCanopy(false)
        requestAnimationFrame(() => input.current?.focus())
      },
      updateAttachment(item) {
        setFiles((prev) => prev.map((f) => (f.id === item.id ? item : f)))
      },
      attach(items) {
        if (!Array.isArray(items) || !items.length) return
        setFiles((prev) => [...prev, ...items])
        setCanopy(false)
        requestAnimationFrame(() => input.current?.focus())
      },
    }
    composer.current = active
    return () => {
      if (composer.current === active) composer.current = null
    }
  }, [t.id])
  useEffect(() => {
    const live = new Set(data.threads.map((x) => x.id))
    for (const [id, draft] of drafts)
      if (!live.has(id)) {
        for (const f of draft.files || []) invoke('detach', { id: f.id })
        drafts.delete(id)
      }
  }, [data.threads.length, t.id])
  const empty = !t.turns.length
  const main = t.turns.findLast(
    (x) => x.kind === 'main' && ['running', 'paused', 'clarify'].includes(x.status),
  )
  const paused = main?.status === 'paused' || main?.status === 'clarify'
  const selected = t.mode === 'auto' ? [] : t.selected
  const current = selected.map((key) => models.find((m) => m.key === key)).filter(Boolean)
  const busy = data.providers.some((p) => p.status === 'checking')
  const disabled =
    selected.length > 0 &&
    (current.length !== selected.length || current.some((m) => constraint(m, data.settings, local)))
  const allOff = !busy && !models.some((m) => !constraint(m, data.settings, local))
  const previewKey = JSON.stringify({
    prompt: text.trim(),
    modelKeys: models.map((m) => [m.key, m.loaded, m.context, m.access]),
    ratings: data.observations,
    rules: data.settings.rules,
    memory: data.settings.memory,
    instructions: project?.instructions,
    preflight,
    attachments: files.map((f) => [f.id, f.textOnly, f.size]),
    tools,
    local,
    mode: t.mode,
    selected,
    running,
    activeTask: main && [main.id, main.status, main.changes.length, main.actions.length, main.pauseAfter],
    latestTurn: t.turns.at(-1)?.id,
    limits: [data.settings.maxOutput, data.settings.tokenCap, data.settings.paidCap],
    usage: data.usage,
  })
  useEffect(() => {
    if (!text.trim() || (!running && (disabled || allOff))) return
    let active = true
    const timer = setTimeout(async () => {
      const value = await latestInvoke.current(
        'preview',
        { id: t.id, text, files: files.map((f) => f.id), tools },
        { quiet: true },
      )
      if (active && value) setRoute({ key: previewKey, value })
    }, 220)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [previewKey, text, files, running, disabled, allOff, t.id, tools])
  useLayoutEffect(() => {
    const el = input.current
    if (!el) return
    el.style.height = '0'
    el.style.height = Math.min(el.scrollHeight, Math.max(92, window.innerHeight * 0.22)) + 'px'
  }, [text, empty, canopy])
  useEffect(() => {
    if (!terminal && !modal) input.current?.focus()
  }, [t.id, terminal, canopy])
  useLayoutEffect(() => {
    drafts.set(t.id, { text, files, tools })
  }, [text, files, tools, t.id])
  async function send() {
    if (!text.trim() || sending || importing) return
    if (!running && (disabled || allOff || (t.mode === 'manual' && !selected.length))) {
      if (allOff && !disabled) open('settings', 'Connections')
      else open('mode', t.id)
      return
    }
    setSending(true)
    const result = await invoke('send', { id: t.id, text, files: files.map((f) => f.id), tools })
    setSending(false)
    if (result !== false) {
      const saved = drafts.get(t.id)
      if (saved?.text === text && saved.files === files) drafts.set(t.id, { text: '', files: [], tools })
      setText((value) => (value === text ? '' : value))
      setFiles((current) => current.filter((file) => !files.some((sent) => sent.id === file.id)))
      input.current?.focus()
    }
  }
  async function attach(raw = null) {
    if (importing) return
    const target = composer.current
    setImporting(true)
    try {
      const files = raw ? Array.from(raw) : null
      if (files && (files.length > 8 || files.reduce((s, f) => s + f.size, 0) > 128 * 1024 * 1024))
        throw new Error('Drop up to 8 files totalling 128 MB at a time.')
      const payload = { temporary: !!t.temporary, id: t.id }
      if (files)
        payload.files = await Promise.all(
          files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })),
        )
      const items = await invoke(files ? 'media:drop' : 'media:pick', payload)
      if (!items?.length) return
      if (target === composer.current) target.attach(items)
      else {
        for (const f of items) invoke('detach', { id: f.id })
        notify('Chat changed. Attach the files again in the intended chat.')
      }
      const warnings = items.flatMap((f) => f.warnings || [])
      if (warnings.length) notify(warnings.join(' ').slice(0, 380))
    } catch (error) {
      notify(error.message)
    } finally {
      setImporting(false)
      setOver(false)
    }
  }
  const followup = t.followups?.find((x) => !main || x.parent === main.id)
  const control = (action) => invoke('control', { id: t.id, action, followup: followup?.id })
  const preview = route?.key === previewKey && route.value
  const routes = preview?.models || []
  const nextAction = {
    side: 'Side question',
    steer: 'Change task',
    pause: preview?.afterStep ? 'Pause after this step' : 'Pause task',
    stop: 'Stop all work',
    continue: preview?.paused ? 'Resume task' : 'Keep working',
    clarify: 'Choose how to send',
  }[preview?.intent]
  const showSetup = empty && !data.settings.setup && !terminal && !canopy
  const [ModeIcon, modeName] = modeInfo[t.mode]
  return (
    <div
      className={cx('composerZone', over && 'wsOver')}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setOver(true)
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOver(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        if (e.dataTransfer.files.length) attach(e.dataTransfer.files)
      }}
      onPaste={(e) => {
        if (e.clipboardData.files.length) {
          e.preventDefault()
          attach(e.clipboardData.files)
        }
      }}
    >
      {(importing || over) && (
        <div className="wsImport" role="status">
          {over
            ? 'Drop files to attach'
            : t.temporary
              ? 'Reading locally for this chat…'
              : 'Reading files into your library…'}
        </div>
      )}
      {followup && (
        <div className="runBar attention" role="status">
          <span title={[followup.text, ...(followup.files || []).map((f) => f.name)].join('\n')}>
            “{followup.text.slice(0, 48)}
            {followup.text.length > 48 ? '…' : ''}”
            {!!followup.files?.length && ' · ' + followup.files.length + ' attached'}
          </span>
          <button onClick={() => control('side')}>{main ? 'Side question' : 'Send follow-up'}</button>
          {main && <button onClick={() => control('steer')}>Change task</button>}
          <button onClick={() => control('discard')}>Discard</button>
        </div>
      )}
      {running && main && (
        <div className={cx('runBar', paused && 'attention')}>
          {paused ? (
            <>
              <span>Paused · Resume from the latest instructions</span>
              <button onClick={() => control('resume')}>
                <Play />
                Resume
              </button>
            </>
          ) : (
            <>
              <span className="pulseDot" />
              <span>
                {main.pauseAfter
                  ? 'Pausing after this step'
                  : main.preflight?.status === 'checking'
                    ? (main.preflight.model || 'PreFlight') + ' is editing'
                    : (main.replies.at(-1)?.model || 'Auto') + ' is working'}
              </span>
              <IconButton label="Pause task" onClick={() => control('pause')}>
                <Pause />
              </IconButton>
            </>
          )}
          <IconButton label="Stop all work" onClick={() => control('stop')}>
            <Square fill="currentColor" />
          </IconButton>
        </div>
      )}
      {running && !main && (
        <div className="runBar">
          <span>Finishing side questions</span>
          <button onClick={() => control('stop')}>Stop helpers</button>
        </div>
      )}
      {canopy ? (
        <CanopyPanel draft={text} insert={insertCanopy} close={() => setCanopy(false)} />
      ) : (
        <div
          className={cx('composer', running && !paused && 'busyComposer')}
          onClick={(e) => {
            if (e.target === e.currentTarget) input.current?.focus()
          }}
        >
          {files.length > 0 && (
            <div className="files">
              {files.map((f) => (
                <div className="wsDraftFile" key={f.id}>
                  <button
                    title="Review attachment"
                    onClick={() => open('attachment', { id: t.id, file: f.id })}
                  >
                    <FileText />
                    {f.name}
                    {f.images > 0 && (
                      <small>
                        {f.textOnly ? 'Text only' : f.images === 1 ? 'Image' : f.images + ' frames'}
                      </small>
                    )}
                  </button>
                  <button
                    title="Remove attachment"
                    aria-label={'Remove ' + f.name}
                    onClick={() => {
                      invoke('detach', { id: f.id })
                      setFiles(files.filter((x) => x.id !== f.id))
                    }}
                  >
                    <X />
                  </button>
                </div>
              ))}
            </div>
          )}
          <textarea
            ref={input}
            aria-label="Message"
            rows="1"
            placeholder={
              running
                ? 'Ask a side question or change the task…'
                : local
                  ? 'Ask a local model…'
                  : {
                      auto: 'Ask anything…',
                      manual: 'Send a message…',
                      compare: 'Ask for independent answers…',
                      team: 'Give your team a task…',
                    }[t.mode]
            }
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                send()
              }
            }}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="composeActions">
            <IconButton
              label="Attach files"
              disabled={importing}
              title={
                t.temporary
                  ? 'Attach for this temporary chat'
                  : 'Attach files and save a copy in File library'
              }
              onClick={() => attach()}
            >
              <Paperclip />
            </IconButton>
            <button
              className={cx('toolButton', tools && 'active')}
              aria-label={tools ? 'Tools on' : 'Tools'}
              aria-pressed={tools}
              onClick={() => setTools(!tools)}
              title={tools ? 'Turn off computer tools' : 'Allow this request to propose computer actions'}
            >
              <TerminalSquare />
              <span>{tools ? 'Tools on' : 'Tools'}</span>
            </button>
            {canUseCanopy && <CanopyButton onClick={() => setCanopy(true)} />}
            <button
              className={cx('toolButton', preflight && 'active')}
              aria-label="PreFlight"
              aria-pressed={preflight}
              onClick={() => invoke('settings', { preflight: !preflight })}
              title={
                preflight
                  ? 'PreFlight is on for all chats. An eligible model checks your prompt when you send. Review uncertain changes before they go through. Uses extra tokens. Click to turn off.'
                  : 'Turn on PreFlight for all chats. An eligible model checks your prompt on send, using your sharing settings and budget.'
              }
            >
              <WandSparkles aria-hidden="true" />
              <span>PreFlight</span>
            </button>
            <IconButton
              className="wsQuick"
              label="Search the web"
              onClick={() => openPanel('research', { tab: 'search', query: text })}
            >
              <Globe />
            </IconButton>
            <IconButton
              className="wsQuick"
              label="Capture a screenshot"
              onClick={() => openPanel('media', { tab: 'capture' })}
            >
              <Camera />
            </IconButton>
            <IconButton label="Open voice" onClick={() => openPanel('native', { tab: 'voice' })}>
              <AudioLines />
            </IconButton>
            <div className="grow" />
            {!routes.length && (nextAction || preview?.error) && (
              <div
                className={cx('previewRoute', preview?.error && 'unavailable')}
                role="status"
                title={preview?.error || nextAction}
              >
                {preview?.error ? <AlertTriangle aria-hidden="true" /> : <Sparkles aria-hidden="true" />}
                <b>
                  {preview?.error
                    ?.replace(/ is unavailable for this request\..*/, ' unavailable')
                    .split('. ')[0] || nextAction}
                </b>
              </div>
            )}
            {!!routes.length && (
              <div
                className="previewRoute"
                role="status"
                title={[preview.reason, ...routes.map((m) => formatModel(m) + ' · ' + priceType[m.billing])]
                  .filter(Boolean)
                  .join('\n')}
              >
                <RouteMark size={16} />
                <span>
                  {nextAction || (preview.mode === 'auto' ? 'Likely route' : modeInfo[preview.mode]?.[1])}
                </span>
                <b>
                  {formatModel(routes[0])}
                  {routes.length > 1 ? ' + ' + (routes.length - 1) : ''}
                </b>
                {preview.tokens > 0 && (
                  <span className="previewUsage">· ~{preview.tokens.toLocaleString()} input tokens</span>
                )}
              </div>
            )}
            <button
              className={cx('composeMode', t.mode === 'auto' && 'autoMode')}
              onClick={() => open('mode', t.id)}
              aria-label={`Chat mode: ${modeName}`}
              aria-haspopup="dialog"
              title="Change chat mode"
            >
              <ModeIcon size={17} />
              <span>{modeName}</span>
              <ChevronDown />
            </button>
            {running && !text.trim() ? (
              <IconButton className="send stopBtn" label="Stop" onClick={() => control('stop')}>
                <Square fill="currentColor" />
              </IconButton>
            ) : (
              <IconButton
                label="Send message"
                disabled={sending || !text.trim()}
                className="send"
                onClick={send}
              >
                <ArrowUp />
              </IconButton>
            )}
          </div>
        </div>
      )}
      {!canopy && (
        <div className="composerMeta">
          {!running && (allOff || disabled) && (
            <button
              className="warningBar"
              onClick={() => (disabled ? open('mode', t.id) : open('settings', 'Connections'))}
            >
              <AlertTriangle />
              <span>
                {disabled
                  ? 'Selected model unavailable.'
                  : local
                    ? 'No local models available.'
                    : 'No eligible models.'}
              </span>
              <strong>{disabled ? 'Change chat mode' : 'Check connections'}</strong>
              <ArrowUpRight />
            </button>
          )}
          {showSetup && (
            <div className="setupLine">
              <button onClick={() => open('settings', 'Permissions')}>
                <ShieldCheck />
                Set up permissions
                <ChevronRight />
              </button>
              <IconButton label="Skip permission setup" onClick={() => invoke('settings', { setup: true })}>
                <X />
              </IconButton>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
