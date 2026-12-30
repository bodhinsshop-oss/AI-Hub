import { execFile, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const output = fileURLToPath(new URL('../release/Phantom/nli', import.meta.url))
const parent = dirname(output)
const modelRevision = 'b95119ce93d3e065de6214e38cd4a97b0f2f2c6d'
const modelOrigin = `https://huggingface.co/cross-encoder/nli-MiniLM2-L6-H768/resolve/${modelRevision}`
const ortOrigin = 'https://raw.githubusercontent.com/microsoft/onnxruntime/v1.22.0'
const runFile = promisify(execFile)
const downloads = [
  [
    'model.onnx',
    `${modelOrigin}/onnx/model_qint8_arm64.onnx?download=true`,
    '449024a8711a3e655cad410cb2192158f9897fc2a32b65dbb817922351150db7',
  ],
  [
    'tokenizer.json',
    `${modelOrigin}/tokenizer.json`,
    '82139106e603ee4e1d5bc99d056ccbed5a92bc24848b1b5a7137c26e00d0dbf6',
  ],
  [
    'tokenizer_config.json',
    `${modelOrigin}/tokenizer_config.json`,
    'e06f5c3c435fc0255b08b5574cd574eec685390f60c85b27f83d785eb8ecaaa1',
  ],
  [
    'model-card.md',
    `${modelOrigin}/README.md`,
    '1a6e3f880df3584acc1b209c7c667eb22cb7ddd98ab56a5905dda5cfc446ddd1',
  ],
  [
    'model-LICENSE.txt',
    'https://www.apache.org/licenses/LICENSE-2.0.txt',
    'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30',
  ],
  [
    'onnxruntime-LICENSE.txt',
    `${ortOrigin}/LICENSE`,
    '2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c',
  ],
  [
    'onnxruntime-ThirdPartyNotices.txt',
    `${ortOrigin}/ThirdPartyNotices.txt`,
    'e9e90971a8e75a9a8ac0c6412e29c1202d079998389915aa485f46c816c3b4cc',
  ],
  [
    'tokenizers-LICENSE.txt',
    'https://raw.githubusercontent.com/huggingface/tokenizers.js/v0.3.0/LICENSE',
    'c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4',
  ],
]
const archives = [
  [
    'onnxruntime-web.tgz',
    'https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-1.22.0.tgz',
    'e293551f9d36d003e293d0f2937fee7b3dfdcef76d71d1449b55e2d4157c7aea',
  ],
  [
    'onnxruntime-common.tgz',
    'https://registry.npmjs.org/onnxruntime-common/-/onnxruntime-common-1.22.0.tgz',
    '8a779197b02f22411b8e2355e5cf4b477be8a116edebaf5b74eb227c779278de',
  ],
  [
    'tokenizers.tgz',
    'https://registry.npmjs.org/@huggingface/tokenizers/-/tokenizers-0.3.0.tgz',
    '08fde32ed64ff57513db74dfd7e16ee251b6b10f6ee5de0bccee7138c3221cca',
  ],
]

async function download(directory, [name, url, expectedHash]) {
  const target = join(directory, name)
  await runFile('curl', [
    '--fail',
    '--location',
    '--silent',
    '--show-error',
    '--max-time',
    '180',
    '--output',
    target,
    url,
  ])
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(target)) hash.update(chunk)
  if (hash.digest('hex') !== expectedHash) throw new Error(`SHA-256 mismatch for ${name}`)
}

await mkdir(parent, { recursive: true })
const staging = await mkdtemp(join(parent, 'nli-stage-'))
try {
  const bundle = join(staging, 'bundle')
  const common = join(bundle, 'onnxruntime-common')
  await mkdir(common, { recursive: true })
  const transfers = await Promise.allSettled([
    ...downloads.map((entry) => download(bundle, entry)),
    ...archives.map((entry) => download(staging, entry)),
  ])
  const failures = transfers.filter((result) => result.status === 'rejected')
  if (failures.length) {
    throw new AggregateError(
      failures.map((result) => result.reason),
      'NLI asset download failed',
    )
  }

  execFileSync('tar', [
    '-xf',
    join(staging, 'onnxruntime-web.tgz'),
    '-C',
    bundle,
    '--strip-components',
    '2',
    'package/dist/ort.node.min.mjs',
    'package/dist/ort-wasm-simd-threaded.mjs',
    'package/dist/ort-wasm-simd-threaded.wasm',
  ])
  execFileSync('tar', [
    '-xf',
    join(staging, 'onnxruntime-common.tgz'),
    '-C',
    common,
    '--strip-components',
    '1',
    'package/package.json',
    'package/dist/esm',
  ])
  execFileSync('tar', [
    '-xf',
    join(staging, 'tokenizers.tgz'),
    '-C',
    bundle,
    '--strip-components',
    '2',
    'package/dist/tokenizers.min.mjs',
  ])
  // Keep the runtime independent of Electron's production node_modules.
  const runtimePath = join(bundle, 'ort.node.min.mjs')
  const runtime = await readFile(runtimePath, 'utf8')
  const runtimeWithLocalImports = runtime.replaceAll(
    '"onnxruntime-common"',
    '"./onnxruntime-common/dist/esm/index.js"',
  )
  if (runtimeWithLocalImports === runtime) throw new Error('ONNX Runtime import layout changed')
  await writeFile(runtimePath, runtimeWithLocalImports)
  await cp(bundle, output, { recursive: true })
  console.log(`Built offline NLI assets in ${output}`)
} finally {
  if (dirname(resolve(staging)) === parent) {
    await rm(staging, { recursive: true, force: true })
  }
}
