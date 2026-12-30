import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const requiredFiles = [
  'model.onnx',
  'tokenizer.json',
  'tokenizer_config.json',
  'tokenizers.min.mjs',
  'ort.node.min.mjs',
  'ort-wasm-simd-threaded.mjs',
  'ort-wasm-simd-threaded.wasm',
  'onnxruntime-common/dist/esm/index.js',
]
const localDirectory = fileURLToPath(new URL('../../release/Phantom/nli/', import.meta.url))
const packagedDirectory = process.resourcesPath && join(process.resourcesPath, 'phantom-nli')
const labels = ['contradiction', 'entailment', 'neutral']
const maxTokens = 256
const maxInputCharacters = 12_000
let modelPromise

function assetDirectory() {
  return [packagedDirectory, localDirectory].find(
    (directory) => directory && requiredFiles.every((file) => existsSync(join(directory, file))),
  )
}

export function available() {
  return Boolean(assetDirectory())
}

async function loadModel(directory) {
  const [ort, { Tokenizer }, tokenizerJson, tokenizerConfig, model, wasm] = await Promise.all([
    import(pathToFileURL(join(directory, 'ort.node.min.mjs')).href),
    import(pathToFileURL(join(directory, 'tokenizers.min.mjs')).href),
    readFile(join(directory, 'tokenizer.json'), 'utf8'),
    readFile(join(directory, 'tokenizer_config.json'), 'utf8'),
    readFile(join(directory, 'model.onnx')),
    readFile(join(directory, 'ort-wasm-simd-threaded.wasm')),
  ])
  ort.env.wasm.numThreads = 1
  ort.env.wasm.proxy = false
  ort.env.wasm.wasmBinary = wasm
  ort.env.wasm.wasmPaths = { mjs: pathToFileURL(join(directory, 'ort-wasm-simd-threaded.mjs')).href }
  const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'] })
  const tokenizer = new Tokenizer(JSON.parse(tokenizerJson), JSON.parse(tokenizerConfig))
  return { session, tokenizer, Tensor: ort.Tensor }
}

function probabilities(logits) {
  const highest = Math.max(...logits)
  const weights = Array.from(logits, (logit) => Math.exp(logit - highest))
  const sum = weights.reduce((total, weight) => total + weight, 0)
  if (!Number.isFinite(sum) || weights.length !== labels.length) {
    throw new Error('Unexpected NLI model output')
  }
  return Object.fromEntries(labels.map((label, index) => [label, weights[index] / sum]))
}

export async function inferPairs(pairs) {
  if (!modelPromise) {
    const directory = assetDirectory()
    if (!directory) return null
    modelPromise = loadModel(directory).catch((error) => {
      modelPromise = undefined
      throw error
    })
  }
  const { session, tokenizer, Tensor } = await modelPromise
  const results = []
  for (const { premise, hypothesis } of pairs) {
    const encoding = tokenizer.encode(premise.slice(0, maxInputCharacters), {
      text_pair: hypothesis.slice(0, maxInputCharacters),
      truncation: 'longest_first',
      max_length: maxTokens,
    })
    const { ids, attention_mask: attentionMask } = encoding
    const dimensions = [1, ids.length]
    const { logits } = await session.run({
      input_ids: new Tensor('int64', BigInt64Array.from(ids, BigInt), dimensions),
      attention_mask: new Tensor('int64', BigInt64Array.from(attentionMask, BigInt), dimensions),
    })
    results.push(probabilities(logits.data))
  }
  return results
}
