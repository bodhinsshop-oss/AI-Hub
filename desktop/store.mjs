import { existsSync, mkdirSync, renameSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { initialSettings, makeThread, usage, observations } from './policy.mjs'
import { defaultBaseUrls } from './providers.mjs'

export function freshState() {
  const thread = makeThread()
  const bases = defaultBaseUrls()
  const providers = Object.entries({
    ollama: 'Ollama',
    lmstudio: 'LM Studio',
    codex: 'ChatGPT',
    'claude-cli': 'Claude Code',
    openai: 'OpenAI API',
    anthropic: 'Claude API',
    gemini: 'Gemini',
    grok: 'Grok',
    deepseek: 'DeepSeek',
  }).map(([type, name]) => ({
    id: type,
    type,
    name,
    baseUrl: bases[type] || '',
    access: 'ask',
    enabled: ['ollama', 'lmstudio', 'codex', 'claude-cli'].includes(type),
    models: [],
    status: 'idle',
  }))
  return {
    version: 1,
    providers,
    threads: [thread],
    current: thread.id,
    settings: initialSettings(),
    projects: [],
    ledger: [],
  }
}
export function recover(state) {
  if (state.version !== 1 || !Array.isArray(state.threads))
    throw new Error('This AI Hub workspace needs a compatible app version.')
  state.threads = state.threads.filter((t) => !t.temporary)
  if (!state.threads.length) state.threads.push(makeThread())
  if (!state.threads.some((t) => t.id === state.current)) state.current = state.threads[0].id
  const defaults = initialSettings()
  state.settings = {
    ...defaults,
    ...state.settings,
  }
  for (const key of ['sliders', 'conserve', 'preferred', 'autoGB']) delete state.settings[key]
  for (const rule of Object.values(state.settings.rules)) {
    for (const key of ['censorship', 'quality', 'speed']) delete rule[key]
  }
  for (const p of state.providers) {
    p.status = 'idle'
    p.models = []
    delete p.error
  }
  for (const thread of state.threads) {
    delete thread.overrides
    for (const t of thread.turns) {
      delete t.sliders
      for (const item of [t, ...t.replies, ...t.actions]) {
        if (item.phantom?.checking) item.phantom.checking = false
        if (['running', 'waiting', 'paused', 'clarify', 'streaming'].includes(item.status)) {
          item.status = 'interrupted'
          item.error = 'Interrupted when AI Hub closed. Check completed actions before retrying.'
        }
      }
    }
  }
  for (const item of state.ledger) {
    if (item.pending) {
      item.pending = false
      item.estimated = true
      item.interrupted = true
    }
  }
  return state
}
export function createStore(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const db = join(dir, 'workspace.json')
  let state
  if (existsSync(db)) {
    try {
      state = recover(JSON.parse(readFileSync(db, 'utf8')))
    } catch (e) {
      copyFileSync(db, db + '.unreadable-' + Date.now())
      throw new Error('Could not read the saved workspace. Kept a copy in ' + dir + '. ' + e.message)
    }
  } else state = freshState()
  let timer
  function save() {
    clearTimeout(timer)
    timer = null
    const threads = state.threads.filter((t) => !t.temporary)
    if (!threads.length) threads.push(makeThread())
    const stored = {
      ...state,
      threads,
      current: threads.some((t) => t.id === state.current)
        ? state.current
        : (threads.find((t) => !t.archived) || threads[0]).id,
      providers: state.providers.map(({ models, status, error, ...p }) => ({
        ...p,
        models: [],
        status: 'idle',
      })),
    }
    writeFileSync(db + '.next', JSON.stringify(stored), { mode: 0o600, flush: true })
    renameSync(db + '.next', db)
  }
  function later() {
    if (!timer) timer = setTimeout(save, 650)
  }
  function view() {
    const { ledger, providers, threads, knowledge, ...rest } = state
    const chats = threads.map((thread) => ({
      ...thread,
      followups: thread.followups?.map((item) => ({
        ...item,
        files: (item.files || []).map(({ name }) => ({ name })),
      })),
      turns: thread.turns.map((turn) => ({
        ...turn,
        ...(turn.sources ? { sources: turn.sources.map(({ title, url }) => ({ title, url })) } : {}),
        files: (turn.files || []).map(({ name }) => ({ name })),
      })),
    }))
    return {
      ...rest,
      knowledge: (knowledge || []).map(({ text, ...meta }) => ({ ...meta, size: text.length })),
      threads: chats,
      providers: providers.map(({ sealedKey, ...p }) => ({ ...p, hasKey: !!sealedKey })),
      usage: usage(ledger),
      observations: observations(ledger),
    }
  }
  return { state, save, later, view }
}
