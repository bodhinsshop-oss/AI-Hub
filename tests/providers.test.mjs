import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { defaultBaseUrls, discover, isLocalModel, runProvider } from '../desktop/providers.mjs'

const messages = [
  { role: 'system', content: 'Answer briefly.' },
  { role: 'user', content: 'Say hello.' },
]

async function withServer(callback, handler) {
  const server = createServer(handler)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    await callback('http://127.0.0.1:' + server.address().port)
  } finally {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  }
}

const responseText = (type) =>
  [
    ...({
      openai: [
        { type: 'response.output_text.delta', delta: 'héllo' },
        { type: 'response.completed', response: { usage: { input_tokens: 8, output_tokens: 3 } } },
      ],
      anthropic: [
        { type: 'message_start', message: { usage: { input_tokens: 8 } } },
        { type: 'content_block_delta', delta: { type: 'text_delta', text: 'héllo' } },
        { type: 'message_delta', usage: { output_tokens: 3 } },
      ],
      gemini: [
        {
          candidates: [{ content: { parts: [{ text: 'hidden', thought: true }, { text: 'héllo' }] } }],
          usageMetadata: { promptTokenCount: 8, totalTokenCount: 11 },
        },
      ],
      ollama: [{ message: { content: 'héllo' } }, { done: true, prompt_eval_count: 8, eval_count: 3 }],
    }[type] || [
      { choices: [{ delta: { reasoning_content: 'private', content: 'héllo' } }] },
      { usage: { prompt_tokens: 8, completion_tokens: 3 } },
    ]),
  ]
    .map((e) => (type === 'ollama' ? JSON.stringify(e) + '\n' : 'data: ' + JSON.stringify(e) + '\r\n\r\n'))
    .join('')

const paths = {
  openai: '/responses',
  anthropic: '/messages',
  gemini: '/models/demo:streamGenerateContent?alt=sse',
  ollama: '/api/chat',
  lmstudio: '/v1/chat/completions',
  custom: '/chat/completions',
  grok: '/chat/completions',
  deepseek: '/chat/completions',
}

for (const [type, path] of Object.entries(paths)) {
  test(type + ' streams text and reports usage', async () => {
    let received
    const chunks = []
    await withServer(
      async (baseUrl) => {
        const result = await runProvider(
          { type, baseUrl },
          {
            key: 'fixture-key',
            model: 'demo',
            messages,
            maxTokens: 32,
            onDelta: (chunk) => chunks.push(chunk),
          },
        )
        assert.deepEqual(result, { text: 'héllo', inputTokens: 8, outputTokens: 3 })
      },
      async (req, res) => {
        let body = ''
        for await (const chunk of req) body += chunk
        received = [req.url, req.headers, JSON.parse(body)]
        const stream = Buffer.from(responseText(type))
        const split = stream.indexOf(0xc3) + 1
        res.write(stream.subarray(0, split))
        setImmediate(() => res.end(stream.subarray(split)))
      },
    )
    assert.deepEqual(chunks, ['héllo'])
    const [url, headers, body] = received
    assert.equal(url, path)
    assert.equal(
      headers[type === 'gemini' ? 'x-goog-api-key' : type === 'anthropic' ? 'x-api-key' : 'authorization'],
      ['gemini', 'anthropic'].includes(type) ? 'fixture-key' : 'Bearer fixture-key',
    )
    if (type === 'gemini') assert.equal(body.systemInstruction.parts[0].text, 'Answer briefly.')
    if (type === 'openai') assert.equal(body.store, false)
  })
}

test('Ollama discovery distinguishes loaded local and cloud tags', async () => {
  await withServer(
    async (baseUrl) => {
      const provider = { type: 'ollama', baseUrl }
      const models = await discover(provider)
      assert.equal(models.length, 2)
      assert.equal(isLocalModel(provider, models[0]), true)
      assert.equal(models[0].loaded, true)
      assert.equal(isLocalModel(provider, models[1]), false)
      assert.equal(isLocalModel({ ...provider, baseUrl: 'https://remote.test' }, models[0]), false)
      assert.equal(isLocalModel({ type: 'custom', baseUrl }, models[0]), false)
      await assert.rejects(
        runProvider(provider, { model: 'demo-cloud', messages, localOnly: true }),
        /verify/,
      )
      await assert.rejects(
        runProvider(provider, { model: 'demo', messages, localOnly: true }),
        /Ollama could not confirm/,
      )
    },
    (req, res) => {
      if (req.url === '/api/show') return res.end(JSON.stringify({ remote_model: 'fixture' }))
      const local = { name: 'demo', size: 20, digest: 'local' }
      const remote = { name: 'demo-cloud', size: 20, digest: 'manifest' }
      res.end(JSON.stringify({ models: req.url === '/api/ps' ? [local] : [local, remote] }))
    },
  )
})

test('LM Studio model discovery uses local runtime catalog and excludes embeddings', async () => {
  await withServer(
    async (baseUrl) => {
      const provider = { type: 'lmstudio', baseUrl }
      const models = await discover(provider)
      assert.deepEqual(models, [
        { id: 'large', name: 'Large model', loaded: true, local: true, context: 8192 },
      ])
    },
    (req, res) => {
      assert.equal(req.url, '/api/v1/models')
      res.end(
        JSON.stringify({
          models: [
            { type: 'embedding', key: 'embeddings' },
            {
              type: 'llm',
              key: 'large',
              display_name: 'Large model',
              loaded_instances: ['instance'],
              max_context_length: 8192,
            },
          ],
        }),
      )
    },
  )
})

test('cloud discovery paginates Gemini and excludes unsupported model types', async () => {
  const calls = []
  await withServer(
    async (baseUrl) => {
      const models = await discover({ type: 'gemini', baseUrl }, { key: 'fixture-key' })
      assert.deepEqual(
        models.map((model) => model.id),
        ['fast', 'strong'],
      )
    },
    (req, res) => {
      calls.push(req.url)
      res.end(
        JSON.stringify(
          req.url.includes('?')
            ? { models: [{ name: 'models/strong', supportedGenerationMethods: ['generateContent'] }] }
            : {
                models: [
                  { name: 'models/fast', supportedGenerationMethods: ['generateContent'] },
                  { name: 'models/embedding' },
                ],
                nextPageToken: 'next&page',
              },
        ),
      )
    },
  )
  assert.deepEqual(calls, ['/models', '/models?pageToken=next%26page'])
})

test('redirects never forward credentials or prompts', async () => {
  let landingCalls = 0
  await withServer(
    async (redirectUrl) => {
      await withServer(
        async (baseUrl) => {
          await assert.rejects(
            runProvider({ type: 'custom', baseUrl }, { key: 'fixture-key', model: 'demo', messages }),
            /redirected/,
          )
        },
        (_req, res) => {
          res.writeHead(307, { Location: redirectUrl })
          res.end()
        },
      )
    },
    (_req, res) => {
      landingCalls += 1
      res.end()
    },
  )
  assert.equal(landingCalls, 0)
})

test('cancellation aborts an ongoing stream', async () => {
  const controller = new AbortController()
  await withServer(
    async (baseUrl) => {
      await assert.rejects(
        runProvider(
          { type: 'custom', baseUrl },
          {
            model: 'demo',
            messages,
            signal: controller.signal,
            onDelta: () => controller.abort(),
          },
        ),
        { name: 'AbortError' },
      )
    },
    (_req, res) => res.write('data: {"choices":[{"delta":{"content":"hello"}}]}\n\n'),
  )
})

test('offline endpoints and unsafe remote URLs produce actionable errors', async () => {
  let offline
  await withServer(
    async (baseUrl) => {
      offline = baseUrl
    },
    (_req, res) => res.end('{}'),
  )
  await assert.rejects(discover({ type: 'custom', baseUrl: offline }), /Could not connect/)
  await assert.rejects(discover({ type: 'custom', baseUrl: 'http://remote.test' }), /Use HTTPS/)
  await assert.rejects(discover({ type: 'openai' }), /Add an API key/)
  const oldHost = process.env.OLLAMA_HOST
  try {
    process.env.OLLAMA_HOST = '0.0.0.0:21434'
    assert.equal(defaultBaseUrls().ollama, 'http://127.0.0.1:21434')
  } finally {
    if (oldHost === undefined) delete process.env.OLLAMA_HOST
    else process.env.OLLAMA_HOST = oldHost
  }
})

test('Use only effort settings the local runtime reports it supports', async () => {
  let levels, recorded
  await withServer(
    async (baseUrl) => {
      for (const [values, effort, expected] of [
        [[false, true], 'low', false],
        [['low', 'medium', 'high'], 'low', 'low'],
        [['low', 'medium', 'high'], undefined, undefined],
        [['short', 'long'], 'low', undefined],
        [[true], 'low', undefined],
        [undefined, 'low', undefined],
      ]) {
        levels = values
        const result = await runProvider(
          { type: 'ollama', baseUrl },
          { model: 'test', messages, localOnly: true, autoEffort: effort },
        )
        assert.equal(recorded.think, expected)
        assert.equal(result.thinking, expected)
        assert.equal(result.text, 'ok')
      }
    },
    async (req, res) => {
      const model = { name: 'test', size: 450, digest: 'fixture' }
      if (req.url === '/api/show')
        return res.end(
          JSON.stringify({
            model_info: {},
            capabilities: ['completion'],
            thinking: levels ? { values: levels } : undefined,
          }),
        )
      if (req.url === '/api/chat') {
        const chunks = []
        for await (const chunk of req) chunks.push(chunk)
        recorded = JSON.parse(Buffer.concat(chunks).toString())
        return res.end(JSON.stringify({ message: { content: 'ok' }, done: true }) + '\n')
      }
      res.end(JSON.stringify({ models: [model] }))
    },
  )
})

for (const type of ['ollama', 'lmstudio']) {
  test(
    type + ' checks residency after a cold switch and keeps successful text on a metadata failure',
    async () => {
      for (const mode of ['evicted', 'coexist', 'unavailable', 'already-hot']) {
        let lists = 0
        let calls = 0
        const observed = []
        await withServer(
          async (baseUrl) => {
            const reply = await runProvider(
              { type, baseUrl },
              {
                model: 'chosen',
                localOnly: true,
                messages,
                onLocalInventory: (loaded) => observed.push([...loaded].sort()),
              },
            )
            assert.equal(reply.text, 'héllo')
            assert.equal(calls, 1)
            assert.equal(lists, mode === 'already-hot' ? 1 : 2)
            const both = ['chosen', 'former']
            assert.deepEqual(observed[0], mode === 'already-hot' ? both : ['former'])
            if (mode === 'unavailable' || mode === 'already-hot') assert.equal(observed.length, 1)
            else assert.deepEqual(observed[1], mode === 'coexist' ? both : ['chosen'])
          },
          (req, res) => {
            const models = ['former', 'chosen'].map((name) => ({
              name,
              key: name,
              type: 'llm',
              size: 200,
              digest: 'local',
            }))
            if (req.url === paths[type]) {
              calls++
              return res.end(responseText(type))
            }
            if (req.url === '/api/tags') return res.end(JSON.stringify({ models }))
            if (req.url === '/api/show')
              return res.end(JSON.stringify({ model_info: {}, capabilities: ['completion'] }))
            assert.equal(req.url, type === 'ollama' ? '/api/ps' : '/api/v1/models')
            lists++
            if (lists === 2 && mode === 'unavailable') {
              res.writeHead(503)
              return res.end()
            }
            const active =
              mode === 'already-hot' || (lists === 2 && mode === 'coexist')
                ? ['former', 'chosen']
                : [lists === 1 ? 'former' : 'chosen']
            const data =
              type === 'ollama'
                ? models.filter((m) => active.includes(m.name))
                : models.map((m) => ({ ...m, loaded_instances: active.includes(m.name) ? ['resident'] : [] }))
            return res.end(JSON.stringify({ models: data }))
          },
        )
      }
    },
  )
}
