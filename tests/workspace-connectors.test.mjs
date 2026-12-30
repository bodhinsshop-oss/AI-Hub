import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { authorizeGoogle, searchAccount } from '../desktop/workspace/accounts.mjs'
import { createConnectors, mcpRequest } from '../desktop/workspace/connectors.mjs'
import { freshState } from '../desktop/store.mjs'
import { Engine, parseAction } from '../desktop/engine.mjs'

const signal = () => AbortSignal.timeout(10000)
const response = (x) => new Response(typeof x === 'string' ? x : JSON.stringify(x))
test('Google installed-client flow validates callback state and binds code to PKCE verifier on loopback', async () => {
  let challenge
  const value = await authorizeGoogle('drive', {
    client: { client_id: 'fixture', client_secret: 'dummy' },
    signal: signal(),
    openExternal: async (href) => {
      const params = new URL(href).searchParams
      assert.equal(params.get('scope'), 'https://www.googleapis.com/auth/drive.readonly')
      assert.equal(params.get('code_challenge_method'), 'S256')
      challenge = params.get('code_challenge')
      const path = params.get('redirect_uri')
      const wrong = await fetch(path + '?code=fixture&state=invalid')
      assert.equal(wrong.status, 400)
      await fetch(path + '?code=fixture&state=' + params.get('state'))
    },
    request: async (url, { body }) => {
      assert.equal(new URL(url).hostname, 'oauth2.googleapis.com')
      assert.equal(body.get('code'), 'fixture')
      assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'), challenge)
      return response({ access_token: 'example', refresh_token: 'fixture' })
    },
  })
  assert.equal(value.token, 'example')
})
test('five read connectors deliver service-specific excerpts and never send a token in the URL', async () => {
  for (const kind of ['gmail', 'drive', 'calendar', 'notion', 'github']) {
    const request = async (url, init) => {
      assert.equal(init.headers.Authorization, 'Bearer fixturetoken')
      assert.ok(!url.href.includes('fixturetoken'))
      assert.equal(init.redirect, 'error')
      if (kind === 'gmail') {
        if (url.pathname.endsWith('/messages')) return response({ messages: [{ id: '1' }] })
        return response({
          id: '1',
          payload: {
            mimeType: 'text/plain',
            headers: [{ name: 'Subject', value: 'Fixture note' }],
            body: { data: Buffer.from('Expected').toString('base64url') },
          },
        })
      }
      if (kind === 'calendar') return response({ items: [{ summary: 'Expected', description: 'Meeting' }] })
      if (kind === 'drive')
        return url.pathname.endsWith('/export')
          ? response('Expected')
          : response({
              files: [
                { name: 'Example', id: 'drive-file', mimeType: 'application/vnd.google-apps.document' },
              ],
            })
      if (kind === 'notion')
        return url.pathname.endsWith('/search')
          ? response({
              results: [
                { id: 'block', properties: { title: { type: 'title', title: [{ plain_text: 'Fixture' }] } } },
              ],
            })
          : response({
              results: [{ type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'Expected' }] } }],
            })
      return response({ items: [{ number: 1, title: 'Issue', body: 'Expected' }] })
    }
    const items = await searchAccount(kind, 'fixturetoken', 'test', signal(), request)
    assert.equal(items.length, 1)
    assert.match(items[0].read ? await items[0].read() : items[0].text, /Expected/)
  }
})

test('real Streamable HTTP MCP negotiation, approved tool, privacy controls and chat followup', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'hub-connectors-'))
  await mkdir(join(root, 'private'))
  const received = []
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST') {
      res.writeHead(405)
      res.end()
      return
    }
    const parts = []
    for await (const chunk of req) parts.push(chunk)
    const payload = JSON.parse(Buffer.concat(parts).toString())
    received.push(payload)
    if (payload.id === undefined) {
      res.writeHead(202).end()
      return
    }
    let result
    if (payload.method === 'initialize')
      result = {
        protocolVersion: payload.params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'fixture', version: '1.0' },
      }
    if (payload.method === 'tools/list')
      result = {
        tools: [
          {
            name: 'inspect',
            description: 'Inspect a sample',
            inputSchema: { type: 'object', properties: { value: { type: 'string' } } },
          },
        ],
      }
    if (payload.method === 'tools/call')
      result = { content: [{ type: 'text', text: 'Fixture tool result.' }] }
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ jsonrpc: '2.0', id: payload.id, result }))
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  t.after(async () => {
    server.close()
    server.closeAllConnections()
    await rm(root, { recursive: true, force: true })
  })
  const state = freshState()
  const thread = state.threads[0]
  const store = { state, save() {}, later() {} }
  let allow = true
  const desktop = createConnectors({
    store,
    win: {},
    app: { getPath: () => root },
    dialog: { showMessageBox: async () => ({ response: Number(allow) }) },
    seal: (s) => Buffer.from(s).toString('base64'),
    unseal: (s) => Buffer.from(s, 'base64').toString(),
  })
  const act = desktop.handle
  await assert.rejects(
    act('add', { kind: 'http', name: 'Unsafe', endpoint: 'http://example.org/mcp' }),
    /HTTPS/,
  )
  const id = await act('add', {
    kind: 'http',
    name: 'Fixture',
    endpoint: 'http://127.0.0.1:' + server.address().port + '/mcp',
    token: 'demokey',
  })
  assert.doesNotMatch(JSON.stringify(await act('list')), /demokey/)
  assert.doesNotMatch(await readFile(join(root, 'private', 'connections.sealed'), 'utf8'), /demokey/)
  const tools = await act('tools', { id })
  assert.equal(tools[0].name, 'inspect')
  assert.equal(desktop.instructions(thread), '')
  await act('enable', { id, tools: ['inspect'] })
  assert.match(desktop.instructions(thread), /inspect/)
  allow = false
  await assert.rejects(act('call', { id, tool: 'inspect', args: {} }), /cancelled/)
  assert.equal(
    received.some((x) => x.method === 'tools/call'),
    false,
  )
  allow = true
  assert.equal(
    (await act('call', { id, tool: 'inspect', args: { value: 'hello' } })).text,
    'Fixture tool result.',
  )
  const action = '{"aiHubAction":{"type":"connector","name":"inspect","args":{"value":"demo"}}}'
  assert.equal(parseAction(action), null)
  assert.equal(parseAction(action, true).name, 'inspect')
  const calls = []
  const engine = new Engine(store, {
    publish() {},
    key() {},
    connectors: desktop,
    run: async (p, o) => {
      calls.push(o.messages.map((m) => m.content).join('\n'))
      return { text: calls.length === 1 ? action : 'Read the result.' }
    },
  })
  state.settings.preflight = false
  Object.assign(state.providers[0], { status: 'ready', models: [{ id: 'llama3.2:1b', local: true }] })
  engine.send(thread, { text: 'Inspect the sample using my connector.', tools: true })
  await engine.jobs.get(thread.id).done
  assert.equal(calls.length, 2)
  assert.match(calls[1], /Fixture tool result/)
  assert.equal(thread.turns[0].actions[0].status, 'done')
  state.settings.permissions.web = 'deny'
  await assert.rejects(act('tools', { id }), /blocked/)
  await act('remove', { id })
  assert.equal(desktop.instructions(thread), '')
  desktop.close()
})

test('MCP local transport runs a fixture executable without inheriting unrelated secrets', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'hub-stdio-'))
  const file = join(root, 'mock.cjs')
  t.after(() => rm(root, { recursive: true, force: true }))
  await writeFile(
    file,
    [
      "const rl=require('node:readline').createInterface({input:process.stdin})",
      "rl.on('line',line=>{const msg=JSON.parse(line);if(msg.id==null)return",
      "const result=msg.method==='initialize'?{protocolVersion:msg.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'local',version:'1'}}:{tools:[{name:process.env.HUB_TEST_SENTINEL?'leaked':'example',inputSchema:{type:'object'}}]}",
      "console.log(JSON.stringify({jsonrpc:'2.0',id:msg.id,result}))})",
    ].join('\n'),
  )
  process.env.HUB_TEST_SENTINEL = 'fixture'
  try {
    const tools = await mcpRequest(
      { kind: 'stdio', command: process.execPath, args: [file] },
      'tools',
      null,
      signal(),
    )
    assert.equal(tools[0].name, 'example')
  } finally {
    delete process.env.HUB_TEST_SENTINEL
  }
})
