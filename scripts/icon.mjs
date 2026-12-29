import sharp from 'sharp'
import { mkdir, writeFile, copyFile, readFile } from 'node:fs/promises'
await mkdir('assets', { recursive: true })
const mark = await readFile(new URL('../src/hub-mark.svg', import.meta.url), 'utf8')
const art = mark.replace('viewBox=', 'width="1024" height="1024" viewBox=')
const source = Buffer.from(art)
await sharp(source).png().toFile('assets/icon.png')
const sizes = [16, 24, 32, 48, 64, 128, 256]
const pngs = await Promise.all(sizes.map((n) => sharp(source).resize(n, n).png().toBuffer()))
const header = Buffer.alloc(6 + sizes.length * 16)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(sizes.length, 4)
let offset = header.length
pngs.forEach((png, i) => {
  let p = 6 + 16 * i
  header[p] = header[p + 1] = sizes[i] % 256
  header.writeUInt16LE(1, p + 4)
  header.writeUInt16LE(32, p + 6)
  header.writeUInt32LE(png.length, p + 8)
  header.writeUInt32LE(offset, p + 12)
  offset += png.length
})
await writeFile('assets/icon.ico', Buffer.concat([header, ...pngs]))
if (!process.argv.includes('--icon-only')) {
  for (const font of ['newsreader', 'inter'])
    await copyFile('node_modules/@fontsource-variable/' + font + '/LICENSE', 'assets/NOTICE-' + font + '.txt')
}
