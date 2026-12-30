import test from 'node:test'
import assert from 'node:assert/strict'
import { X509Certificate } from 'node:crypto'
import https from 'node:https'
import tls from 'node:tls'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import selfsigned from 'selfsigned'
import { createDevices } from '../desktop/workspace/devices.mjs'

const chat = {
  id: 'shared',
  title: 'Example chat',
  localOnly: true,
  turns: [
    {
      id: 'first',
      kind: 'main',
      status: 'done',
      text: 'Example request',
      replies: [{ purpose: 'answer', model: 'Example model', text: '<img src=x>' }],
      files: [{ bytes: 'hidden file content' }],
      hidden: 'hidden instructions',
    },
  ],
}
const loopback = '127.0.0.1'
const start = { address: loopback }

function client(status, ca) {
  return (path, { data, cookie, origin = status.url, requestHeaders = {} } = {}) =>
    new Promise((resolve, reject) => {
      const request = https.request(
        new URL(path, status.url),
        {
          ca,
          method: data === undefined ? 'GET' : 'POST',
          checkServerIdentity: (_host, cert) => tls.checkServerIdentity(loopback, cert),
          headers: {
            ...requestHeaders,
            ...(cookie ? { Cookie: cookie } : {}),
            ...(data === undefined ? {} : { Origin: origin, 'Content-Type': 'application/json' }),
          },
        },
        (response) => {
          let text = ''
          response.setEncoding('utf8')
          response.on('data', (chunk) => {
            text += chunk
          })
          response.on('end', () =>
            resolve({
              status: response.statusCode,
              headers: response.headers,
              data: response.headers['content-type']?.startsWith('application/json')
                ? JSON.parse(text)
                : text,
            }),
          )
        },
      )
      request.on('error', reject)
      request.end(data === undefined ? undefined : JSON.stringify(data))
    })
}

async function pin(status) {
  // Read the local test endpoint's public certificate and verify it against desktop state.
  const peer = await new Promise((resolve, reject) => {
    const socket = tls.connect(
      Number(new URL(status.url).port),
      loopback,
      { rejectUnauthorized: false },
      () => {
        resolve(socket.getPeerCertificate().raw)
        socket.end()
      },
    )
    socket.on('error', reject)
  })
  const certificate = new X509Certificate(peer)
  assert.equal(certificate.fingerprint256, status.fingerprint)
  return client(status, certificate.toString())
}

function setup(t, extraDialog = {}) {
  const approvals = []
  const sends = []
  let responder = () => ({ response: 1 })
  const threads = [
    structuredClone(chat),
    { ...structuredClone(chat), id: 'temporary', temporary: true },
    { ...structuredClone(chat), id: 'private', title: 'Other chat' },
  ]
  const jobs = new Map()
  const devices = createDevices({
    store: { state: { threads } },
    dialog: {
      showMessageBox: (_win, options) => {
        approvals.push(options)
        return Promise.resolve(responder(options))
      },
      ...extraDialog,
    },
    engine: { jobs, stop: (thread) => jobs.delete(thread.id) },
    sendRemote: (request) => {
      sends.push(request)
      return { threadId: request.id, turnId: 'follow-up' }
    },
  })
  t.after(devices.close)
  return {
    devices,
    threads,
    jobs,
    sends,
    approvals,
    setResponder(fn) {
      responder = fn
    },
  }
}

const pairBody = (invitation) => ({
  name: 'Test phone',
  code: '124691',
  token: new URLSearchParams(new URL(invitation.url).hash.slice(1)).get('pair'),
})

test('pairing pins loopback TLS, requires desktop confirmation and starts with zero grants', async (t) => {
  const { devices, approvals } = setup(t)
  assert.equal((await devices.handle('status')).active, false)
  await assert.rejects(devices.handle('start', { address: '0.0.0.0' }), /local network/)
  const status = await devices.handle('start', start)
  const request = await pin(status)
  assert.equal(status.selfSigned, true)
  const page = await request('/')
  assert.equal(page.status, 200)
  assert.equal(page.headers['cache-control'], 'no-store')
  assert.match(page.headers['content-security-policy'], /frame-ancestors 'none'/)
  assert.equal((await request('/api/chats')).status, 401)
  assert.equal((await request('/', { requestHeaders: { Host: 'unapproved.example' } })).status, 403)
  const invite = await devices.handle('pair')
  assert.match(invite.qr, /^data:image\/png;base64,/)
  const data = pairBody(invite)
  assert.equal((await request('/api/pair', { data, origin: 'https://unapproved.example' })).status, 403)
  assert.equal(approvals.length, 0)
  const paired = await request('/api/pair', { data })
  assert.equal(paired.status, 201)
  assert.match(approvals[0].detail, /124691/)
  const [setCookie] = paired.headers['set-cookie']
  assert.match(setCookie, /^__Host-.*; Path=\/; Secure; HttpOnly; SameSite=Strict$/)
  const auth = { cookie: setCookie.split(';')[0] }
  assert.equal((await request('/api/pair', { data })).status, 403)
  assert.deepEqual((await request('/api/chats', auth)).data.chats, [])

  const [device] = (await devices.handle('status')).sessions
  await assert.rejects(
    devices.handle('grant', { id: device.id, chat: 'temporary', enabled: true }),
    /saved chat/,
  )
  await devices.handle('grant', { id: device.id, chat: 'shared', enabled: true })
  assert.deepEqual(
    (await request('/api/chats', auth)).data.chats.map((c) => c.id),
    ['shared'],
  )
  const transcript = await request('/api/chat/shared', auth)
  assert.equal(transcript.status, 200)
  assert.match(JSON.stringify(transcript.data), /<img src=x>/)
  assert.doesNotMatch(JSON.stringify(transcript.data), /hidden (instructions|file)/)
  assert.equal((await request('/api/chat/private', auth)).status, 404)
  await devices.handle('revoke', { id: device.id })
  assert.equal((await request('/api/chats', auth)).status, 401)
  await devices.handle('stop')
  assert.equal((await devices.handle('status')).active, false)
  await assert.rejects(request('/'))
})

test('desktop approvals are scoped to live grant, current chat version and running task', async (t) => {
  const { devices, sends, threads, approvals, jobs, setResponder } = setup(t)
  const request = await pin(await devices.handle('start', start))
  const invite = await devices.handle('pair')
  const paired = await request('/api/pair', { data: pairBody(invite) })
  const auth = { cookie: paired.headers['set-cookie'][0].split(';')[0] }
  const [device] = (await devices.handle('status')).sessions
  const share = (enabled) => devices.handle('grant', { id: device.id, chat: 'shared', enabled })
  await share(true)
  const version = async () => (await request('/api/chat/shared', auth)).data.version
  const send = (current) =>
    request('/api/follow-up', { ...auth, data: { id: 'shared', text: 'Next question', version: current } })
  assert.equal((await send('outdated')).status, 409)
  assert.equal(approvals.length, 1)
  setResponder(() => ({ response: 0 }))
  assert.equal((await send(await version())).status, 403)
  setResponder(() => {
    threads[0].turns[0].text = 'Changed on desktop'
    return { response: 1 }
  })
  assert.equal((await send(await version())).status, 409)
  setResponder(async () => {
    await share(false)
    await share(true)
    return { response: 1 }
  })
  assert.equal((await send(await version())).status, 403)
  assert.deepEqual(sends, [])
  setResponder(() => ({ response: 1 }))
  assert.equal((await send(await version())).status, 200)
  assert.deepEqual(sends, [{ id: 'shared', text: 'Next question' }])
  jobs.set('shared', { turn: { id: 'running' } })
  const stop = (taskId) => request('/api/stop', { ...auth, data: { id: 'shared', taskId } })
  assert.equal((await stop('different')).status, 409)
  assert.ok(jobs.has('shared'))
  assert.equal((await stop('running')).status, 200)
  assert.equal(jobs.has('shared'), false)
})

test('a user-selected PEM chain works with normal HTTPS certificate checks', async (t) => {
  const pems = await selfsigned.generate([{ name: 'commonName', value: 'localhost' }], {
    algorithm: 'sha256',
  })
  const dir = await mkdtemp(join(tmpdir(), 'aihub-device-test-'))
  t.after(() => rm(dir, { force: true, recursive: true }))
  const files = [join(dir, 'test.crt'), join(dir, 'test.key')]
  await Promise.all([writeFile(files[0], pems.cert), writeFile(files[1], pems.private)])
  const { devices } = setup(t, { showOpenDialog: () => ({ canceled: false, filePaths: [files.shift()] }) })
  const status = await devices.handle('start', { ...start, useFiles: true })
  assert.equal(status.selfSigned, false)
  const request = client(status, pems.cert)
  assert.equal((await request('/')).status, 200)
})

test('cancelled links, expired links and expired browser sessions cannot be reused', async (t) => {
  const { devices, approvals } = setup(t)
  const request = await pin(await devices.handle('start', start))
  const cancelled = await devices.handle('pair')
  await devices.handle('cancel-pair')
  assert.equal((await request('/api/pair', { data: pairBody(cancelled) })).status, 403)
  const expired = await devices.handle('pair')
  let time = expired.expires + 1
  t.mock.method(Date, 'now', () => time)
  assert.equal((await request('/api/pair', { data: pairBody(expired) })).status, 403)
  assert.deepEqual(approvals, [])

  const invite = await devices.handle('pair')
  const paired = await request('/api/pair', { data: pairBody(invite) })
  assert.equal(paired.status, 201)
  const auth = { cookie: paired.headers['set-cookie'][0].split(';')[0] }
  const [device] = (await devices.handle('status')).sessions
  assert.equal((await request('/api/chats', auth)).status, 200)
  time = device.expires + 1
  assert.equal((await request('/api/chats', auth)).status, 401)
  assert.deepEqual((await devices.handle('status')).sessions, [])
})
