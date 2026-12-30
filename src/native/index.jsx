import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Globe2,
  Mic,
  MousePointer2,
  Plus,
  RefreshCw,
  Square,
  X,
  Keyboard,
} from 'lucide-react'
import { IconButton, useHub } from '../ui.jsx'
import './native.css'

const sections = [
  ['browser', Globe2, 'Browser'],
  ['voice', Mic, 'Voice'],
  ['shortcuts', Keyboard, 'Shortcuts'],
]

function useNative() {
  const { invoke } = useHub()
  const latest = useRef(invoke)
  latest.current = invoke
  return useRef((op, data, quiet = false) => latest.current('native:' + op, data, { quiet })).current
}

function useStatus(call, channel, delay) {
  const [value, setValue] = useState(null)
  useEffect(() => {
    let active = true
    let pending = false
    async function refresh() {
      if (pending) return
      pending = true
      try {
        const next = await call(channel + ':state', null, true)
        if (active && next) setValue(next)
      } finally {
        pending = false
      }
    }
    void refresh()
    if (!delay)
      return () => {
        active = false
      }
    const timer = setInterval(refresh, delay)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [call, channel, delay])
  return [value, setValue]
}

function Browser({ call, suspended }) {
  const { t } = useHub()
  const [state, setState] = useStatus(call, 'browser', 350)
  const [input, setInput] = useState('')
  const editing = useRef(false)
  const [preview, setPreview] = useState(null)
  const [question, setQuestion] = useState('')
  const [busy, setBusy] = useState(false)
  const viewport = useRef(null)
  const current = state?.tabs.find((tab) => tab.id === state.active)
  const visible = !suspended && !!current?.url

  useEffect(() => {
    if (!editing.current) setInput(current?.url || '')
  }, [current?.url, current?.id])
  useEffect(() => {
    if (suspended || preview?.url !== current?.url || preview?.tabId !== current?.id) setPreview(null)
  }, [suspended, current?.url, current?.id, preview?.url, preview?.tabId])
  useLayoutEffect(() => {
    const node = viewport.current
    if (!node || !visible) {
      void call('browser:bounds', { rect: null }, true)
      return
    }
    let frame
    const update = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const { x, y, width, height } = node.getBoundingClientRect()
        void call('browser:bounds', { rect: { x, y, width, height } }, true)
      })
    }
    const observer = new ResizeObserver(update)
    observer.observe(node)
    observer.observe(document.body)
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    update()
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
      void call('browser:bounds', { rect: null }, true)
    }
  }, [call, visible])
  useEffect(
    () => () => {
      void call('browser:takeover', { active: false }, true)
    },
    [call],
  )

  async function action(op, args) {
    if (op !== 'takeover') setPreview(null)
    const next = await call('browser:' + op, args)
    if (next?.tabs) setState((previous) => ({ ...next, links: previous?.links || [] }))
    return next
  }
  async function readPage() {
    setBusy(true)
    try {
      const result = await call('browser:capture')
      if (result) setPreview(result)
    } finally {
      setBusy(false)
    }
  }
  async function share(event) {
    event.preventDefault()
    if (!preview || busy) return
    setBusy(true)
    try {
      const result = await call('browser:share', { token: preview.token, question, threadId: t.id })
      if (result) {
        setPreview(null)
        setQuestion('')
      }
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="nativeBody nativeBrowser">
      <div className="nativeTabList" aria-label="Browser tabs">
        {state?.tabs.map((tab) => (
          <div className={'nativeTab' + (tab.id === state.active ? ' isActive' : '')} key={tab.id}>
            <button
              className="nativeTabName"
              type="button"
              aria-pressed={tab.id === state.active}
              title={tab.url || tab.title}
              onClick={() => action('select', { id: tab.id })}
            >
              {tab.title}
            </button>
            <IconButton label={'Close ' + tab.title} onClick={() => action('close', { id: tab.id })}>
              <X size={13} />
            </IconButton>
          </div>
        ))}
        <IconButton label="New browser tab" disabled={state?.tabs.length >= 12} onClick={() => action('new')}>
          <Plus size={16} />
        </IconButton>
      </div>
      <form
        className="nativeAddress"
        onSubmit={(event) => {
          event.preventDefault()
          const url = input
          editing.current = false
          void action('navigate', { url })
        }}
      >
        <IconButton label="Back" disabled={!state?.back} onClick={() => action('back')}>
          <ArrowLeft size={16} />
        </IconButton>
        <IconButton label="Forward" disabled={!state?.forward} onClick={() => action('forward')}>
          <ArrowRight size={16} />
        </IconButton>
        <IconButton
          label={current?.loading ? 'Stop loading' : 'Reload'}
          disabled={!current?.url}
          onClick={() => action(current?.loading ? 'stop' : 'reload')}
        >
          {current?.loading ? <Square size={14} /> : <RefreshCw size={15} />}
        </IconButton>
        <input
          aria-label="Browser address"
          placeholder="Enter a web address"
          value={input}
          onFocus={() => {
            editing.current = true
          }}
          onBlur={() => {
            editing.current = false
          }}
          onChange={(event) => setInput(event.target.value)}
          required
        />
        <button type="submit">Go</button>
      </form>
      <div className="nativeControls">
        <button
          type="button"
          disabled={!visible || state?.takeover || current?.loading || !!current?.error || busy}
          onClick={readPage}
        >
          Read visible page
        </button>
        <button
          type="button"
          aria-pressed={!!state?.takeover}
          disabled={!visible}
          onClick={() => {
            setPreview(null)
            void action('takeover', { active: !state?.takeover })
          }}
        >
          <MousePointer2 size={14} />
          {state?.takeover ? 'End manual control' : 'Take control'}
        </button>
        <button type="button" className="nativeQuiet" onClick={() => action('clear')}>
          Clear site data
        </button>
      </div>
      {state?.takeover && (
        <p className="nativeHint" role="status">
          Manual control is active. Press Esc inside the page to end it.
        </p>
      )}
      {current?.error && (
        <p className="nativeHint" role="status">
          {current.error}
        </p>
      )}
      {!!state?.links?.length && (
        <details className="nativeDetails">
          <summary>Links suggested by AI Hub</summary>
          {state.links.map((url) => (
            <button
              type="button"
              key={url}
              title={url}
              disabled={state.takeover}
              onClick={() => action('follow', { url })}
            >
              {url}
            </button>
          ))}
        </details>
      )}
      {!!state?.downloads?.length && (
        <details className="nativeDetails">
          <summary>Downloads</summary>
          {state.downloads.map((item) => (
            <p key={item.id}>
              {item.filename} · {item.status}
              {item.total > 0 && item.status === 'Downloading'
                ? ' ' + Math.round((item.received * 100) / item.total) + '%'
                : ''}
            </p>
          ))}
        </details>
      )}
      {preview && (
        <form className="nativePreview" onSubmit={share}>
          <div>
            <strong>Page excerpt for this chat</strong>
            <IconButton label="Discard page excerpt" onClick={() => setPreview(null)}>
              <X size={15} />
            </IconButton>
          </div>
          <small title={preview.url}>{preview.url}</small>
          <pre tabIndex="0">{preview.text}</pre>
          <input
            aria-label="Question about this page"
            placeholder="What should AI Hub look for?"
            value={question}
            maxLength={4000}
            onChange={(event) => setQuestion(event.target.value)}
          />
          <button type="submit" disabled={busy}>
            Share with current chat
          </button>
        </form>
      )}
      <div className="nativeViewport" ref={viewport}>
        {!current?.url && (
          <div className="nativeEmpty">
            <Globe2 size={27} />
            <p>Open a website using the address bar.</p>
          </div>
        )}
      </div>
    </div>
  )
}

function Voice({ call, suspended }) {
  const { t } = useHub()
  const [state, setState] = useStatus(call, 'voice', 300)
  const [edited, setEdited] = useState(null)
  const [busy, setBusy] = useState(false)
  const transcript = edited ?? state?.transcript ?? ''
  useEffect(() => {
    if (suspended) void call('voice:stop', null, true)
    return () => {
      void call('voice:stop', null, true)
    }
  }, [call, suspended])
  async function action(op, data) {
    if (busy) return
    setBusy(true)
    try {
      const next = await call('voice:' + op, { ...data, threadId: t.id })
      if (next) {
        setState(next)
        if (op === 'send' || op === 'clear' || op === 'start') setEdited(null)
      }
    } finally {
      setBusy(false)
    }
  }
  async function start() {
    if (edited !== null && edited !== state?.transcript) {
      if (
        !window.confirm(
          'Starting the microphone restores the captured transcript. Keep your edits by sending them first. Continue?',
        )
      )
        return
    }
    await action('start')
  }
  const micStatus = state?.speaking
    ? 'Reading reply aloud'
    : state?.starting
      ? 'Starting microphone'
      : state?.enabled
        ? 'Listening'
        : 'Microphone off'
  return (
    <div className="nativeBody nativeStack">
      <div className="nativeVoiceStatus">
        <Mic size={17} />
        <strong>{micStatus}</strong>
        {state?.language && <span>{state.language}</span>}
      </div>
      {state && !state.supported && (
        <p className="nativeHint">
          Voice uses an installed Windows speech language and your default microphone.
        </p>
      )}
      <div className="nativeControls">
        <button
          type="button"
          className="nativePrimary"
          disabled={busy || suspended || !state?.supported}
          onClick={() => (state.enabled ? action('stop') : start())}
        >
          {state?.enabled ? 'Turn microphone off' : 'Turn microphone on'}
        </button>
        {state?.speaking && (
          <button type="button" onClick={() => action('interrupt')}>
            Interrupt read-aloud
          </button>
        )}
      </div>
      <label className="nativeToggle">
        <input
          type="checkbox"
          checked={!!state?.autoSend}
          disabled={busy || !state?.enabled}
          onChange={(event) =>
            action('options', { autoSend: event.target.checked, readAloud: state.readAloud })
          }
        />
        Send each phrase to the current chat
      </label>
      <label className="nativeToggle">
        <input
          type="checkbox"
          checked={state?.readAloud ?? true}
          disabled={busy || !state?.supported}
          onChange={(event) =>
            action('options', { autoSend: state.autoSend, readAloud: event.target.checked })
          }
        />
        Read replies aloud during this session
      </label>
      {state?.error && (
        <p role="status" className="nativeHint">
          {state.error}
        </p>
      )}
      <form
        className="nativeStack"
        onSubmit={(event) => {
          event.preventDefault()
          void action('send', { text: transcript })
        }}
      >
        <label htmlFor="native-transcript">Transcript</label>
        <textarea
          id="native-transcript"
          rows="6"
          maxLength={4000}
          value={transcript}
          readOnly={!!state?.enabled}
          onChange={(event) => setEdited(event.target.value)}
        />
        <div className="nativeControls">
          <button type="submit" disabled={busy || !transcript.trim() || state?.waiting}>
            Send to current chat
          </button>
          <button type="button" disabled={busy || !transcript} onClick={() => action('clear')}>
            Clear
          </button>
        </div>
      </form>
      {state?.waiting && (
        <p role="status" className="nativeHint">
          Waiting for a reply…
        </p>
      )}
      {state?.reply && (
        <div className="nativeReply">
          <strong>Latest voice reply</strong>
          <p>{state.reply}</p>
        </div>
      )}
    </div>
  )
}

function ShortcutField({ name, label, current, inactive, warning, save }) {
  const [enabled, setEnabled] = useState(current.enabled)
  const [key, setKey] = useState(current.accelerator)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    setEnabled(current.enabled)
    setKey(current.accelerator)
  }, [current.enabled, current.accelerator])
  return (
    <form
      className="nativeShortcut"
      onSubmit={async (event) => {
        event.preventDefault()
        setSaving(true)
        try {
          await save(name, enabled, key)
        } finally {
          setSaving(false)
        }
      }}
    >
      <label className="nativeToggle">
        <input
          type="checkbox"
          checked={enabled}
          disabled={inactive}
          onChange={(event) => setEnabled(event.target.checked)}
        />
        {label}
      </label>
      <div className="nativeControls">
        <input
          aria-label={label + ' shortcut'}
          value={key}
          onChange={(event) => setKey(event.target.value)}
          disabled={inactive}
          autoComplete="off"
        />
        <button
          type="submit"
          disabled={inactive || saving || (current.enabled === enabled && current.accelerator === key)}
        >
          Save
        </button>
      </div>
      {warning && (
        <p role="status" className="nativeHint">
          {warning}
        </p>
      )}
    </form>
  )
}

function Shortcuts({ call }) {
  const [state, setState] = useStatus(call, 'shortcuts', 0)
  async function save(name, enabled, accelerator) {
    const next = await call('shortcuts:configure', { name, enabled, accelerator })
    if (next) setState(next)
  }
  return (
    <div className="nativeBody nativeStack">
      <button className="nativePrimary nativeSelfStart" type="button" onClick={() => call('companion:show')}>
        Open companion
      </button>
      {state && (
        <>
          <ShortcutField
            name="companion"
            label="Companion shortcut"
            current={state.settings.companion}
            warning={state.warnings.companion}
            save={save}
          />
          <ShortcutField
            name="dictation"
            label="System-wide dictation"
            current={state.settings.dictation}
            inactive={!state.windowsSupported}
            warning={state.warnings.dictation}
            save={save}
          />
          {state.windowsSupported && (
            <p className="nativeHint">
              Focus a text field in another app. Press your dictation shortcut to record and press it again to
              review. Choose Insert to send your reviewed text back to that field.
            </p>
          )}
          {state.isolatedRun && (
            <p className="nativeHint">Global shortcuts are inactive in this test profile.</p>
          )}
        </>
      )}
    </div>
  )
}

export function Native({ initial, onClose, suspended = false }) {
  const first = initial?.tab || 'browser'
  const [tab, setTab] = useState(first)
  const call = useNative()
  useEffect(() => {
    setTab(first)
  }, [first])
  return (
    <section className="nativePanel" aria-label="Desktop tools">
      <header className="nativeHeader">
        <div className="nativeNavigation" aria-label="Desktop tools">
          {sections.map(([key, Icon, label]) => (
            <button type="button" key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>
              <Icon size={16} />
              {label}
            </button>
          ))}
        </div>
        <IconButton label="Close desktop tools" onClick={onClose}>
          <X size={17} />
        </IconButton>
      </header>
      {tab === 'browser' && <Browser call={call} suspended={suspended} />}
      {tab === 'voice' && <Voice call={call} suspended={suspended} />}
      {tab === 'shortcuts' && <Shortcuts call={call} />}
    </section>
  )
}
