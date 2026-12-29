import React, { useEffect, useRef, useState } from 'react'
import {
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  FilePlus2,
  LoaderCircle,
  LockKeyhole,
  Mic,
  MicOff,
  Monitor,
  PanelsTopLeft,
  Pencil,
  RefreshCw,
  RotateCcw,
  ScanText,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { cx, IconButton, useHub } from './ui.jsx'
import { canopyAccess } from '../desktop/canopy-policy.mjs'
import cloud from './canopy-cloud.svg'
import './canopy.css'

export function CanopyButton({ onClick }) {
  return (
    <button
      type="button"
      className="toolButton canopyButton"
      aria-label="Canopy"
      aria-keyshortcuts="Control+Shift+Y"
      title="Canopy · Read your screen or ask Gemini Live (Ctrl+Shift+Y)"
      onClick={onClick}
    >
      <img src={cloud} alt="" />
      <span>Canopy</span>
    </button>
  )
}

function Result({ value, origin, insert, active }) {
  const { invoke } = useHub()
  const [copied, setCopied] = useState(false)
  const [edited, setEdited] = useState(null)
  const result = edited ?? value
  const timer = useRef()
  useEffect(() => () => clearTimeout(timer.current), [])
  async function copy() {
    if (await invoke('copy', { text: result })) {
      setCopied(true)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => setCopied(false), 1800)
    }
  }
  return (
    <div className="canopyResult">
      <div className="canopyRow">
        <strong>{origin === 'local' ? 'Screen text' : 'Canopy’s reply'}</strong>
        <div className="grow" />
        {origin === 'local' && (
          <IconButton
            label={edited === null ? 'Edit screen text' : 'Restore original text'}
            onClick={() => {
              setCopied(false)
              setEdited(edited === null ? value : null)
            }}
          >
            {edited === null ? <Pencil /> : <RotateCcw />}
          </IconButton>
        )}
        <IconButton label={copied ? 'Copied' : 'Copy result'} disabled={!result.trim()} onClick={copy}>
          {copied ? <Check /> : <Copy />}
        </IconButton>
        <button className="cpLink" disabled={!result.trim()} onClick={() => insert(result, origin)}>
          <FilePlus2 />
          {active ? 'Stop and add to draft' : 'Add to draft'}
        </button>
      </div>
      {edited !== null ? (
        <textarea
          className="cpEdit"
          aria-label="Edit captured text"
          autoFocus
          maxLength={32000}
          rows={5}
          value={edited}
          onChange={(e) => {
            setCopied(false)
            setEdited(e.target.value)
          }}
        />
      ) : (
        <pre tabIndex={0} aria-label="Canopy result">
          {value}
        </pre>
      )}
    </div>
  )
}

export function CanopyPanel({ draft, insert, close }) {
  const { data, t, invoke, open, notify, modal, menu } = useHub()
  const access = canopyAccess(data, t.id)
  const [id] = useState(() => crypto.randomUUID().replaceAll('-', ''))
  const [state, setState] = useState({ phase: 'starting' })
  const [scope, setScope] = useState('')
  const [liveTab, setLiveTab] = useState(false)
  const [question, setQuestion] = useState('')
  const [mic, setMic] = useState(false)
  const [audio, setAudio] = useState(false)
  const input = useRef()
  const heading = useRef()
  const current = useRef(invoke)
  current.current = invoke
  const call = (action, payload) => current.current('canopy', { action, thread: t.id, id, ...payload })
  const { phase, sources = [], configured, review, error, text, note } = state
  const selected = sources.find((s) => s.id === scope) || sources[0]
  const ready = phase === 'ready'
  const reading = phase === 'reading'
  const streaming = phase === 'live'
  const active = streaming || phase === 'connecting'
  const speaking = active ? state.audio : audio
  const ended = phase === 'stopped' || phase === 'error'
  const locked = active || reading || phase === 'consent'
  const live = active || (liveTab && access.live)
  const allowed = configured && access.live
  const canAsk = (ready || streaming) && !review && allowed && (question.trim() || (mic && !active))
  const blocked = access.blocked
  const pin = (locked ? state.selected : selected)?.kind === 'window'

  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
    if (blocked) return
    let mounted = true
    const off = window.hub.listenCanopy((packet) => {
      if (packet.id !== id) return
      if (['starting', 'stopped', 'error'].includes(packet.phase)) {
        setMic(false)
        setAudio(false)
      }
      setState(packet)
    })
    call('open').then((ok) => {
      if (!ok && mounted) setState({ phase: 'error', error: 'Couldn’t open Canopy.' })
    })
    return () => {
      mounted = false
      off()
      void current.current('canopy', { action: 'close', thread: t.id, id }, { quiet: true })
    }
  }, [id, t.id, blocked])
  useEffect(() => {
    if (!access.live) {
      setLiveTab(false)
      setMic(false)
      setAudio(false)
    }
  }, [access.live])
  useEffect(() => {
    if (live && !review && (ready || streaming)) input.current?.focus()
  }, [live, ready, streaming, !!review])
  useEffect(() => {
    const escape = (e) => {
      if (e.key !== 'Escape' || modal || menu || data.prompts.length || e.isComposing) return
      e.preventDefault()
      e.stopImmediatePropagation()
      if (active || reading) call('stop')
      else close()
    }
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  })

  async function ask() {
    if (!canAsk) return
    const sent = question
    const ok = await call(streaming ? 'say' : 'live', { source: selected.id, text: sent, mic, audio })
    if (ok) setQuestion((value) => (value === sent ? '' : value))
  }
  async function launch() {
    if (await call('overlay')) notify('Opened Canopy. Its overlay uses your standalone settings.')
  }
  const refresh = async () => {
    setState({ phase: 'starting' })
    setScope('')
    setMic(false)
    setAudio(false)
    if (!(await call('open'))) setState({ phase: 'error', error: 'Couldn’t reopen Canopy.' })
  }
  const status = active
    ? streaming
      ? 'Sharing with Gemini'
      : 'Connecting'
    : phase === 'starting'
      ? 'Opening…'
      : reading
        ? 'Reading locally'
        : 'Sharing off'
  return (
    <section
      className={cx('canopyPanel', active && 'cpLive')}
      aria-label="Canopy"
      ref={heading}
      tabIndex={-1}
    >
      <header className="canopyRow cpHeader">
        <img src={cloud} alt="" />
        <h2>Canopy</h2>
        <span className="cpStatus" role="status">
          {blocked ? 'Blocked' : status}
        </span>
        <div className="grow" />
        {!blocked && !locked && (ready || state.sources) && (
          <button
            className="cpLink cpOverlay"
            onClick={launch}
            title="Open the standalone Canopy overlay with your saved settings"
          >
            Open overlay <ArrowUpRight />
          </button>
        )}
        {(active || reading) && (
          <button className="cpStop" onClick={() => call('stop')} title="Stop sharing or reading">
            <Square fill="currentColor" />
            {reading ? 'Cancel' : 'Stop sharing'}
          </button>
        )}
        <IconButton label="Close Canopy" onClick={close}>
          <X />
        </IconButton>
      </header>

      <div className="cpBody">
        {blocked ? (
          <div className="cpFallback">
            <p>Launch apps is blocked for this chat. Canopy needs it to open the Windows helper.</p>
            <button className="cpLink" onClick={() => open('settings', 'Permissions')}>
              Review permissions <ArrowUpRight />
            </button>
          </div>
        ) : phase === 'starting' ? (
          <div className="cpLoading">
            <LoaderCircle className="spin" />
            Finding displays and windows…
          </div>
        ) : phase === 'missing' ? (
          <div className="cpFallback">
            <p>Install Canopy for Windows to read screen text locally or ask Gemini Live about a window.</p>
            <div className="canopyRow">
              {access.browser && (
                <button className="cpAction" onClick={() => call('install')}>
                  Get Canopy <ArrowUpRight />
                </button>
              )}
              <button className="cpLink" onClick={refresh}>
                <RefreshCw />
                Check again
              </button>
            </div>
          </div>
        ) : ended ? (
          <div className="cpFallback">
            <p role="status">{error || 'Sharing stopped. Your screen and mic are off.'}</p>
            {error && access.browser && (
              <button className="cpLink" onClick={() => call('guide')}>
                Setup guide <ArrowUpRight />
              </button>
            )}
            <button className="cpLink" onClick={refresh}>
              <RefreshCw />
              {error ? 'Try again' : 'New session'}
            </button>
          </div>
        ) : (
          <>
            <div className="canopyRow cpSource">
              <label>
                {pin ? <PanelsTopLeft /> : <Monitor />}
                <select
                  aria-label="Canopy source"
                  value={selected?.id || ''}
                  disabled={locked}
                  onChange={(e) => setScope(e.target.value)}
                >
                  {['Displays', 'Windows'].map((group) => {
                    const items = sources.filter((s) => (s.kind === 'window') === (group === 'Windows'))
                    return (
                      items.length > 0 && (
                        <optgroup key={group} label={group}>
                          {items.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.label}
                            </option>
                          ))}
                        </optgroup>
                      )
                    )
                  })}
                </select>
                <ChevronDown />
              </label>
              {!locked && (
                <IconButton label="Refresh displays and windows" onClick={refresh}>
                  <RefreshCw />
                </IconButton>
              )}
              {!active && (
                <div className="cpTabs" role="group" aria-label="Canopy mode">
                  <button
                    aria-pressed={!live}
                    disabled={locked}
                    onClick={() => {
                      setLiveTab(false)
                      setMic(false)
                      setAudio(false)
                    }}
                  >
                    On this PC
                  </button>
                  <button
                    aria-pressed={live}
                    disabled={locked || !access.live}
                    onClick={() => setLiveTab(true)}
                    title={
                      !access.live
                        ? 'Live is blocked by your sharing settings.'
                        : 'Use Canopy’s own Gemini connection'
                    }
                  >
                    {!access.live && <LockKeyhole />}Gemini Live
                  </button>
                </div>
              )}
              {active && state.mic ? (
                <button
                  className={cx('cpLink', !state.muted && 'cpMicOn')}
                  aria-pressed={!state.muted}
                  disabled={!streaming}
                  onClick={() => call('mute', { muted: !state.muted })}
                >
                  {state.muted ? (
                    <>
                      <MicOff />
                      Mic off
                    </>
                  ) : (
                    <>
                      <Mic />
                      Mic on
                    </>
                  )}
                </button>
              ) : (
                active && (
                  <span className="cpMicState">
                    <MicOff /> Mic off
                  </span>
                )
              )}
            </div>
            {!live ? (
              <div className="canopyRow cpRead">
                <p>
                  {access.local ? 'Local only is on. ' : access.denied ? 'Gemini sharing is blocked. ' : ''}
                  Read text once on this PC. Review it before adding it to your draft.
                </p>
                <button
                  className="cpAction"
                  disabled={!ready}
                  onClick={() => call('read', { source: selected.id })}
                >
                  <ScanText />
                  Read text
                </button>
              </div>
            ) : !configured ? (
              <div className="cpFallback">
                <p>Add your Gemini key in Canopy’s overlay, then refresh here. The key stays in Canopy.</p>
                <div className="canopyRow">
                  <button className="cpAction" onClick={launch}>
                    Open Canopy <ArrowUpRight />
                  </button>
                  {access.browser && (
                    <button className="cpLink" onClick={() => call('guide')}>
                      Setup guide <ArrowUpRight />
                    </button>
                  )}
                </div>
              </div>
            ) : review ? (
              <div className="cpReview" role="group" aria-label="Review Canopy action">
                <strong>Allow this action in {review.title}?</strong>
                <pre tabIndex={0}>{review.command}</pre>
                <div className="canopyRow">
                  <button
                    className="cpLink"
                    onClick={() => call('decision', { review: review.id, allow: false })}
                  >
                    Decline
                  </button>
                  <button
                    className="cpAction"
                    onClick={() => call('decision', { review: review.id, allow: true })}
                  >
                    Allow once
                  </button>
                </div>
              </div>
            ) : (
              <div className="cpAsk">
                <textarea
                  ref={input}
                  rows="2"
                  maxLength={4000}
                  aria-label="Ask Canopy"
                  placeholder={active ? 'Ask a follow-up…' : 'What would you like to know about this view?'}
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      ask()
                    }
                  }}
                />
                <div className="canopyRow cpAskActions">
                  {!active && (
                    <button
                      className={cx('cpLink', mic && 'cpMicOn')}
                      aria-pressed={mic}
                      disabled={!ready}
                      onClick={() => setMic(!mic)}
                    >
                      {mic ? (
                        <>
                          <Mic />
                          Mic on
                        </>
                      ) : (
                        <>
                          <MicOff />
                          Mic off
                        </>
                      )}
                    </button>
                  )}
                  <IconButton
                    label={speaking ? 'Mute spoken replies' : 'Speak replies aloud'}
                    className={cx(speaking && 'cpMicOn')}
                    aria-pressed={!!speaking}
                    disabled={!ready && !streaming}
                    onClick={() => (active ? call('audio', { enabled: !state.audio }) : setAudio(!audio))}
                  >
                    {speaking ? <Volume2 /> : <VolumeX />}
                  </IconButton>
                  {draft.trim() && !question && draft.length <= 4000 && (
                    <button
                      className="cpLink"
                      onClick={() => {
                        setQuestion(draft)
                        input.current.focus()
                      }}
                    >
                      Use draft
                    </button>
                  )}
                  <div className="grow" />
                  <button className="cpAction" disabled={!canAsk} onClick={ask}>
                    {active ? 'Ask Canopy' : 'Start Live'}
                    <ArrowUp />
                  </button>
                </div>
                <p>
                  {active
                    ? 'Press Escape twice anywhere to stop.'
                    : pin
                      ? 'Only this window goes to Google. You approve each action.'
                      : selected?.kind === 'all'
                        ? 'Google sees all displays. You approve each action in a visible window.'
                        : 'Google sees this display only. View only.'}
                  {!active && ' Uses Canopy’s Gemini key. API charges may apply.'}
                </p>
              </div>
            )}
            {note && (
              <p className="cpNote" role="status">
                {note}
              </p>
            )}
          </>
        )}
        {!blocked &&
          text &&
          !review &&
          (ended || live === (state.origin === 'live')) &&
          (ended || state.selected?.id === selected?.id) && (
            <Result value={text} origin={state.origin} insert={insert} active={active} />
          )}
      </div>
    </section>
  )
}
