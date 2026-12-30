import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { build } from 'vite'

const result = await build({
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  build: {
    write: false,
    target: 'es2022',
    modulePreload: false,
    lib: { entry: resolve('scripts/phantom-demo.mjs'), name: 'PhantomDemo', formats: ['iife'] },
  },
})
const chunks = (Array.isArray(result) ? result : [result]).flatMap((r) => r.output)
if (chunks.length !== 1 || chunks[0].type !== 'chunk' || chunks[0].imports.length)
  throw Error('Expected one local bundle')
await writeFile('site/phantom/demo.js', chunks[0].code)
