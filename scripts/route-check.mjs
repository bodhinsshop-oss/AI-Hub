import { Engine } from '../desktop/engine.mjs'
import { freshState } from '../desktop/store.mjs'
import { discover } from '../desktop/providers.mjs'
import { discoverCLI } from '../desktop/cli.mjs'
import { isChatModel } from '../desktop/policy.mjs'

const state = freshState()
const thread = state.threads[0]
const engine = new Engine({ state }, {})
await Promise.all(
  state.providers
    .filter((x) => x.enabled && ['ollama', 'lmstudio', 'codex'].includes(x.id))
    .map(async (p) => {
      try {
        const available = await (p.type === 'codex' ? discoverCLI : discover)(p, {
          signal: AbortSignal.timeout(15000),
        })
        p.models = available.filter(isChatModel)
        p.status = 'ready'
      } catch (error) {
        console.log(p.name, error.message)
      }
    }),
)
const prompts = [
  'hello',
  'What is 5+4?',
  'Why is the sky blue?',
  'Fix grammar: they is here.',
  'Write a quick reminder email about our meeting.',
  'Explain the state pattern using Python.',
  'Implement a migration of a live database with zero downtime and ensure correct rollback.',
  'Is my main task still running?',
  'Ask two models for independent answers about team sports',
  'Take a second opinion on this timeline',
  'Open calculator',
  'Read http://localhost:8000 and give me the page title.',
]
for (const text of prompts) {
  const opts = { text, tools: /^Open|^Read/.test(text) }
  thread.localOnly = false
  const shared = engine.preview(thread, opts)
  thread.localOnly = true
  const local = engine.preview(thread, opts)
  console.log(
    text.slice(0, 38),
    JSON.stringify([shared, local].map((result) => result.models.map((m) => m.id).join('+') || result.error)),
  )
}
