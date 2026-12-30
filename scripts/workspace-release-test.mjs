// Exercise the installer's real payload without registering an uninstaller,
// replacing a local application or writing shortcuts into a user's profile.
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { mkdir, mkdtemp, open, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { execFile, spawn } from 'node:child_process'
import { join, resolve, relative } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import assert from 'node:assert/strict'
import { extractFile, listPackage } from '@electron/asar'
import { chromium } from 'playwright'
import { getPath7za } from 'app-builder-lib/out/toolsets/7zip.js'
import { freshState } from '../desktop/store.mjs'
import { launchWorkspace } from './workspace-launch.mjs'

const official = process.argv.includes('--official')
const pkg = JSON.parse(await readFile('package.json', 'utf8'))
const release = resolve(official ? 'release/Windows' : 'release/Workspace')
const artifacts = resolve(official ? '.test-artifacts/official' : '.test-artifacts/upgrade')
const setup = official ? 'AI-Hub-Setup.exe' : 'AI-Hub-Workspace-Setup.exe'
const installer = join(release, setup)
const name = official ? 'AI Hub' : 'AI Hub Workspace'
const executable = name + '.exe'
const version = official ? pkg.version : '0.5.0-workspace.1'
const scratch = await mkdtemp(join(tmpdir(), 'aihub-workspace-verify-'))
const payload = join(scratch, 'payload')
const report = []
async function hash(file, type = 'sha256', format = 'hex') {
  const digest = createHash(type)
  for await (const part of createReadStream(file)) digest.update(part)
  return digest.digest(format)
}
async function files(dir) {
  const result = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) result.push(...(await files(path)))
    else if (entry.isFile()) result.push(path)
    else throw new Error('Unexpected link in payload')
  }
  return result
}
function log(s) {
  report.push(s)
  console.log(s)
}
async function unpack() {
  const checksums = await readFile(join(release, 'SHA256SUMS.txt'), 'utf8')
  const digest = await hash(installer)
  assert.deepEqual(
    checksums
      .trim()
      .split(/\r?\n/)
      .filter((s) => s.endsWith('  ' + setup)),
    [digest + '  ' + setup],
  )
  const yml = await readFile(join(release, 'latest.yml'), 'utf8')
  assert.ok(yml.includes('sha512: ' + (await hash(installer, 'sha512', 'base64'))))
  log('PASS installer hashes · SHA-256 ' + digest)
  const utility = process.env.AI_HUB_TEST_7ZIP || (await getPath7za())
  assert.ok(existsSync(utility), 'Set AI_HUB_TEST_7ZIP to the locally installed 7-Zip executable.')
  // The NSIS wrapper contains one non-solid 7z payload and its own trailer.
  // Extract just that payload, then use 7-Zip to verify its checksums.
  const fd = await open(installer, 'r')
  const header = Buffer.alloc(2 * 1024 * 1024)
  try {
    await fd.read(header, 0, header.length, 0)
  } finally {
    await fd.close()
  }
  const start = header.indexOf(Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]))
  assert.ok(start > 0, 'Missing installer payload')
  const end =
    start + 32 + Number(header.readBigUInt64LE(start + 12)) + Number(header.readBigUInt64LE(start + 20)) - 1
  assert.ok(Number.isSafeInteger(end) && end > start && end < (await stat(installer)).size)
  const archive = join(scratch, 'payload.7z')
  await pipeline(createReadStream(installer, { start, end }), createWriteStream(archive))
  await promisify(execFile)(utility, ['x', archive, '-o' + payload, '-y', '-bd'], {
    windowsHide: true,
    timeout: 180000,
  })
  const extracted = await files(payload)
  const unpacked = join(release, 'win-unpacked')
  const originals = await files(unpacked)
  const targets = new Set(extracted.map((f) => relative(payload, f)))
  for (const file of originals) {
    const name = relative(unpacked, file)
    assert.ok(targets.delete(name), 'Missing ' + name)
    assert.equal(await hash(join(payload, name)), await hash(file), 'Mismatch in ' + name)
  }
  for (const extra of targets) assert.equal(extra.replaceAll('\\', '/'), 'resources/elevate.exe')
  const asar = join(payload, 'resources', 'app.asar')
  const meta = JSON.parse(extractFile(asar, 'package.json'))
  assert.equal(meta.productName, name)
  assert.equal(meta.name, official ? 'bodhin-ai-hub' : 'bodhin-ai-hub-workspace')
  assert.equal(meta.version, version)
  if (official) assert.equal(pkg.build.appId, 'org.bodhin.aihub')
  const paths = listPackage(asar).map((p) => p.replaceAll('\\', '/'))
  assert.ok(
    !paths.some((p) => /^\/(?:\.test-artifacts|release|\.git|private|tests|scripts|\.env)(?:\/|$)/.test(p)),
  )
  for (const entry of [
    'main.mjs',
    'engine.mjs',
    'preflight.mjs',
    'workspace/tasks.mjs',
    'workspace/personal.mjs',
    'workspace/drafts.mjs',
    'native/transcribe.ps1',
    'media/decoder.mjs',
  ]) {
    const file = join('desktop', entry)
    assert.ok((await readFile(file)).equals(extractFile(asar, file)), file + ' has changed since packaging')
  }
  if (official) {
    for (const dir of ['desktop', 'dist']) {
      for (const source of await files(resolve(dir))) {
        const file = relative(process.cwd(), source)
        assert.ok((await readFile(source)).equals(extractFile(asar, file)), file + ' differs from release')
      }
    }
    for (const key of ['core', 'results', 'measurements']) {
      const file = join('phantom', key + '.mjs')
      assert.ok((await readFile(file)).equals(extractFile(asar, file)), file + ' differs from release')
    }
    log('PASS packaged app sources, renderer build and desktop evidence checks match')
  }
  log(
    'PASS installer extraction · ' +
      extracted.length +
      ' files · ' +
      originals.length +
      ' matching unpacked files · ' +
      meta.version,
  )
}
async function checkGuide() {
  const executablePath =
    process.env.AI_HUB_TEST_CHROMIUM ||
    [
      chromium.executablePath(),
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    ].find(existsSync)
  const browser = await chromium.launch({ executablePath })
  try {
    const page = await browser.newPage()
    const external = []
    page.on('request', (r) => {
      if (!r.url().startsWith('file:')) external.push(r.url())
    })
    await page.goto(pathToFileURL(join(release, official ? 'AI-Hub-Guide.html' : 'Start here.html')).href)
    for (const [width, height] of [
      [1280, 840],
      [390, 844],
    ]) {
      await page.setViewportSize({ width, height })
      const check = await page.evaluate(() => ({
        rows: document.querySelectorAll('main>table tbody tr').length,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        broken: [...document.querySelectorAll('a[href^="#"]')].filter(
          (a) => !document.getElementById(a.hash.slice(1)),
        ).length,
        files: [...document.links]
          .filter((a) => a.protocol === 'file:' && !a.hash)
          .map((a) => a.getAttribute('href')),
      }))
      assert.deepEqual(check, { rows: 38, overflow: 0, broken: 0, files: [] })
      await page.screenshot({ path: join(artifacts, 'guide-' + width + '.png') })
    }
    assert.deepEqual(external, [])
    log('PASS offline guide · 38 entries, internal links, desktop and phone widths')
  } finally {
    await browser.close()
  }
}
async function launch() {
  const profile = join(scratch, 'profile')
  const seed = freshState()
  seed.providers.forEach((p) => (p.enabled = false))
  seed.settings.setup = true
  await mkdir(join(profile, 'private'), { recursive: true })
  await writeFile(join(profile, 'private', 'workspace.json'), JSON.stringify(seed))
  const app = await launchWorkspace(profile)
  try {
    const info = await app.evaluate(({ app }) => ({
      name: app.name,
      version: app.getVersion(),
      packaged: app.isPackaged,
    }))
    assert.equal(info.packaged, true)
    assert.equal(info.name, name)
    assert.equal(info.version, version)
    const w = await app.firstWindow()
    await w.waitForSelector('.composer')
    await w.keyboard.press('Control+.')
    await w.locator('.wsLaunchBody').waitFor()
    assert.equal(await w.locator('.wsLaunchBody section button').count(), 20)
    const overflow = await w.locator('.wsLaunchBody').evaluate((e) => e.scrollHeight - e.clientHeight)
    assert.ok(overflow < 10, 'Workspace tools clipped at default size by ' + overflow + ' pixels')
    await w.screenshot({ path: join(artifacts, 'installed-payload.png'), animations: 'disabled' })
    log('PASS launched the installer payload in a disposable profile · all 20 workspace tools present')
  } finally {
    await app.close()
  }
}
async function run(name) {
  const logPath = join(artifacts, 'installer-' + name + '.log')
  const output = createWriteStream(logPath)
  const child = spawn(
    process.execPath,
    [
      join('scripts', name + '.mjs'),
      ...(name === 'phantom-smoke' ? ['--exe=' + process.env.AI_HUB_WORKSPACE_EXE] : []),
    ],
    {
      windowsHide: true,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  child.stdout.pipe(output, { end: false })
  child.stderr.pipe(output, { end: false })
  const status = await new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('close', resolve)
  })
  await new Promise((r) => output.end(r))
  if (status !== 0) throw new Error(name + ' failed\n' + (await readFile(logPath, 'utf8')).slice(-1150))
  log('PASS packaged ' + name)
}
try {
  await mkdir(artifacts, { recursive: true })
  process.env.AI_HUB_WORKSPACE_EXE = join(payload, executable)
  await unpack()
  await checkGuide()
  await launch()
  if (!process.argv.includes('--quick')) {
    for (const name of [
      'studio-ui-smoke',
      'media-smoke',
      'recording-smoke',
      'code-smoke',
      'devices-smoke',
      'research-smoke',
      'workspace-desktop-smoke',
      'workspace-smoke',
    ])
      await run(name)
    if (official) await run('phantom-smoke')
    if (process.env.AI_HUB_VISION_TEST_MODEL) await run('local-vision-smoke')
  }
  await writeFile(join(artifacts, 'installer-verified.txt'), report.join('\n') + '\n')
} finally {
  await rm(scratch, { recursive: true, force: true, maxRetries: 6, retryDelay: 400 })
}
