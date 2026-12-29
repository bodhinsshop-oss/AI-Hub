import { readFile, copyFile, mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const root = new URL('../', import.meta.url)
const site = new URL('site/', root)
const data = new URL('route-data/', site)
const sources = new Map([
  ['vocab.json', 'encoder/vocab.json'],
  ['vectors.bin', 'encoder/vectors.bin'],
  ['intent-examples.json', 'intent-examples.json'],
  ['interrupt-examples.json', 'interrupt-examples.json'],
  ['operations.json', 'operations.json'],
  ['work-model.json', 'work-model.json'],
])

function replace(source, from, to) {
  if (!source.includes(from)) throw new Error('The desktop adapter needs an update for: ' + from)
  return source.replace(from, to)
}

// Replace platform-specific entry points only. Task analysis and ranking still run from desktop/.
const adapters = {
  'semantic.mjs': [
    ["import { readFileSync } from 'node:fs'", "import { readBytes, readText } from 'picker:data'"],
    ['const read = (file) => readFileSync(new URL(file, import.meta.url))', 'const read = (file) => readBytes(file)'],
    ["const json = (file) => JSON.parse(read(file).toString('utf8'))", 'const json = (file) => JSON.parse(readText(file))'],
  ],
  'work-profile.mjs': [
    ["import { readFileSync } from 'node:fs'", "import { readText } from 'picker:data'"],
    ["readFileSync(new URL('work-model.json', import.meta.url), 'utf8')", "readText('work-model.json')"],
  ],
  'router.mjs': [
    ["import { readFileSync } from 'node:fs'", "import { byteLength } from 'picker:data'"],
    ["import { freemem, totalmem } from 'node:os'", ''],
    ["JSON.parse(readFileSync(new URL('./local-evidence.json', import.meta.url), 'utf8'))", '{ models: {} }'],
    ['{ total: totalmem(), free: freemem() }', '{ total: Infinity, free: Infinity }'],
    [/Buffer\.byteLength/g, 'byteLength'],
  ],
}

const script = await build({
  root: fileURLToPath(root),
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  plugins: [{
    name: 'browser-picker-adapters',
    resolveId(id) {
      if (id === 'picker:data') return '\0picker:data'
      if (id.startsWith('node:')) throw new Error('Node import in browser picker: ' + id)
    },
    async load(id) {
      if (id !== '\0picker:data') return
      const loader = await readFile(new URL('data.mjs', import.meta.url), 'utf8')
      return replace(loader, 'PICKER_DATA_FILES', JSON.stringify(Array.from(sources.keys())))
    },
    enforce: 'pre',
    transform(source, id) {
      const module = id.replaceAll('\\', '/').match(/\/desktop\/([^/]+)$/)?.[1]
      if (!module || !Object.hasOwn(adapters, module)) return
      return { code: adapters[module].reduce((code, [from, to]) => {
        if (typeof from !== 'string') {
          if (!from.test(code)) throw new Error('The desktop adapter needs an update for: ' + from)
          return code.replace(from, to)
        }
        return replace(code, from, to)
      }, source), map: null }
    },
  }],
  build: {
    target: 'es2022',
    write: false,
    outDir: fileURLToPath(site),
    sourcemap: false,
    lib: {
      entry: fileURLToPath(new URL('worker.mjs', import.meta.url)),
      formats: ['es'],
      fileName: () => 'picker-worker.js',
    },
  },
})

const output = Array.isArray(script) ? script[0].output : script.output
if (output.length !== 1 || output[0].type !== 'chunk' || output[0].imports.length) {
  throw new Error('Expected a self-contained picker worker.')
}
await mkdir(data, { recursive: true })
await Promise.all([
  ...Array.from(sources, ([file, source]) => copyFile(new URL('desktop/' + source, root), new URL(file, data))),
  copyFile(new URL('desktop/encoder/LICENSE.txt', root), new URL('LICENSE.txt', data)),
  copyFile(new URL('LICENSE-NOTICE.md', import.meta.url), new URL('NOTICE.md', data)),
])
await writeFile(new URL('picker-worker.js', site), output[0].code)
