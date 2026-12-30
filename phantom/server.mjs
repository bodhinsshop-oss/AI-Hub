import { createServer } from 'node:http'
import { randomUUID, timingSafeEqual } from 'node:crypto'
import { analyze } from './core.mjs'
import { createAdapter } from './adapters.mjs'

const BODY_LIMIT = 192 * 1024
const SESSION_LIMIT = 16
const SESSION_TTL = 60 * 60 * 1_000
const FORMATS = new Set(['stdin', 'codex', 'claude'])
const ID_PATTERN = /^[a-f0-9-]{36}$/
const CLIENT_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/
const TOKEN_PATTERN = /^[a-zA-Z0-9._~-]{24,256}$/

function error(status, message) {
  return Object.assign(new Error(message), { status })
}

function clientsFrom(value) {
  let clients
  try {
    clients = typeof value === 'string' ? JSON.parse(value) : value
  } catch {
    throw new Error('PHANTOM_API_TOKENS must be a JSON object')
  }
  if (!clients || typeof clients !== 'object' || Array.isArray(clients)) {
    throw new Error('Set PHANTOM_API_TOKENS to a JSON object mapping client names to bearer tokens')
  }
  const entries = Object.entries(clients)
  if (
    !entries.length ||
    entries.length > 16 ||
    entries.some(
      ([name, token]) =>
        !CLIENT_PATTERN.test(name) || typeof token !== 'string' || !TOKEN_PATTERN.test(token),
    )
  ) {
    throw new Error('Configure 1 to 16 named clients with tokens of 24 to 256 letters, digits, or . _ ~ -')
  }
  if (new Set(entries.map(([, token]) => token)).size !== entries.length) {
    throw new Error('Every Phantom API client needs its own token')
  }
  return entries.map(([name, token]) => [name, Buffer.from(token)])
}

function identify(header, clients) {
  if (typeof header !== 'string' || !header.startsWith('Bearer ') || header.length > 263) return null
  const supplied = Buffer.from(header.slice(7))
  let identity = null
  for (const [name, token] of clients) {
    if (supplied.length === token.length && timingSafeEqual(supplied, token)) identity = name
  }
  return identity
}

function json(response, status, body) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  response.end(JSON.stringify(body))
}

async function readJson(request) {
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw error(415, 'Send application/json')
  }
  const length = Number(request.headers['content-length'])
  if (length > BODY_LIMIT) throw error(413, 'Request body is too large')
  let bytes = 0
  const chunks = []
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length
    if (bytes > BODY_LIMIT) throw error(413, 'Request body is too large')
    chunks.push(chunk)
  }

  let body
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw error(400, 'Invalid JSON')
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw error(400, 'Expected a JSON object')
  return body
}

function validateRows(rows, predicate, name) {
  if (rows === undefined) return
  if (!Array.isArray(rows) || rows.length > 32 || !rows.every((row) => row && predicate(row))) {
    throw error(400, `Invalid ${name} array`)
  }
}

export function analyzeRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw error(400, 'Expected a JSON object')
  if (
    typeof body.text !== 'string' ||
    (body.prompt !== undefined && typeof body.prompt !== 'string') ||
    (body.partial !== undefined && typeof body.partial !== 'boolean') ||
    (body.threshold !== undefined &&
      (!Number.isFinite(body.threshold) || body.threshold < 50 || body.threshold > 95))
  ) {
    throw error(400, 'Expected text and valid analysis options')
  }
  validateRows(
    body.history,
    (row) =>
      typeof row.text === 'string' &&
      (row.prompt === undefined || typeof row.prompt === 'string') &&
      (row.score === undefined || row.score === null || Number.isFinite(row.score)),
    'history',
  )
  validateRows(
    body.evidence,
    (row) =>
      typeof row.text === 'string' &&
      (row.url === undefined || typeof row.url === 'string') &&
      (row.title === undefined || typeof row.title === 'string'),
    'evidence',
  )
  validateRows(
    body.tools,
    (row) =>
      typeof row.name === 'string' &&
      typeof row.ok === 'boolean' &&
      (row.command === undefined || typeof row.command === 'string') &&
      (row.output === undefined || typeof row.output === 'string') &&
      (row.exitCode === undefined || Number.isInteger(row.exitCode)),
    'tools',
  )
  const { text, prompt, history, evidence, tools, partial, threshold } = body
  return analyze({ text, prompt, history, evidence, tools, partial, threshold })
}

export async function startServer({ port = 4317, tokens = process.env.PHANTOM_API_TOKENS } = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error('Invalid port')
  const clients = clientsFrom(tokens)
  const sessions = new Map()

  function expireSessions(now) {
    for (const [id, session] of sessions) {
      if (now - session.updated >= SESSION_TTL) sessions.delete(id)
    }
  }

  function sessionFor(id, owner) {
    const session = sessions.get(id)
    if (!session || session.owner !== owner) throw error(404, 'Session not found')
    return session
  }

  const server = createServer(
    {
      requestTimeout: 10_000,
      headersTimeout: 5_000,
      keepAliveTimeout: 1_000,
      maxHeaderSize: 8_192,
      connectionsCheckingInterval: 1_000,
    },
    async (request, response) => {
      try {
        const actualPort = server.address()?.port
        const localHosts = [`127.0.0.1:${actualPort}`, `localhost:${actualPort}`]
        if (actualPort === 80) localHosts.push('127.0.0.1', 'localhost')
        if (!localHosts.includes(request.headers.host) || request.headers.origin !== undefined) {
          throw error(403, 'Loopback clients only. Browser origins are disabled.')
        }
        const owner = identify(request.headers.authorization, clients)
        if (owner === null) {
          response.setHeader('WWW-Authenticate', 'Bearer')
          throw error(401, 'Valid bearer credentials required')
        }
        expireSessions(Date.now())

        if (request.method === 'POST' && request.url === '/v1/analyze') {
          json(response, 200, analyzeRequest(await readJson(request)))
          return
        }

        if (request.method === 'POST' && request.url === '/v1/events') {
          const body = await readJson(request)
          const eventMatches =
            body.format === 'stdin'
              ? typeof body.event === 'string'
              : body.event &&
                typeof body.event === 'object' &&
                !Array.isArray(body.event) &&
                typeof body.event.type === 'string'
          const ending = body.end === true && body.sessionId !== undefined && body.event === undefined
          if (!FORMATS.has(body.format) || (!ending && (body.end !== undefined || !eventMatches))) {
            throw error(400, 'Expected format and an event matching that format')
          }
          if (
            body.sessionId !== undefined &&
            (typeof body.sessionId !== 'string' || !ID_PATTERN.test(body.sessionId))
          ) {
            throw error(400, 'Invalid sessionId')
          }
          const sessionId = body.sessionId ?? randomUUID()
          let session
          if (body.sessionId !== undefined) {
            session = sessionFor(sessionId, owner)
            if (session.format !== body.format) throw error(409, 'Session format cannot change')
          } else {
            if (sessions.size >= SESSION_LIMIT) throw error(429, 'Session limit reached')
            session = {
              owner,
              format: body.format,
              adapter: createAdapter(body.format, analyze),
              report: null,
            }
            sessions.set(sessionId, session)
          }
          session.updated = Date.now()
          const report = ending ? session.adapter.end() : session.adapter.push(body.event)
          if (report) session.report = report
          json(response, 200, { sessionId, report })
          return
        }

        const match = /^\/v1\/sessions\/([a-f0-9-]{36})$/.exec(request.url)
        if (match && (request.method === 'GET' || request.method === 'DELETE')) {
          const sessionId = match[1]
          const session = sessionFor(sessionId, owner)
          if (request.method === 'DELETE') {
            sessions.delete(sessionId)
            response.writeHead(204, { 'Cache-Control': 'no-store' }).end()
          } else {
            json(response, 200, { sessionId, format: session.format, report: session.report })
          }
          return
        }

        throw error(404, 'Endpoint not found')
      } catch (failure) {
        if (!request.complete) {
          response.setHeader('Connection', 'close')
          request.resume()
        }
        json(response, failure.status || 500, { error: failure.status ? failure.message : 'Analysis failed' })
      }
    },
  )
  server.maxConnections = 32
  server.setTimeout(10_000, (socket) => socket.destroy())
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject)
      resolve()
    })
  })
  return server
}
