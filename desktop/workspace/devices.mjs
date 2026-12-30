import { createServer } from 'node:https'
import { createHash, randomBytes, randomUUID, X509Certificate } from 'node:crypto'
import { networkInterfaces } from 'node:os'
import { BlockList, isIP } from 'node:net'
import { readFile } from 'node:fs/promises'
import QRCode from 'qrcode'
import { chatTranscript } from './chats.mjs'

const PAIR_MS = 2 * 60_000
const SESSION_MS = 12 * 60 * 60_000
const APPROVAL_MS = 60_000
const COOKIE = '__Host-ai-hub-device'
const DEFAULT_ADDRESS = '127.0.0.1'
const headers = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
}
const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/phone.js', ['phone.js', 'text/javascript; charset=utf-8']],
  ['/phone.css', ['phone.css', 'text/css; charset=utf-8']],
])
const digest = (value) => createHash('sha256').update(value).digest('base64url')
const newToken = () => randomBytes(32).toString('base64url')
const isToken = (value) => typeof value === 'string' && /^[\w-]{43}$/.test(value)

function interfaces() {
  const list = [{ address: DEFAULT_ADDRESS, name: 'This computer only', cidr: '127.0.0.1/32' }]
  for (const [name, items] of Object.entries(networkInterfaces())) {
    for (const item of items) {
      if (
        item.family === 'IPv4' &&
        !item.internal &&
        item.cidr &&
        /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(item.address)
      ) {
        list.push({ address: item.address, name, cidr: item.cidr })
      }
    }
  }
  return list
}

async function certificate(dialog, owner, address, hostname, useFiles) {
  if (useFiles) {
    async function choose(title) {
      const result = await dialog.showOpenDialog(owner, {
        title,
        properties: ['openFile'],
        filters: [{ name: 'PEM files', extensions: ['pem', 'crt', 'key'] }],
      })
      if (result.canceled || !result.filePaths[0]) return null
      return readFile(result.filePaths[0])
    }
    const cert = await choose('Choose the TLS certificate or PEM chain')
    if (!cert) return null
    const key = await choose('Choose the TLS private key')
    if (!key) return null
    return { key, cert }
  }
  const { default: selfsigned } = await import('selfsigned')
  const pems = await selfsigned.generate([{ name: 'commonName', value: hostname }], {
    algorithm: 'sha256',
    notAfterDate: new Date(Date.now() + 7 * 24 * 60 * 60_000),
    extensions: [
      { name: 'basicConstraints', cA: false },
      { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
      { name: 'extKeyUsage', serverAuth: true },
      { name: 'subjectAltName', altNames: [{ type: 7, ip: address }] },
    ],
  })
  return { key: pems.private, cert: pems.cert }
}

function reply(res, status, value, extra = {}) {
  if (res.destroyed) return
  res.writeHead(status, { ...headers, 'Content-Type': 'application/json; charset=utf-8', ...extra })
  res.end(JSON.stringify(value))
}

async function body(req) {
  const chunks = []
  let bytes = 0
  for await (const chunk of req) {
    bytes += chunk.length
    if (bytes > 24_000) {
      req.destroy()
      return null
    }
    chunks.push(chunk)
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks))
    return data && typeof data === 'object' && !Array.isArray(data) ? data : null
  } catch {
    return null
  }
}

export function createDevices({ win, store, dialog, engine, sendRemote }) {
  let host
  let starting = false
  let approval
  let generation = 0
  const thread = (id) =>
    store.state.threads.find((t) => t.id === id && !t.temporary && !t.archived && !t.workId && !t.automation)
  const task = (id) => engine.jobs.get(id)?.turn?.id || null

  function close() {
    generation++
    const current = host
    host = undefined
    if (!current) return
    current.invite = undefined
    current.sessions.clear()
    current.server.close()
    current.server.closeAllConnections()
  }

  function prune(current) {
    for (const [key, session] of current.sessions) {
      if (session.expires <= Date.now()) current.sessions.delete(key)
    }
  }

  function view() {
    if (host) prune(host)
    return {
      addressChoices: interfaces().map(({ address, name }) => ({ address, name })),
      active: !!host,
      url: host?.origin,
      fingerprint: host?.fingerprint,
      selfSigned: host?.selfSigned,
      inviteExpires: host?.invite?.expires || null,
      sessions: [...(host?.sessions.values() || [])].map(({ id, name, grants, expires }) => ({
        id,
        name,
        grants: [...grants.keys()].filter(thread),
        expires,
      })),
    }
  }

  async function approve(current, res, options) {
    if (approval || host !== current || win?.isDestroyed?.()) return false
    approval = Symbol()
    const deadline = Date.now() + APPROVAL_MS
    try {
      const result = await dialog.showMessageBox(win, {
        type: 'question',
        buttons: ['Decline', 'Allow'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
        ...options,
      })
      return result.response === 1 && current === host && !res.destroyed && Date.now() < deadline
    } finally {
      approval = undefined
    }
  }

  function snapshot(t) {
    const transcript = chatTranscript(t)
    const taskId = task(t.id)
    return {
      ...transcript,
      taskId,
      version: digest(JSON.stringify([transcript, taskId, t.turns.map(({ id, status }) => [id, status])])),
    }
  }

  async function pair(current, req, res, data) {
    if (current !== host) return reply(res, 503, { error: 'Device sharing ended.' })
    const invite = current.invite
    if (!isToken(data.token) || !invite || invite.expires <= Date.now() || digest(data.token) !== invite.key)
      return reply(res, 403, {
        error: 'This pairing link has expired or already been used. Create another on the desktop.',
      })
    if (approval)
      return reply(res, 409, { error: 'Another request is waiting on the desktop. Try again shortly.' })
    prune(current)
    if (current.sessions.size >= 12)
      return reply(res, 409, { error: 'Revoke a device on the desktop before pairing another.' })
    const name = typeof data.name === 'string' ? data.name.trim().slice(0, 48) : ''
    if (
      !name ||
      /[\p{C}\u2028\u2029]/u.test(name) ||
      typeof data.code !== 'string' ||
      !/^\d{6}$/.test(data.code)
    )
      return reply(res, 400, { error: 'Enter a device name to pair.' })
    current.invite = undefined
    const allowed = await approve(current, res, {
      title: 'Pair a device',
      message: 'Pair a browser with AI Hub?',
      detail:
        'Confirm the code ' +
        data.code +
        ' matches the browser you are pairing.\n\nDevice: ' +
        name +
        '\nNetwork address: ' +
        req.socket.remoteAddress +
        '\n\nChoose which chats to share after pairing.',
    })
    if (!allowed || invite.expires <= Date.now() || invite.sequence !== current.pairSequence)
      return reply(res, 403, {
        error: 'Pairing was declined or timed out. Create another link on the desktop.',
      })
    const token = newToken()
    current.sessions.set(digest(token), {
      id: randomUUID(),
      name,
      grants: new Map(),
      expires: Date.now() + SESSION_MS,
    })
    return reply(
      res,
      201,
      { paired: true },
      {
        'Set-Cookie': COOKIE + '=' + token + '; Path=/; Secure; HttpOnly; SameSite=Strict',
      },
    )
  }

  async function action(current, res, session, key, path, data) {
    const grant = session.grants.get(data.id)
    const t = grant ? thread(data.id) : null
    if (!t) return reply(res, 404, { error: 'This chat is no longer shared.' })
    const stopping = path === '/api/stop'
    const text = typeof data.text === 'string' ? data.text.trim() : ''
    if (!stopping && (!text || text.length > 4000))
      return reply(res, 400, { error: 'Enter a follow-up of up to 4,000 characters.' })
    if (approval)
      return reply(res, 409, { error: 'Another request is waiting on the desktop. Try again shortly.' })
    const matches = (value) =>
      stopping
        ? !!data.taskId && task(value.id) === data.taskId
        : !engine.jobs.has(value.id) && snapshot(value).version === data.version
    const changed = () =>
      reply(res, 409, { error: 'The chat or task changed. Review the latest version and try again.' })
    if (!matches(t)) return changed()
    const allowed = await approve(current, res, {
      title: 'Device request',
      message: stopping ? 'Stop the running task?' : 'Send this follow-up?',
      detail:
        'Device: ' +
        session.name +
        '\nChat: ' +
        t.title +
        (stopping
          ? ''
          : '\n\n' +
            text +
            '\n\n' +
            (t.localOnly
              ? 'This chat uses local models.'
              : 'The message and chat context may be sent to an already approved provider.')),
    })
    if (!allowed) return reply(res, 403, { error: 'The desktop declined this request or it timed out.' })
    prune(current)
    const latest = thread(t.id)
    if (current.sessions.get(key) !== session || session.grants.get(t.id) !== grant || latest !== t)
      return reply(res, 403, { error: 'The desktop removed access to this chat.' })
    if (!matches(latest)) return changed()
    if (stopping) engine.stop(latest)
    else sendRemote({ id: latest.id, text })
    return reply(res, 200, { accepted: true })
  }

  async function serve(current, req, res) {
    if (
      host !== current ||
      req.headers.host !== current.authority ||
      !current.subnet.check(req.socket.remoteAddress, 'ipv4')
    )
      return reply(res, 403, { error: 'This address cannot access AI Hub device sharing.' })
    if (req.headers['sec-fetch-site'] === 'cross-site' && req.headers['sec-fetch-mode'] !== 'navigate')
      return reply(res, 403, { error: 'Open the AI Hub page directly in your browser.' })
    const path = req.url
    if (req.method === 'GET' && assets.has(path)) {
      const [name, type] = assets.get(path)
      res.writeHead(200, { ...headers, 'Content-Type': type })
      return res.end(current.assets[name])
    }
    if (req.method === 'POST' && req.headers.origin !== current.origin)
      return reply(res, 403, { error: 'Send device requests from the AI Hub page.' })
    if (req.method === 'POST' && req.headers['content-type'] !== 'application/json')
      return reply(res, 415, { error: 'Unsupported request format.' })
    if (req.method === 'POST' && path === '/api/pair') {
      const data = await body(req)
      if (!data) return reply(res, 400, { error: 'Invalid pairing request.' })
      return pair(current, req, res, data)
    }
    prune(current)
    const raw = req.headers.cookie
      ?.split(';')
      .map((x) => x.trim())
      .find((x) => x.startsWith(COOKIE + '='))
      ?.slice(COOKIE.length + 1)
    const key = isToken(raw) ? digest(raw) : null
    const session = current.sessions.get(key)
    if (!session) return reply(res, 401, { error: 'Pair this browser from AI Hub on the desktop.' })
    if (req.method === 'GET' && path === '/api/chats')
      return reply(res, 200, {
        name: session.name,
        chats: [...session.grants.keys()]
          .map(thread)
          .filter(Boolean)
          .map((t) => ({ id: t.id, title: t.title, running: !!task(t.id) })),
      })
    if (req.method === 'GET' && path.startsWith('/api/chat/')) {
      const id = path.slice('/api/chat/'.length)
      const t = session.grants.has(id) && thread(id)
      return t ? reply(res, 200, snapshot(t)) : reply(res, 404, { error: 'This chat is no longer shared.' })
    }
    if (req.method === 'POST' && ['/api/follow-up', '/api/stop'].includes(path)) {
      const data = await body(req)
      if (!data) return reply(res, 400, { error: 'Invalid device request.' })
      prune(current)
      if (host !== current || current.sessions.get(key) !== session)
        return reply(res, 403, { error: 'The desktop removed this device.' })
      return action(current, res, session, key, path, data)
    }
    return reply(res, 404, { error: 'Page unavailable.' })
  }

  async function start(d) {
    if (host || starting) throw new Error('Device sharing is already active or starting.')
    const selected = interfaces().find((item) => item.address === d.address)
    if (!selected) throw new Error('Choose a local network address.')
    const hostname = d.useFiles && d.hostname?.trim() ? d.hostname.trim().toLowerCase() : selected.address
    if (!/^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/.test(hostname))
      throw new Error('Enter a certificate hostname without a scheme, port or path.')
    starting = true
    const attempt = generation
    let server
    try {
      const options = await certificate(dialog, win, selected.address, hostname, d.useFiles)
      if (!options || attempt !== generation) return view()
      const cert = new X509Certificate(options.cert)
      if (!(isIP(hostname) ? cert.checkIP(hostname) : cert.checkHost(hostname, { subject: 'never' })))
        throw new Error('Choose a certificate with a subject alternative name for the connection address.')
      if (Date.parse(cert.validFrom) > Date.now() || Date.parse(cert.validTo) <= Date.now())
        throw new Error('The selected TLS certificate is outside its validity period.')
      const files = await Promise.all(
        [...assets.values()].map(async ([name]) => [
          name,
          await readFile(new URL('../devices/' + name, import.meta.url)),
        ]),
      )
      if (attempt !== generation) return view()
      const [address, prefix] = selected.cidr.split('/')
      const subnet = new BlockList()
      subnet.addSubnet(address, Number(prefix), 'ipv4')
      const current = {
        subnet,
        sessions: new Map(),
        pairSequence: 0,
        assets: Object.fromEntries(files),
        selfSigned: !d.useFiles,
        fingerprint: cert.fingerprint256,
      }
      server = createServer(
        {
          ...options,
          minVersion: 'TLSv1.2',
          requestTimeout: 15_000,
          headersTimeout: 10_000,
          maxHeaderSize: 8192,
        },
        (req, res) => {
          serve(current, req, res).catch(() =>
            reply(res, 500, { error: 'AI Hub could not finish the request.' }),
          )
        },
      )
      server.maxConnections = 48
      server.setTimeout(75_000, (socket) => socket.destroy())
      await new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(0, selected.address, () => {
          server.removeListener('error', reject)
          resolve()
        })
      })
      if (attempt !== generation) {
        server.close()
        server.closeAllConnections()
        return view()
      }
      current.server = server
      current.authority = hostname + ':' + server.address().port
      current.origin = 'https://' + current.authority
      host = current
      server.on('error', () => {
        if (host === current) close()
      })
      return view()
    } catch (error) {
      if (server?.listening) server.close()
      throw error
    } finally {
      starting = false
    }
  }

  async function handle(op, d = {}) {
    if (op === 'status') return view()
    if (op === 'start') return start(d)
    if (op === 'stop') {
      close()
      return view()
    }
    const current = host
    if (!current) throw new Error('Start device sharing first.')
    prune(current)
    if (op === 'pair') {
      const token = newToken()
      const invite = { key: digest(token), expires: Date.now() + PAIR_MS, sequence: ++current.pairSequence }
      current.invite = invite
      const url = current.origin + '/#pair=' + token
      const qr = await QRCode.toDataURL(url, { width: 240, margin: 3 })
      if (host !== current || current.invite !== invite)
        throw new Error('The pairing link is no longer active.')
      return { url, qr, expires: invite.expires }
    }
    if (op === 'cancel-pair') {
      current.pairSequence++
      current.invite = undefined
      return view()
    }
    const entry = [...current.sessions].find(([, session]) => session.id === d.id)
    if (!entry) throw new Error('This device is no longer connected.')
    const [key, session] = entry
    if (op === 'revoke') current.sessions.delete(key)
    else if (op === 'grant') {
      if (d.enabled === true) {
        if (!thread(d.chat)) throw new Error('Choose a saved chat to share.')
        if (!session.grants.has(d.chat)) session.grants.set(d.chat, Symbol())
      } else session.grants.delete(d.chat)
    } else throw new Error('Unknown device operation.')
    return view()
  }

  return { handle, close }
}
