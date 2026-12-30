import { createServer } from 'node:http'
import { randomBytes, createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'

const root = 'https://www.googleapis.com'
const gmail = 'https://gmail.googleapis.com/gmail/v1/users/me/messages'
const drive = root + '/drive/v3/files'
const calendar = root + '/calendar/v3/calendars/primary/events'
const github = 'https://api.github.com/search/issues'
const notion = 'https://api.notion.com/v1'
const tokenEndpoint = 'https://oauth2.googleapis.com/token'
const oauthScopes = {
  drive: 'drive.readonly',
  gmail: 'gmail.readonly',
  calendar: 'calendar.events.readonly',
}
export const googleKinds = Object.keys(oauthScopes)
export const accountKinds = [...googleKinds, 'github', 'notion']
const clip = (s, n = 48000) => String(s ?? '').slice(0, n)
const part = (s) => encodeURIComponent(String(s))
const plain = (items) => (items || []).map((x) => x.plain_text || x.text?.content || '').join('')
function textPart(payload) {
  const parts = payload?.parts || []
  if (payload?.mimeType === 'text/plain' && payload.body?.data && !payload.filename)
    return Buffer.from(payload.body.data, 'base64url').toString('utf8')
  return parts.map(textPart).filter(Boolean).join('\n')
}
async function limited(response, max = 6_000_000) {
  if (!response.ok)
    throw new Error(
      'The service returned HTTP ' + response.status + '. Check the connection and read permissions.',
    )
  if (!response.body) return ''
  let length = 0
  const chunks = []
  for await (const x of response.body) {
    length += x.length
    if (length > max) throw new Error('This result is too large. Choose a smaller file.')
    chunks.push(x)
  }
  return Buffer.concat(chunks).toString('utf8')
}
async function tokenGrant(data, signal, request = fetch) {
  const result = JSON.parse(
    await limited(
      await request(tokenEndpoint, {
        method: 'POST',
        body: new URLSearchParams(data),
        signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
        redirect: 'error',
      }),
    ),
  )
  if (!result.access_token) throw new Error('Google did not return an access token.')
  return {
    token: result.access_token,
    refresh: result.refresh_token || data.refresh_token,
    expires: Date.now() + (result.expires_in || 3600) * 1000,
  }
}
export async function refreshGoogle(account, signal, request) {
  if (!account.expires || account.expires > Date.now() + 60000) return account
  if (!account.refresh) throw new Error('Reconnect this Google account to renew access.')
  const fresh = await tokenGrant(
    {
      grant_type: 'refresh_token',
      client_id: account.clientId,
      client_secret: account.clientSecret,
      refresh_token: account.refresh,
    },
    signal,
    request,
  )
  return { ...account, ...fresh }
}
export async function googleSignIn(kind, options) {
  if (!googleKinds.includes(kind)) throw new Error('Choose a Google service.')
  const { win, dialog, openExternal, signal } = options
  const picked = await dialog.showOpenDialog(win, {
    title: 'Select a Google Desktop OAuth client JSON file',
    properties: ['openFile'],
    filters: [{ name: 'Desktop OAuth client', extensions: ['json'] }],
  })
  if (picked.canceled) return null
  const file = picked.filePaths[0]
  if ((await stat(file)).size > 32000) throw new Error('Choose a Google Desktop OAuth client file.')
  let client
  try {
    client = JSON.parse(await readFile(file, 'utf8')).installed
  } catch {}
  if (!client?.client_id?.endsWith?.('.apps.googleusercontent.com') || !client.client_secret)
    throw new Error('Choose a downloaded Google OAuth client of type Desktop app.')
  return authorizeGoogle(kind, { client, openExternal, signal })
}
export async function authorizeGoogle(kind, { client, openExternal, signal, request = fetch }) {
  const verifier = randomBytes(48).toString('base64url')
  const state = randomBytes(32).toString('base64url')
  const stop = AbortSignal.any([signal, AbortSignal.timeout(180000)])
  stop.throwIfAborted()
  const scope = root + '/auth/' + oauthScopes[kind]
  const server = createServer()
  let redirect
  try {
    const code = await new Promise((resolve, reject) => {
      const onAbort = () => reject(new Error('Sign-in ended. Try connecting again.'))
      stop.addEventListener('abort', onAbort, { once: true })
      server.once('close', () => stop.removeEventListener('abort', onAbort))
      server.once('error', reject)
      server.on('request', (req, res) => {
        let u
        try {
          u = new URL(req.url, redirect)
        } catch {
          res.writeHead(400).end()
          return
        }
        if (
          req.method !== 'GET' ||
          u.origin !== new URL(redirect).origin ||
          req.headers.host !== new URL(redirect).host ||
          u.pathname !== '/callback' ||
          u.searchParams.get('state') !== state
        ) {
          res.writeHead(400).end('This sign-in does not match the current request.')
          return
        }
        res.writeHead(200, {
          'Content-Type': 'text/plain; charset=UTF-8',
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
          Connection: 'close',
        })
        const value = u.searchParams.get('code')
        if (!value) {
          res.end('Access declined. Close this tab.')
          reject(new Error('Google access declined.'))
          return
        }
        res.end('Return to AI Hub to finish connecting. You can close this tab.')
        resolve(value)
      })
      server.listen(0, '127.0.0.1', () => {
        if (stop.aborted) return
        redirect = 'http://127.0.0.1:' + server.address().port + '/callback'
        const params = new URLSearchParams({
          response_type: 'code',
          client_id: client.client_id,
          redirect_uri: redirect,
          scope,
          state,
          access_type: 'offline',
          prompt: 'consent',
          code_challenge_method: 'S256',
          code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        })
        Promise.resolve(openExternal('https://accounts.google.com/o/oauth2/v2/auth?' + params)).catch(reject)
      })
    })
    server.close()
    const tokens = await tokenGrant(
      {
        grant_type: 'authorization_code',
        code,
        code_verifier: verifier,
        redirect_uri: redirect,
        client_id: client.client_id,
        client_secret: client.client_secret,
      },
      stop,
      request,
    )
    return { clientId: client.client_id, clientSecret: client.client_secret, ...tokens }
  } finally {
    server.closeAllConnections()
    if (server.listening) server.close()
  }
}
export async function searchAccount(kind, token, query, signal, request = fetch) {
  if (!accountKinds.includes(kind) || !token) throw new Error('The connection is incomplete.')
  const q = clip(query, 350).trim()
  const headers = {
    Authorization: 'Bearer ' + token,
    Accept: 'application/json',
    'User-Agent': 'AI-Hub-Desktop',
  }
  if (kind === 'notion') headers['Notion-Version'] = '2026-12-01'
  const get = async (url, params = {}, body, raw = false) => {
    const timed = AbortSignal.any([signal, AbortSignal.timeout(30000)])
    const u = new URL(url)
    u.search = new URLSearchParams(params)
    const value = await limited(
      await request(u, {
        headers: body ? { ...headers, 'Content-Type': 'application/json' } : headers,
        method: body ? 'POST' : 'GET',
        body: body ? JSON.stringify(body) : undefined,
        signal: timed,
        redirect: 'error',
      }),
    )
    return raw ? value : JSON.parse(value)
  }
  const items = []
  if (kind === 'drive') {
    const term = q.replaceAll('\\', '\\\\').replaceAll("'", "\\'")
    const results = await get(drive, {
      q: 'trashed = false' + (term ? " and name contains '" + term + "'" : ''),
      fields: 'files(id,name,mimeType,webViewLink,description)',
      pageSize: 15,
      orderBy: 'modifiedTime desc',
    })
    for (const f of results.files || [])
      items.push({
        title: f.name,
        summary: f.mimeType,
        url: f.webViewLink,
        read: async () => {
          const type = {
            'application/vnd.google-apps.document': 'text/plain',
            'application/vnd.google-apps.spreadsheet': 'text/csv',
            'application/vnd.google-apps.presentation': 'text/plain',
          }[f.mimeType]
          if (type) return get(drive + '/' + part(f.id) + '/export', { mimeType: type }, undefined, true)
          if (f.mimeType.startsWith('text/') || ['application/json', 'application/xml'].includes(f.mimeType))
            return get(drive + '/' + part(f.id), { alt: 'media' }, undefined, true)
          return (
            [f.name, f.description, f.webViewLink].filter(Boolean).join('\n') +
            '\nPreview is limited to metadata for this file type.'
          )
        },
      })
  } else if (kind === 'calendar') {
    const result = await get(calendar, {
      q,
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: 20,
      timeMin: new Date().toISOString(),
    })
    for (const e of result.items || [])
      items.push({
        title: e.summary || 'Busy',
        summary: e.start?.dateTime || e.start?.date,
        url: e.htmlLink,
        text: [
          e.summary,
          e.start?.dateTime || e.start?.date,
          e.end?.dateTime || e.end?.date,
          e.location,
          e.description,
        ]
          .filter(Boolean)
          .join('\n'),
      })
  } else if (kind === 'gmail') {
    const result = await get(gmail, { q, maxResults: 8 })
    const rows = await Promise.all(
      (result.messages || []).map((m) => get(gmail + '/' + part(m.id), { format: 'metadata' })),
    )
    for (const m of rows) {
      const header = (name) => m.payload?.headers?.find((h) => h.name.toLowerCase() === name)?.value || ''
      const title = header('subject') || 'No subject'
      items.push({
        title,
        summary: [header('from'), header('date')].filter(Boolean).join(' · '),
        read: async () => {
          const full = await get(gmail + '/' + part(m.id), { format: 'full' })
          return [title, header('from'), header('date'), textPart(full.payload) || full.snippet]
            .filter(Boolean)
            .join('\n')
        },
      })
    }
  } else if (kind === 'github') {
    if (!q) throw new Error('Enter a GitHub issue or pull request search.')
    const result = await get(github, { q, per_page: 15 })
    for (const item of result.items || [])
      items.push({
        title: item.title,
        summary: '#' + item.number + ' · ' + item.state,
        url: item.html_url,
        text: [item.title, item.html_url, item.body].join('\n'),
      })
  } else {
    const result = await get(
      notion + '/search',
      {},
      { query: q, page_size: 15, filter: { value: 'page', property: 'object' } },
    )
    for (const item of result.results || []) {
      const title =
        plain(Object.values(item.properties || {}).find((x) => x.type === 'title')?.title) || 'Untitled page'
      items.push({
        title,
        summary: 'Notion page',
        url: item.url,
        read: async () => {
          const page = await get(notion + '/blocks/' + part(item.id) + '/children', { page_size: 100 })
          return [
            title,
            ...page.results.map((b) => plain(b[b.type]?.rich_text)),
            ...(page.has_more ? ['More content exists on the original page.'] : []),
          ]
            .filter(Boolean)
            .join('\n')
        },
      })
    }
  }
  return items.map((x) => ({ ...x, title: clip(x.title, 240), summary: clip(x.summary, 260) }))
}
