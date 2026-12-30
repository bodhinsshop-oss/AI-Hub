import React, { useRef, useState, useLayoutEffect, memo } from 'react'
import { Meter, PhantomAlert, markFindings } from './Phantom.jsx'
import { versionGroups } from '../desktop/workspace/chats.mjs'
import { TurnTools, SelectionReply } from './workspace/ChatTools.jsx'
import { RichMessage } from './studio/RichMessage.jsx'
import { PanelsTopLeft } from 'lucide-react'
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
const Markdown = memo(({ text, findings, replyId }) => {
  const { open } = useHub()
  const options = findings?.length
    ? {
        rehypePlugins: [[markFindings, { findings: [...findings].sort((a, b) => a.start - b.start) }]],
        components: {
          mark: ({ children, title, id, className }) => (
            <button
              title={title}
              data-level={className}
              className="phMark"
              onClick={() => open('phantom', replyId + '|' + id)}
            >
              {children}
            </button>
          ),
        },
      }
    : {}
  return <RichMessage text={text} {...options} />
})
function Response({ reply: r, turnId, small = false, retry = false }) {
  const { models, invoke, t, data, openPanel } = useHub()
  const tracked =
    data.settings.phantom &&
    !small &&
    (r.status === 'done' || r.status === 'streaming') &&
    ['answer', 'synthesis', 'comparison', 'helper'].includes(r.purpose) &&
    !(r.status === 'streaming' && /^\s*(?:```(?:json)?\s*)?\{/.test(r.text))
  const model = models.find((m) => m.key === r.key)
  const canRate = r.status === 'done' && ['answer', 'comparison', 'helper', 'synthesis'].includes(r.purpose)
  const rate = (value) =>
    invoke('feedback', { id: t.id, turn: turnId, reply: r.id, value: r.rating === value ? 0 : value })
  return (
    <div id={'reply-' + r.id} className={cx('answer', small && 'smallAnswer')}>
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
        {tracked && r.status === 'streaming' && <Meter reply={r} live />}
      </div>
      {r.text && (
        <Markdown
          text={r.text}
          replyId={r.id}
          findings={tracked && data.settings.phantomHighlights ? r.phantom?.findings : undefined}
        />
      )}
      {tracked && <PhantomAlert reply={r} turnId={turnId} />}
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
            <IconButton
              label="Open in Canvas"
              onClick={() => openPanel('studio', { text: r.text, title: t.title, language: 'markdown' })}
            >
              <PanelsTopLeft />
            </IconButton>
          )}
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
          {tracked && <Meter reply={r} />}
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

function Turn({ group }) {
  const turn = group.current
  const { invoke, t, running, jumpTo, data, openPanel, open } = useHub()
  const hidden = turn.replies.filter((r) => ['contributor', 'action'].includes(r.purpose))
  const main = turn.replies.filter((r) => !hidden.includes(r))
  const preflightPending = ['checking', 'review'].includes(turn.preflight?.status)
  return (
    <article id={'turn-' + turn.id} className={cx('turn', turn.kind === 'helper' && 'sideQuestion')}>
      <div className="question">
        {turn.files?.length > 0 && (
          <div className="files">
            {turn.files.map((f, i) => (
              <button
                key={i}
                title="Inspect or attach again"
                onClick={() => open('attachment', { id: t.id, turn: turn.id, index: i })}
              >
                <FileText />
                {f.name}
              </button>
            ))}
          </div>
        )}
        {turn.workStep && (
          <button type="button" className="wsStepLink" onClick={() => openPanel('tasks', { tab: 'work' })}>
            Work plan · Step {turn.workStep.index} of {turn.workStep.count}
          </button>
        )}
        <div className="bubble">{turn.text}</div>
        <TurnTools group={group} />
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
              group.items.at(-1) === t.turns.at(-1) &&
              !turn.scheduled &&
              !turn.work &&
              turn.kind === 'main' &&
              turn.status === 'done' &&
              r.status === 'done' &&
              r.purpose === 'answer' &&
              !turn.actions.length
            }
          />
        ))}
      </div>
      {turn.sources?.length > 0 && (
        <div className="wsSources">
          <div className="wsLabel">Sources</div>
          {turn.sources.map((s, i) => (
            <button key={i} title={s.url} onClick={() => invoke('link', { url: s.url })}>
              <b>[{i + 1}]</b>
              <span>{s.title || s.url}</span>
              <ArrowUpRight />
            </button>
          ))}
        </div>
      )}
      {turn.references?.length > 0 && (
        <details className="wsRefs">
          <summary>Used {turn.references.length} local references</summary>
          {turn.references.map((x, i) => {
            const available = data.threads.some((c) => c.id === x.threadId)
            return (
              <button
                key={i}
                className="wsLink"
                disabled={!available}
                onClick={async () => {
                  await invoke('select', { id: x.threadId })
                  jumpTo(x.threadId, x.turnId)
                }}
              >
                {x.kind} · {x.title}
                {x.passage ? ' · section ' + x.passage : ''}
              </button>
            )
          })}
        </details>
      )}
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
      {!running &&
        !turn.scheduled &&
        !turn.work &&
        !turn.actions.length &&
        ['error', 'interrupted', 'stopped'].includes(turn.status) && (
          <button className="btn" onClick={() => invoke('retry', { id: t.id, turn: turn.id })}>
            <RotateCcw />
            Retry with current settings
          </button>
        )}
    </article>
  )
}
export function Conversation() {
  const { t, jump, invoke } = useHub(),
    scroll = useRef(null),
    pinned = useRef(true)
  const groups = versionGroups(t)
  const [down, setDown] = useState(false)
  useLayoutEffect(() => {
    const el = scroll.current
    if (pinned.current) el.scrollTop = el.scrollHeight
  })
  useLayoutEffect(() => {
    if (jump?.id !== t.id) return
    const group = groups.find((g) => g.items.some((x) => x.id === jump.turn))
    if (!group) return
    pinned.current = false
    if (group.current.id !== jump.turn) invoke('version', { id: t.id, turn: jump.turn })
    const timer = setTimeout(() => {
      const target = document.getElementById('turn-' + jump.turn)
      target?.scrollIntoView({ block: 'center' })
      target?.classList.add('wsTarget')
      setTimeout(() => target?.classList.remove('wsTarget'), 1800)
    }, 100)
    return () => clearTimeout(timer)
  }, [jump])
  return (
    <div className="conversation">
      <SelectionReply />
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
          {groups.map((group) => (
            <Turn key={group.id} group={group} />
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
  const { t, project, data, invoke, setTerminal, terminalDraft } = useHub()
  const [lines, setLines] = useState([]),
    [cmd, setCmd] = useState(''),
    [running, setRunning] = useState(false)
  React.useEffect(() => {
    if (terminalDraft?.id === t.id) setCmd(terminalDraft.text)
  }, [terminalDraft])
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
