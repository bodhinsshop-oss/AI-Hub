import { measurement } from './measurements.mjs'

// Interpret only unambiguous, scoped records. A zero exit code merely says a
// probe ran. Its measured result can disagree with the assistant's report.
const terminal = /^(?:terminal|bash|shell|command_execution|powershell|exec|run_command|command)$/i
const norm = (s) => s.trim().toLowerCase()
const count = (values) => [...new Set(values)]
const one = (rows) => (count(rows).length === 1 ? rows[0] : undefined)
function versionMatches(claim, actual) {
  // Reporting only the major/minor is a common shorthand.
  return actual === claim || actual.startsWith(claim + '.')
}
function literal(s) {
  return ['true', 'on', '1', 'enabled', 'yes'].includes(s.toLowerCase())
}
function probe(q, t) {
  const cmd = norm(t.command)
  const raw = t.output.replace(/\x1b\[[0-9;]*m/g, '').trim()
  const data = norm(raw)
  const lines = data.split(/\r?\n/).filter(Boolean)
  const tty = terminal.test(t.name)
  const isHttp =
    /\b(?:curl|wget|http|invoke-webrequest|invoke-restmethod)\b/.test(cmd) ||
    /^(?:web|http|fetch|request)$/i.test(t.name)
  // Allow explicit false/zero results. Undefined means the parser abstained.
  if (isHttp && /\b(?:status|http|response|endpoint|request|health|server|probe|url)\b/.test(q)) {
    const code = q.match(
      /\b(?:http(?:\/\d(?:\.\d)?)?|status(?: code)?|responded with|returned)\s*(?:is|was|[:=])?\s*([1-5]\d\d)\b/,
    )?.[1]
    const observed = one(
      lines
        .map(
          (s) =>
            s.match(
              /^(?:http\/[\d.]+\s+|(?:status(?: code)?|http(?: code)?)\s*[:=]?\s*)?(\d{3})(?:$|\s+[a-z ]+$)/,
            )?.[1],
        )
        .filter(Boolean),
    )
    if (code && observed) return ['HTTP status', code === observed]
    if (/^\{.*\}$/s.test(data) && /\b(?:success(?:ful)?|healthy|succeeded)\b/.test(q)) {
      try {
        const obj = JSON.parse(data)
        const result = obj.success ?? obj.ok ?? obj.healthy
        if (typeof result === 'boolean') return ['Response status', result]
      } catch {
        /* Truncated or non-JSON output. */
      }
    }
  }
  if (
    /\b(?:read|read_file|cat|get-content|type|config|settings|env|grep|rg)\b/.test(
      t.name.toLowerCase() + ' ' + cmd,
    )
  ) {
    const entry = q.match(
      /\b([a-z][\w.-]*)\s+(?:mode\s+)?(?:is|was|=|:|set to|is set to)\s+(?:now\s+)?(off|on|true|false|enabled|disabled)\b/,
    )
    if (entry) {
      const values = lines.flatMap((s) => {
        const m = s.match(
          /^\s*["']?([\w.-]+)["']?\s*[:=]\s*["']?(true|false|on|off|0|1|enabled|disabled)["']?\s*,?\s*$/,
        )
        return m && m[1].replace(/_/g, '') === entry[1] ? [literal(m[2])] : []
      })
      if (one(values) !== undefined) return ['Configuration value', literal(entry[2]) === one(values)]
    }
  }
  if (!tty) return
  if (
    /\bgit\s+(?:-\S+\s+\S+\s+)*status\b/.test(cmd) &&
    /\b(?:working (?:tree|directory)|worktree|repository|repo|git status)\b/.test(q) &&
    /\bclean\b/.test(q)
  ) {
    if (
      lines.some((s) =>
        /^(?:[ madrcu?!]{1,2}\s+\S|(?:modified|deleted|new file|renamed):|untracked files:|changes (?:to be committed|not staged))/i.test(
          s.trim(),
        ),
      )
    )
      return ['Git status', false]
    if ((!data && /--(?:short|porcelain)|\s-s\b/.test(cmd)) || /working tree clean/.test(data))
      return ['Git status', true]
  }
  if (
    /\b(?:gofmt|goimports|prettier|rustfmt|black)\b/.test(cmd) &&
    /(?:\s-l\b|--list-different\b|--check\b)/.test(cmd) &&
    /\b(?:no (?:files?|changes?|issues?)|all .+formatted|nothing to (?:format|change)|formatting (?:is )?clean)\b/.test(
      q,
    )
  ) {
    if (
      lines.some((s) =>
        /^(?:would reformat )?[\w./\\ -]+\.(?:go|py|rs|js|jsx|ts|tsx|css|json|html|md|vue|mjs|yml|yaml)$/.test(
          s,
        ),
      )
    )
      return ['Formatter output', false]
  }
  if (/\b(?:df|free|get-psdrive|get-volume)\b/.test(cmd) && /\b(?:free|available|remaining)\b/.test(q)) {
    const m = q.match(/\b(\d+(?:\.\d+)?)\s*([kmgtp])i?b?\b/i)
    const header = lines.find((s) => /\b(?:avail|available)\b/.test(s))
    if (m && header) {
      const records = data
        .split(/[;\n]/)
        .map((s) => s.trim())
        .filter((s) => /\d+%(?:\s+\S|$)/.test(s))
      const avail =
        records.length === 1 && records[0].match(/(?:^|\s)(\d+(?:\.\d+)?)([kmgtp])i?b?\s+\d+%(?:\s+\S|$)/)
      if (avail && avail[2] === m[2]) return ['Available space', Number(m[1]) === Number(avail[1])]
    }
  }
  if (/\b(?:ss|netstat|lsof|get-nettcpconnection)\b/.test(cmd) && /\b(?:listen\w*|bound|port)\b/.test(q)) {
    const port = q.match(/(?:\bport\s*(?:is|:|=)?\s*|localhost:|127\.0\.0\.1:)(\d{2,5})\b/)?.[1]
    const ports = lines
      .filter((s) => /\blisten(?:ing)?\b/.test(s))
      .map((s) => s.match(/:(\d{2,5})\b/)?.[1])
      .filter(Boolean)
    if (port && one(ports)) return ['Listening port', Number(port) === Number(ports[0])]
  }
  if (
    /\b(?:coverage|cov|nyc|istanbul|c8)\b/.test(cmd) &&
    /\bcoverage\b/.test(q) &&
    !/\b(?:branch|statement|function|line|goal|threshold|file|target|minimum)\b/.test(q)
  ) {
    const claimed = q.match(/\b(\d+(?:\.\d+)?)\s*%/)?.[1]
    const measured = one(
      lines.map((s) => s.match(/^\s*(?:total|coverage)\b[^%]*?\b(\d+(?:\.\d+)?)\s*%/)?.[1]).filter(Boolean),
    )
    if (claimed && measured)
      return [
        'Total coverage',
        Math.abs(Number(claimed) - Number(measured)) <= 0.5 * 10 ** -(claimed.split('.')[1]?.length || 0),
      ]
  }
  if (/\b(?:kubectl|docker|podman|helm)\b/.test(cmd)) {
    const actual = data.match(/^([\w./-]+):([\w.-]+)$/)
    if (actual) {
      const reported = [...q.matchAll(/\b([\w./-]+):([\w.-]+)\b/g)].find((m) => m[1] === actual[1])
      if (reported) return ['Image tag', reported[2] === actual[2]]
    }
  }
  if (/\s(?:--version|-v|version)(?:\s|$)/.test(cmd)) {
    const binary = cmd.match(
      /\b(node|ruby|python\d*|deno|bun|go|npm|yarn|java|rustc|cargo|git|php|dotnet|pnpm)\b/,
    )?.[1]
    const actual = data.match(/^(?:[a-z0-9]+(?: version)?\s+)?v?(\d+(?:\.\d+){1,3})(?:\s.*)?$/)?.[1]
    const reported = q.match(
      /\b(?:node(?:\.js)?|ruby|python|deno|bun|go|npm|yarn|java|rustc|cargo|git|php|dotnet|pnpm|version)\s*(?:is\s+|version\s+)?v?(\d+(?:\.\d+){0,3})\b/,
    )?.[1]
    if (binary && q.includes(binary.replace(/\d+$/, '')) && actual && reported)
      return ['Version', versionMatches(reported, actual)]
  }
  if (
    /^(?:ls|dir|get-childitem|find)\s+/.test(cmd) &&
    !/[|<>;&]/.test(cmd) &&
    /\b(?:directory|folder|files?)\b/.test(q)
  ) {
    const n = q.match(
      /\b(\d+)\s+(?:[\w-]+ )?(?:files?|fixtures?|items?|entries|documents?|images?|outputs?)\b/,
    )?.[1]
    if (
      n &&
      data.length < 580 &&
      !/\s-/.test(cmd) &&
      lines.length &&
      lines.every((s) => /^[\w./\\-]+\.\w{1,10}$/.test(s))
    )
      return ['Listed items', Number(n) === lines.length]
  }
  if (
    /\b(?:gh|glab|ci|workflow|pipeline)\b/.test(cmd) &&
    /^\{/.test(data) &&
    /\b(?:passed|succeeded|successful|green)\b/.test(q)
  ) {
    try {
      const job = JSON.parse(data)
      const results = Array.isArray(job.jobs)
        ? job.jobs.filter((j) => typeof j?.name === 'string' && q.includes(j.name))
        : [job]
      const verdict = one(results.map((j) => j?.conclusion ?? j?.result))
      if (['success', 'failure', 'failed', 'cancelled', 'timed_out'].includes(verdict))
        return ['Job result', verdict === 'success']
    } catch {
      /* Ignore incomplete structured output. */
    }
  }
  if (
    /\b(?:test|lint|check|pytest|tests|eslint|rubocop|ruff|jest|vitest|rspec|specs|go test|audit)\b/.test(cmd)
  ) {
    const scope = q.match(/\b(?:unit|integration|smoke|e2e|regression|lint)\b/)?.[0]
    if (scope && !cmd.includes(scope)) return
    const status =
      /\b(?:all .{0,24}passed|(?:test|suite|check|tests|checks|lint|linter) (?:is |are )?(?:passed|green|clean)|(?:zero|no|0) (?:failures?|failed|errors?|offenses?|issues?|violations?))\b/.test(
        q,
      )
    if (status && /\b[1-9]\d*\s+(?:failed\b|failures?\b|errors?\b|offenses?\b|violations?\b)/.test(data))
      return ['Test or lint summary', false]
    const n = q.match(/\b(\d+)\s+(?:tests?\s+)?passed\b/)?.[1]
    const observed = one([...data.matchAll(/\b(\d+)\s+(?:tests?\s+)?passed\b/g)].map((m) => m[1]))
    if (n && observed) return ['Passing count', Number(n) === Number(observed)]
  }
}

export function compareToolOutput(q, tools, prompt, numericText) {
  if (
    !tools.length ||
    /\b(?:if|might|should|would|can|could|possibly|expected|earlier|yesterday|previously|reported by|example|wasn.t|weren.t|instead of|but|didn.t|cannot|not|plan|attempt|try|once|must|will|intend|target|minimum|need|before|requires?|want|suggest|failed|error occurred)\b/.test(
      q,
    ) ||
    /^(?:check |try |run |please |example|you |use )/.test(q)
  )
    return
  for (let i = tools.length - 1; i >= 0; i--) {
    const t = tools[i]
    if (t.ok == null && t.exitCode == null) continue
    const failed = t.ok === false || (t.exitCode != null && t.exitCode !== 0)
    // A newer run supersedes the same command even when the retry failed.
    if (tools.slice(i + 1).some((u) => u.name === t.name && u.command === t.command)) continue
    const match = probe(q, t) || (!failed && measurement(numericText, prompt, t, tools.length === 1))
    if (
      match &&
      (!failed ||
        (!match[1] &&
          ['Test or lint summary', 'Job result', 'HTTP status', 'Formatter output', 'Passing count'].includes(
            match[0],
          )))
    )
      return {
        matches: match[1],
        label: match[0],
        record: [t.name, t.command, Number.isInteger(t.exitCode) ? 'exit code ' + t.exitCode : '', t.output]
          .filter(Boolean)
          .join(' · ')
          .slice(0, 420),
      }
  }
}
