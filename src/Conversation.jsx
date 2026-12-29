import React, { useRef, useState, useLayoutEffect, memo } from 'react'
import ReactMarkdown from 'react-markdown'
import gfm from 'remark-gfm'
import hljs from 'highlight.js/lib/core'
import javascript from 'highlight.js/lib/languages/javascript'
import python from 'highlight.js/lib/languages/python'
import json from 'highlight.js/lib/languages/json'
import css from 'highlight.js/lib/languages/css'
import bash from 'highlight.js/lib/languages/bash'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import {
  Copy,
  Check,
  ArrowDown,
  ArrowUpRight,
  ChevronDown,
  TriangleAlert,
  RotateCcw,
  X,
  Square,
  Terminal,
  CornerDownRight,
  FileText,
  ArrowRight,
  ThumbsUp,
  ThumbsDown,
  Info,
} from 'lucide-react'
import { cx, useHub, IconButton, Brand, ProviderMark, Loader, priceType, visibleTime } from './ui.jsx'
import { costText } from '../desktop/policy.mjs'
for (const [name, lang] of Object.entries({ javascript, python, json, css, bash, typescript, xml }))
  hljs.registerLanguage(name, lang)
function CopyButton({ text, label = 'Copy' }) {
  const [ok, set] = useState(false)
  const { notify } = useHub()
  return (
    <IconButton
      label={ok ? 'Copied' : label}
      onClick={async () => {
        const result = await window.hub.invoke('copy', { text })
        if (!result.ok) {
          notify('Clipboard unavailable.')
          return
        }
        set(true)
        setTimeout(() => set(false), 1600)
      }}
    >
      {ok ? <Check /> : <Copy />}
    </IconButton>
  )
}
const codeComponents = {
  pre({ children }) {
    const text = String(children?.props?.children || '').replace(/\n$/, '')
    const lang = children?.props?.className?.split('language-')[1] || 'text'
    const markup =
      text.length < 50000 && hljs.getLanguage(lang)
        ? hljs.highlight(text, { language: lang, ignoreIllegals: true }).value
        : null
    return (
      <div className="codeBlock">
        <header>
          {lang}
          <CopyButton text={text} />
        </header>
        <pre>{markup ? <code dangerouslySetInnerHTML={{ __html: markup }} /> : <code>{text}</code>}</pre>
      </div>
    )
  },
  img({ alt }) {
    return <i>{alt || 'Remote image hidden'}</i>
  },
  a({ href, children }) {
    return href?.startsWith('https://') ? (
      <a
        href={href}
        onClick={(e) => {
          e.preventDefault()
          window.hub.invoke('link', { url: href })
        }}
      >
        {children}
        <ArrowUpRight size={13} />
      </a>
    ) : (
      <span>{children}</span>
    )
  },
  table({ children }) {
    return (
      <div className="tableWrap">
        <table>{children}</table>
      </div>
    )
  },
}
const Markdown = memo(({ text }) => (
  <div className="markdown">
    <ReactMarkdown skipHtml remarkPlugins={[gfm]} components={codeComponents}>
      {text}
    </ReactMarkdown>
  </div>
))
function Response({ reply: r, turnId, small = false, retry = false }) {
  const { models, invoke, t } = useHub()
  const model = models.find((m) => m.key === r.key)
  const canRate = r.status === 'done' && ['answer', 'comparison', 'helper', 'synthesis'].includes(r.purpose)
  const rate = (value) =>
    invoke('feedback', { id: t.id, turn: turnId, reply: r.id, value: r.rating === value ? 0 : value })
  return (
    <div className={cx('answer', small && 'smallAnswer')}>
      <div className="byline">
        <ProviderMark type={model?.type || r.key.split('::')[0]} size={24} />
        <b title={r.provider}>{r.model}</b>
        <small>
          {r.purpose === 'helper'
            ? 'Side question'
            : r.purpose === 'contributor'
              ? 'Team member'
              : r.purpose === 'synthesis'
                ? 'Team lead'
                : priceType[r.billing]}
        </small>
        {r.status === 'streaming' && (
          <span className="thinking">
            <i />
            <i />
            <i />
          </span>
        )}
      </div>
      {r.text && <Markdown text={r.text} />}
      {(r.status === 'stopped' || r.status === 'interrupted') && <small>Response interrupted</small>}
      {r.error && (
        <p className="subtle">
          {r.error}
          {r.fallback ? ' Switching to ' + r.fallback + '.' : ''}
        </p>
      )}
      {r.finished && r.text && (
        <div className="replyFoot">
          <CopyButton text={r.text} />
          {canRate && (
            <>
              <IconButton label="Good model choice" aria-pressed={r.rating === 1} onClick={() => rate(1)}>
                <ThumbsUp />
              </IconButton>
              <IconButton label="Poor model choice" aria-pressed={r.rating === -1} onClick={() => rate(-1)}>
                <ThumbsDown />
              </IconButton>
            </>
          )}
          {retry && (
            <IconButton label="Try again" onClick={() => invoke('retry', { id: t.id, turn: turnId })}>
              <RotateCcw />
            </IconButton>
          )}
          <small>
            {r.estimated ? 'Estimated ' : ''}
            {r.tokens?.toLocaleString()} tokens · {visibleTime(r.finished - r.started)}
            {r.billing === 'api' ? ' · ' + costText(r.cost) : ''}
          </small>
          {r.reason && (
            <details className="replyReason">
              <summary title={r.reason} aria-label="Why this model">
                <Info aria-hidden="true" />
              </summary>
              <p>{r.reason}</p>
            </details>
          )}
        </div>
      )}
    </div>
  )
}
const preflightLabels = {
  checking: 'PreFlight is checking your message…',
  review: 'PreFlight is waiting for review',
  rewritten: 'PreFlight rewrite',
  original: 'PreFlight kept the original',
  edited: 'PreFlight edit',
  fallback: 'PreFlight fell back to the original',
}

function PreflightDetails({ review, status }) {
  const pending = ['checking', 'review'].includes(review.status)
  const label =
    pending && ['stopped', 'interrupted', 'error'].includes(status)
      ? 'PreFlight ended'
      : preflightLabels[review.status]
  const usage = [
    [...new Set([review.model, review.provider].filter(Boolean))].join(' · '),
    priceType[review.billing],
    Number.isFinite(review.ms) && visibleTime(review.ms),
    Number.isFinite(review.tokens) &&
      `${review.estimated ? 'About ' : ''}${review.tokens.toLocaleString()} tokens`,
    Number.isFinite(review.cost) && costText(review.cost),
  ]
    .filter(Boolean)
    .join(' · ')

  if (!review.text && !review.reason && !usage)
    return (
      <small className="preflightStatus" role="status">
        {label}
      </small>
    )

  return (
    <details className="preflightDetails">
      <summary>
        <span role={pending ? 'status' : undefined}>{label}</span>
      </summary>
      <div>
        {usage && <small>{usage}</small>}
        {review.reason && <p>{review.reason}</p>}
        {review.text && (
          <>
            <pre>{review.text}</pre>
            <CopyButton text={review.text} label="Copy PreFlight text" />
          </>
        )}
      </div>
    </details>
  )
}

function Turn({ turn }) {
  const { invoke, t, running } = useHub()
  const hidden = turn.replies.filter((r) => ['contributor', 'action'].includes(r.purpose))
  const main = turn.replies.filter((r) => !hidden.includes(r))
  const preflightPending = ['checking', 'review'].includes(turn.preflight?.status)
  return (
    <article className={cx('turn', turn.kind === 'helper' && 'sideQuestion')}>
      <div className="question">
        {turn.files?.length > 0 && (
          <div className="files">
            {turn.files.map((f, i) => (
              <span key={i}>
                <FileText />
                {f.name}
              </span>
            ))}
          </div>
        )}
        <div className="bubble">{turn.text}</div>
        {turn.preflight && <PreflightDetails review={turn.preflight} status={turn.status} />}
        {turn.changes.map((c, i) => (
          <div key={i} className="change">
            <CornerDownRight />
            {c}
          </div>
        ))}
      </div>
      {hidden.length > 0 && (
        <details className="activity">
          <summary>
            <ChevronDown />
            {turn.actualMode === 'team' ? 'Team contributions' : 'Task activity'} · {hidden.length}
          </summary>
          {hidden
            .filter((r) => r.purpose === 'contributor')
            .map((r) => (
              <Response key={r.id} reply={r} small />
            ))}
          {turn.actions.map((a) => (
            <details key={a.id} className="toolResult">
              <summary>
                {a.type} · {a.path || a.url || a.command} · {a.status}
              </summary>
              <pre>{a.result || a.error}</pre>
            </details>
          ))}
        </details>
      )}
      <div className={cx(turn.actualMode === 'compare' && 'comparisons')}>
        {main.map((r) => (
          <Response
            key={r.id}
            reply={r}
            turnId={turn.id}
            retry={
              !running &&
              turn === t.turns.at(-1) &&
              turn.kind === 'main' &&
              turn.status === 'done' &&
              r.status === 'done' &&
              r.purpose === 'answer' &&
              !turn.actions.length
            }
          />
        ))}
      </div>
      {turn.receipt && (
        <p className="launchReceipt">
          <Check />
          {turn.receipt}
        </p>
      )}
      {!main.length && !turn.receipt && !preflightPending && turn.status === 'running' && (
        <div className="working">
          <Brand size={23} className="spin" />
          {hidden.length ? 'Working through the task…' : 'Preparing a response…'}
        </div>
      )}
      {turn.error && (
        <div className="turnError">
          <TriangleAlert />
          <div>
            <b>{turn.status === 'interrupted' ? 'Work interrupted' : 'Couldn’t complete this request'}</b>
            <p>{turn.error}</p>
          </div>
        </div>
      )}
      {turn.status === 'stopped' && <p className="subtle">Stopped</p>}
      {!running && ['error', 'interrupted', 'stopped'].includes(turn.status) && (
        <button className="btn" onClick={() => invoke('retry', { id: t.id, turn: turn.id })}>
          <RotateCcw />
          Retry with current settings
        </button>
      )}
    </article>
  )
}
export function Conversation() {
  const { t } = useHub(),
    scroll = useRef(null),
    pinned = useRef(true)
  const [down, setDown] = useState(false)
  useLayoutEffect(() => {
    const el = scroll.current
    if (pinned.current) el.scrollTop = el.scrollHeight
  })
  return (
    <div className="conversation">
      <div
        className="transcript"
        ref={scroll}
        onScroll={(e) => {
          const el = e.currentTarget
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 100
          setDown(!pinned.current)
        }}
      >
        <div className="transcriptBody">
          {t.turns.map((turn) => (
            <Turn key={turn.id} turn={turn} />
          ))}
        </div>
      </div>
      {down && (
        <IconButton
          className="down"
          label="Jump to latest"
          onClick={() => {
            pinned.current = true
            scroll.current.scrollTo({ top: scroll.current.scrollHeight, behavior: 'smooth' })
          }}
        >
          <ArrowDown />
        </IconButton>
      )}
    </div>
  )
}
export function TerminalPanel() {
  const { t, project, data, invoke, setTerminal } = useHub()
  const [lines, setLines] = useState([]),
    [cmd, setCmd] = useState(''),
    [running, setRunning] = useState(false)
  const log = useRef()
  useLayoutEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [lines])
  async function submit(e) {
    e.preventDefault()
    if (!cmd.trim() || running) return
    setLines((v) => [...v, '› ' + cmd])
    setCmd('')
    setRunning(true)
    const output = await invoke('terminal', { id: t.id, command: cmd })
    setRunning(false)
    setLines((v) =>
      [...v, output === false ? 'Command stopped or unavailable.' : output || 'Completed.'].slice(-50),
    )
  }
  return (
    <div className="terminalPanel">
      <header>
        <Terminal />
        {data.platform === 'win32' ? 'PowerShell' : 'Shell'}
        <span>{project?.root || data.home}</span>
        {running && (
          <IconButton label="Stop command" onClick={() => invoke('stopTerminal', { id: t.id })}>
            <Square />
          </IconButton>
        )}
        <IconButton
          label="Close terminal"
          onClick={() => {
            if (running) invoke('stopTerminal', { id: t.id })
            setTerminal(false)
          }}
        >
          <X />
        </IconButton>
      </header>
      <pre ref={log}>{lines.join('\n')}</pre>
      <form onSubmit={submit}>
        <span>›</span>
        <input
          aria-label="Shell command"
          placeholder={project ? 'Run a command in this project' : 'Run a command in your home folder'}
          autoFocus
          value={cmd}
          readOnly={running}
          onChange={(e) => setCmd(e.target.value)}
        />
        {running ? (
          <Loader />
        ) : (
          <button>
            <ArrowRight />
          </button>
        )}
      </form>
    </div>
  )
}
