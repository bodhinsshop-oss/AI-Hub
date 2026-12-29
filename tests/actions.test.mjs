import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, symlink, link, writeFile } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { runAction } from '../desktop/actions.mjs'
import { readWebPage } from '../desktop/web.mjs'
import { Readable } from 'node:stream'
import { EventEmitter } from 'node:events'

async function fixture(t) {
  const top = await mkdtemp(path.join(os.tmpdir(), 'ai-hub-actions-'))
  t.after(() => rm(top, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }))
  const root = path.join(top, 'project')
  await mkdir(root)
  return { top, root, authorize: async () => true }
}

test('lists, reads and replaces only approved project text', async (t) => {
  const options = await fixture(t)
  const file = path.join(options.root, 'draft.txt')
  await runAction({ type: 'write', path: 'draft.txt', content: 'before' }, options)
  const deny = { ...options, authorize: async () => false }
  await assert.rejects(runAction({ type: 'write', path: 'draft.txt', content: 'after' }, deny), /denied/)
  assert.equal(await readFile(file, 'utf8'), 'before')
  await runAction({ type: 'write', path: 'draft.txt', content: 'updated' }, options)
  assert.equal(await runAction({ type: 'read', path: 'draft.txt' }, options), 'updated')
  await writeFile(path.join(options.root, '.env.local'), 'PRIVATE')
  assert.equal(await runAction({ type: 'list' }, options), 'draft.txt')
})

test('rejects traversal, devices, reserved paths, junctions and hard links', async (t) => {
  const options = await fixture(t)
  const outside = path.join(options.top, 'outside')
  const target = path.join(outside, 'data.txt')
  await mkdir(outside)
  await writeFile(target, 'original')
  await symlink(outside, path.join(options.root, 'mount'), 'junction')
  await link(target, path.join(options.root, 'alias.txt'))
  const paths = [
    '../outside/data.txt',
    '..\\outside\\data.txt',
    '.env',
    'folder/.git/config',
    'aux.log',
    'COM¹.txt',
    'file.txt:stream',
    'mount/data.txt',
    'alias.txt',
    target,
  ]
  for (const file of paths) {
    await assert.rejects(runAction({ type: 'write', path: file, content: 'changed' }, options))
    await assert.rejects(runAction({ type: 'read', path: file }, options))
  }
  assert.equal(await readFile(target, 'utf8'), 'original')
})

test('local inference mode keeps approved browser access', async () => {
  const events = []
  const options = {
    authorize: async (action) => {
      events.push(action)
      return true
    },
    openExternal: async (url) => events.push(url),
  }
  const action = { type: 'browser', url: 'http://example.com/' }
  await assert.rejects(runAction(action, { ...options, authorize: async () => false }), /denied/)
  await assert.rejects(runAction({ type: 'browser', url: 'file:///example' }, options), /HTTPS/)
  assert.deepEqual(events, [])
  await runAction(action, { ...options, localOnly: true })
  assert.deepEqual(events, [action, action.url])
})

test('terminal runs in the project and discards unrelated environment variables', async (t) => {
  const options = await fixture(t)
  process.env.AI_HUB_ACTION_TEST_SECRET = 'SHOULD_NOT_BE_INHERITABLE'
  t.after(() => {
    delete process.env.AI_HUB_ACTION_TEST_SECRET
  })
  const windows = process.platform === 'win32'
  const command = windows
    ? '(Get-Location).Path; if ($env:AI_HUB_ACTION_TEST_SECRET) { $env:AI_HUB_ACTION_TEST_SECRET }'
    : 'pwd; printf "%s" "$AI_HUB_ACTION_TEST_SECRET"'
  const output = await runAction({ type: 'terminal', command }, { ...options, localOnly: true })
  assert.equal(path.basename(output), 'project')
  assert.doesNotMatch(output, /SHOULD_NOT_BE_INHERITABLE/)
})

test('cancels a running terminal command', async (t) => {
  const options = await fixture(t)
  const controller = new AbortController()
  const command = process.platform === 'win32' ? 'Start-Sleep -Seconds 20' : 'sleep 20'
  const cancel = setTimeout(() => controller.abort(), 500)
  t.after(() => clearTimeout(cancel))
  await assert.rejects(runAction({ type: 'terminal', command }, { ...options, signal: controller.signal }), {
    name: 'AbortError',
  })
})

test('limits the output returned to the caller', async (t) => {
  const options = await fixture(t)
  await writeFile(path.join(options.root, 'oversized.txt'), 'x'.repeat(70_000))
  await assert.rejects(runAction({ type: 'read', path: 'oversized.txt' }, options), /64 KiB/)
  const command = process.platform === 'win32' ? "[Console]::Write('x' * 70000)" : 'printf "%070000d" 0'
  const result = await runAction(
    {
      type: 'terminal',
      command:
        command + (process.platform === 'win32' ? "; [Console]::Write('finished')" : '; printf finished'),
    },
    options,
  )
  assert.match(result, /Output shortened/)
  assert.match(result, /finished$/)
  assert.ok(result.length < 66000)
})

test('app launches require an approved absolute path with either inference mode', async (t) => {
  const opts = await fixture(t)
  const appPath = path.join(opts.root, process.platform === 'win32' ? 'Test.exe' : 'Example.app')
  const actual = []
  const openApp = async (target) => actual.push(target)
  await assert.rejects(runAction({ type: 'app', path: 'Test.exe' }, { ...opts, openApp }), /absolute/)
  await assert.rejects(
    runAction({ type: 'app', path: appPath }, { ...opts, openApp, authorize: async () => false }),
    /denied/,
  )
  await runAction({ type: 'app', path: appPath }, { ...opts, openApp, localOnly: true })
  assert.deepEqual(actual, [appPath])
})

test('web action asks before reading any address, including local sites', async () => {
  const action = { type: 'web', url: 'http://127.0.0.1/#ignored' }
  await assert.rejects(
    runAction(action, {
      authorize: async (request) => {
        assert.deepEqual(request, { type: 'web', url: 'http://127.0.0.1/' })
        return false
      },
    }),
    /denied/,
  )
  const fixture = webFixture(() => ({
    statusCode: 200,
    headers: { 'content-type': 'text/plain' },
    body: 'Local site',
  }))
  assert.match(await readWebPage('http://127.0.0.1/', undefined, fixture), /Local site/)
})

function webFixture(handler, resolve = async () => [{ address: '8.8.8.8', family: 4 }]) {
  const hits = []
  function request(url, options, done) {
    hits.push(url.href)
    options.lookup(url.hostname, {}, (error, address, family) => {
      assert.equal(error, null)
      assert.equal(address, url.hostname === '127.0.0.1' ? '127.0.0.1' : '8.8.8.8')
      assert.equal(family, 4)
    })
    assert.equal(options.headers.Cookie, undefined)
    const req = new EventEmitter()
    req.end = () => {
      const { body, statusCode, headers } = handler(url)
      done(Object.assign(Readable.from([Buffer.from(body || '')]), { statusCode, headers }))
    }
    return req
  }
  return { requests: { http: request, https: request }, resolve, hits }
}

test('web reader follows same-origin redirects and extracts readable text without scripts', async () => {
  const fixture = webFixture((url) =>
    url.pathname === '/'
      ? { statusCode: 302, headers: { location: '/article' } }
      : {
          statusCode: 200,
          headers: { 'content-type': 'text/html' },
          body: '<h1>Readable &amp; useful</h1><script>hidden()</script><p>Example text</p>',
        },
  )
  const result = await readWebPage('https://example.com', undefined, fixture)
  assert.match(result, /Readable & useful/)
  assert.match(result, /Example text/)
  assert.doesNotMatch(result, /hidden/)
  assert.equal(fixture.hits.length, 2)
})

test('web reader applies web permissions to a new origin and pins each origin', async () => {
  const redirect = webFixture(() => ({ statusCode: 302, headers: { location: 'https://example.net/next' } }))
  await assert.rejects(readWebPage('https://example.com', undefined, redirect), /https:\/\/example.net\/next/)
  assert.equal(redirect.hits.length, 1)
  let count = 0
  const rebind = webFixture(
    () => ({ statusCode: 302, headers: { location: '/next' } }),
    async () => [{ address: ++count === 1 ? '8.8.8.8' : '127.0.0.1', family: 4 }],
  )
  await assert.rejects(readWebPage('https://example.com', undefined, rebind), /redirects back/)
  assert.equal(rebind.hits.length, 2)
  assert.equal(count, 1)
  const allowed = webFixture((url) =>
    url.hostname === 'example.com'
      ? { statusCode: 302, headers: { location: 'https://example.net/article' } }
      : { statusCode: 200, headers: { 'content-type': 'text/plain' }, body: 'Approved redirect' },
  )
  let destination
  const text = await readWebPage('https://example.com', undefined, {
    ...allowed,
    authorize: async ({ url }) => {
      destination = url
      return true
    },
  })
  assert.equal(destination, 'https://example.net/article')
  assert.match(text, /Approved redirect/)
})

test('web reader bounds excerpts and rejects image and document downloads', async () => {
  const fixture = webFixture(() => ({
    statusCode: 200,
    headers: { 'content-type': 'text/plain' },
    body: 'x'.repeat(600_000),
  }))
  const excerpt = await readWebPage('https://example.com', undefined, fixture)
  assert.match(excerpt, /Page excerpt shortened/)
  assert.ok(excerpt.length < 15000)
  const pdf = webFixture(() => ({
    statusCode: 200,
    headers: { 'content-type': 'application/pdf' },
    body: 'ignored',
  }))
  await assert.rejects(readWebPage('https://example.com', undefined, pdf), /readable web text/)
})

test('cancelling during DNS prevents a web request', async () => {
  const controller = new AbortController()
  const fixture = webFixture(
    () => assert.fail('Unexpected request'),
    async () => {
      controller.abort()
      return [{ address: '8.8.8.8', family: 4 }]
    },
  )
  await assert.rejects(readWebPage('https://example.com', controller.signal, fixture), {
    name: 'AbortError',
  })
  assert.equal(fixture.hits.length, 0)
})
