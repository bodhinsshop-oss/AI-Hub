import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { zipSync } from 'fflate'
import sharp from 'sharp'
import { build } from 'vite'

const output = new URL('../release/Phantom/extension/', import.meta.url)
const source = new URL('./', import.meta.url)
const bundles = await Promise.all(['content', 'background'].map(async (name) => {
  const bundled = await build({
    root: fileURLToPath(source),
    configFile: false,
    publicDir: false,
    logLevel: 'warn',
    build: {
      write: false,
      target: 'chrome120',
      minify: false,
      modulePreload: false,
      lib: {
        entry: fileURLToPath(new URL(`${name}.mjs`, source)),
        name: `Phantom${name}`,
        formats: ['iife'],
        fileName: () => `${name}.js`,
      },
    },
  })
  const assets = (Array.isArray(bundled) ? bundled[0] : bundled).output
  if (assets.length !== 1 || assets[0].type !== 'chunk' || assets[0].imports.length) {
    throw new Error(`Expected one self-contained ${name}.js bundle`)
  }
  return assets[0]
}))

const icon = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">
  <rect width="48" height="48" rx="12" fill="#29203e"/>
  <path d="M11 38V22a13 13 0 0 1 26 0v16l-6.5-4-6.5 4-6.5-4z" fill="#a99aff"/>
  <ellipse cx="19" cy="23" rx="2.2" ry="2.9" fill="#29203e"/>
  <ellipse cx="29" cy="23" rx="2.2" ry="2.9" fill="#29203e"/>
</svg>`)

export function renderIcon(size) {
  return sharp(icon).resize(size, size).png().toBuffer()
}

const files = Object.fromEntries(await Promise.all([
  ['manifest.json', await readFile(new URL('manifest.json', source))],
  ...bundles.map(({ fileName, code }) => [fileName, Buffer.from(code)]),
  ...[16, 32, 48, 128].map(async (size) => [`icon${size}.png`, await renderIcon(size)]),
]))

await mkdir(output, { recursive: true })
await Promise.all([
  ...Object.entries(files).map(([name, data]) => writeFile(new URL(name, output), data)),
  // Keep the upload and download identical even when tests rebuild the ZIP.
  writeFile(new URL('../Phantom-browser.zip', output), zipSync(files, { mtime: new Date(1980, 0, 1) })),
])
console.log(fileURLToPath(output))
console.log(fileURLToPath(new URL('../Phantom-browser.zip', output)))
