// No browser origins or network-configurable hosts. This module is loaded only
// when someone explicitly chooses a model in the CLI.
import { request } from 'node:http'
import { reviewRequest, parseReview } from './reviewer.mjs'

const host = '127.0.0.1'
const maxBytes = 2 * 1024 * 1024
function localJSON(path, body, signal) {
  return new Promise((resolve, reject) => {
    const bytes = body ? Buffer.from(JSON.stringify(body)) : undefined
    const req = request(
      {
        hostname: host,
        port: 11434,
        path,
        method: bytes ? 'POST' : 'GET',
        agent: false,
        signal,
        headers: bytes ? { 'content-type': 'application/json', 'content-length': bytes.length } : {},
      },
      (res) => {
        // Reject redirects, even to another local process. Never echo arbitrary
        // server output to the terminal.
        res.on('error', reject)
        if (res.statusCode !== 200) {
          res.destroy()
          reject(Error('Local Ollama request failed. Check the selected model.'))
          return
        }
        const chunks = []
        let n = 0
        res.on('data', (b) => {
          n += b.length
          if (n > maxBytes) {
            reject(Error('The local response exceeded the size limit.'))
            res.destroy()
            return
          }
          chunks.push(b)
        })
        res.on('end', () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
          } catch {
            reject(Error('Invalid local Ollama response.'))
          }
        })
      },
    )
    req.on('error', () =>
      reject(
        Error(
          signal.aborted ? 'Local review canceled or timed out.' : 'Cannot reach Ollama on 127.0.0.1:11434.',
        ),
      ),
    )
    req.end(bytes)
  })
}
function remote(info) {
  return (
    !info ||
    [info, info.details].some(
      (value) =>
        value &&
        (value.remote_host ||
          value.remote_model ||
          value.cloud === true ||
          [value.name, value.model, value.id].some(
            (name) => typeof name === 'string' && /(?:^|[-:/])cloud(?:[-:/]|$)/i.test(name),
          )),
    )
  )
}
export async function localReview(
  input,
  model,
  { send = localJSON, signal = AbortSignal.timeout(90_000) } = {},
) {
  if (
    typeof model !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,150}$/.test(model) ||
    remote({ name: model })
  )
    throw Error('Choose the exact name and tag of an installed local model.')
  if (input.partial || !input.text?.trim()) throw Error('Provide a completed reply to review.')
  const tags = await send('/api/tags', null, signal)
  const item = Array.isArray(tags?.models) && tags.models.find((m) => m?.name === model)
  if (!item || remote(item) || !Number.isFinite(item.size) || item.size <= 0 || !item.digest)
    throw Error('Could not verify the selected model is installed locally.')
  const details = await send('/api/show', { model }, signal)
  if (
    remote(details) ||
    !details.model_info ||
    !Array.isArray(details.capabilities) ||
    !details.capabilities.includes('completion')
  )
    throw Error('Cannot confirm that this model runs locally.')
  const { messages, outputSchema, truncated } = reviewRequest(input)
  const levels = details.thinking?.values
  const think =
    Array.isArray(levels) && levels.includes(false)
      ? false
      : Array.isArray(levels) && levels.includes('low')
        ? 'low'
        : undefined
  const budget = Math.max(
    2048,
    Math.ceil((Buffer.byteLength(JSON.stringify(messages)) / 2 + 400) / 512) * 512,
  )
  const max = Object.entries(details.model_info).find(([k]) => k.endsWith('.context_length'))?.[1]
  if (budget > 8192 || (Number.isFinite(max) && budget > max))
    throw Error('These excerpts exceed the review context. Try a shorter record.')
  const result = await send(
    '/api/chat',
    {
      model,
      stream: false,
      think,
      format: outputSchema,
      messages,
      options: { temperature: 0, num_predict: 160, ...(budget > 4096 ? { num_ctx: budget } : {}) },
    },
    signal,
  )
  if (result?.model !== model || result.done !== true || result.error || result.message?.tool_calls?.length)
    throw Error('Local review did not complete.')
  const clipped = truncated || result.done_reason === 'length'
  return { name: model, ...parseReview(result.message?.content, input.text, clipped) }
}
