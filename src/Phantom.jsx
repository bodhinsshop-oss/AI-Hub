import React, { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  ChevronRight,
  Flag,
  Globe2,
  LockKeyhole,
  RotateCcw,
  Settings2,
  X,
} from 'lucide-react'
import { useHub, cx, Modal, Row, Toggle, IconButton, Loader } from './ui.jsx'
import { levelFor } from '../phantom/core.mjs'

export function Ghost({ size = 17 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" className="ghostMark">
      <path
        d="M4 19.3v-8.7A8 8 0 0 1 20 10.6v8.7a1 1 0 0 1-1.6.8l-2.5-1.8-3.3 2.3a1 1 0 0 1-1.2 0l-3.3-2.3-2.5 1.8a1 1 0 0 1-1.6-.8Z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path d="M9.25 9.5v2.6m5.5-2.6v2.6" stroke="currentColor" strokeWidth="2.15" strokeLinecap="round" />
    </svg>
  )
}
const excerpt = (s) => s.replace(/(\*\*|__|`)(.+?)\1/g, '$2')
const labels = {
  waiting: 'Unchecked',
  low: 'Low risk',
  elevated: 'Elevated risk',
  questionable: 'Questionable',
  high: 'High risk',
}
const kinds = {
  support: 'Source support',
  tool: 'Action result',
  'missing-action': 'Missing result',
  'missing-source': 'Unavailable source',
  contradiction: 'Conflicting claims',
  precision: 'Unconfirmed figure',
  math: 'Calculation',
  citation: 'Source check',
  loop: 'Repetition',
  'tool-loop': 'Repeated action',
  correction: 'Missed correction',
  semantic: 'Possible conflict',
  drift: 'Instruction missed',
  dependency: 'Disputed premise',
}
function Bar({ score }) {
  return (
    <span className="phTrack" aria-hidden="true">
      <i style={{ width: (score ?? 0) + '%' }} />
    </span>
  )
}
export function Meter({ reply: r, live = false }) {
  const { open, data } = useHub()
  if (!data.settings.phantom || (live && !data.settings.phantomLive)) return null
  const a = r.phantom,
    score = a?.score,
    level = levelFor(score)
  const summary =
    a?.error ||
    a?.excluded ||
    (score != null
      ? labels[level] + ' · ' + score + ' out of 100'
      : live
        ? 'Waiting for evidence'
        : a
          ? 'Not enough evidence'
          : 'Check this answer')
  const hint =
    summary + (a ? ' · ' + a.coverage.checked + ' of ' + a.coverage.total + ' statements checked' : '')
  return (
    <button
      className={cx('phMeter', live && 'phLive')}
      data-level={level}
      onClick={() => open('phantom', r.id)}
      title={'Phantom · ' + hint}
      aria-label={'Phantom · ' + hint}
    >
      <Ghost />
      {live && <span>Phantom</span>}
      <Bar score={score} />
      <span className="phNumber">{score ?? '–'}</span>
      {live && score != null && <span className="phLiveLabel">{labels[level]}</span>}
    </button>
  )
}
export function PhantomAlert({ reply: r, turnId }) {
  const { t, data, invoke, open } = useHub()
  const { phantomAlerts, phantomThreshold } = data.settings
  const a = r.phantom
  if (!phantomAlerts || r.phantomDismissed || a?.score == null || a.score < phantomThreshold) return null
  const strongest = a.findings.reduce((x, y) => (x.weight >= y.weight ? x : y), a.findings[0])
  return (
    <aside className="phWarning" data-level={a.level}>
      <AlertTriangle size={17} />
      <div>
        <strong>
          <span role="status">Phantom · {labels[a.level]}</span> ({a.score})
        </strong>
        <div>{strongest?.reason}</div>
        <div className="phLinks">
          <button onClick={() => open('phantom', r.id)}>
            Show issues <ChevronRight size={13} />
          </button>
          {r.status === 'done' && <button onClick={() => open('phantom', r.id + '|recheck')}>Recheck</button>}
        </div>
      </div>
      <IconButton
        label="Dismiss Phantom warning"
        onClick={() => invoke('phantom', { action: 'dismiss', id: t.id, turn: turnId, reply: r.id })}
      >
        <X />
      </IconButton>
    </aside>
  )
}

// Use Markdown positions to decorate only visible prose. Leave links, code,
// copy text and the original Markdown source untouched.
export function markFindings(options) {
  return (tree) => {
    function visit(node) {
      if (!node.children || ['a', 'pre', 'code', 'button', 'math'].includes(node.tagName)) return
      node.children = node.children.flatMap((child) => {
        if (child.type !== 'text') {
          visit(child)
          return [child]
        }
        const start = child.position?.start?.offset
        if (start == null || child.position.end.offset - start !== child.value.length) return [child]
        const parts = []
        let cursor = 0
        for (const f of options.findings) {
          let a = Math.max(cursor, f.start - start),
            b = Math.min(child.value.length, f.end - start)
          if (b <= a || !child.value.slice(a, b).trim()) continue
          while (a < b && /\s/.test(child.value[a])) a++
          while (b > a && /\s/.test(child.value[b - 1])) b--
          if (a > cursor) parts.push({ type: 'text', value: child.value.slice(cursor, a) })
          parts.push({
            type: 'element',
            tagName: 'mark',
            properties: { title: f.reason, id: f.id, className: [levelFor(f.weight)] },
            children: [{ type: 'text', value: child.value.slice(a, b) }],
          })
          cursor = b
        }
        if (!cursor) return [child]
        if (cursor < child.value.length) parts.push({ type: 'text', value: child.value.slice(cursor) })
        return parts
      })
    }
    visit(tree)
  }
}
export function PhantomSettings() {
  const { data, settings } = useHub()
  const s = data.settings
  const items = [
    [
      'phantom',
      'Check answers',
      'Watch for unsupported details, conflicting statements and repeated mistakes.',
    ],
    ['phantomLive', 'Live meter', 'Show risk as each answer arrives.'],
    ...(data.phantom?.grounding
      ? [
          [
            'phantomSources',
            'Compare source passages',
            'Use the larger offline model for files and web excerpts when memory allows.',
          ],
        ]
      : []),
    ['phantomHistory', 'Conversation history', 'Compare recent turns in this chat and show the trend.'],
    ['phantomAlerts', 'Risk alerts', 'Show one warning under a reply when it crosses the threshold.'],
    ['phantomHighlights', 'Highlight issues', 'Underline passages you can click to see the evidence.'],
  ]
  return (
    <>
      <div className="phIntro">
        <Ghost size={28} />
        <div>
          <b>Local checks</b>
          <small>
            {data.phantom?.semantic
              ? 'Text rules and an offline language model'
              : 'Text rules only. Offline language model unavailable.'}
          </small>
        </div>
      </div>
      {items.map(([k, label, hint]) => (
        <Row key={k} title={label} hint={hint}>
          <Toggle
            label={label}
            checked={s[k]}
            disabled={k !== 'phantom' && !s.phantom}
            onChange={(v) => settings({ [k]: v })}
          />
        </Row>
      ))}
      <Row title="Alert threshold" hint="75 is the default for high risk.">
        <select
          aria-label="Alert threshold"
          disabled={!s.phantom || !s.phantomAlerts}
          value={s.phantomThreshold}
          onChange={(e) => settings({ phantomThreshold: Number(e.target.value) })}
        >
          {[50, 60, 75, 85, 90, 95].map((n) => (
            <option key={n} value={n}>
              {n} / 100
            </option>
          ))}
        </select>
      </Row>
      <p>
        Risk is an estimate. Some mistakes leave no visible clues. A gray bar means there was too little
        evidence to score the answer.
      </p>
      <div className="infoBox">
        <LockKeyhole />
        <div>
          <b>Private by default</b>
          <small>
            Checks and feedback stay with the chat. Web checks require a preview and your approval. The
            standalone API starts only from the terminal.
          </small>
        </div>
      </div>
    </>
  )
}
function Trend({ report: a, id }) {
  const { close, t } = useHub()
  const ids = new Set(t.turns.flatMap((x) => x.replies.map((r) => r.id)))
  const points = [...(a.points || []).filter((k) => ids.has(k)), id]
  if (points.length < 2) return null
  function jump(key) {
    close()
    requestAnimationFrame(() => {
      const el = document.getElementById('reply-' + key)
      el?.scrollIntoView({ block: 'center' })
      el?.querySelector('.phMeter')?.focus({ preventScroll: true })
    })
  }
  return (
    <section className="phTrend">
      <div>
        <b>Conversation risk</b>
        <small>{a.rising ? 'Rising over recent replies' : points.length + ' recent replies'}</small>
      </div>
      <div className="phPlot">
        {points.map((key, i) => {
          const reply = t.turns.flatMap((x) => x.replies).find((r) => r.id === key)
          const value = reply?.phantom?.score ?? null
          const label =
            'Reply ' +
            (i + 1) +
            ' · ' +
            (value == null ? 'Unchecked' : value + '/100') +
            ' · ' +
            (reply?.model || '')
          return (
            <button
              key={key}
              data-level={levelFor(value)}
              aria-label={label}
              title={label}
              onClick={() => jump(key)}
            >
              <span style={{ height: value == null ? '3px' : Math.max(8, value) + '%' }} />
            </button>
          )
        })}
      </div>
      <div>
        <small>Earlier</small>
        <small>This reply</small>
      </div>
    </section>
  )
}
export function PhantomDialog({ arg }) {
  const { data, t, close, open, invoke, local, project } = useHub()
  const [id, focus] = arg.split('|')
  const turn = t.turns.find((x) => x.replies.some((r) => r.id === id))
  const r = turn?.replies.find((x) => x.id === id)
  const a = r?.phantom
  const [mode, setMode] = useState(focus === 'recheck' ? 'recheck' : '')
  const [busy, setBusy] = useState(false)
  const [reviewer, setReviewer] = useState('')
  const [query, setQuery] = useState('')
  const [notice, setNotice] = useState('')
  const selected = useRef(null)
  useEffect(() => {
    selected.current?.scrollIntoView({ block: 'nearest' })
  }, [focus])
  if (!r || !data.settings.phantom) return null
  const live = r.status === 'streaming'
  const level = levelFor(a?.score)
  const locked = local || data.settings.permissions.web === 'deny' || project?.permissions?.web === 'deny'
  const findings = [...(a?.findings || [])].sort((x, y) => y.weight - x.weight)
  const reviewers = data.phantom?.reviewers || []
  const send = async (action, options = {}) => {
    setBusy(true)
    setNotice('')
    const result = await invoke('phantom', { id: t.id, turn: turn.id, reply: id, action, ...options })
    setBusy(false)
    if (result && action !== 'feedback') {
      setMode('')
      setNotice(action === 'verify' ? 'Checked the available passages.' : 'Local recheck complete.')
    }
  }
  function verify(value) {
    setMode('verify')
    setQuery(excerpt(value).slice(0, 600))
    setNotice('')
  }
  return (
    <Modal
      title="Phantom"
      className="phDialog"
      onClose={close}
      footer={
        <>
          <IconButton label="Phantom settings" onClick={() => open('settings', 'Phantom')}>
            <Settings2 />
          </IconButton>
          <button
            className="btn"
            disabled={busy || live}
            onClick={() => {
              setMode(mode === 'recheck' ? '' : 'recheck')
              setNotice('')
            }}
          >
            <RotateCcw />
            Recheck
          </button>
          <button
            className="btn primary"
            disabled={busy || live}
            onClick={() =>
              mode === 'verify'
                ? setMode('')
                : verify(
                    findings[0]?.quote || r.text.slice(a?.claims[0]?.start || 0, a?.claims[0]?.end || 180),
                  )
            }
          >
            <Globe2 />
            Verify
          </button>
        </>
      }
    >
      <div className="dialogBody phBody scroll">
        <section className="phSummary" data-level={level}>
          <div>
            <span>
              <Ghost size={22} />
              {a?.error || (a?.score == null && live ? 'Waiting for evidence' : labels[level])}
            </span>
            <strong>
              {a?.score ?? '–'}
              <small> / 100</small>
            </strong>
          </div>
          <Bar score={a?.score} />
          <small>
            {a?.excluded ||
              (!a
                ? live
                  ? 'Checking complete sentences as they arrive.'
                  : 'Choose Recheck to analyze this answer.'
                : a.coverage.checked +
                  ' of ' +
                  a.coverage.total +
                  ' statements checked' +
                  (a.truncated ? ' · Partial scan' : '') +
                  (a.checking ? ' · Comparing sources…' : ''))}
          </small>
        </section>
        {mode === 'recheck' && (
          <section className="phAction">
            <b>Recheck on this computer</b>
            <p>Compare a wider set of passages. Nothing leaves this device.</p>
            {!!reviewers.length && (
              <select
                aria-label="Optional local reviewer"
                value={reviewer}
                onChange={(e) => setReviewer(e.target.value)}
              >
                <option value="">Offline checks only</option>
                {reviewers.map((m) => (
                  <option key={m.key} value={m.key}>
                    Also ask {m.name}
                  </option>
                ))}
              </select>
            )}
            {reviewer && (
              <p>
                One local request includes your prompt, reply, source excerpts, tool results
                {data.settings.phantomHistory === false ? '' : ' and recent messages'}. It may load a model
                into memory and uses up to {Math.min(160, data.settings.maxOutput)} output tokens. No tools
                will run.
              </p>
            )}
            <button className="btn primary" disabled={busy} onClick={() => send('recheck', { reviewer })}>
              {busy ? <Loader /> : null}Run local check
            </button>
          </section>
        )}
        {mode === 'verify' && (
          <section className="phAction">
            {locked ? (
              <>
                <b>Web verification is off</b>
                <p>
                  {local ? 'This chat is Local only.' : 'Web permissions block this request.'} Use Recheck to
                  compare local evidence.
                </p>
              </>
            ) : (
              <>
                <label className="field">
                  Search Wikipedia or paste a public HTTPS page
                  <textarea
                    autoFocus
                    maxLength={600}
                    rows={3}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </label>
                <p>
                  Only the text above goes to{' '}
                  {/^https?:\/\//i.test(query.trim()) ? 'the specified site' : 'en.wikipedia.org'}. Remove
                  private details. Review the exact URL before sending.
                </p>
                <button
                  className="btn primary"
                  disabled={busy || !query.trim()}
                  onClick={() => send('verify', { query })}
                >
                  {busy ? <Loader /> : null}Preview request
                </button>
              </>
            )}
          </section>
        )}
        {notice && (
          <p role="status" className="phNotice">
            <Check size={14} />
            {notice}
          </p>
        )}
        {a?.review && (
          <section className="phIssue" aria-label="Local second opinion">
            <div className="phIssueHead">
              <b>Second opinion · {a.review.name}</b>
              {a.review.verdict && (
                <span data-level={a.review.verdict === 'conflict' ? 'high' : 'waiting'}>
                  {a.review.verdict === 'conflict'
                    ? 'Possible conflict'
                    : a.review.verdict === 'consistent'
                      ? 'No conflict found'
                      : 'Unclear'}
                </span>
              )}
            </div>
            {a.review.quote && <blockquote>{a.review.quote}</blockquote>}
            <p>{a.review.text}</p>
            <small>
              {a.review.tokens} local tokens · Advisory only
              {a.review.truncated ? ' · Partial input or output' : ''}
            </small>
            {a.review.quote && (
              <div className="phLinks">
                <button
                  disabled={busy}
                  onClick={() => {
                    verify(a.review.quote)
                    document.querySelector('.phBody')?.scrollTo(0, 0)
                  }}
                >
                  Verify quote
                </button>
              </div>
            )}
          </section>
        )}
        {a && data.settings.phantomHistory && <Trend report={a} id={id} />}
        {a?.localization === 'ready' && (
          <div className="phEvidence">
            Compared individual details with{' '}
            {a.comparedWith === 'tool'
              ? 'the recorded actions'
              : a.comparedWith === 'instruction'
                ? 'your messages'
                : 'the supplied text'}{' '}
            on this device.
          </div>
        )}
        {a?.localization === 'length' && (
          <div className="phEvidence">
            This input was too long for word-by-word review. Only shorter excerpts could be compared.
          </div>
        )}
        {a?.document && (
          <div className="phEvidence">
            {a.document === 'review'
              ? 'Some details may not be supported by the supplied excerpt. Review the original.'
              : a.document === 'likely supported'
                ? 'The answer appears consistent with the source as a whole.'
                : 'The whole-source comparison was inconclusive.'}
          </div>
        )}
        {a && (
          <h3>
            {findings.length
              ? 'Findings · ' + findings.length
              : a.document === 'review'
                ? 'No specific passage isolated'
                : a.score == null
                  ? 'Insufficient evidence'
                  : 'No specific issues detected'}
          </h3>
        )}
        {findings.map((f) => {
          const flagged = r.phantomFeedback?.includes(f.id)
          return (
            <section
              key={f.id}
              className={cx('phIssue', focus === f.id && 'phSelected')}
              ref={focus === f.id ? selected : null}
            >
              <div className="phIssueHead">
                <b>{kinds[f.kind] || 'Check this claim'}</b>
                <span data-level={levelFor(f.weight)}>{labels[levelFor(f.weight)]}</span>
              </div>
              {!!f.quote && <blockquote>{excerpt(f.quote)}</blockquote>}
              {!!f.statement && f.statement !== f.quote && <p>{excerpt(f.statement)}</p>}
              <p>{f.reason}</p>
              {!!f.evidence && <div className="phEvidence">{f.evidence}</div>}
              {!live && (
                <div className="phLinks">
                  <button
                    disabled={busy}
                    onClick={() => {
                      verify(f.statement || f.quote)
                      document.querySelector('.phBody')?.scrollTo(0, 0)
                    }}
                  >
                    Verify this
                  </button>
                  <button
                    aria-pressed={!!flagged}
                    disabled={busy}
                    onClick={() => send('feedback', { finding: f.id })}
                  >
                    <Flag size={12} />
                    {flagged ? 'Marked incorrect' : 'Flag a false alarm'}
                  </button>
                </div>
              )}
            </section>
          )
        })}
        {!!a?.sources?.length && (
          <>
            <h3>Sources reviewed</h3>
            {a.sources.map((s) => (
              <section className="phIssue" key={s.url}>
                <button className="phSource" onClick={() => invoke('link', { url: s.url })}>
                  {s.title}
                  <ArrowUpRight size={14} />
                </button>
                <p>
                  {s.excerpt.slice(0, 420)}
                  {s.excerpt.length > 420 ? '…' : ''}
                </p>
              </section>
            ))}
          </>
        )}
        {!!a?.claims?.length && (
          <details className="phClaims">
            <summary>Review statements ({a.claims.length})</summary>
            {a.claims.map((c) => (
              <section key={c.start}>
                <b>{c.status || 'Unchecked'}</b>
                <p>{r.text.slice(c.start, c.end)}</p>
                {c.excerpt && (
                  <div className="phEvidence">
                    {c.source} · {c.excerpt}
                  </div>
                )}
                {!live && (
                  <button
                    className="phSource"
                    onClick={() => {
                      verify(r.text.slice(c.start, c.end))
                      document.querySelector('.phBody')?.scrollTo(0, 0)
                    }}
                  >
                    Verify this
                  </button>
                )}
              </section>
            ))}
            {a.omitted > 0 && <small>Showing the first 40 statements.</small>}
          </details>
        )}
        <p className="phHelp">
          This score estimates risk from available evidence. It can miss mistakes.
          {a?.grounding === 'ready'
            ? ' Includes offline source comparisons.'
            : a?.grounding === 'unavailable'
              ? {
                  disabled: ' Source comparisons are turned off in Phantom settings.',
                  memory:
                    ' Source comparison was skipped because memory was low. Free up memory and choose Recheck.',
                  missing: ' The offline source comparison model is missing.',
                }[a.groundingReason] || ' Source comparison could not finish. Choose Recheck to try again.'
              : ''}
          {a?.semantic === 'unavailable'
            ? ' The offline language model was unavailable.'
            : a?.semantic === 'ready'
              ? ' Includes offline language model checks.'
              : ''}
        </p>
      </div>
    </Modal>
  )
}
