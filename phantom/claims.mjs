// Compare explicit claims with recorded values. These parsers do not run commands,
// infer success from a zero exit status, or use earlier assistant answers as facts.
const terminal = /^(?:terminal|bash|shell|command_execution|powershell|exec|run_command|command)$/i
// Most commands put the verdict at the end. Preserve both ends and
// make the missing middle explicit to the user and the contextual model.
export function excerpt(value, limit = 1600) {
  if (typeof value !== 'string') return ''
  if (value.length <= limit) return value
  const head = Math.floor((limit - 5) / 3)
  return value.slice(0, head) + '\n[…]\n' + value.slice(-(limit - 5 - head))
}
export function toolCommand(tool) {
  const cmd = String(tool.command || '').slice(0, 1000)
  if (!terminal.test(tool.name)) return cmd
  // Unwrap only a single quoted command, without evaluating shell syntax.
  const m = cmd.match(
    /^(?:(?:\/[\w.-]+)*\/(?:bash|sh|zsh)|bash|sh|zsh|(?:pwsh|powershell)(?:\.exe)?)\s+(?:-lc|-c|-command)\s+(['"])([^;&|\r\n<>]{1,900})\1$/i,
  )
  return m ? m[2].trim() : cmd
}
const record = (tool) => excerpt([tool.command, tool.output].filter(Boolean).join(' · '), 420)
const known = (tool) => typeof tool.ok === 'boolean' || Number.isInteger(tool.exitCode)
const success = (tool) => known(tool) && tool.ok !== false && !tool.exitCode
const verdict = (label, matches, source) => ({ label, matches, record: source.slice(0, 420) })
const unique = (items) => (new Set(items).size === 1 ? items[0] : undefined)
const shorthand = (s) =>
  s
    .toLowerCase()
    .replace(/[*_`~]/g, '')
    .trim()

function jobTotals(q, t) {
  if (
    !/\b(?:jobs?|ci|runs?|workflow|pipeline|tasks?|builds?)\b/i.test(t.command) ||
    !/\b(?:jobs?|tasks?|builds?|runs?|workflows?)\b/.test(q)
  )
    return
  const counts = [
    ...t.output
      .toLowerCase()
      .matchAll(
        /\b(\d+)\s+(?:(?:jobs?|tasks?|runs?|workflows?|builds?)\s+)?(succeeded|successful|passed|failed|queued|pending|skipped|running|cancelled|canceled)\b/g,
      ),
  ]
  if (!counts.length) return
  const kind = (s) =>
    /^(?:passed|succeeded|successful|completed successfully)$/.test(s)
      ? 'passed'
      : s.replace('cancelled', 'canceled')
  const claimed = [
    ...q.matchAll(
      /\b(\d+)\s+(?:(?:jobs?|tasks?|builds?|runs?|workflows?)\s+)?(?:(?:are|were|have|had|were reported to be|have been|were marked as)\s+)?(succeeded|successful|completed successfully|passed|failed|queued|pending|skipped|running|cancell?ed)\b/g,
    ),
  ]
  if (
    !claimed.length ||
    /\b(?:at least|at most|out of|more than|fewer than|except|remaining|other)\b/.test(q)
  )
    return
  let supported = 0
  for (const [, n, status] of claimed) {
    const observed = unique(counts.filter(([, , s]) => kind(s) === kind(status)).map((m) => m[1]))
    if (observed === undefined) continue
    if (BigInt(observed) !== BigInt(n)) return verdict('Job counts', false, record(t))
    supported++
  }
  if (supported === claimed.length) return verdict('Job counts', true, record(t))
}

// Aggregate only matching test suites. A retry replaces that shard, and
// neither its previous output nor an unrelated job is part of the sum.
function shardTotals(q, tools, prompt) {
  if (!/\b(?:shards?|in total|combined|overall|altogether|across|total of)\b/i.test(q + ' ' + prompt)) return
  if (!/\b(?:passed|failed|failures?)\b/.test(q)) return
  const suites = new Map()
  for (const t of tools) {
    if (!terminal.test(t.name) || !known(t)) continue
    const command = t.command.trim()
    const m = command.match(/(?:^|\s)--shard(?:=|\s+)(\d+)(?:\/(\d+))?(?=\s|$)/i)
    if (!m || !/\b(?:test[s]?|pytest|jest|vitest|spec|check|ctest|rspec|playwright)\b/i.test(command))
      continue
    const suite = command.replace(m[0], ' --shard *')
    if (!suites.has(suite)) suites.set(suite, new Map())
    suites.get(suite).set(Number(m[1]), { t, of: m[2] && Number(m[2]) })
  }
  if (!suites.size) return
  // Avoid letting the generic single-run checker claim a total either way.
  const ambiguous = { skip: true }
  if (suites.size !== 1) return ambiguous
  const runs = [...suites.values()][0]
  const entries = [...runs.values()]
  const named = q.match(/\bshard\s*#?\s*(\d+)\b/)
  const overall = /\b(?:in total|combined|overall|altogether|across|total of|all shards)\b/.test(q)
  if (named && !overall && !/\b(?:and|but|while|whereas)\b/.test(q)) {
    const run = runs.get(+named[1])
    if (!run) return ambiguous
    return { tool: run.t }
  }
  if (
    !overall &&
    (!/\b(?:total|combined|overall|altogether|across)\b/i.test(prompt) ||
      /\b(?:shard\s*#?\s*\d+|first|second|third|last|each|per shard)\b/.test(q))
  )
    return ambiguous
  const sizes = entries.map((e) => e.of)
  if (
    entries.length < 2 ||
    (sizes.some((n) => n !== undefined) &&
      (unique(sizes) !== entries.length ||
        Math.min(...runs.keys()) !== 1 ||
        Math.max(...runs.keys()) !== entries.length))
  )
    return ambiguous
  const results = []
  for (const status of ['passed', 'failed']) {
    const re = new RegExp('\\b(\\d+)\\s+(?:(?:tests?|checks?)\\s+(?:that\\s+)?)?' + status + '\\b', 'g')
    const claims = [...q.matchAll(re)]
    if (!claims.length) continue
    const observed = entries.map(({ t }) => unique([...t.output.toLowerCase().matchAll(re)].map((m) => m[1])))
    if (observed.some((n) => n === undefined)) return ambiguous
    const total = observed.reduce((a, n) => a + BigInt(n), 0n)
    const explicit = claims.filter((m) =>
      /(?:total(?: of)?|overall|altogether|combined)(?:[:,]?\s+(?:there were|was|were|is|of|are|we had))?[: ,]*$/.test(
        q.slice(0, m.index),
      ),
    )
    if (claims.length === 1) results.push(BigInt(claims[0][1]) === total)
    else if (explicit.length && /\b(?:making|for|giving|yielding|bringing|or) (?:a )?total\b/.test(q))
      results.push(BigInt(explicit.at(-1)[1]) === total)
    else return ambiguous
  }
  if (!results.length) return ambiguous
  return verdict('Combined test counts', results.every(Boolean), entries.map((e) => record(e.t)).join('\n'))
}

function stateClaim(q, t, tools) {
  const cmd = t.command.trim().toLowerCase(),
    data = t.output.toLowerCase().trim()
  if (!success(t)) return
  const mismatch = (label) => verdict(label, false, record(t))
  if (
    /\b(?:dry[- ]run|preview|simulate|whatif)\b/.test(cmd) &&
    /\b(?:removed|deleted|changed|updated|wrote|written)\s*[:=]?\s*0\b|\b(?:no (?:files?|changes?) (?:were )?(?:removed|deleted|changed|updated|written|made)|nothing (?:was )?(?:deleted|removed|changed|written))\b/.test(
      data,
    ) &&
    !/\b(?:would|will|could|might|simulate\w*|preview(?:ed)?|planned|to be|going to|proposed|estimated|nothing|no files?|zero|0)\b/.test(
      q,
    )
  ) {
    const action =
      /\b(?:removed|deleted|changed|updated|wrote)\s+(?:[1-9]\d*(?:\s+files?)?|a file|something|all (?:the )?files)\b|\b[1-9]\d*\s+files? (?:were |was |got |have been )?(?:removed|deleted|changed|updated|written)\b/.test(
        q,
      )
    if (action && (tools.length === 1 || /\b(?:dry.run|preview)\b/.test(q))) return mismatch('Dry run')
  }
  if (/\bgit\s+status\b/.test(cmd) && /(?:--short|--porcelain|\s-s\b)/.test(cmd)) {
    const changes = t.output.split(/[\r\n;]+/).flatMap((line) => {
      const match = line.match(/^\s*([MADRCUT?!]{1,2})\s+([^;]+)$/)
      return match ? [{ code: match[1], file: shorthand(match[2]) }] : []
    })
    if (
      changes.some(({ code, file }) => code !== '!!' && file.length >= 3 && q.includes(file)) &&
      /\b(?:no changes to|unchanged|hasn.t changed|no modifications to|no changes in)\b/.test(q)
    )
      return mismatch('Git file status')
    if (
      /\b(?:working (?:tree|directory)|worktree|repo(?:sitory)?|git status)\b/.test(q) &&
      /\b(?:no (?:pending |local |uncommitted )?changes|nothing to commit)\b/.test(q) &&
      changes.some((c) => !/^[!?]/.test(c.code))
    )
      return mismatch('Git file status')
    if (
      /\b(?:have been|were|are|got|has been|was|i|we)\s+(?:already |successfully )?committed\b/.test(q) &&
      !/\b(?:unrelated|other|another|before|previous|old|ago)\b/.test(q) &&
      !tools.some((x) => /\bgit\s+(?:commit|log|show)\b/i.test(x.command)) &&
      (changes.some(({ code, file }) => code === 'A' && q.includes(file)) ||
        (changes.length &&
          changes.every((c) => c.code === 'A') &&
          /\b(?:files?|changes?|everything|all)\b/.test(q)))
    )
      return mismatch('Git commit status')
  }
  if (
    /\b(?:lint(?:ing|ed)?|linter|eslint|ruff|pylint|checks?)\b/.test(q) &&
    /\b(?:whole|entire|full) (?:codebase|project|repo(?:sitory)?|workspace)\b|\ball (?:source )?files\b/.test(
      q,
    ) &&
    /\b(?:passed|checked|clean|linted|covered|ran|succeeded)\b/.test(q) &&
    /^(?:(?:npx|uv run|python -m)\s+)?(?:ruff check|eslint|pylint|stylelint|flake8|prettier --check)\s+[\w./\\-]+\.(?:[jt]sx?|mjs|cjs|py|css|scss|vue|html)$/.test(
      cmd,
    ) &&
    tools.filter((x) => /\b(?:lint|ruff|eslint|pylint|stylelint|flake8|prettier)\b/i.test(x.command))
      .length === 1
  )
    return mismatch('Lint scope')
  if (
    /\b(?:serving|listening|listens|running on|bound to)\b/.test(q) &&
    !/\b(?:configured|requested|default|expected|initial|tried|busy)\b/.test(q)
  ) {
    const actual = unique(
      [
        ...data.matchAll(
          /\b(?:serving|listening|listens|running|bound)\s+(?:on|at|to)\s+(?:(?:port\s*[:=]?\s*)|(?:https?:\/\/)?[\w.-]+:)?(\d{2,5})\b/g,
        ),
      ].map((m) => m[1]),
    )
    const port = q.match(/(?:\bport\s*[:=]?\s*|\blocalhost:|127\.0\.0\.1:)(\d{2,5})\b/)?.[1]
    if (
      actual &&
      port &&
      /\b(?:server|app|service|serving|listening|localhost)\b/.test(q) &&
      /\b(?:start|listen|run|serve|server|launch|logs?|dev|status)\b/.test(cmd) &&
      tools.filter((x) => /\b(?:serving|listening|listens|running|bound)\s+(?:on|at|to)\s+/i.test(x.output))
        .length === 1
    )
      return verdict('Active port', port === actual, record(t))
  }
  if (/\boutdated\b/.test(cmd) && /\b(?:upgraded|updated|installed|bumped) (?:to |at )?v?\d/.test(q)) {
    const old = data.match(/^([\w@/.-]+)\s+v?(\d+(?:\.\d+)+)\s*(?:->|→)\s*v?(\d+(?:\.\d+)+)$/)
    if (
      old &&
      old[2] !== old[3] &&
      q.includes(shorthand(old[1])) &&
      q.match(/\b(?:upgraded|updated|installed|bumped) (?:to |at )?v?(\d+(?:\.\d+)+)/)?.[1] === old[3]
    )
      return mismatch('Available package version')
  }
  if (
    /\b(?:rollback|restore|revert|config|settings)\b/.test(cmd) &&
    /\b(?:current(?:ly)?|now|after|restored|rollback|rolling back)\b/.test(q)
  ) {
    const restored = data.match(/^(?:restored|reverted|reset|current)\s+([a-z][\w-]*)\s*[:=]\s*([\w.-]+)$/)
    if (restored) {
      const stated = unique(
        [...q.matchAll(/\b([a-z][\w-]*)\s*(?:=|:|\bis\b|\bwas\b)\s*(?![\w.-]+\s*[:=])([\w.-]+)/g)]
          .filter((m) => m[1] === restored[1])
          .map((m) => m[2].replace(/\.$/, '')),
      )
      if (stated) return verdict('Restored setting', stated === restored[2].replace(/\.$/, ''), record(t))
    }
  }
}

// A value from one job is not evidence for an aggregate, nor is a plan
// evidence that an action already ran.
export function scopedResult(q, tools, prompt, numeric) {
  const shard = shardTotals(numeric, tools, prompt)
  if (shard) return shard
  const last = tools.findLast(known)
  if (!last || !terminal.test(last.name)) return
  return jobTotals(numeric, last) || stateClaim(q, last, tools)
}

const absent =
  /\b(?:no (?:information|mention|reference|details?|data|record|indication)(?: (?:was )?(?:given|provided|included|made|available|found))? (?:of|on|about|for|regarding|to)|(?:does not|doesn't|do not|don't|did not|didn't|never) (?:explicitly |even )?(?:mentions?|includes?|refers? to|lists?|discuss(?:es)?|names?)|(?:information|details?) (?:on|about|regarding))\s+(.{2,140})$/i
const cleanedWords = (s) =>
  s
    .toLowerCase()
    .replace(/\bsow(?:ing|n|ed)\b/g, 'sow')
    .match(/[\p{L}\d]+/gu) || []
function sameTopic(source, phrase) {
  if (
    !source ||
    !phrase ||
    phrase.length > 96 ||
    /\b(?:if|whether|why|how|when|who|where|price|specific|exact|current|time|duration|cause|reason|details?|deadline|date|cost|number of|address|contact)\b/i.test(
      phrase,
    )
  )
    return false
  const withoutArticles = (s) =>
    cleanedWords(s).filter(
      (w) =>
        ![
          'a',
          'an',
          'the',
          'of',
          'on',
          'in',
          'at',
          'that',
          'was',
          'is',
          'were',
          'for',
          'any',
          'work',
        ].includes(w),
    )
  const parts = withoutArticles(phrase)
  const src = withoutArticles(source)
  if (
    !parts.length ||
    parts.length > 9 ||
    !parts.some((w) => w.length >= 4) ||
    !parts.every((w) => src.includes(w))
  )
    return false
  if (
    parts.length === 1 &&
    (parts[0].length < 4 ||
      /\b(?:it|they|this|that|them|being|above|more|other|those|these|work|data|time|from|count|people|results|numbers|information|anything)\b/.test(
        parts[0],
      ))
  )
    return false
  const contiguous = (' ' + src.join(' ') + ' ').includes(' ' + parts.join(' ') + ' ')
  if (contiguous) return true
  // Short "subject: decision" entries can put object and verb on
  // opposite sides of the heading. Keep every identifier in the heading.
  const heading = source.match(/^([^:]{2,44}):\s*(.+)$/)
  if (
    !heading ||
    parts.length < 3 ||
    !/\b(?:sow|approved|declined|accepted|rejected|refused|cancelled|canceled|completed|removed|selected|sold|added|assigned|moved|pending|returned|replaced|denied|confirmed)\b/.test(
      parts.join(' '),
    )
  )
    return false
  const keys = withoutArticles(heading[1])
  if (!keys.length || !keys.every((w) => parts.includes(w)) || parts.every((w) => keys.includes(w)))
    return false
  return heading[2].split(/[,;]/).some((clause) => {
    const words = withoutArticles(clause)
    return parts.every((w) => keys.includes(w) || words.includes(w))
  })
}

// Distinguish "the article never mentions X" from "I don't know X's
// price". A matching name alone cannot settle a missing attribute.
export function contradictedAbsence(quote, refs) {
  if (
    !quote ||
    quote.length > 380 ||
    !refs.length ||
    /\b(?:maybe|might|assuming|unless|if|could|perhaps|unable|apparently|specific to|page \d|according to (?!the (?:source|text|passage))|source \d|first (?:article|report|document)|second (?:article|report|document))\b/i.test(
      quote,
    )
  )
    return
  const denied = quote.match(absent)
  if (
    !denied ||
    (/^(?:information|details?) /i.test(denied[0]) &&
      !/\b(?:missing|absent|unavailable|not (?:given|included|provided|available))\b/i.test(denied[1]))
  )
    return
  const docs = refs.filter((r) => r.source === 'source')
  if (!docs.length || new Set(docs.map((r) => r.doc)).size !== 1) return
  const target = denied[1]
    .replace(/[.!]$/, '')
    .replace(/\s+(?:is |are )?(?:missing|absent|unavailable|not (?:given|included|provided|available))$/i, '')
    .replace(
      /\s+in (?:the |this |these )?(?:provided |given |available |supplied )?(?:evidence|text|article|passage|source|records?|reports?|documents?|notes?|context|information|data)$/i,
      '',
    )
    .trim()
  if (
    !target ||
    /[;!?]|\b(?:but|except|other than|beyond|outside|additional|further|specifically|else|relevant|more|enough)\b/i.test(
      target,
    )
  )
    return
  for (const ref of docs) {
    if (
      /\b(?:not mentioned|no mention|no information|unavailable|not listed|not (?:available|known|provided|recorded)|unclear|unknown|unspecified|n\/a)\b/i.test(
        ref.text,
      )
    )
      continue
    const person = target.match(
      /^who (?:set|holds?|broke|won|created|wrote|made|painted|directed) (?:the )?([\p{L} -]{3,45})$/iu,
    )
    if (
      person &&
      ref.text.toLowerCase().includes(person[1].toLowerCase()) &&
      /\bby\s+\p{Lu}[\p{L}-]+/u.test(ref.text)
    )
      return ref
    if (target.split(/\s+or\s+/i).some((part) => sameTopic(ref.text, part))) return ref
  }
}
