import React, { useEffect, useRef, useState } from 'react'
import { BookOpen, Link, Search, Settings, Square } from 'lucide-react'
import { useHub } from '../ui.jsx'
import './research.css'

const labels = {
  pending: 'Waiting',
  searching: 'Searching',
  done: 'Complete',
  failed: 'Failed',
  canceled: 'Canceled',
}

export default function Research({ initial }) {
  const { t, invoke, notify } = useHub()
  const [mode, setMode] = useState(initial?.tab === 'deep' ? 'deep' : 'search')
  const [query, setQuery] = useState(initial?.query || '')
  const [plan, setPlan] = useState([])
  const [job, setJob] = useState(null)
  const [starting, setStarting] = useState(false)
  const [settings, setSettings] = useState(false)
  const [endpoint, setEndpoint] = useState('')
  const [draftEndpoint, setDraftEndpoint] = useState('')
  const [excluded, setExcluded] = useState([])
  const [sending, setSending] = useState(false)
  const [cancelRequested, setCancelRequested] = useState(false)
  const mounted = useRef(false)
  const owned = useRef(null)
  const thread = useRef(t.id)
  const useInvoke = useRef(invoke)
  useInvoke.current = invoke
  thread.current = t.id
  const running = job?.status === 'running'
  const statusText =
    job?.status === 'complete'
      ? 'Search complete'
      : job?.status === 'failed'
        ? 'Search failed'
        : job?.status === 'canceled'
          ? 'Search canceled'
          : ''
  const usedSources =
    job?.sources
      ?.filter((source) => !excluded.includes(source.id) && (source.text || source.snippet))
      .slice(0, 8) || []

  useEffect(() => {
    mounted.current = true
    useInvoke.current('research:settings').then((stored) => {
      if (mounted.current && stored) {
        setEndpoint(stored.endpoint)
        setDraftEndpoint(stored.endpoint)
      }
    })
    return () => {
      mounted.current = false
      if (owned.current) void useInvoke.current('research:forget', { jobId: owned.current })
      owned.current = null
    }
  }, [])

  useEffect(() => {
    if (!owned.current) return
    void useInvoke.current('research:forget', { jobId: owned.current })
    owned.current = null
    setJob(null)
  }, [t.id])

  useEffect(() => {
    if (!running || !job?.id) return
    const id = job.id
    let stopped = false
    let timer
    async function update() {
      const next = await useInvoke.current('research:status', { jobId: id }, { quiet: true })
      if (stopped || owned.current !== id) return
      if (next) setJob(next)
      if (next?.status === 'running') timer = setTimeout(update, 350)
    }
    timer = setTimeout(update, 250)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [job?.id, running])

  async function getPlan() {
    const response = await invoke('research:plan', { query })
    if (Array.isArray(response)) setPlan(response)
  }

  async function start(event) {
    event.preventDefault()
    if (starting || running || !query.trim()) return
    if (mode === 'deep' && !plan.length) {
      await getPlan()
      return
    }
    setStarting(true)
    setCancelRequested(false)
    setExcluded([])
    const originalThread = t.id
    try {
      const next = await invoke('research:start', { id: originalThread, query, queries: plan, mode })
      if (!next?.id) return
      if (!mounted.current || thread.current !== originalThread) {
        await invoke('research:forget', { jobId: next.id }, { quiet: true })
        return
      }
      if (owned.current) void invoke('research:forget', { jobId: owned.current }, { quiet: true })
      owned.current = next.id
      setJob(next)
    } finally {
      if (mounted.current) setStarting(false)
    }
  }

  async function cancel() {
    setCancelRequested(true)
    const result = await invoke('research:cancel', { jobId: job.id })
    if (!result) setCancelRequested(false)
  }

  async function send() {
    setSending(true)
    try {
      const response = await invoke('research:send', {
        id: t.id,
        jobId: job.id,
        ids: usedSources.map(({ id }) => id),
      })
      if (response?.turnId) notify('Research sent to the chat.')
    } finally {
      setSending(false)
    }
  }

  async function saveSettings(event) {
    event.preventDefault()
    const next = await invoke('research:settings-save', { endpoint: draftEndpoint })
    if (next) {
      setEndpoint(next.endpoint)
      setDraftEndpoint(next.endpoint)
      setSettings(false)
      notify('Search provider saved.')
    }
  }

  return (
    <section className="hub-research">
      <div className="hub-research-nav">
        <button
          type="button"
          aria-pressed={mode === 'search'}
          disabled={running || starting}
          onClick={() => {
            setMode('search')
            setPlan([])
          }}
        >
          <Search size={16} /> Search
        </button>
        <button
          type="button"
          aria-pressed={mode === 'deep'}
          disabled={running || starting}
          onClick={() => setMode('deep')}
        >
          <BookOpen size={16} /> Deep research
        </button>
        <button
          type="button"
          aria-label="Search provider settings"
          aria-expanded={settings}
          className="hub-research-settings"
          disabled={running || starting}
          onClick={() => setSettings(!settings)}
        >
          <Settings size={16} />
        </button>
      </div>
      {settings && (
        <form className="hub-research-provider" onSubmit={saveSettings}>
          <label>
            SearXNG server URL
            <input
              value={draftEndpoint}
              onChange={(event) => setDraftEndpoint(event.target.value)}
              placeholder="http://127.0.0.1:8080"
            />
          </label>
          <p>Enable JSON output in SearXNG. Clear the URL to use Bing RSS and Wikipedia.</p>
          <button type="submit">Save provider</button>
        </form>
      )}
      <p className="hub-research-disclosure">
        {endpoint
          ? 'Search provider: SearXNG (' + new URL(endpoint).hostname + ')'
          : 'Search provider: Bing RSS, with Wikipedia as fallback.'}
        {t.temporary && ' This session stays out of chat history.'}
      </p>
      <form className="hub-research-form" onSubmit={start}>
        <label>
          {mode === 'deep' ? 'Research question' : 'Search query or public URL'}
          <textarea
            value={query}
            rows={mode === 'deep' ? 3 : 2}
            maxLength={450}
            disabled={running || starting}
            onChange={(event) => {
              setQuery(event.target.value)
              setPlan([])
            }}
            placeholder={
              mode === 'deep' ? 'What do you want to investigate?' : 'Search public websites or paste a link'
            }
          />
        </label>
        {mode === 'deep' && !!plan.length && (
          <div className="hub-research-plan">
            <h3>Search plan</h3>
            <p>Edit the queries before starting. AI Hub opens up to eight results for source excerpts.</p>
            {plan.map((value, index) => (
              <label key={index}>
                Query {index + 1}
                <input
                  value={value}
                  maxLength={450}
                  disabled={running || starting}
                  onChange={(event) =>
                    setPlan(plan.map((entry, position) => (position === index ? event.target.value : entry)))
                  }
                />
              </label>
            ))}
            {plan.length < 4 && (
              <button type="button" disabled={running || starting} onClick={() => setPlan([...plan, ''])}>
                Add query
              </button>
            )}
          </div>
        )}
        <div className="hub-research-actions">
          <button
            className="hub-research-primary"
            type="submit"
            disabled={
              running ||
              starting ||
              !query.trim() ||
              (mode === 'deep' && plan.length > 0 && !plan.some((value) => value.trim()))
            }
          >
            {starting
              ? 'Starting…'
              : mode === 'deep'
                ? plan.length
                  ? 'Start research'
                  : 'Build plan'
                : 'Search'}
          </button>
          {running && (
            <button type="button" onClick={cancel} disabled={cancelRequested}>
              <Square size={13} /> {cancelRequested ? 'Canceling…' : 'Cancel search'}
            </button>
          )}
        </div>
      </form>
      {job && (
        <div className="hub-research-results">
          <div className="hub-research-progress">
            <h3 role="status">{running ? 'Searching and reading sources…' : statusText}</h3>
            {job.error && <p role="alert">{job.error}</p>}
            <ul>
              {job.steps.map((step) => (
                <li key={step.query}>
                  <span>
                    <b>{step.query}</b>
                    <small>
                      {step.error ||
                        [step.provider, typeof step.count === 'number' ? step.count + ' results' : '']
                          .filter(Boolean)
                          .join(' · ')}
                    </small>
                  </span>
                  <span>{labels[step.status]}</span>
                </li>
              ))}
            </ul>
            {running && job.sources.some((source) => source.readState === 'reading') && (
              <p>Reading source pages…</p>
            )}
          </div>
          {!job.sources.length && job.status === 'complete' && (
            <p>No public sources were found. Try a shorter query.</p>
          )}
          {!!job.sources.length && (
            <section aria-label="Research sources">
              <div className="hub-research-result-head">
                <h3>
                  Sources <small>{job.sources.length}</small>
                </h3>
                <button
                  type="button"
                  className="hub-research-primary"
                  disabled={running || sending || !usedSources.length}
                  onClick={send}
                >
                  {sending
                    ? 'Sending…'
                    : 'Ask chat with ' +
                      usedSources.length +
                      (usedSources.length === 1 ? ' source' : ' sources')}
                </button>
              </div>
              <p>
                Checked sources are shared with the model used for the next reply. Up to eight are included.
              </p>
              {job.sources.map((source) => (
                <article key={source.id} className="hub-research-source">
                  <div className="hub-research-source-head">
                    <label>
                      <input
                        type="checkbox"
                        checked={!excluded.includes(source.id)}
                        disabled={!(source.text || source.snippet)}
                        onChange={(event) =>
                          setExcluded(
                            event.target.checked
                              ? excluded.filter((id) => id !== source.id)
                              : [...excluded, source.id],
                          )
                        }
                      />
                      <span>
                        <b>{source.title}</b>
                        <small>
                          {source.host} · {source.provider}
                          {source.date ? ' · ' + source.date : ''}
                        </small>
                      </span>
                    </label>
                    <button
                      type="button"
                      aria-label={'Open ' + source.title}
                      title="Open source"
                      onClick={() => invoke('link', { url: source.url })}
                    >
                      <Link size={15} />
                    </button>
                  </div>
                  {source.snippet && <p>{source.snippet}</p>}
                  {source.readState === 'reading' && <p>Reading page…</p>}
                  {source.readState === 'unavailable' && (
                    <p>
                      Page unavailable.{' '}
                      {source.snippet ? 'Using the search snippet.' : 'No excerpt available.'}
                    </p>
                  )}
                  {source.text && (
                    <details>
                      <summary>Read page excerpt</summary>
                      <pre>{source.text}</pre>
                    </details>
                  )}
                </article>
              ))}
            </section>
          )}
        </div>
      )}
    </section>
  )
}
