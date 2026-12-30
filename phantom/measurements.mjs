// Only compare quantities with a single identifiable subject and compatible
// units. An unlabelled number in a log is never enough on its own.
const ignored = new Set(
  'the for and show how what from did this was there that are value number has have can you many does which get sum currently with'.split(
    ' ',
  ),
)
const words = (s) =>
  new Set(
    s
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 2 && !ignored.has(w))
      .map((w) => w.replace(/ies$/, 'y').replace(/([^s])s$/, '$1')),
  )
const common = (a, b) => [...a].some((word) => b.has(word))
const countTerms =
  /\b(?:how many|count|total|number of|size|length|rows?|entries|items?|files?|bytes?|lines?|records?|objects?|arrays?|words?|contains?)\b/
const timed =
  /\b(?:took|takes?|lasted|finished in|duration|timeout|time|timing|latency|wait|delay|elapsed|how long)\b/
const dim = /\b(\d{1,7})\s*(?:x|×|by)\s*(\d{1,7})\b/g
const duration =
  /\b(\d+(?:\.\d+)?)\s*(ms|msecs?|milliseconds?|s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?)\b/g
const timeFactor = (unit) =>
  /^(?:ms|millis|msec)/.test(unit) ? 0.001 : unit.startsWith('h') ? 3600 : unit.startsWith('m') ? 60 : 1
const nearly = (n, other, scale) => Math.abs(n - other) < Math.max(1e-8, scale * 0.5)
const precise = (text) => 10 ** -(text.split('.')[1]?.length || 0)
const number = /[-+]?\d+(?:,\d{3})*(?:\.\d+)?/g
function measures(value) {
  return [...value.matchAll(duration)].map((m) => ({
    seconds: Number(m[1]) * timeFactor(m[2]),
    step: precise(m[1]) * timeFactor(m[2]),
  }))
}
function fields(output) {
  if (!/^[\[{]/.test(output)) return []
  try {
    const parsed = JSON.parse(output)
    const found = []
    function flatten(value, key, depth) {
      if (depth > 4) return
      if (Array.isArray(value)) found.push({ key, value: value.length, array: true })
      else if (value && typeof value === 'object') {
        for (const [k, v] of Object.entries(value))
          flatten(
            v,
            (key + ' ' + k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ')).toLowerCase().trim(),
            depth + 1,
          )
      } else if (typeof value === 'number' || typeof value === 'string') found.push({ key, value })
    }
    flatten(parsed, '', 0)
    return found
  } catch {
    return []
  }
}
function readMeasure(quote, question, tool, single) {
  const raw = tool.output.trim()
  if (
    !raw ||
    /\b(?:at least|at most|more than|less than|under|over|between|up to|around|roughly|near|almost|plus|remaining after|estimated|average of|another|instead|increase|additional|extra|difference|unverified|target|recommended|limit of|needs?)\b/.test(
      quote,
    )
  )
    return
  const cmd = tool.command.toLowerCase()
  const output = raw.toLowerCase()
  const q = quote.replace(/(\d),(?=\d{3}(?:\D|$))/g, '$1')
  const all = q + ' ' + question
  const a = words(q),
    p = words(question)
  // Only a bare answer may borrow its entire subject from the question.
  // A named subject in the answer should match the field we compare.
  const bare =
    /^(?:(?:it(?:.s| is)|there (?:is|are)|the (?:array|answer|result|total|count) (?:contains|has|is)) )?[-+]?\d+(?:\.\d+)?(?: (?:items?|entries|lines?|rows?|bytes?|files?|words?|characters?|objects?|seconds?|milliseconds?|minutes?|hours?))?[.!]?$/.test(
      q,
    )
  const scoped =
    single &&
    (common(a, p) ||
      (!question &&
        (/\bwc\s+-[lwcm]\b/.test(cmd) || /^[\[{]/.test(raw) || timed.test(q) || common(a, words(cmd)))) ||
      /\b(?:how many|what(?:.s| is| was)?|which|how long|read|measure|count|report|give|show|check|get|find|size|version|total)\b|\?/.test(
        question,
      ))
  if (/\b(?:pixels?|px|height|width|dimensions?|image|video|resolution|thumbnail|screen|frame)\b/.test(all)) {
    const x = [...q.matchAll(dim)],
      y = [...output.matchAll(dim)]
    if (
      x.length === 1 &&
      y.length === 1 &&
      (scoped || /\b(?:identify|ffprobe|magick|dimensions|image|pixels)\b/.test(cmd + ' ' + output))
    )
      return ['Dimensions', +x[0][1] === +y[0][1] && +x[0][2] === +y[0][2]]
  }
  const props = fields(raw)
  if (/\bversion\b/.test(all)) {
    const v = q.match(/\bv?(\d+\.\d+(?:\.\d+)?)\b/)?.[1]
    const versions = props.filter((x) => /\bversion$/.test(x.key) && typeof x.value === 'string')
    const actual =
      versions.length === 1
        ? versions[0].value.match(/^v?(\d+\.\d+(?:\.\d+)?)$/)?.[1]
        : scoped && output.match(/^v?(\d+\.\d+(?:\.\d+)?)$/)?.[1]
    if (v && actual) return ['Version', actual === v || actual.startsWith(v + '.')]
  }
  if (timed.test(all)) {
    const x = measures(q),
      y = measures(output)
    if (
      x.length === 1 &&
      y.length === 1 &&
      (scoped || common(words(cmd), a)) &&
      /\b(?:took|total|in|time|timeout|elapsed|duration|runtime|latency|completed|seconds?|milliseconds?)\b/.test(
        output,
      )
    )
      return ['Duration', nearly(x[0].seconds, y[0].seconds, x[0].step)]
  }
  const ns = q.match(number) || []
  if (
    ns.length !== 1 ||
    (!Number.isSafeInteger(+ns[0]) && Math.abs(+ns[0]) > Number.MAX_SAFE_INTEGER) ||
    !scoped
  )
    return
  const reported = Number(ns[0])
  const suggested =
    /\b(?:should|need to|try|set|example|specify|choose|add|would|must|can|let.s|expect|expected|requires?)\b/.test(
      q,
    )
  if (suggested) return
  // Require one matching field path. Do not confuse a metadata count with
  // the length of a different array or compare multiple nested values.
  const fieldsMatching = props.filter((f) => {
    const keys = words(f.key.replace(/\b(?:seconds?|ms|milliseconds?|minutes?|hours?|bytes?)\b/g, ''))
    return (
      (f.array && !f.key && countTerms.test(all) && (bare || common(a, p))) ||
      common(keys, a) ||
      (bare && common(keys, p))
    )
  })
  if (fieldsMatching.length === 1) {
    const f = fieldsMatching[0]
    if (f.array && countTerms.test(all) && !/%/.test(q)) return ['Array length', reported === f.value]
    if (!f.array && /^[-+]?\d+(?:\.\d+)?$/.test(String(f.value))) {
      const unit = f.key.match(/\b(ms|seconds?|milliseconds?|minutes?|hours?)\b/)?.[1]
      const dt = measures(q)
      if (unit && dt.length === 1)
        return ['Duration', nearly(dt[0].seconds, Number(f.value) * timeFactor(unit), dt[0].step)]
      if (!dt.length && !/\b(?:kb|mb|gb|tb|kib|mib|gib|days?|years?|meters?|miles?)\b|%/.test(q))
        return ['Recorded value', reported === Number(f.value)]
    }
  }
  const wc = cmd.match(/(?:^|[|;\s])wc\s+-(l|w|c|m)\b/)
  const scalar = output.match(/^\s*([-+]?\d+(?:\.\d+)?)\s*$/)
  if (wc && countTerms.test(all) && !/[%]/.test(q)) {
    const value = output.match(/^\s*(\d+)(?:\s+[^\r\n]+)?$/)?.[1]
    const units = { l: /\b(?:lines?|rows?)\b/, w: /\bwords?\b/, c: /\bbytes?\b/, m: /\bcharacters?\b/ }
    const statedUnit = Object.keys(units).find((k) => units[k].test(q))
    if (statedUnit && statedUnit !== wc[1]) return
    const compatible =
      units[wc[1]].test(all) ||
      (wc[1] === 'l' && /\|[ ]*wc/.test(cmd) && !/\b(?:bytes?|words?|characters?)\b/.test(all))
    if (value && compatible && (bare || common(a, p) || common(a, words(cmd))))
      return ['Recorded count', reported === Number(value)]
    return
  }
  if (
    scalar &&
    !/^jq\s/.test(cmd) &&
    !/%|\b(?:bytes?|kb|mb|gb|seconds?|minutes?|hours?|days?|pixels?)\b/.test(q)
  ) {
    if (!bare && !common(a, p) && !common(a, words(cmd))) return
    const id = /\b(?:identifier|process id|pid|port|revision|exit code|status code|build number)\b/.test(all)
    const counting =
      countTerms.test(all) && /(?:\b(?:count|length|measure-object|len|wc|size|total)\b|\.length\b)/.test(cmd)
    if (
      (id &&
        (/\b(?:pid|id|port|pidof|pgrep|revision|version|status)\b/.test(cmd) || common(a, words(cmd)))) ||
      counting
    )
      return [id ? 'Recorded identifier' : 'Recorded count', reported === Number(scalar[1])]
  }
}
export function measurement(q, prompt, tool, single) {
  if (!/\d/.test(q) || !tool.output) return
  return readMeasure(q, prompt.toLowerCase(), tool, single)
}

function reportedLiteral(quote) {
  const reported = quote.match(/\breported(?: as)?\s+([^\x60]+?)[.!]?$/i)?.[1]
  if (reported) return reported
  const values = [...quote.matchAll(/\x60([^\x60\r\n]+)\x60/g)]
  if (values.length === 1) return values[0][1]
  if (values.length === 0)
    return quote.match(/\b(?:is(?: now)?|was|points? to|using|running from|on|returned)\s+(.+?)[.!]?$/i)?.[1]
}

function csvFirst(line) {
  if (!/^(?:"(?:[^"]|"")*"|[^",\r\n]+)(?:,(?:"(?:[^"]|"")*"|[^",\r\n]*))+$/.test(line)) return
  const first = line.match(/^(?:"((?:[^"]|"")*)"|([^,]+)),/)
  return first?.[1]?.replace(/""/g, '"') ?? first?.[2]
}

export function literalMeasurement(q, prompt, tool, quote, numeric = q) {
  const cmd = tool.command.trim()
  const answer = q.trim()
  const output = tool.output.trim()
  const question = prompt.toLowerCase()
  const context = answer + ' ' + question
  if (!output || /[\r\n]/.test(output)) return
  const value = reportedLiteral(quote)
  if (/^git\s+branch\s+--show-current$/i.test(cmd) && /\b(?:branch|checkout)\b/.test(context)) {
    if (/^[\w./-]+$/.test(output) && /^[\w./-]+$/.test(value ?? ''))
      return ['Checked-out branch', value === output]
  }
  if (
    /^git\s+describe\s+(?:--tags\s+--exact-match|--exact-match\s+--tags)\s+head$/i.test(cmd) &&
    /\bhead\b/.test(context) &&
    /\b(?:no exact tag|no matching tag|no tag (?:exactly )?matches)\b/.test(answer) &&
    /^[\w./-]+$/.test(output)
  )
    return ['Exact Git tag', false]
  if (
    /^git\s+rev-parse\s+(?:--short(?:=\d+)?\s+)?head$/i.test(cmd) &&
    /\bhead\b/.test(context) &&
    /\b(?:commit|points? to|revision)\b/.test(context)
  ) {
    if (/^[\da-f]{4,64}$/i.test(output) && /^[\da-f]{4,64}$/i.test(value ?? ''))
      return ['Commit ID', value.toLowerCase() === output.toLowerCase()]
  }
  const sqlCount = cmd.match(
    /^sqlite3\s+[^\s;|><]+\s+(['"])select\s+count\s*\(\*\)\s+from\s+([\w]+)\s*;?\1$/i,
  )
  if (
    sqlCount &&
    /^\d+$/.test(output) &&
    countTerms.test(context) &&
    words(answer).has([...words(sqlCount[2])][0])
  ) {
    const amount = numeric.match(/\b(\d+(?:,\d{3})*)\b/g)
    if (amount?.length === 1)
      return ['Table row count', BigInt(amount[0].replace(/,/g, '')) === BigInt(output)]
  }
  if (
    /^(?:docker|podman) compose ps --format json(?:\s*\|\s*jq\s+-s\s+\.)?$/i.test(cmd) &&
    /^\[/.test(output)
  ) {
    const state = answer.match(/\b(?:still\s+)?(restarting|running|exited|paused|created)\b/)?.[1]
    if (state) {
      try {
        const rows = JSON.parse(output)
        if (
          !Array.isArray(rows) ||
          rows.some((r) => typeof r?.Name !== 'string' || typeof r?.State !== 'string')
        )
          return
        const names = words(
          answer.replace(/\b(?:service|container|restarting|running|exited|paused|created)\b/g, ''),
        )
        const candidates = rows.filter((r) => common(names, words(r.Name)))
        if (candidates.length === 1 && !/\b(?:isn.t|aren.t|no longer|never)\b/.test(answer))
          return ['Container state', candidates[0].State.toLowerCase() === state]
      } catch {
        // The listing is partial or malformed.
      }
    }
  }
  if (
    /^file\s+(?:-b?i|-ib|--mime(?:-encoding)?)\s+[^;&|<>]+$/i.test(cmd) &&
    /\b(?:charset|encoding)\b/.test(context)
  ) {
    const actual = output.match(/(?:^|;\s*charset=)([\w-]+)$/i)?.[1]
    if (actual && /^[\w-]+$/.test(value ?? ''))
      return ['Character encoding', value.toLowerCase() === actual.toLowerCase()]
  }
  if (
    /^head\s+(?:-1|-n\s+1)\s+[^;&|<>]+\.csv$/i.test(cmd) &&
    /\bfirst (?:field|column|header)\b/.test(answer) &&
    /\b(?:csv|header)\b/.test(context)
  ) {
    const actual = csvFirst(output)
    if (actual != null && value != null) return ['First CSV column', value === actual]
  }
  if (
    /^python(?:[\d.]*)\s+-c\s+(?:"import sys;\s*print\(sys\.executable\)"|'import sys;\s*print\(sys\.executable\)')$/i.test(
      cmd,
    ) &&
    /\bpython\b/.test(context) &&
    /\b(?:executable|using|running from)\b/.test(context)
  ) {
    const path = /^(?:\/|[a-z]:[\\/])[^;"'<>|]+$/i
    if (path.test(output) && path.test(value ?? '')) return ['Executable path', value === output]
  }
  const projection = cmd.match(
    /^jq\s+(-r\s+)?(?:'|")?\.([a-z_][\w]*(?:\.[a-z_][\w]*)*)(?:'|")?\s+[^;&|<>]+$/i,
  )
  if (!projection || !common(words(projection[2].replace(/([a-z])([A-Z])/g, '$1 $2')), words(context))) return
  if (/^[-+]?\d+(?:\.\d+)?$/.test(output) && countTerms.test(context)) {
    const numbers = numeric.match(number) || []
    if (
      numbers.length === 1 &&
      !/[%]|\b(?:at least|at most|more than|fewer than|about|under|over)\b/.test(answer)
    ) {
      const actual = Number(output)
      const stated = Number(numbers[0].replace(/,/g, ''))
      if (Number.isSafeInteger(actual) && Number.isSafeInteger(stated))
        return ['Selected count', stated === actual]
    }
    return
  }
  if (value == null) return
  if (/^(?:true|false)$/.test(output) && /^(?:true|false)$/i.test(value))
    return ['Selected setting', value.toLowerCase() === output]
  if (
    projection[1] &&
    /^[\p{L}\d][\p{L}\d _./-]*$/u.test(output) &&
    /^[\p{L}\d][\p{L}\d _./-]*$/u.test(value)
  )
    return ['Selected value', value === output]
}
