import { build, Platform, Arch } from 'electron-builder'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { available } from '../desktop/phantom-nli/index.mjs'
import { hasGuard } from '../desktop/phantom-nli/guard.mjs'

const pkg = JSON.parse(await readFile('package.json', 'utf8'))
assert.equal(pkg.name, 'bodhin-ai-hub')
assert.equal(pkg.productName, 'AI Hub')
assert.equal(pkg.build.appId, 'org.bodhin.aihub')
assert.match(pkg.version, /^\d+\.\d+\.\d+$/)
if (!available() || !hasGuard()) {
  throw Error(
    'Prepare the Windows x64 model files with npm run build:phantom-nli and npm run build:phantom-guard.',
  )
}
// Keep local experiments and partially copied model files out of a release.
for (const [name, expected] of [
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
