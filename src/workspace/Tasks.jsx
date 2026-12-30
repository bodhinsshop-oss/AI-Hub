import React, { useState } from 'react'
import {
  CalendarClock,
  ChevronRight,
  Pause,
  Play,
  Square,
  Plus,
  Check,
  FileDown,
  PenLine,
  Trash2,
} from 'lucide-react'
import { useHub, IconButton, Toggle } from '../ui.jsx'
import { constraint, costText } from '../../desktop/policy.mjs'

function localDate(ms = Date.now() + 3600000) {
  const d = new Date(ms)
  return new Date(ms - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
const when = (ms) =>
  ms ? new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Complete'
const planDefault = [
  'Inspect the relevant material and list the constraints, gaps and deliverables.',
  'Create a complete first draft using the findings.',
  'Review the draft against the goal, correct any errors and present the finished result.',
]
function ThreadButton({ id, text = 'Open chat' }) {
  const { invoke, data, closePanel } = useHub()
  return data.threads.some((t) => t.id === id) ? (
    <button
      className="wsLink"
      onClick={async () => {
        if (await invoke('select', { id })) closePanel()
      }}
    >
      {text}
      <ChevronRight size={13} />
    </button>
  ) : null
}
function Live({ set }) {
  const { data, invoke } = useHub()
  const jobs = data.running.map((id) => data.threads.find((c) => c.id === id)).filter(Boolean)
  const recent = data.threads
    .filter((c) => !c.temporary && !c.archived && !data.running.includes(c.id) && c.turns.length)
    .sort((a, b) => b.updated - a.updated)
    .slice(0, 10)
  return (
    <div className="wsStack">
      <div className="wsRow">
        <h2>Running now</h2>
        <span className="grow" />
        <button className="btn" onClick={() => set('schedule')}>
          <CalendarClock />
          Schedules
        </button>
      </div>
      {!jobs.length && (
        <div className="wsEmpty">No active jobs. You can start another chat while a reply is running.</div>
      )}
      {jobs.map((c) => {
        const turn = c.turns.findLast((t) => t.kind === 'main')
        const r = turn?.replies.at(-1)
        const paused = turn?.status === 'paused'
        const control = (action) => invoke('control', { id: c.id, action })
        return (
          <div className="wsCard" key={c.id}>
            <div className="wsRow">
              <strong>{c.temporary ? 'Temporary chat' : c.title}</strong>
              <span>
                {paused
                  ? 'Paused'
                  : turn?.actions.at(-1)?.status === 'waiting'
                    ? 'Waiting for approval'
                    : 'Working'}
              </span>
            </div>
            <small>
              {r?.model || 'Preparing'} · {turn?.actions.length || 0} actions · {turn?.replies.length || 0}{' '}
              calls · {costText(turn?.replies.reduce((s, x) => s + (x.cost || 0), 0))} recorded
            </small>
            {!c.temporary && r?.text && <p>{r.text.slice(-240)}</p>}
            <div className="wsRow">
              <ThreadButton id={c.id} />
              <div className="grow" />
              <button className="btn" onClick={() => control(paused ? 'resume' : 'pause')}>
                {paused ? <Play /> : <Pause />}
                {paused ? 'Resume' : 'Pause'}
              </button>
              <button className="btn" onClick={() => control('stop')}>
                <Square />
                Stop
              </button>
            </div>
          </div>
        )
      })}
      <div className="wsRow">
        <h3>Recent activity</h3>
        <div className="grow" />
        <button className="wsLink" onClick={() => set('work')}>
          Create a work plan
        </button>
      </div>
      {!recent.length && <small>Completed tasks will appear here.</small>}
      {recent.map((c) => (
        <div className="wsCard" key={c.id}>
          <strong>{c.title}</strong>
          <div className="wsRow">
            <small>
              {c.turns.at(-1).status} · {when(c.updated)}
            </small>
            <div className="grow" />
            <ThreadButton id={c.id} />
          </div>
        </div>
      ))}
    </div>
  )
}
function Form({ work, initial, cancel, act }) {
  const { data, models, t, project } = useHub()
  const [v, set] = useState(() => ({
    title: '',
    prompt: '',
    projectId: project?.id || '',
    model: '',
    localOnly: true,
    notify: true,
    repeat: 'once',
    maxCost: 0,
    catchUp: false,
    review: true,
    tools: false,
    goal: '',
    steps: [...planDefault],
    ...initial,
    date: localDate(initial?.next || undefined),
  }))
  const [busy, setBusy] = useState(false)
  const update = (patch) => set((x) => ({ ...x, ...patch }))
  const bind = (key) => ({ value: v[key], onChange: (e) => update({ [key]: e.target.value }) })
  const check = (key, label, disabled = false) => (
    <label className="wsCheck">
      <input
        type="checkbox"
        checked={!!v[key]}
        disabled={disabled}
        onChange={(e) => update({ [key]: e.target.checked })}
      />
      {label}
    </label>
  )
  const locked = data.projects.find((p) => p.id === v.projectId)?.localOnly
  const available = models.filter(
    (m) => !constraint(m, data.settings, v.localOnly || locked) && (work || m.local || m.access === 'allow'),
  )
  const model = available.find((m) => m.key === v.model)
  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    if (
      await act(work ? 'plan' : 'save', {
        ...v,
        next: new Date(v.date).getTime(),
        localOnly: !!(v.localOnly || locked),
      })
    )
      cancel()
    setBusy(false)
  }
  return (
    <form onSubmit={submit}>
      <h2>{work ? 'New work plan' : initial?.id ? 'Edit schedule' : 'New schedule'}</h2>
      {work ? (
        <>
          <label>
            What should be finished?
            <textarea
              required
              maxLength={4000}
              placeholder="Create a release checklist from this project’s documentation."
              {...bind('goal')}
            />
          </label>
          {v.steps.map((s, i) => (
            <div key={i} className="wsRow">
              <label>
                Step {i + 1}
                <textarea
                  required
                  maxLength={2500}
                  value={s}
                  onChange={(e) => update({ steps: v.steps.map((x, j) => (j === i ? e.target.value : x)) })}
                />
              </label>
              <IconButton
                label={'Remove step ' + (i + 1)}
                disabled={v.steps.length === 1}
                onClick={() => update({ steps: v.steps.filter((_, j) => i !== j) })}
              >
                <Trash2 />
              </IconButton>
            </div>
          ))}
          <button
            type="button"
            className="btn"
            disabled={v.steps.length >= 24}
            onClick={() => update({ steps: [...v.steps, ''] })}
          >
            <Plus />
            Add step
          </button>
        </>
      ) : (
        <>
          <label>
            Task name
            <input required maxLength={100} {...bind('title')} />
          </label>
          <label>
            Prompt
            <textarea required rows={4} maxLength={16000} {...bind('prompt')} />
          </label>
          <div className="wsRow">
            <label>
              First run · local time
              <input required type="datetime-local" {...bind('date')} />
            </label>
            <label>
              Repeat
              <select {...bind('repeat')}>
                <option value="once">Once</option>
                <option value="hourly">Hourly</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
              </select>
            </label>
          </div>
          {check('catchUp', 'Run once after a missed start instead of skipping it')}
        </>
      )}
      <label>
        Project
        <select
          aria-label="Project"
          required={work}
          value={v.projectId || ''}
          onChange={(e) => update({ projectId: e.target.value, model: '' })}
        >
          <option value="">{work ? 'Choose a project' : 'No project'}</option>
          {data.projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      {locked ? (
        <small>Local only is required by this project.</small>
      ) : (
        <label className="wsCheck">
          <input
            type="checkbox"
            checked={v.localOnly}
            onChange={(e) => update({ localOnly: e.target.checked, model: '' })}
          />
          Use local models only
        </label>
      )}
      <label>
        Model
        <select value={v.model} required={!work} onChange={(e) => update({ model: e.target.value })}>
          <option value="">{work ? 'Auto' : 'Choose a model'}</option>
          {available.map((m) => (
            <option key={m.key} value={m.key}>
              {m.name} · {m.providerName}
            </option>
          ))}
        </select>
      </label>
      {!available.length && (
        <small>Connect an eligible model first. Schedules need an already approved connection.</small>
      )}
      {work ? (
        <>
          {check('review', 'Review the result after each step')}
          {check('tools', 'Let the model request computer actions for approval')}
        </>
      ) : (
        model?.billing === 'api' && (
          <label>
            Maximum estimated cost per run (USD)
            <input required type="number" min=".0001" step="any" max="100" {...bind('maxCost')} />
          </label>
        )
      )}
      {check('notify', 'Show a desktop notification')}
      <p className="wsInfo">
        {work
          ? 'A dedicated chat keeps step results together. Review the plan before you start. Each step can use tokens and your existing API budget.'
          : 'Runs while AI Hub is open. Each occurrence starts a fresh chat with tools off. Monthly limits still apply. Network services may charge for usage.'}
      </p>
      <div className="wsRow">
        <button type="button" className="btn" onClick={cancel}>
          Cancel
        </button>
        <button
          className="btn primary"
          disabled={busy || !available.length || (!work && !model) || (!!v.model && !model)}
        >
          {work ? 'Create plan' : 'Save schedule'}
        </button>
      </div>
    </form>
  )
}

function Schedule({ act, s, edit }) {
  const [remove, set] = useState(false)
  const [run, ask] = useState(false)
  const busy = s.history.some((x) => x.status === 'running')
  return (
    <div className="wsCard">
      <div className="wsRow">
        <strong>{s.title}</strong>
        <Toggle
          label={'Enable ' + s.title}
          checked={s.enabled}
          onChange={(enable) => act('enable', { id: s.id, enable })}
        />
      </div>
      <small>
        {s.repeat} · {s.enabled ? when(s.next) : s.next ? 'Paused' : 'Finished'} · {s.model}
      </small>
      <p>{s.prompt}</p>
      <div className="wsRow">
        <button className="btn" disabled={busy} onClick={() => ask(true)}>
          <Play />
          Run now
        </button>
        <button className="btn" disabled={busy} onClick={() => edit(s)}>
          <PenLine />
          Edit
        </button>
        <button className="wsLink" disabled={busy} onClick={() => set(true)}>
          Remove
        </button>
      </div>
      {run && (
        <div className="wsInfo">
          Use this model for an extra run now? The next scheduled time will stay the same.
          <div className="wsRow">
            <button className="btn" onClick={() => ask(false)}>
              Cancel
            </button>
            <button
              className="btn primary"
              onClick={async () => {
                ask(false)
                await act('run', { id: s.id })
              }}
            >
              Run once
            </button>
          </div>
        </div>
      )}
      {remove && (
        <div className="wsInfo">
          Delete this schedule? Existing chats will stay.
          <div className="wsRow">
            <button className="btn" onClick={() => set(false)}>
              Cancel
            </button>
            <button className="btn danger" onClick={() => act('remove', { id: s.id })}>
              Delete schedule
            </button>
          </div>
        </div>
      )}
      {!!s.history.length && (
        <details>
          <summary>
            Runs · {s.history.length} · {s.history[0].status}
          </summary>
          {s.history.map((r) => (
            <div key={r.id}>
              <div className="wsRow">
                <small>
                  {when(r.at)} · {r.status}
                  {r.cost ? ' · ' + costText(r.cost) : ''}
                </small>
                <ThreadButton id={r.threadId} />
              </div>
              {r.error && <p className="wsError">{r.error}</p>}
            </div>
          ))}
        </details>
      )}
    </div>
  )
}
function Plan({ p, act }) {
  const { invoke, notify, data } = useHub()
  const [reviewed, check] = useState(false)
  const [edit, set] = useState(null)
  const [remove, ask] = useState(false)
  const [name, rename] = useState('Work report.md')
  const busy = p.status === 'running',
    finished = p.status === 'done'
  const retry = ['error', 'interrupted', 'stopped'].includes(p.status)
  const t = data.threads.find((x) => x.id === p.threadId)
  const hasActions = t?.turns
    .find((x) => x.id === p.steps[p.index]?.turn)
    ?.actions?.some((x) => ['done', 'running', 'interrupted', 'stopped', 'error'].includes(x.status))
  return (
    <div className="wsCard">
      <strong>{p.goal}</strong>
      <div className="wsRow">
        <span className="wsLabel">
          {p.status} · {p.index}/{p.steps.length}
        </span>
        <div className="grow" />
        <ThreadButton id={p.threadId} />
      </div>
      {p.steps.map((step, i) => (
        <div className="wsRow" key={i}>
          {i < p.index ? <Check size={15} /> : <small>{i + 1}.</small>}
          {edit?.index === i ? (
            <div className="wsFill">
              <textarea value={edit.text} onChange={(e) => set({ ...edit, text: e.target.value })} />
              <div className="wsRow">
                <button className="btn" onClick={() => set(null)}>
                  Cancel
                </button>
                <button
                  className="btn primary"
                  onClick={async () => {
                    if (await act('editStep', { id: p.id, ...edit })) set(null)
                  }}
                >
                  Save step
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="wsFill">{step.text}</div>
              {!busy && i >= p.index && (
                <IconButton label={'Edit step ' + (i + 1)} onClick={() => set({ index: i, text: step.text })}>
                  <PenLine />
                </IconButton>
              )}
            </>
          )}
        </div>
      ))}
      {p.error && <p className="wsError">{p.error}</p>}
      {retry && hasActions && (
        <label className="wsCheck">
          <input type="checkbox" checked={reviewed} onChange={(e) => check(e.target.checked)} />I reviewed
          completed actions. Retrying may repeat them.
        </label>
      )}
      <div className="wsRow">
        {busy ? (
          <>
            {!p.review && (
              <button disabled={p.hold} className="btn" onClick={() => act('hold', { id: p.id })}>
                {p.hold ? 'Pausing after step' : 'Pause after step'}
              </button>
            )}
            <button className="btn" onClick={() => invoke('control', { id: p.threadId, action: 'stop' })}>
              Stop
            </button>
          </>
        ) : (
          <>
            {!finished && (
              <button
                className="btn primary"
                disabled={!!edit || (retry && hasActions && !reviewed)}
                onClick={async () => {
                  await act('advance', { id: p.id, reviewed })
                  check(false)
                }}
              >
                {retry ? 'Retry step' : p.index ? 'Continue' : 'Start work'}
              </button>
            )}
            <button className="wsLink" onClick={() => ask(true)}>
              Remove plan
            </button>
          </>
        )}
      </div>
      {remove && (
        <div className="wsInfo">
          Remove this plan and keep its chat?
          <div className="wsRow">
            <button className="btn" onClick={() => ask(false)}>
              Cancel
            </button>
            <button className="btn danger" onClick={() => act('removePlan', { id: p.id })}>
              Remove
            </button>
          </div>
        </div>
      )}
      {p.index > 0 && !busy && (
        <div className="wsRow">
          <input aria-label="Report filename" value={name} onChange={(e) => rename(e.target.value)} />
          <button
            className="btn"
            onClick={async () => {
              const result = await act('saveResult', { id: p.id, name })
              if (result) notify('Report saved in the project folder.')
            }}
          >
            <FileDown />
            Save report
          </button>
        </div>
      )}
    </div>
  )
}
export default function Tasks({ initial }) {
  const { data, invoke, t } = useHub()
  const [tab, set] = useState(initial?.tab || 'tasks')
  const [form, edit] = useState(null)
  const work = tab === 'work'
  const list = (work ? data.workPlans : data.schedules) || []
  const act = (op, d) => invoke('tasks:' + op, d)
  return (
    <>
      <div className="wsTabs">
        {Object.entries({ tasks: 'Activity', schedule: 'Schedules', work: 'Work plans' }).map(([k, v]) => (
          <button
            key={k}
            aria-pressed={k === tab}
            onClick={() => {
              set(k)
              edit(null)
            }}
          >
            {v}
          </button>
        ))}
      </div>
      <div className="wsBody">
        {tab === 'tasks' ? (
          <Live set={set} />
        ) : form ? (
          <Form work={work} initial={form} act={act} cancel={() => edit(null)} />
        ) : (
          <div className="wsStack">
            <div className="wsRow">
              <h2>{work ? 'Work plans' : 'Schedules'}</h2>
              <span className="grow" />
              {work && !data.projects.length ? (
                <button className="btn primary" onClick={() => invoke('addProject')}>
                  Open folder
                </button>
              ) : (
                <button className="btn primary" onClick={() => edit({})}>
                  <Plus />
                  {work ? 'New plan' : 'New schedule'}
                </button>
              )}
            </div>
            <p>
              {work
                ? 'Set a goal, decide the steps and inspect each result in a project chat.'
                : 'One-time and recurring prompts run on this PC while AI Hub is open.'}
            </p>
            {!list.length && (
              <div className="wsEmpty">
                {work ? 'No work plans yet. Choose a folder and create a plan.' : 'No schedules yet.'}
              </div>
            )}
            {list.map((item) =>
              work ? (
                <Plan key={item.id} p={item} act={act} />
              ) : (
                <Schedule key={item.id} s={item} act={act} edit={edit} />
              ),
            )}
          </div>
        )}
      </div>
    </>
  )
}
