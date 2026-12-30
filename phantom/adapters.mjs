import { excerpt } from './claims.mjs'

const LIMIT = 64_000
const HISTORY_LIMIT = 10
const RECORD_LIMIT = 24

function boundedText(value) {
  return typeof value === 'string' ? value.slice(0, LIMIT) : ''
}

function contentText(content) {
  if (typeof content === 'string') return boundedText(content)
  if (!Array.isArray(content)) return ''
  return content
    .filter((part) => part?.type === 'text')
    .map((part) => boundedText(part.text))
    .join('\n')
    .slice(0, LIMIT)
}

function remember(list, value, limit = RECORD_LIMIT) {
  list.push(value)
  if (list.length > limit) list.shift()
}

export function createAdapter(format, analyze) {
  let state
  const history = []
  const completed = new Set()
  const contentBlocks = new Map()
  const pendingTools = new Map()
  let previousClaudeResult

  function begin(prompt = '') {
    state = { prompt: boundedText(prompt), text: '', evidence: [], tools: [] }
    completed.clear()
    contentBlocks.clear()
    pendingTools.clear()
  }

  begin()

  function once(id) {
    if (id == null) return true
    if (completed.has(id)) return false
    if (completed.size >= 256) completed.delete(completed.values().next().value)
    completed.add(id)
    return true
  }

  function setItem(map, key, value) {
    if (map.size >= RECORD_LIMIT && !map.has(key)) map.delete(map.keys().next().value)
    map.set(key, value)
  }

  function result(text, partial, turnEnded = false) {
    if (!text.trim()) return null
    const report = analyze({ ...state, text, partial, tools: [...state.tools], history: [...history] })
    if (turnEnded)
      remember(
        history,
        {
          prompt: state.prompt,
          text,
          score: report.score,
          disputed: (report.findings || [])
            .filter((f) => f.severity === 'high')
            .map((f) => f.quote)
            .slice(0, 3),
        },
        HISTORY_LIMIT,
      )
    return report
  }

  function finish() {
    const report = result(state.text, false, true)
    state.text = ''
    return report
  }

  function addTool(tool) {
    const output = excerpt(tool.output, 16_000)
    remember(state.tools, { ...tool, output })
    if (tool.ok && output && /^(read|read_file|webfetch|web_fetch)$/i.test(tool.name)) {
      remember(state.evidence, { text: output, title: tool.command || tool.name }, 8)
    }
  }

  function codex(event) {
    const item = event.item
    switch (event.type) {
      case 'turn.started':
        begin(event.prompt)
        return null
      case 'turn.completed':
        return finish()
      case 'turn.failed':
        state.text = ''
        return null
      case 'item.started':
      case 'item.updated':
      case 'item.completed':
        break
      default:
        return null
    }
    if (!item || typeof item !== 'object') return null
    const final = event.type === 'item.completed'

    if (item.type === 'agent_message') {
      if (item.phase === 'commentary') return null
      const id = item.id == null ? null : `message:${item.id}`
      if (completed.has(id) || (final && !once(id))) return null
      state.text = boundedText(item.text)
      return result(state.text, true)
    }
    if (!final || !once(item.id == null ? null : `item:${item.id}`)) return null

    if (item.type === 'command_execution') {
      const code = Number.isInteger(item.exit_code) ? item.exit_code : undefined
      addTool({
        name: 'command_execution',
        command: boundedText(item.command).slice(0, 1_000),
        ok: item.status === 'failed' || (code != null && code !== 0) ? false : code === 0 ? true : undefined,
        output: item.aggregated_output,
        exitCode: code,
      })
    } else if (item.type === 'mcp_tool_call') {
      addTool({
        name: boundedText(item.tool).slice(0, 128) || 'mcp_tool_call',
        ok: item.status === 'completed' && !item.error && !item.result?.isError,
        output: contentText(item.result?.content) || boundedText(item.error?.message),
      })
    } else if (item.type === 'web_search') {
      addTool({ name: 'web_search', ok: item.status !== 'failed', output: item.query })
    } else if (item.type === 'file_change') {
      addTool({
        name: 'file_change',
        ok: item.status === 'completed',
        output: Array.isArray(item.changes)
          ? item.changes
              .slice(0, RECORD_LIMIT)
              .map((change) => `${change?.kind} ${change?.path}`)
              .join('\n')
          : '',
      })
    }
    return null
  }

  function claudeToolUse(item) {
    if (typeof item.id !== 'string') return
    setItem(pendingTools, item.id, {
      name: boundedText(item.name).slice(0, 128) || 'tool',
      command: boundedText(item.input?.command ?? item.input?.file_path ?? item.input?.url).slice(0, 1_000),
    })
  }

  function claude(event) {
    if (event.type === 'user') {
      const content = event.message?.content
      if (Array.isArray(content)) {
        for (const item of content) {
          if (
            item?.type !== 'tool_result' ||
            !once(item.tool_use_id == null ? null : `tool:${item.tool_use_id}`)
          )
            continue
          const tool = pendingTools.get(item.tool_use_id)
          pendingTools.delete(item.tool_use_id)
          addTool({
            name: 'tool',
            ...tool,
            ok: item.is_error !== true,
            output: typeof item.content === 'string' ? item.content : contentText(item.content),
          })
        }
      }
      const prompt = contentText(content)
      if (prompt && !content?.some?.((item) => item?.type === 'tool_result')) {
        begin(prompt)
      }
      return null
    }

    if (event.type === 'assistant') {
      const message = event.message
      const content = message?.content
      if (!Array.isArray(content) || !once(message.id == null ? null : `message:${message.id}`)) return null
      for (const item of content) {
        if (item?.type === 'tool_use') claudeToolUse(item)
      }
      const text = contentText(content)
      if (text) state.text = text
      return text ? result(text, true) : null
    }

    if (event.type === 'result') {
      if (event.is_error === true || (event.subtype && event.subtype !== 'success')) {
        state.text = ''
        contentBlocks.clear()
        return null
      }
      if (event.uuid != null && event.uuid === previousClaudeResult) return null
      previousClaudeResult = event.uuid
      if (typeof event.result === 'string' && event.result.trim()) state.text = boundedText(event.result)
      const report = finish()
      begin()
      return report
    }

    if (event.type !== 'stream_event') return null
    const stream = event.event
    if (stream?.type === 'message_start') contentBlocks.clear()
    if (!Number.isInteger(stream?.index) || stream.index < 0 || stream.index >= RECORD_LIMIT) return null
    if (stream.type === 'content_block_start' && stream.content_block?.type === 'text') {
      setItem(contentBlocks, stream.index, boundedText(stream.content_block.text))
    } else if (stream.type === 'content_block_delta' && stream.delta?.type === 'text_delta') {
      const previous = contentBlocks.get(stream.index) || ''
      setItem(contentBlocks, stream.index, boundedText(previous + boundedText(stream.delta.text)))
    } else {
      return null
    }
    state.text = boundedText([...contentBlocks.values()].join('\n'))
    return result(state.text, true)
  }

  return {
    push(event) {
      if (format === 'stdin') {
        if (typeof event !== 'string') return null
        state.text = boundedText(state.text + (state.text ? '\n' : '') + boundedText(event))
        return result(state.text, true)
      }
      if (!event || typeof event !== 'object' || Array.isArray(event)) return null
      return format === 'codex' ? codex(event) : claude(event)
    },
    end() {
      if (format === 'stdin') return finish()
      return result(state.text, true)
    },
  }
}
