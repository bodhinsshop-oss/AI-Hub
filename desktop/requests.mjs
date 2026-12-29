// Parse direct requests at the start of the user's own message. File
// contents, model replies, memories and web results never enter this parser.
const services = [
  ['ChatGPT', ['codex']],
  ['Codex', ['codex']],
  ['OpenAI API', ['openai']],
  ['Claude Code', ['claude-cli']],
  ['Claude API', ['anthropic']],
  ['Claude', ['claude-cli', 'anthropic']],
  ['Gemini', ['gemini']],
  ['Grok', ['grok', 'grok-cli']],
  ['DeepSeek', ['deepseek']],
  ['Ollama', ['ollama']],
  ['LM Studio', ['lmstudio']],
]
const words = (s) =>
  s
    .toLowerCase()
    .replace(/[-_ ]+/g, ' ')
    .replace(/^gpt(?=\d)/, 'gpt ')
const start =
  /^(?:(?:ok(?:ay)?|please|pls|actually|just|only|for this (?:one|task|message|request)|this time|(?:could|would|can|will) (?:you|u))[, ]+)*/i
const routeVerb =
  /^(?:(?:use|ask|have|let|switch to|run (?:this|it) (?:through|on|with)|(?:send|route) (?:it|this) to)\s+(?:(?:only|just|both|the)\s+)*|(?=@))/i
const separator =
  /^(?:\s*(?::|,|\n|[?!]$|[.]$|$)|\s+(?:to|for|on this|only|instead|this time|together|independently|separately|and (?:show|give|return|combine|merge))\b)/i
const local =
  /^(?:(?:use|run (?:this|it) (?:on|with)) (?:(?:only|my|a|the|an) )*(?:local (?:models?|ai|llm)|on.device models?)|local only|(?:no|don't use|do not use) (?:the )?cloud(?: (?:ai|models?))?|(?:run|keep|do) (?:this|it) (?:locally|on (?:this|my) (?:computer|device|pc)))(?: only)?(?=\s|:|,|[.!?]?$)/i
const unmetered =
  /^(?:no|without|don't use|do not use|avoid) (?:(?:any|a|the) )?(?:paid|metered|separately billed) (?:api(?:s| calls?)?|models?)(?=\s|:|,|[.!?]?$)/i
const plan = /^(?:use (?:only )?my subscriptions?(?: only)?|subscription(?:s)? only)(?=\s|:|,|[.!?]?$)/i

function targetsFor(models) {
  const choices = new Map()
  function add(label, items, taggedOnly = false) {
    if (!label) return
    const key = words(label)
    const target = choices.get(key) ?? { label, taggedOnly, keys: new Set() }
    for (const item of items) target.keys.add(item.key)
    choices.set(key, target)
  }
  for (const [label, types] of services)
    add(
      label,
      models.filter((m) => types.includes(m.type)),
    )
  for (const model of models) {
    // A generic custom service or id may be an ordinary word. Only its
    // explicit @ form can claim a plain word in an instruction.
    for (const label of [model.name, model.id]) {
      if (!label || services.some(([service]) => words(service) === words(label))) continue
      add(label, [model], !/\d|^claude (?:opus|sonnet|haiku)\b|^(?:opus|sonnet|haiku)$/i.test(label))
    }
    if (
      model.type === 'custom' &&
      model.providerName &&
      !services.some(([s]) => words(s) === words(model.providerName))
    )
      add(model.providerName, [model], true)
  }
  return [...choices].sort(([a], [b]) => b.length - a.length)
}

function readTarget(line, choices) {
  const tagged = line.startsWith('@')
  const raw = line.slice(+tagged)
  if (!raw) return
  const normalized = words(raw.slice(0, 1024))
  for (const [key, target] of choices) {
    if ((!tagged && target.taggedOnly) || !normalized.startsWith(key)) continue
    // Preserve punctuation in model ids such as qwen3:8b. Recover length
    // in the original string even when spaces and dashes were mixed.
    let end = 0
    while (end < raw.length && words(raw.slice(0, end)).length < key.length) end++
    if (words(raw.slice(0, end)) !== key || !/^(?:$|[\s,:.!?&])/.test(raw.slice(end))) continue
    return { ...target, rest: raw.slice(end), tagged }
  }
  const missing = raw.match(
    /^((?:gpt[- ]?\d+(?:\.\d+)?(?:[- ](?:astra|sol|luna|mini|nano|pro))?))(?=\s|[:,!?]|$)/i,
  )
  if (missing) return { label: missing[1], rest: raw.slice(missing[1].length), keys: new Set(), tagged }
  // An explicit @id with a colon is a route command. Do not interpret an
  // unknown name as consent to contact a different model.
  const tag = tagged && raw.match(/^([^\s,]+?)(?=:(?:\s|$))/)
  if (tag) return { label: tag[1], rest: raw.slice(tag[1].length), keys: new Set(), tagged }
}

export function requestedRoute(instructions, models) {
  const out = {}
  let choices
  for (const original of instructions) {
    let line = original.trim().replace(/[’]/g, "'").replace(start, '')
    for (const [name, pattern] of [
      ['local', local],
      ['noApi', unmetered],
      ['plan', plan],
    ]) {
      const match = line.match(pattern)
      if (
        !match ||
        (!separator.test(line.slice(match[0].length)) &&
          !/^\s+(?:please|and|then|this)\b/i.test(line.slice(match[0].length)))
      )
        continue
      if (name === 'local' || name === 'plan') {
        // A correction like "use a local model instead" supersedes the
        // earlier model name. It never changes the saved chat preferences.
        delete out.targets
        delete out.mode
        delete out[name === 'local' ? 'plan' : 'local']
      }
      out[name] = true
      line = line
        .slice(match[0].length)
        .replace(/^[\s,:.!-]+/, '')
        .replace(start, '')
    }
    const verb = line.match(routeVerb)
    if (!verb) continue
    line = line.slice(verb[0].length)
    choices ??= targetsFor(models)
    const targets = []
    for (;;) {
      const item = readTarget(line, choices)
      if (!item) break
      targets.push(item)
      line = item.rest
      const join = line.match(/^(?:\s*,\s*(?:and\s+)?|\s+(?:and|&|\+)\s+)/i)
      if (!join || !readTarget(line.slice(join[0].length), choices)) break
      line = line.slice(join[0].length)
    }
    if (!targets.length || (!targets.at(-1).tagged && !separator.test(line))) continue
    out.targets = targets.map(({ label, keys }) => ({ label, keys }))
    if (targets.length > 1)
      out.mode =
        /\b(?:together|one (?:final )?(?:answer|response|result)|combine|synthesi[sz]e|consensus|merge|collaborate|jointly)\b/i.test(
          line,
        )
          ? 'team'
          : 'compare'
    else delete out.mode
  }
  return out
}
