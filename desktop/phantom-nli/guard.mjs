import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const folder = [
  process.resourcesPath && join(process.resourcesPath, 'phantom-nli'),
  fileURLToPath(new URL('../../release/Phantom/nli/', import.meta.url)),
].find((dir) => dir && existsSync(join(dir, 'guard/model_quantized.onnx')))
export const hasGuard = () => !!folder && process.platform === 'win32' && process.arch === 'x64'
let state
async function load() {
  const root = join(folder, 'guard')
  const { default: ort } = await import(pathToFileURL(join(root, 'package/dist/index.js')).href)
  const { Tokenizer } = await import(pathToFileURL(join(folder, 'tokenizers.min.mjs')).href)
  const json = async (name) => JSON.parse(await readFile(join(root, name), 'utf8'))
  const tokenizer = new Tokenizer(await json('tokenizer.json'), await json('tokenizer_config.json'))
  const session = await ort.InferenceSession.create(join(root, 'model_quantized.onnx'), {
    executionProviders: ['cpu'],
    intraOpNumThreads: 2,
    interOpNumThreads: 1,
    enableCpuMemArena: false,
  })
  return { tokenizer, session, Tensor: ort.Tensor }
}
export async function supportScores(pairs) {
  if (!hasGuard()) return null
  if (!state)
    state = load().catch((e) => {
      state = null
      throw e
    })
  const { tokenizer, session, Tensor } = await state
  const scores = []
  for (const pair of pairs) {
    const limit = pair.full ? 1536 : 512
    let premise = pair.premise.slice(0, limit * 5)
    const answer = pair.hypothesis.slice(0, pair.full ? 2400 : 800)
    let enc = tokenizer.encode(premise, { text_pair: answer })
    if (pair.full && enc.ids.length > limit) {
      scores.push(null)
      continue
    }
    for (let retry = 0; enc.ids.length > limit && retry < 3; retry++) {
      premise = premise.slice(0, Math.floor(((premise.length * limit) / enc.ids.length) * 0.85))
      enc = tokenizer.encode(premise, { text_pair: answer })
    }
    if (enc.ids.length > limit) {
      scores.push(null)
      continue
    }
    const tensor = (v) => new Tensor('int64', BigInt64Array.from(v, BigInt), [1, enc.ids.length])
    const { logits } = await session.run({
      input_ids: tensor(enc.ids),
      attention_mask: tensor(enc.attention_mask),
    })
    const [negative, positive] = logits.data
    scores.push(1 / (1 + Math.exp(negative - positive)))
  }
  return scores
}
