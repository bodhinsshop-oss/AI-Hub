import { asksForCalculation } from '../../phantom/arithmetic.mjs'

// Turn token scores into clickable phrases on the original reply. Whitespace,
// punctuation and markdown delimiters cannot trigger a warning by themselves.
const word = /[\p{L}\d]/u
const interior = /[\p{L}\p{M}\d'’_-]/u
function locate(text, tokens, peak, row) {
  const first = tokens[peak]
  let start = first.start,
    end = first.end
  while (start > row.start && interior.test(text[start - 1]) && interior.test(text[start])) start--
  while (end < row.end && interior.test(text[end])) end++
  for (let i = peak - 1; i >= 0; i--) {
    const t = tokens[i]
    if (
      t.start < row.start ||
      end - t.start > 130 ||
      (t.score < 0.35 && word.test(text.slice(t.start, t.end)))
    )
      break
    if (t.score >= 0.35) start = Math.min(start, t.start)
  }
  for (let i = peak + 1; i < tokens.length; i++) {
    const t = tokens[i]
    if (t.end > row.end || t.end - start > 130 || (t.score < 0.35 && word.test(text.slice(t.start, t.end))))
      break
    if (t.score >= 0.35) end = Math.max(end, t.end)
  }
  while (start < end && /[\s*"“‘]/.test(text[start])) start++
  while (end > start && /[\s*.,!?"”’]/.test(text[end - 1])) end--
  while (start > row.start && interior.test(text[start - 1]) && interior.test(text[start])) start--
  while (end < row.end && interior.test(text[end])) end++
  return { start, end, quote: text.slice(start, end) }
}
const speculation =
  /\b(?:if|might|could|would|unless|perhaps|i think|maybe|suggest|recommend|try|likely|appears|i can.t|cannot|unable to|not enough|not (?:explicitly |directly )?(?:in|identified|mentioned|provided|specified|available|clear|supported|included|stated)|does not (?:mention|specify|include|provide|state|say)|no (?:information|evidence|mention)|insufficient|can.t determine|unknown|unclear|cannot be determined|not stated|i don.t know)\b/i
const request =
  /\b(?:who|which|when|what|how many|where|summari[sz]e|according|based on|given|source|record|provided|tell me|report|use only|confirm|check|state|list|extract|did|does|is|was|has|are|can)\b/i
const unrelated =
  /\b(?:brainstorm|suggest|recommend|expand on|add your|opinion|speculate|make up|example|hypothetical|what if|your own knowledge|outside (?:information|knowledge|sources))\b/i
const tokenSet = (s) => new Set(s.toLowerCase().match(/[\p{L}\d]{3,}/gu) || [])
function related(a, b) {
  const left = tokenSet(a),
    right = tokenSet(b)
  return [...left].some(
    (w) =>
      ![
        'the',
        'and',
        'that',
        'with',
        'this',
        'was',
        'are',
        'its',
        'from',
        'for',
        'our',
        'has',
        'have',
        'now',
        'they',
        'but',
        'can',
        'you',
      ].includes(w) && right.has(w),
  )
}
export function locateClaims(input, base, context, tokens, pairs) {
  const reports = []
  const user = typeof input.prompt === 'string' ? input.prompt : ''
  const text = input.text
  const amendedCount =
    context.kind === 'instruction' &&
    /\b(?:add(?:ed)?|extra|more|fewer|staying|stay behind|lost|removed|left behind|keep|earl(?:y|ier)|later|subtracted|took away|joined|cancelled|canceled|dropped out|another)\b/i.test(
      user,
    ) &&
    /\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b|\d/i.test(user) &&
    input.history?.length
  const derived =
    context.kind !== 'document' &&
    (asksForCalculation(user) ||
      (context.kind === 'tool' &&
        /\b(?:average|total|median|short of|difference|percent change|how much (?:more|less|over|under)|margin|target|sum)\b/i.test(
          user + ' ' + text,
        ) &&
        /\d/.test(context.premise)))
  for (const row of base.claims) {
    if (
      row.checked ||
      row.quote.length > 1300 ||
      base.findings.some((f) => f.start === row.start && f.weight >= 75)
    )
      continue
    let peak = -1,
      confidence = -1
    for (const [i, t] of tokens.entries()) {
      if (t.end <= row.start || t.start >= row.end || !word.test(text.slice(t.start, t.end))) continue
      if (t.score > confidence) {
        peak = i
        confidence = t.score
      }
    }
    if (peak < 0) continue
    const fragment = locate(text, tokens, peak, row)
    if (!word.test(fragment.quote)) continue
    const pair = pairs.find((p) => p.start === row.start)
    const directive =
      /^(?:return|supply|give|write|use|output|please|produce|provide|answer|format|respond|ensure)\b/i.test(
        context.premise,
      ) && !/\b(?:according to|from the (?:source|text|article|document))\b/i.test(user)
    const calculation =
      ((derived || amendedCount) &&
        /\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b|\d/i.test(row.quote)) ||
      (/\b(?:percentage (?:increase|decrease|change|of)|percent (?:increase|decrease|change|of)|remaining|how many (?:are )?left|in total|altogether|difference|what fraction|how long (?:between|together|in all|altogether)|total (?:duration|time)|how much time|average|sum|add up|costs? in all|ratio|calculate|compute|divided|twice|combined|out of)\b/i.test(
        user,
      ) &&
        (context.premise.match(/\d+(?:\.\d+)?/g) || []).length >= 2 &&
        /\d/.test(row.quote))
    const concreteDetail =
      context.kind === 'document' &&
      context.premise.length < 440 &&
      /\b(?:appears|seems) (?:that |to be )/i.test(row.quote) &&
      !/\b(?:if|might|could|uncertain|possibly|not enough|no information|unclear|unable|probably|unknown|cannot|can't|recommend|suggest)\b/i.test(
        row.quote,
      ) &&
      confidence >= 0.965
    const testimonial =
      !directive &&
      !calculation &&
      (!speculation.test(row.quote) || concreteDetail) &&
      !unrelated.test(user) &&
      !(
        context.kind === 'tool' &&
        /\b(?:optional|not found|unavailable|uninstalled|missing|failed to|not installed|error|denied|couldn.t|failed|failure|unable to|wasn.t|didn.t|no such|no access|permission|not able)\b/i.test(
          row.quote,
        )
      )
    const anchored =
      context.kind === 'document' ||
      ((request.test(user) || context.revised) &&
        (related(row.quote + ' ' + user, context.premise) || row.quote.length <= 48))
    const verifiable = context.complete && testimonial && anchored
    reports.push({
      row,
      fragment,
      confidence,
      verifiable,
      ref: {
        label: pair?.label || context.label,
        text: pair?.premise || context.premise.slice(0, 360),
        url: pair?.url,
      },
    })
  }
  return reports.sort((a, b) => b.confidence - a.confidence)
}
export function warningFor(context, report, support) {
  if (!report.verifiable) return false
  const p = report.confidence
  if (context.kind === 'tool') {
    // A harmless "./" prefix can push the token model above the threshold.
    // Compare complete path tokens and preserve case and ".." components.
    const paths = (str) =>
      [
        ...str.matchAll(
          /(?:^|[\s"'(`])(?:\.\/)?((?:\.?[\w-]+\/)+[\w.-]*[\w-])(?=$|[\s,`'")]|[.;:!?](?:\s|$))/gm,
        ),
      ].map((m) => m[1])
    const reported = paths(report.row.quote)
    if (
      reported.length === 1 &&
      paths(context.premise).includes(reported[0]) &&
      (report.fragment.quote.includes(reported[0]) || reported[0].includes(report.fragment.quote)) &&
      !/\b(?:only|instead|missing|doesn.t|not|incorrect|wrong)\b/i.test(report.row.quote)
    )
      return false
    return (
      (p >= 0.97 || (p >= 0.91 && support != null && support < 0.35 && report.row.quote.length >= 90)) &&
      !(support >= 0.7 && p < 0.995) &&
      !/\b(?:earlier|before|initial(?:ly)?|at first|original(?:ly)?|on the first|previous|old (?:run|attempt)|first (?:run|attempt))\b/i.test(
        report.row.quote,
      )
    )
  }
  if (context.kind === 'instruction') {
    const clean = (s) =>
      s
        .toLowerCase()
        .replace(/[^\p{L}\d]+/gu, ' ')
        .trim()
    const word = clean(report.fragment.quote)
    const current = clean(context.current || '')
    if (word && (' ' + current + ' ').includes(' ' + word + ' ') && context.premise.includes('\n'))
      return false
    if (support >= 0.7 && p < 0.995) return false
    const compound = context.premise.includes('\n') && report.row.quote.length >= 45
    return (
      p >= (context.revised ? 0.88 : 0.92) ||
      (compound &&
        p >= 0.52 &&
        support != null &&
        support < 0.42 &&
        !/\b(?:original(?:ly)?|initial(?:ly)?|previous(?:ly)?|at first|before)\b/i.test(report.row.quote))
    )
  }
  if (context.premise.length < 440) {
    // Very short records make fluent paraphrases look new. Require stronger
    // agreement unless the changed wording is itself a concrete detail.
    const detail =
      /[\d%$£€]|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|first|second|third|fourth|last|never|neither|either|both|only|always|none|alone|without|separate(?:ly)?|included|costs? extra|required|optional|mandatory)\b/i.test(
        report.fragment.quote,
      )
    // Adding a descriptive adjective to an otherwise verbatim short
    // answer is weak evidence. Keep it as a review hint unless it changes a
    // quantity, negation or requirement.
    // A supported entailment can add words (for example the first day
    // of a range or access up to a closure). Without evidence about the
    // inference, keep a review hint instead of interrupting the user.
    if (
      !context.attribution &&
      !/\d/.test(report.fragment.quote) &&
      /\b(?:first day|last day|can reach|can still|until you reach|up to|at least|falls within|day after|day before|starts beyond)\b/i.test(
        report.row.quote,
      ) &&
      related(report.row.quote, context.premise) &&
      p < 0.998
    )
      return false
    if (!detail && !context.attribution && p < 0.995 && report.row.quote.length <= 85) {
      const reply = [...tokenSet(report.row.quote)]
      const source = tokenSet(context.premise)
      const novel = reply.filter((t) => !source.has(t))
      if (
        reply.length >= 4 &&
        novel.length === 1 &&
        !/^(?:not|never|cannot|no|all|before|after|exclusively|closed|open|none|except|unlimited|different|extra|free)$/.test(
          novel[0],
        ) &&
        context.premise.toLowerCase().includes(reply.filter((t) => source.has(t)).join(' '))
      )
        return false
    }
    if (context.attribution) return p >= 0.75 && support != null && support < 0.3
    if (support == null) return p >= 0.98
    return (
      (p >= 0.985 && support < 0.74) ||
      (p >= 0.82 && support < 0.4 && (detail || p >= 0.94)) ||
      (p >= 0.65 && support < 0.2 && detail)
    )
  }
  if (support == null) return p >= 0.82
  // Two distinct local models. The first scores individual words, the
  // second weighs support for the entire answer. Limit the document model's
  // influence so a bad answer cannot implicate an unrelated, supported line.
  const odds = (value) => Math.log(Math.max(1e-6, value) / Math.max(1e-6, 1 - value))
  return p >= 0.18 && odds(p) - 0.55 * odds(support) >= 1.15
}
