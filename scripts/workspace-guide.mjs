import { marked } from 'marked'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

const official = process.argv.includes('--official') || process.argv[1]?.endsWith('release-windows.mjs')
const out = official ? 'release/Windows' : 'release/Workspace'
await mkdir(out, { recursive: true })
const file = official ? 'AI-Hub-Setup.exe' : 'AI-Hub-Workspace-Setup.exe'
let source = await readFile('docs/workspace.md', 'utf8')
if (!official) {
  source = source
    .replace(/^# .+$/m, '# AI Hub Workspace preview')
    .replace('Open **AI Hub**', 'Open **AI Hub Workspace**')
    .replace(
      /^1\. Close AI Hub,.+$/m,
      '1. Run **AI-Hub-Workspace-Setup.exe** or open **AI Hub Workspace.exe** from the complete **win-unpacked** folder. This unsigned Windows x64 preview uses a separate profile.',
    )
    .replace('%APPDATA%\\AI Hub`', '%APPDATA%\\AI Hub Workspace`')
}
const ids = [...source.matchAll(/^\| (\d+) \|/gm)].map((m) => Number(m[1]))
if (ids.length !== 38 || ids.some((v, i) => v !== i + 1)) throw new Error('Check the feature index.')
const details = ['media', 'studio', 'research', 'code', 'native', 'devices', 'cli']
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-')
const main = marked
  .parse(source)
  .replace(/<h2>([^<]+)<\/h2>/g, (_, label) => '<h2 id="' + slug(label) + '">' + label + '</h2>')
  .replace(/href="(\w+)\.md"/g, (_, name) => 'href="#guide-' + name + '"')
const sections = Array.from(source.matchAll(/^## (.+)$/gm), (m) => m[1])
const nav = sections.map((t) => '<a href="#' + slug(t) + '">' + t + '</a>').join('')
let extra = ''
for (const name of details) {
  const source = await readFile('docs/' + name + '.md', 'utf8')
  const body = marked.parse(source).replace(/<h1>(.+?)<\/h1>/, '<h2 id="guide-' + name + '">$1</h2>')
  extra += '<section class="detail">' + body + '<p><a href="#more-detail">Back to guides</a></p></section>'
}
const page =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\';style-src \'unsafe-inline\';base-uri \'none\';form-action \'none\'"><title>AI Hub Workspace • Guide</title><style>' +
  'html{scroll-padding-top:28px;color-scheme:light dark;--accent:#4934bd;--muted:#626471;--border:#dfdfe6;--panel:#f6f6f9;--fg:#222230;--bg:#fff}*{box-sizing:border-box}body{max-width:1200px;margin:0 auto;display:grid;grid-template-columns:210px minmax(0,1fr);gap:50px;padding:54px 4vw 88px;font:16px/1.62 "Segoe UI",system-ui,sans-serif;background:var(--bg);color:var(--fg)}nav{position:sticky;top:32px;align-self:start;display:grid;gap:3px}nav b{letter-spacing:-.035em;padding:0 8px 11px;font-size:19px}a{color:var(--accent);text-underline-offset:3px}nav a{display:block;color:var(--muted);padding:8px;font-weight:550;font-size:14px;line-height:1.3;text-decoration:none;border-radius:8px}nav a:hover,nav a:focus-visible{background:var(--panel);color:var(--accent)}h1,h2,h3{letter-spacing:-.037em;line-height:1.16}h1{font-size:clamp(32px,4vw,48px);margin:0 0 12px}h1+p{color:var(--muted);font-size:19px}h2{margin-top:44px}h3{margin-top:28px}em{font-style:normal;color:var(--accent)}ol,ul{padding-left:22px}li{padding-left:4px;margin-bottom:10px}table{width:100%;border-collapse:collapse;text-align:left;font-size:15px}td,th{padding:13px 10px;vertical-align:top;border-bottom:1px solid var(--border)}td:first-child{color:var(--accent);font-weight:600;font-variant-numeric:tabular-nums}td:nth-child(2){width:24%;font-weight:600}th{font-size:12px;color:var(--muted);letter-spacing:.05em;text-transform:uppercase}pre,code{font:14px/1.6 Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere;background:var(--panel);padding:2px 4px;border-radius:4px}pre{padding:12px}.detail{margin-top:46px;border-top:1px solid var(--border)}p,li{overflow-wrap:anywhere}.detail p{font-size:15px}strong{font-weight:600}main{min-width:0}@media(prefers-color-scheme:dark){html{--bg:#17181f;--fg:#efeff7;--muted:#bbbacb;--border:#343543;--panel:#232431;--accent:#b2a5ff}}@media(max-width:840px){body{display:block;padding-top:20px}nav{position:static;display:flex;flex-wrap:wrap;gap:2px;margin-bottom:26px}nav b{display:none}nav a{font-size:13px;background:var(--panel)}td,th{padding:10px 5px}table{font-size:14px}}@media(max-width:550px){table,tbody{display:block}thead{display:none}tr{display:grid;grid-template-columns:30px 1fr;padding:12px 0;border-bottom:1px solid var(--border)}td{border:none;padding:2px}td:nth-child(2){width:auto}td:last-child{grid-column:2}}@media print{nav{display:none}body{display:block;padding:0;font-size:11pt}tr{break-inside:avoid}h2,h3{break-after:avoid}table{font-size:10pt}}' +
  '</style></head><body><nav aria-label="Guide sections"><b>AI Hub</b>' +
  nav +
  '</nav><main>' +
  main +
  extra +
  '</main></body></html>'
for (const [, id] of page.matchAll(/href="#([^"]+)"/g))
  if (!page.includes('id="' + id + '"')) throw new Error('Broken section ' + id)
await writeFile(join(out, official ? 'AI-Hub-Guide.html' : 'Start here.html'), page)
const hash = createHash('sha256')
for await (const data of createReadStream(join(out, file))) hash.update(data)
await writeFile(join(out, 'SHA256SUMS.txt'), hash.digest('hex') + '  ' + file + '\n')
console.log('Offline guide, 38 feature entries and installer checksum ready.')
