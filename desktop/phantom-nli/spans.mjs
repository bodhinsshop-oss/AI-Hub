import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = [
  process.resourcesPath && join(process.resourcesPath, 'phantom-nli'),
  fileURLToPath(new URL('../../release/Phantom/nli/', import.meta.url)),
].find((dir) => dir && existsSync(join(dir, 'guard/package/dist/index.js')))
const path = root && join(root, 'spans')
const required = ['classifier.onnx', 'classifier.data', 'tokenizer.json', 'tokenizer_config.json']
export const hasSpans = () =>
  !!root &&
  process.platform === 'win32' &&
  process.arch === 'x64' &&
  required.every((file) => existsSync(join(path, file)))
let state

async function load() {
  const { default: ort } = await import(pathToFileURL(join(root, 'guard/package/dist/index.js')).href)
  const { Tokenizer } = await import(pathToFileURL(join(root, 'tokenizers.min.mjs')).href)
  const json = async (name) => JSON.parse(await readFile(join(path, name), 'utf8'))
  const tokenizer = new Tokenizer(await json('tokenizer.json'), await json('tokenizer_config.json'))
  const session = await ort.InferenceSession.create(join(path, 'classifier.onnx'), {
    executionProviders: ['cpu'],
    intraOpNumThreads: 2,
    interOpNumThreads: 1,
    enableCpuMemArena: false,
  })
  return { tokenizer, session, Tensor: ort.Tensor }
}

// GPT-2 byte-level tokens can split a Unicode code point. Map their bytes
// back to UTF-16 boundaries and refuse offsets on any alignment mismatch.
function offsets(text, tokens) {
  let index = 0,
    bytes = 0,
    used = 0
  const result = []
  for (const token of tokens) {
    const begin = index
    used += token.length
    while (bytes < used && index < text.length) {
      const ch = text.codePointAt(index)
      index += ch > 65535 ? 2 : 1
      bytes += ch > 65535 ? 4 : ch > 2047 ? 3 : ch > 127 ? 2 : 1
    }
    result.push([begin, index])
  }
  if (bytes !== used || index !== text.length) return
  return result
}
export async function spanScores(premise, answer) {
  if (!hasSpans() || !premise || !answer || premise.length > 11500 || answer.length > 3200) return null
  state ??= load().catch((error) => {
    state = undefined
    throw error
  })
  const { tokenizer, session, Tensor } = await state
  const { ids, tokens } = tokenizer.encode(premise, { text_pair: answer })
  if (ids.length > 1536 || ids.length < 4) return null
  const start = ids.length - tokenizer.encode(answer).ids.length + 1
  if (start < 2 || start >= ids.length || tokens[start - 1] !== '<|sep|>') return null
  const spans = offsets(answer, tokens.slice(start))
  if (!spans) return null
  const result = await session.run({
    input_ids: new Tensor('int64', BigInt64Array.from(ids, BigInt), [ids.length]),
  })
  const logits = result.logits.data
  const rows = []
  for (let i = start; i < ids.length; i++) {
    const [begin, end] = spans[i - start]
    const score = 1 / (1 + Math.exp(logits[2 * i] - logits[2 * i + 1]))
    if (!Number.isFinite(score)) return null
    rows.push({ start: begin, end, score })
  }
  return rows
}
