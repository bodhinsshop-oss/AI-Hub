import assert from 'node:assert/strict'
import test from 'node:test'
import { claudeChatArgs, codexChatArgs, collectCLIOutput, discoverCLI, runCLI } from '../desktop/cli.mjs'

test('Codex opts into subscription auth with a fresh, read-only chat and disabled integrations', () => {
  const args = codexChatArgs('gpt-6-luna')
  for (const setting of [
    '--ephemeral',
    '--ignore-user-config',
    '--ignore-rules',
    '--no-read-memories',
    'forced_login_method="chatgpt"',
    'approval_policy="never"',
    'mcp_servers={}',
    'read-only',
    'shell_tool',
    'hooks',
    'plugins',
    'apps',
    'multi_agent_v2',
  ])
    assert.ok(args.includes(setting), setting)
  assert.deepEqual(args.slice(-3), ['--model', 'gpt-6-luna', '-'])
})

test('Codex emits final text and counted tokens, with commentary kept out of chat', () => {
  const deltas = []
  const output = collectCLIOutput('codex', (text) => deltas.push(text))
  output.onLine({
    type: 'item.completed',
    item: {
      type: 'agent_message',
      phase: 'commentary',
      text: 'Working',
    },
  })
  output.onLine({
    type: 'item.completed',
    item: {
      type: 'agent_message',
      phase: 'final_answer',
      text: 'Ready',
    },
  })
  output.onLine({ type: 'turn.completed', usage: { input_tokens: 22, output_tokens: 5 } })
  assert.deepEqual(deltas, ['Ready'])
  assert.deepEqual(output.result(), { text: 'Ready', inputTokens: 22, outputTokens: 5 })
})

test('Claude requests isolated chat with tools off and streams each fragment once', () => {
  const args = claudeChatArgs('haiku')
  assert.equal(args[args.indexOf('--tools') + 1], '')
  assert.equal(args[args.indexOf('--mcp-config') + 1], '{"mcpServers":{}}')
  for (const flag of ['--restricted', '--strict-mcp-config', '--no-session-persistence']) {
    assert.ok(args.includes(flag))
  }

  const deltas = []
  const output = collectCLIOutput('claude-cli', (text) => deltas.push(text))
  assert.ok(args.includes('--disable-slash-commands'))
  output.onLine({
    type: 'system',
    subtype: 'init',
    tools: [],
    skills: [],
    mcp_servers: [],
    plugins: [{ name: 'cc-plugin-privacy', path: 'builtin', source: 'cc-plugin-privacy@builtin' }],
  })
  assert.throws(
    () => output.onLine({ type: 'system', subtype: 'init', plugins: [{ name: 'user', path: '/plugin' }] }),
    /enabled tools/,
  )
  for (const text of ['Hello', '!']) {
    output.onLine({
      type: 'stream_event',
      event: {
        type: 'content_block_delta',
        delta: { type: 'text_delta', text },
      },
    })
  }
  output.onLine({
    type: 'result',
    subtype: 'success',
    result: 'Hello!',
    usage: {
      input_tokens: 10,
      cache_read_input_tokens: 7,
      output_tokens: 3,
    },
  })
  assert.deepEqual(deltas, ['Hello', '!'])
  assert.deepEqual(output.result(), { text: 'Hello!', inputTokens: 17, outputTokens: 3 })
})

test('unexpected tool activity and incomplete or error events fail closed', () => {
  const codex = collectCLIOutput('codex')
  assert.throws(
    () =>
      codex.onLine({
        type: 'item.started',
        item: {
          type: 'command_execution',
        },
      }),
    /use a tool/,
  )
  assert.throws(() => codex.result(), /complete chat answer/)

  const claude = collectCLIOutput('claude-cli')
  assert.throws(() => claude.onLine({ type: 'result', subtype: 'error', is_error: true }), /could not answer/)
  assert.throws(() => claude.result(), /complete chat answer/)
})

test('unsupported CLI types, cancelled discovery and malformed models fail before launch', async () => {
  await assert.rejects(discoverCLI({ type: 'grok-cli' }), /unavailable/)
  const signal = AbortSignal.abort()
  await assert.rejects(discoverCLI({ type: 'codex' }, { signal }), { name: 'AbortError' })
  await assert.rejects(runCLI({ type: 'codex' }, { model: '--enable=hints' }), /Invalid CLI model/)
})
