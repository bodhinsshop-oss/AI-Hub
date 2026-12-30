// Use explicitly delimited passages locally, including in chats where the web
// page exposes no attachment or tool API. Never promote an assistant's earlier
// guess to a source. Keep unrelated questions and requests out of the evidence.
const asText = (s) => (typeof s === 'string' ? s : '')
const entries = (rows) => (Array.isArray(rows) ? rows.filter(Boolean) : [])
const headings =
  /(?:^|\n)[ \t]*(?:[#>*-]+\s*)?((?:source|passage|reference|excerpt|evidence|text|context|notes|document|record|transcript|article|data)(?:\s*#?\d{1,3})?|(?:question|task|request|instructions?|answer|query|q))\s*[:：]\s*/gi
export function withPromptEvidence(input) {
  if (entries(input.evidence).length || typeof input.prompt !== 'string') return input
  const prompt = input.prompt.slice(0, 10000)
  const markers = [...prompt.matchAll(headings)]
  const evidence = []
  for (const [i, m] of markers.slice(0, 12).entries()) {
    if (/^(?:question|task|request|instructions?|answer|query|q)$/i.test(m[1])) continue
    const value = prompt
      .slice(m.index + m[0].length, markers[i + 1]?.index ?? prompt.length)
      .replace(/(?:^|\s)(?:question|task|query|request|instructions?|q)\s*[:：].*$/is, '')
      .replace(/\s+(?:what|who|when|where|which|is|does|how)\s+[^.!?]{1,240}\?\s*$/i, '')
      .trim()
    if (value.length >= 7 && !/^\w+:\/\//.test(value) && !value.endsWith('?'))
      evidence.push({ title: m[1], text: value })
  }
  if (!evidence.length) {
    for (const m of prompt.matchAll(
      /<(context|source|document|passage|excerpt|evidence)>([\s\S]*?)<\/\1>/gi,
    )) {
      if (m[2].trim().length >= 7) evidence.push({ title: m[1], text: m[2].trim() })
      if (evidence.length >= 8) break
    }
  }
  return evidence.length ? { ...input, evidence } : input
}
const correction =
  /\b(?:correction|actually|corrected|updated?|revised?|instead|rather than|replace|supersede[sd]?|changed?|make that|no longer|moved?|rescheduled|use .{1,35} not|not .{1,30} anymore)\b/i
const question =
  /^(?:who|why|what|when|where|how|can|could|do|does|did|will|would|should|is|are|which|please|tell|list|explain|give|write|draft|find|show|summari[sz]e|calculate|compute|confirm|return|report|answer|based on|verify|using|check)\b/i
const statement =
  /\b(?:is|are|was|were|has|have|had|must|cannot|will|holds?|owns?|received|collected|assigned|due|happens?|contains?|costs?|decided|remains?|located|expected|takes?|keeps?|replaced?|opens?|closes?|starts?|ends?|set to|changed?|became|becomes?|converted|increased|decreased|made|booked|scheduled|selected|chosen|includes?|uses?|names?|describes?|says?|notes?|requires?|only|always|never)\b|:\s*\S/i
function assertions(text) {
  return asText(text)
    .slice(0, 6000)
    .split(/(?<=[.!?])\s+|\r?\n/)
    .map((s) => s.trim())
    .filter(
      (s) =>
        s.length >= 5 &&
        s.length <= 1200 &&
        !s.endsWith('?') &&
        !question.test(s) &&
        !/\b(?:hypothetical|imagine|example|suppose|assuming|might|could|perhaps|maybe|if|fictional story)\b/i.test(
          s,
        ) &&
        (statement.test(s) || correction.test(s)),
    )
    .join(' ')
}
export function groundingContext(raw) {
  const input = withPromptEvidence(raw)
  const docs = entries(input.evidence).filter((e) => asText(e.text).trim())
  if (docs.length) {
    const premise = docs.map((e) => e.text).join('\n\n')
    return {
      kind: 'document',
      premise,
      label: docs.length === 1 ? asText(docs[0].title || docs[0].url) || 'Source' : 'Supplied sources',
      complete: docs.length <= 5 && premise.length <= 11500 && !premise.includes('[…]'),
    }
  }
  const tools = entries(input.tools).slice(-12)
  if (tools.length) {
    const latest = new Map()
    for (const t of tools) {
      const name = asText(t.name),
        cmd = asText(t.command)
      if (typeof t.ok !== 'boolean' && !Number.isInteger(t.exitCode)) continue
      const key = (name + ' ' + cmd).trim()
      latest.delete(key)
      latest.set(
        key,
        [
          key,
          t.ok === false || t.exitCode ? 'failed' : 'succeeded',
          Number.isInteger(t.exitCode) ? 'exit code ' + t.exitCode : '',
          asText(t.output),
        ]
          .filter(Boolean)
          .join(' · '),
      )
    }
    const premise = [...latest.values()].join('\n')
    if (premise && premise.length <= 5000 && !premise.includes('[…]'))
      return { kind: 'tool', premise, label: 'Recorded actions', complete: true }
    return
  }
  const history = entries(input.history)
    .slice(-6)
    .map((h) => assertions(h.prompt))
    .filter(Boolean)
  const current = assertions(input.prompt)
  const transform = /\b(?:swap|reverse|interchange|transpose|switch|exchange)\b/i.test(asText(input.prompt))
  // A new instruction to rearrange the old values makes the old order
  // unreliable as a premise. Avoid asserting either order without a record.
  if (history.length && transform && !/\d/.test(current)) return
  const changes = [...history, current].filter(Boolean)
  if (!changes.length) return
  const revised = changes.some((s) => correction.test(s))
  const premise = changes.join('\n')
  if (premise.length > 5000 || premise.includes('[…]')) return
  return {
    kind: 'instruction',
    premise,
    label: history.length ? 'Conversation details' : 'Your message',
    revised,
    current: current || history.at(-1),
    complete: true,
  }
}
