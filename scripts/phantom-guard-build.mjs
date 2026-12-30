// Explicit build step only. No package postinstall scripts or remote model code.
import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { mkdir, readFile, writeFile, copyFile, readdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
const root = resolve('release/Phantom/nli/guard')
const cache = resolve('.test-artifacts/phantom/guard')
const repo =
  'https://huggingface.co/Horizon-Labs/hallucination-guard-small/resolve/de598b4cc414e19b3572160b1aa02e874a5b6a82/'
const files = [
  [
    'model_quantized.onnx',
    repo + 'onnx/model_quantized.onnx',
    'd055ba5d7ca5e94a793a5b7457ea118d93036a176ae873789430780caae4a7ec',
  ],
  [
    'tokenizer.json',
    repo + 'tokenizer.json',
    '6b99d3bf966298a637beb18cdd0ff760c73cc6e77bf5d354fd1ce14dd164f0ff',
  ],
  [
    'tokenizer_config.json',
    repo + 'tokenizer_config.json',
    'ea349495764b24570b4560fe2e4a557e5c0a47e6bce782c2409b1d6445cf8633',
  ],
  ['README.md', repo + 'README.md', '722b7ef011a35b67311150abe3d26780490576d5306296205a1e72a24965af75'],
  ['NOTICE', repo + 'NOTICE', 'e08355bd41b22fb0ded62f6a0fa90ed3d9a887dbfb6c2ad6eda364c93b46ad4a'],
  ['LICENSE', repo + 'LICENSE', 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30'],
  [
    'ort.tgz',
    'https://registry.npmjs.org/onnxruntime-node/-/onnxruntime-node-1.22.0.tgz',
    '8007ce525b5b185b77d2b4103d3ec147ecef6d861eb14726d0bdda5e2947dbd7',
  ],
  [
    'common.tgz',
    'https://registry.npmjs.org/onnxruntime-common/-/onnxruntime-common-1.22.0.tgz',
    '8a779197b02f22411b8e2355e5cf4b477be8a116edebaf5b74eb227c779278de',
  ],
]
async function digest(file) {
  if (!existsSync(file)) return ''
  const hash = createHash('sha256')
  for await (const part of createReadStream(file)) hash.update(part)
  return hash.digest('hex')
}
await mkdir(cache, { recursive: true })
await mkdir(root, { recursive: true })
for (const [name, url, expected] of files) {
  const source = join(cache, name)
  if ((await digest(source)) !== expected) {
    execFileSync('curl', [
      '--fail',
      '--location',
      '--silent',
      '--show-error',
      '--retry',
      '2',
      '--max-time',
      '300',
      '--output',
      source,
      url,
    ])
    if ((await digest(source)) !== expected) throw Error('Unexpected checksum ' + name)
  }
  if (!name.endsWith('.tgz')) await copyFile(source, join(root, name))
}
const dir = join(root, 'common')
await mkdir(dir, { recursive: true })
execFileSync('tar', [
  '-xf',
  join(cache, 'ort.tgz'),
  '-C',
  root,
  'package/bin/napi-v6/win32/x64/onnxruntime.dll',
  'package/bin/napi-v6/win32/x64/onnxruntime_binding.node',
  'package/dist',
])
execFileSync('tar', [
  '-xf',
  join(cache, 'common.tgz'),
  '-C',
  dir,
  '--strip-components',
  '1',
  'package/dist/cjs',
])
// The CJS runtime is outside the asar and does not rely on a node_modules tree.
await writeFile(join(root, 'package.json'), JSON.stringify({ type: 'commonjs', private: true }))
const modules = join(root, 'package/dist')
for (const name of await readdir(modules)) {
  if (!name.endsWith('.js')) continue
  const file = join(modules, name)
  await writeFile(
    file,
    (await readFile(file, 'utf8')).replaceAll('"onnxruntime-common"', '"../../common/dist/cjs/index.js"'),
  )
}
await writeFile(
  join(root, 'RUNTIME-NOTICE.txt'),
  'ONNX Runtime Node 1.22.0, Microsoft (MIT). Module imports use the local CommonJS runtime. See ../onnxruntime-LICENSE.txt and ../onnxruntime-ThirdPartyNotices.txt.\\n',
)
console.log('Built Phantom source comparison for Windows x64.')
