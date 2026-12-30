import { Worker } from 'node:worker_threads'
import { freemem } from 'node:os'
import { hasGuard } from './phantom-nli/guard.mjs'
import { hasSpans } from './phantom-nli/spans.mjs'
import { available } from './phantom-nli/index.mjs'
import { isLocalModel, runProvider } from './providers.mjs'
import { constraint } from './policy.mjs'
import { requestSources } from './phantom-web.mjs'
import { reviewRequest, parseReview } from '../phantom/reviewer.mjs'

const visible = (r) => ['answer', 'comparison', 'synthesis', 'helper'].includes(r.purpose)
const small = (text = '', n = 3000) =>
  typeof text !== 'string'
    ? ''
    : text.length <= n
      ? text
      : text.slice(0, n / 2) + '\n[…]\n' + text.slice(-n / 2)
export function phantomInput(thread, turn, reply, settings, deep = false) {
  const history = []
  if (settings.phantomHistory !== false && turn.kind !== 'helper') {
    const prior = thread.turns.slice(
      0,
      thread.turns.findIndex((t) => t.id === (turn.retryOf || turn.id)),
    )
    const seen = new Set()
    for (const t of prior.reverse()) {
      if (t.status !== 'done' || t.kind === 'helper') continue
      const group = t.retryOf || t.id
      if (seen.has(group) || (thread.versions?.[group] && thread.versions[group] !== t.id)) continue
      seen.add(group)
      const r = t.replies.findLast(
        (r) => r.status === 'done' && visible(r) && (r.purpose !== 'comparison' || r.key === reply.key),
      )
      if (!r) continue
      history.unshift({
        id: r.id,
        disputed: (r.phantom?.findings || [])
          .filter(
            (f) =>
              ['contradiction', 'correction', 'math', 'tool'].includes(f.kind) &&
              !r.phantomFeedback?.includes(f.id),
          )
          .map((f) => f.quote)
          .slice(0, 3),
        text: small(r.text, deep ? 5500 : 1800),
        prompt: small([t.text, ...(t.changes || [])].join('\n'), 1200),
        score: r.phantom?.score ?? null,
      })
      if (history.length === 10) break
    }
  }
  const evidence = (turn.files || [])
    .slice(-8)
    .map((f) => ({ attachment: true, title: f.name, text: small(f.text, deep ? 32000 : 12000) }))
  const tools = (turn.actions || [])
    .filter((a) => ['done', 'error', 'stopped'].includes(a.status))
    .map((a) => {
      const output = a.result || a.error || ''
      const exit = output.match(/^Command ended with exit code (-?\d+)/)
      const ok = a.status === 'done' && !(a.type === 'terminal' && output.startsWith('Command ended with '))
      if (ok && ['web', 'read'].includes(a.type))
        evidence.push({
          title: a.path || a.url,
          url: a.url,
          text: small(output, deep ? 16000 : 8000),
          attachment: a.type === 'read',
        })
      return {
        name: a.type,
        command: a.command || a.path || a.url,
        ok,
        exitCode: exit ? Number(exit[1]) : undefined,
        output: small(output, 1500),
      }
    })
  return {
    text: reply.text,
    prompt: small([turn.text, ...(turn.changes || [])].join('\n'), 9500),
    tools: tools.slice(-80),
    history,
    evidence: evidence.slice(-16),
    partial: reply.status === 'streaming',
    deep,
  }
}
function lane() {
  let worker,
    id = 0,
    idle
  const pending = new Map()
  function stop() {
    clearTimeout(idle)
    const old = worker
    worker = null
    if (old) void old.terminate()
    for (const resolve of pending.values()) resolve(null)
    pending.clear()
  }
  function run(input, base) {
    clearTimeout(idle)
    if (!worker) {
      const instance = new Worker(new URL('./phantom-worker.mjs', import.meta.url), {
        workerData: { resources: process.resourcesPath },
        execArgv: [],
      })
      worker = instance
      instance.on('message', ({ id, report }) => {
        if (instance !== worker) return
        pending.get(id)?.(report || null)
        pending.delete(id)
        if (!pending.size) idle = setTimeout(stop, 60000).unref()
      })
      instance.on('error', () => {
        if (instance === worker) stop()
      })
      instance.on('exit', () => {
        if (instance === worker) stop()
      })
    }
    return new Promise((resolve) => {
      const key = ++id
      const timer = setTimeout(stop, base ? 45000 : 10000).unref()
      pending.set(key, (r) => {
        clearTimeout(timer)
        resolve(r)
      })
      worker.postMessage({ id: key, input, base })
    })
  }
  return { run, stop }
}
function compact(report, history) {
  // Bound workspace size and avoid duplicating the entire response on every IPC publish.
  const { claims, previous, ...rest } = report
  return {
    ...rest,
    points: history.slice(-9).map((h) => h.id),
    claims: claims.slice(0, 40).map(({ quote, ...r }) => r),
    omitted: Math.max(0, claims.length - 40),
  }
}
export function createPhantom({
  store,
  publish,
  getEngine,
  approve,
  readSources = requestSources,
  freeMemory = freemem,
}) {
  const fast = lane(),
    semantic = lane(),
    work = new Map()
  const { state } = store
  const localModels = () =>
    getEngine()
      .all()
      .filter(
        (m) =>
          m.local &&
          !constraint(m, state.settings, true) &&
          isLocalModel(
            state.providers.find((p) => p.id === m.provider),
            m,
          ),
      )
  const installed = { grounding: hasGuard(), localization: hasSpans(), semantic: available() }
  const features = () => ({
    ...installed,
    reviewers: localModels().map((m) => ({ key: m.key, name: m.name })),
  })
  function cancel(id) {
    for (const [key, item] of work) {
      if (id && id !== item.thread.id) continue
      if (item.reply?.phantom?.checking) item.reply.phantom.checking = false
      clearTimeout(item.timer)
      item.controller.abort()
      work.delete(key)
    }
    if (!id) {
      fast.stop()
      semantic.stop()
    }
  }
  function queue(thread, turn, r, mode = 'auto', extra = {}) {
    if (state.settings.phantom === false || !visible(r) || !['streaming', 'done'].includes(r.status)) return
    const partial = r.status === 'streaming'
    if (partial && state.settings.phantomLive === false) return
    if (/^\s*(?:```(?:json)?\s*)?\{/.test(r.text) && (partial || /"aiHubAction"\s*:/.test(r.text))) return
    const old = work.get(r.id)
    if (partial && (old || !/[.?!\n]|\s\S+\s\S+\s\S+\s\S+/.test(r.text.slice(-100)))) return
    if (old) {
      clearTimeout(old.timer)
      old.controller.abort()
    }
    const item = { thread, reply: r, controller: new AbortController() }
    work.set(r.id, item)
    const current = () =>
      work.get(r.id) === item &&
      state.settings.phantom !== false &&
      state.threads.includes(thread) &&
      thread.turns.includes(turn) &&
      turn.replies.includes(r) &&
      visible(r) &&
      r.status === (partial ? 'streaming' : 'done')
    const run = async () => {
      try {
        if (!current()) return
        const deep = mode !== 'auto'
        const input = phantomInput(thread, turn, r, state.settings, deep)
        if (mode === 'recheck' && r.phantom?.sources?.length)
          extra.sources = r.phantom.sources.map((s) => ({ title: s.title, url: s.url, text: s.excerpt }))
        if (extra.sources) input.evidence.push(...extra.sources)
        const guardReason =
          state.settings.phantomSources === false
            ? 'disabled'
            : !hasGuard()
              ? 'missing'
              : freeMemory() <= 1536 * 1024 * 1024
                ? 'memory'
                : null
        input.useGuard = guardReason === null
        const quick = await fast.run(input)
        if (!current()) return
        if (!quick) throw Error('Local checks are unavailable. Try Recheck.')
        const save = (result, checking = false) => {
          r.phantom = { ...compact(result, input.history), checking, mode }
          if (extra.sources)
            r.phantom.sources = extra.sources.map((s) => ({
              title: s.title,
              url: s.url,
              excerpt: small(s.text, 2500),
            }))
          if (!partial) store.later()
          publish()
        }
        const canRead =
          !!(input.prompt || input.evidence.length || input.history.length || input.tools.length) &&
          quick.claims.some((c) => !c.checked)
        const ready = !partial && canRead && available() && freeMemory() > 512 * 1024 * 1024
        if (!partial && canRead && !ready) quick.semantic = 'unavailable'
        if (!partial && input.evidence.length && !input.useGuard) {
          quick.grounding = 'unavailable'
          quick.groundingReason = guardReason
        }
        if (!deep || !ready) save(quick, ready)
        if (ready) {
          const result = await semantic.run(input, quick)
          if (!current()) return
          save(result || { ...quick, semantic: 'unavailable' })
        }
        if (extra.reviewer && current()) {
          const note = await review(extra.reviewer, input, item.controller.signal)
          if (current()) {
            r.phantom.review = note
            store.later()
            publish()
          }
        }
        return true
      } catch (e) {
        if (!current()) return
        if (mode !== 'auto') throw e
        r.phantom = {
          error: 'Analysis unavailable',
          score: null,
          level: 'waiting',
          findings: [],
          claims: [],
          coverage: { checked: 0, total: 0 },
          trend: [],
        }
        publish()
      } finally {
        if (work.get(r.id) === item) work.delete(r.id)
      }
    }
    if (mode !== 'auto') return run()
    // Let the engine classify tool requests before scoring and coalesce streamed tokens.
    item.timer = setTimeout(run, partial ? 125 : 0)
  }
  async function review(key, input, signal) {
    const m = localModels().find((m) => m.key === key)
    if (!m) throw Error('That local model is unavailable. Local checks are still shown.')
    const engine = getEngine(),
      provider = state.providers.find((p) => p.id === m.provider)
    const { messages, outputSchema, truncated } = reviewRequest(input)
    const structured = provider.type === 'ollama'
    if (!structured)
      messages[0].content +=
        ' Use the fields evidence, quote and verdict. The verdict must be CONSISTENT, CONFLICT or UNKNOWN.'
    const maxTokens = Math.min(160, state.settings.maxOutput)
    const requiredContext = Math.max(
      2048,
      Math.ceil((Buffer.byteLength(JSON.stringify(messages)) / 2 + 400) / 512) * 512,
    )
    if (requiredContext > 8192) throw Error('These excerpts exceed the review context. Try a shorter record.')
    const entry = engine.reserve(m, messages, maxTokens)
    entry.domain = 'phantom'
    try {
      const result = await runProvider(provider, {
        model: m.id,
        messages,
        maxTokens,
        autoEffort: 'low',
        requiredContext,
        outputSchema: structured ? outputSchema : undefined,
        localOnly: true,
        signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]),
        temperature: 0,
      })
      signal.throwIfAborted()
      if (!result.text?.trim()) throw Error('The local model returned no review.')
      if (Number.isFinite(result.inputTokens) && Number.isFinite(result.outputTokens)) {
        entry.tokens = result.inputTokens + result.outputTokens
        entry.estimated = false
      } else entry.estimated = true
      entry.completed = true
      return {
        name: m.name,
        tokens: entry.tokens,
        ...parseReview(result.text, input.text, truncated || result.outputTokens >= maxTokens),
      }
    } finally {
      entry.pending = false
      entry.finished = Date.now()
      store.later()
      publish()
    }
  }
  function webAllowed(thread) {
    const p = getEngine().project(thread)
    return (
      !getEngine().local(thread) &&
      state.settings.permissions.web !== 'deny' &&
      p?.permissions?.web !== 'deny'
    )
  }
  async function handle(d) {
    const thread = state.threads.find((t) => t.id === d.id)
    const turn = thread?.turns.find((t) => t.id === d.turn)
    const r = turn?.replies.find((r) => r.id === d.reply)
    if (!r || !visible(r) || state.settings.phantom === false) throw Error('This reply is unavailable.')
    if (d.action === 'dismiss') {
      r.phantomDismissed = true
      store.later()
      publish()
      return
    }
    if (r.status !== 'done') throw Error('Wait for the answer to finish.')
    if (d.action === 'feedback') {
      if (!r.phantom?.findings.some((f) => f.id === d.finding)) throw Error('This finding is unavailable.')
      const flags = new Set(r.phantomFeedback || [])
      if (flags.has(d.finding)) flags.delete(d.finding)
      else flags.add(d.finding)
      r.phantomFeedback = [...flags].slice(-50)
      store.later()
      publish()
      return
    }
    if (d.action === 'recheck') return queue(thread, turn, r, 'recheck', { reviewer: d.reviewer })
    if (d.action === 'verify') {
      if (!webAllowed(thread)) throw Error('Web verification is off for this chat.')
      const action = { thread, controller: new AbortController() }
      const key = 'web-' + r.id
      work.get(key)?.controller.abort()
      work.set(key, action)
      try {
        const sources = await readSources(d.query, action.controller.signal, async (url) => {
          const allowed = await approve(url)
          return (
            allowed &&
            webAllowed(thread) &&
            state.settings.phantom !== false &&
            !action.controller.signal.aborted
          )
        })
        if (!sources.length)
          throw Error('No matching source found. Try different keywords or a public page URL.')
        if (!webAllowed(thread) || action.controller.signal.aborted) return false
        return await queue(thread, turn, r, 'verify', { sources })
      } finally {
        if (work.get(key) === action) work.delete(key)
      }
    }
    throw Error('Unknown Phantom operation.')
  }
  return { handle, queue, cancel, features }
}
