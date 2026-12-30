import { build, Platform, Arch } from 'electron-builder'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { available } from '../desktop/phantom-nli/index.mjs'
import { hasGuard } from '../desktop/phantom-nli/guard.mjs'
import { hasSpans } from '../desktop/phantom-nli/spans.mjs'

const pkg = JSON.parse(await readFile('package.json', 'utf8'))
assert.equal(pkg.name, 'bodhin-ai-hub')
assert.equal(pkg.productName, 'AI Hub')
assert.equal(pkg.build.appId, 'org.bodhin.aihub')
assert.match(pkg.version, /^\d+\.\d+\.\d+$/)
if (!available() || !hasGuard() || !hasSpans()) {
  throw Error(
    'Prepare the Windows x64 model files with npm run build:phantom-nli, npm run build:phantom-guard and npm run build:phantom-spans.',
  )
}
// Keep local experiments and partially copied model files out of a release.
for (const [name, expected] of [
  ['spans/classifier.data', 'fbdd034d25a31693fdbd395eaeae6822cd5852abf01fecd58d27137f9ed46568'],
  ['spans/classifier.onnx', '9fc731caf79fd97ee60a03ae3f3870a3d750fd5c5c9913b47d5307523980558f'],
  ['spans/tokenizer.json', '38734bb17ef19f84c67b5eb5692bea19801ffd02cb5c5ffc11429e76b0242e08'],
  ['spans/tokenizer_config.json', '649781df90d51837dd6ba951a89fae07c985a9eacfd781d84002d480c3cb0b6e'],
  ['spans/LICENSE', 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30'],
  ['model.onnx', '449024a8711a3e655cad410cb2192158f9897fc2a32b65dbb817922351150db7'],
  ['tokenizer.json', '82139106e603ee4e1d5bc99d056ccbed5a92bc24848b1b5a7137c26e00d0dbf6'],
  ['guard/model_quantized.onnx', 'd055ba5d7ca5e94a793a5b7457ea118d93036a176ae873789430780caae4a7ec'],
  ['guard/tokenizer.json', '6b99d3bf966298a637beb18cdd0ff760c73cc6e77bf5d354fd1ce14dd164f0ff'],
]) {
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(join('release/Phantom/nli', name))) digest.update(chunk)
  assert.equal(digest.digest('hex'), expected, 'Rebuild local model files before packaging ' + name)
}
await build({
  targets: Platform.WINDOWS.createTarget(['nsis'], Arch.x64),
  publish: 'never',
})
await import('./workspace-guide.mjs')
