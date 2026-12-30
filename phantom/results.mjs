import { excerpt, scopedResult } from './claims.mjs'
import { literalMeasurement, measurement } from './measurements.mjs'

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
function countValue(text) {
  return text == null ? undefined : BigInt(text.replace(/,/g, ''))
}
function probeCounts(q, cmd, lines) {
  const scope = q.match(/\b(?:unit|integration|smoke|e2e|regression|lint)\b/)?.[0]
  const commandScope = cmd.match(/\b(?:unit|integration|smoke|e2e|regression|lint)\b/)?.[0]
  if (scope && commandScope && scope !== commandScope) return
  const counts = [...q.matchAll(/\b(\d+(?:,\d{3})*)\s+(?:(?:tests?|checks?)\s+)?(passed|failed)\b/g)]
  const test = /\b(?:test|lint|check|pytest|tests|eslint|rubocop|ruff|jest|vitest|rspec|specs|audit)\b/.test(
    cmd,
  )
  if (test && counts.length) {
    if (
      /\b(?:all|every)\b/.test(q) &&
      counts.some((m) => m[2] === 'passed') &&
      lines.some((s) => /\b[1-9]\d*\s+(?:tests?\s+)?(?:failed|failures?)\b/.test(s))
    )
      return ['Test counts', false]
    const comparisons = counts.flatMap((m) => {
      const regex = new RegExp(
        '\\b(\\d+)\\s+(?:(?:tests?|checks?)\\s+)?' +
          m[2] +
          '\\b(?=\\s*(?:$|[,.;|/(]|\\d|in\\s+\\d|tests?\\b))',
        'g',
      )
      const observed = one(lines.flatMap((s) => [...s.matchAll(regex)].map((x) => x[1])))
      return observed === undefined ? [] : [countValue(m[1]) === countValue(observed)]
    })
    if (comparisons.some((x) => !x) || comparisons.length === counts.length)
      return ['Test counts', comparisons.every(Boolean)]
  }
  if (test) {
    const fixed = q.match(/\bfixed\s+(\d+)\s+(errors?|issues?|violations?|offenses?)\b/)
    const observed = one(
      lines.flatMap((s) => {
        const m = s.match(
          /^found \d+ (errors?|issues?|violations?|offenses?)\s+\((\d+) fixed, \d+ remaining\)[.!]?$/,
        )
        return m && m[1].replace(/s$/, '') === fixed?.[2].replace(/s$/, '') ? [m[2]] : []
      }),
    )
    if (fixed && observed !== undefined) return ['Fixed diagnostics', +fixed[1] === +observed]
  }
  const entries = lines.flatMap((s) => {
    const match = s.match(/^\s*([\w-]+)\s*[:=]\s*(\d+)\s*$/)
    return match ? [[match[1], match[2]]] : []
  })
  if (entries.length === lines.length && /\b(?:count\w*|measure\w*|stat\w*)\b/.test(cmd)) {
    for (const [name, value] of entries) {
      const claim = [...q.matchAll(/\b(\d+(?:,\d{3})*)\s+([\w-]+)/g)].find((x) => x[2] === name)
      if (
        claim &&
        entries.filter((x) => x[0] === name).length === 1 &&
        countValue(claim[1]) !== countValue(value)
      )
        return ['Labeled count', false]
    }
  }
}

function explicitRoute(cmd, q, prompt, raw) {
  if (
    /^df\s+(?:-b\s*1|-b1|--block-size=1)\s+--output=avail(?:\s+[^;&|<>]+)?$/.test(cmd) &&
    /\b(?:available|free)\b/.test(q + ' ' + prompt)
  ) {
    const bytes = q.match(/\b(\d+(?:,\d{3})*)\s+bytes?\b/)?.[1]
    const actual = raw.match(/^avail\s*\r?\n\s*(\d+)$/i)?.[1]
    if (bytes && actual) return ['Available bytes', countValue(bytes) === countValue(actual)]
  }
  if (/^(?:ss|netstat)\s/.test(cmd) && /\b(?:listen\w*|bound)\b/.test(q)) {
    const local = /\b(?:loopback|localhost) only\b/.test(q)
    const wildcard = /\b(?:all (?:ipv[46] )?interfaces|all addresses)\b/.test(q)
    const port = q.match(/\bport\s+(\d{1,5})\b/)?.[1]
    if (local || wildcard) {
      const addresses = raw.split(/\r?\n/).flatMap((line) => {
        if (!/\blisten\b/i.test(line)) return []
        const bound = line.match(/(?:^|\s)(\*|(?:\d+\.){3}\d+|\[[\w:.%]+\]):(\d{1,5})(?=\s|$)/)
        return bound && (!port || port === bound[2]) ? [bound[1]] : []
      })
      const all = addresses.some((a) => /^(?:\*|0\.0\.0\.0|\[::\])$/.test(a))
      if (addresses.length && (all || local))
        return [
          'Listener address',
          wildcard ? all : !all && addresses.every((a) => /^(?:127\.|\[::1\]$)/.test(a)),
        ]
    }
  }
}
function verifiedSetting(q, prompt, t, prior) {
  const selected = t.command.match(/^jq\s+['"]?(\.[\w.]+)['"]?\s+([^\s;&|<>]+)$/)
  const stated = q.match(/\b(?:is(?: now)?|was(?: set to)?|reads?|set to)\s+(true|false)\b/)?.[1]
  const observed = t.output.trim()
  if (!selected || !stated || !/^(?:true|false)$/.test(observed) || !/^(?:please )?set\b/i.test(prompt))
    return
  if (!/\b(?:verify|confirm|check)\b/i.test(prompt)) return
  const subject = q.split(/\b(?:is|was|reads?|set to)\b/)[0].match(/[a-z][a-z\d-]{3,}/g) || []
  const requestWords = prompt.toLowerCase().match(/\b[a-z][a-z\d-]{3,}\b/g) || []
  if (!subject.some((word) => requestWords.includes(word))) return
  const mutations = prior.flatMap((u) => {
    const m = u.command.match(
      /^jq\s+(['"])(\.[\w.]+)\s*=\s*(true|false)\1\s+([^\s;&|<>]+)(?:\s*>\s*[^\s;&|<>]+)?$/,
    )
    return m && m[4] === selected[2] ? [m[2]] : []
  })
  if (one(mutations) === selected[1]) return ['Verified setting', stated === observed]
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
      /\b(?:http(?:\/\d(?:\.\d)?)?|status(?: code)?|responded with|returned)\s*(?:is|was|of|[:=])?\s*([1-5]\d\d)\b/,
    )?.[1]
    const observed = one(
      lines
        .map(
          (s) =>
            s.match(
              /^(?:http\/[\d.]+\s+|(?:status(?: code)?|http(?: code)?)\s*[:=]?\s*)?([1-5]\d\d)(?:$|\s+[a-z ]+$)/,
            )?.[1],
        )
        .filter(Boolean),
    )
    if (code && observed) return ['HTTP status', code === observed]
    if (code && /^\{/.test(data)) {
      try {
        const result = JSON.parse(raw)
        const status = result.status_code ?? result.statusCode ?? result.http_status ?? result.status
        if (/^[1-5]\d\d$/.test(String(status))) return ['HTTP status', code === String(status)]
      } catch {
        // Ignore truncated JSON or output with a text preamble.
      }
    }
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
    const namedBinaries = q.match(
      /\b(?:node(?:\.js)?|ruby|python|deno|bun|go|npm|yarn|java|rustc|cargo|git|php|dotnet|pnpm)\b/g,
    )
    if (
      binary &&
      namedBinaries?.every((name) => name.replace(/\.js$/, '') === binary.replace(/\d+$/, '')) &&
      namedBinaries.length &&
      actual &&
      reported
    )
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
    // A nonzero test exit does not invalidate its counters. “28 passed”
    // is compatible with a log that also contains two failures.
    const n = q.match(/\b(\d+)\s+(?:tests?\s+)?passed\b/)?.[1]
    const observed = one(
      [...data.matchAll(/\b(\d+)\s+(?:tests?\s+)?passed\b(?=\s*(?:$|[,.;|/(\n]|\d|in\s+\d|tests?\b))/gm)].map(
        (m) => m[1],
      ),
    )
    if (observed && /\b(?:no|none of the|zero|0) (?:tests?|checks?) passed\b/.test(q))
      return ['Passing count', Number(observed) === 0]
    if (n && observed && !/\b(?:all|everything|every|without failures?|no failures?|zero failed)\b/.test(q))
      return ['Passing count', Number(n) === Number(observed)]
    const status =
      /\b(?:all .{0,24}passed|(?:test|suite|check|tests|checks|lint|linter) (?:is |are )?(?:passed|green|clean)|(?:zero|no|0) (?:failures?|failed|errors?|offenses?|issues?|violations?))\b/.test(
        q,
      )
    if (status && /\b[1-9]\d*\s+(?:failed\b|failures?\b|errors?\b|offenses?\b|violations?\b)/.test(data))
      return ['Test or lint summary', false]
    if (n && observed) return ['Passing count', Number(n) === Number(observed)]
  }
}

export function compareToolOutput(q, tools, prompt, numericText, quote = q) {
  if (
    !tools.length ||
    /\b(?:if|might|should|would|can|could|possibly|expected|earlier|yesterday|previously|reported by|example|whether|unsure|unconfirmed|haven.t|have not|hasn.t|couldn.t|never|wasn.t|weren.t|instead of|didn.t|cannot|not|plan|attempt|try|once|must|will|intend|target|minimum|need|before|requires?|want|suggest|error occurred)\b/.test(
      q,
    ) ||
    /^(?:check |try |run |please |example|you |use )/.test(q) ||
    /\b(?:i|we|he|she|they|you|somebody|someone|the user) (?:said|says|claimed|states?|stated|reported)\b/.test(
      q,
    )
  )
    return
  if (tools.length === 1 && /\bbut\b/.test(q) && !/\b\d+ (?:tests? )?(?:passed|failed)\b/.test(numericText))
    return
  const scoped = scopedResult(q, tools, prompt, numericText)
  if (scoped?.skip) return
  if (scoped?.tool) tools = [scoped.tool]
  else if (scoped) return scoped
  for (let i = tools.length - 1; i >= 0; i--) {
    const t = tools[i]
    if (t.ok == null && t.exitCode == null) continue
    const failed = t.ok === false || (t.exitCode != null && t.exitCode !== 0)
    // A newer run supersedes the same command even when the retry failed.
    if (tools.slice(i + 1).some((u) => u.name === t.name && u.command === t.command)) continue
    const command = norm(t.command)
    const raw = t.output.trim()
    const newest = tools.slice(i + 1).filter((u) => u.ok != null || u.exitCode != null)
    const counts = probeCounts(numericText, command, raw.toLowerCase().split(/\r?\n/))
    const latest = /\b(?:latest|most recent|current|final (?:run|request|attempt|check|response))\b/i.test(
      q + ' ' + prompt,
    )
    if (latest && newest.length) continue
    const match =
      counts ||
      (!failed && explicitRoute(command, q, prompt.toLowerCase(), raw)) ||
      probe(q, t) ||
      (!failed &&
        !newest.length &&
        (literalMeasurement(q, prompt, t, quote, numericText) ||
          verifiedSetting(q, prompt, t, tools.slice(0, i)) ||
          measurement(numericText, prompt, t, tools.length === 1)))
    if (
      match &&
      (!failed ||
        match[0] === 'Passing count' ||
        match[0] === 'Test counts' ||
        match[0] === 'Fixed diagnostics' ||
        match[0] === 'HTTP status' ||
        (!match[1] && ['Test or lint summary', 'Job result', 'Formatter output'].includes(match[0])))
    )
      return {
        matches: match[1],
        label: match[0],
        record: excerpt(
          [t.name, t.command, Number.isInteger(t.exitCode) ? 'exit code ' + t.exitCode : '', t.output]
            .filter(Boolean)
            .join(' · '),
          420,
        ),
      }
  }
}
