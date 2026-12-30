import { coefficients, intercept, prior, trees } from './coefficients.mjs'
import { alignWords } from './alignment.mjs'

// Compact, language-level comparison features. There is no vocabulary learned
// from individual documents, no label metadata and no connection to a network.
const filler = new Set(
  'the a an its that this these those they them their have has had do did does there here from with by into out get as from and or either than of in on then would this shall to be is am was were been being will can it also which how where what when who how why use used are some at if i we you your for not based according source passage sources provided information text context answer document documents provided article report reports given summary following said states state says says include includes such example'.split(
    ' ',
  ),
)
const negation =
  /\b(?:no|never|cannot|without|doesn.t|not|isn.t|wasn.t|aren.t|failed|none|neither|didn.t|lacks?|unlike|more|less|first|last|only|all|every|most|majority|higher|lower)\b/gi
const abstaining =
  /\b(?:does not (?:provide|mention|state|give|specify|indicate|say|include)|not (?:provided|stated|mentioned|explicitly|specified|available|enough|clear)|no (?:information|specific|mention|evidence|indication)|insufficient|cannot (?:be |determine|tell)|can't (?:determine|tell)|unclear|unknown|unable to)\b/i
const letters = /[\p{L}\d]+(?:[.’'-][\p{L}\d]+)*%?/gu
const stem = (w) => {
  const lower = w.toLowerCase().replace(/[’']s$/, '')
  if (lower.length <= 4) return lower
  return lower
    .replace(/ies$/, 'y')
    .replace(/(?:ing|ed|es|s)$/, '')
    .replace(/e$/, '')
}
const numeric = (s) =>
  s
    .toLowerCase()
    .replace(/(\d),(?=\d{3}\b)/g, '$1')
    .replace(/\s+(?:percent|per cent)\b/g, '%')
const normalizeNumeric = (v) => v.replace(/(\.\d*?)0+(%|$)/, '$1$2').replace(/\.(%|$)/, '$1')
const amounts = (s) => (numeric(s).match(/\b\d+(?:\.\d+)?%?/g) || []).map(normalizeNumeric)
const terms = (s) => (s.match(letters) || []).map(stem)
const title = /\b[A-Z][A-Za-z'’.-]{2,}/g
const rate = (n, d) => (d ? n / d : 0)
const ratio = (xs, seen) => rate(xs.filter((x) => !seen.has(x)).length, xs.length)
function tuples(xs, n) {
  const out = []
  for (let i = n - 1; i < xs.length; i++) out.push(xs.slice(i - n + 1, i + 1).join(' '))
  return out
}
function consecutive(xs, known) {
  let longest = 0,
    gap = 0
  for (const x of xs) {
    if (known.has(x)) gap = 0
    else longest = Math.max(longest, ++gap)
  }
  return longest
}
function share(xs, set) {
  let count = 0
  for (const x of xs) if (set.has(x)) count++
  return rate(count, xs.length)
}
const split = (s) => (s.match(/[^.!?\n]+(?:[.!?]+|$)/g) || [s]).slice(0, 90)
const keyWords = (xs) => xs.filter((x) => x.length > 2 && !filler.has(x))
function proximity(clauses, sourceSentences) {
  let low = 1,
    sum = 0,
    count = 0
  for (const line of clauses) {
    const words = keyWords(terms(line))
    if (words.length < 3) continue
    let high = 0
    for (const ref of sourceSentences) high = Math.max(high, share(words, ref))
    sum += high
    low = Math.min(low, high)
    count++
  }
  return [count ? low : 0, rate(sum, count)]
}
export function documentSignals(premise, answer) {
  const doc = premise.slice(0, 12000).normalize('NFKC')
  const claim = answer
    .slice(0, 3200)
    .normalize('NFKC')
    .replace(/\[(?:\d{1,3}(?:,\s*)?)+\]|\b(?:sources?|references?|passages?|documents?)\s*#?\d{1,3}\b/gi, '')
  const context = terms(doc),
    words = terms(claim),
    content = keyWords(words)
  const known = new Set(context)
  const missing = content.filter((w) => !known.has(w))
  const names = (claim.match(title) || []).map(stem).filter((w) => !filler.has(w))
  const unseenNames = names.filter((w) => !known.has(w))
  const digits = amounts(claim),
    docNumbers = new Set(amounts(doc))
  const newNumbers = digits.filter((w) => !docNumbers.has(w))
  const negations = (claim.match(negation) || []).map(stem)
  const [minOverlap, meanOverlap] = proximity(
    split(claim),
    split(doc).map((s) => new Set(terms(s))),
  )
  const novelPairs = ratio(tuples(words, 2), new Set(tuples(context, 2)))
  const novelTriples = ratio(tuples(words, 3), new Set(tuples(context, 3)))
  const novelKeyPairs = ratio(tuples(content, 2), new Set(tuples(keyWords(context), 2)))
  const distinct = new Set(content)
  const unseen = new Set(missing)
  const quotes = [...claim.matchAll(/["“]([^“”"\n]{8,240})["”]/g)].map((x) => terms(x[1]).join(' '))
  const normalizedSource = context.join(' ')
  const details = {
    numericAdditions: new Set(newNumbers).size,
    numericFraction: rate(newNumbers.length, digits.length),
    numericClaims: digits.length,
    newYear: +newNumbers.some((n) => /^(?:19|20)\d\d$/.test(n)),
    newPercentage: +newNumbers.some((n) => n.endsWith('%')),
    novelNameCount: new Set(unseenNames).size,
    novelNameRate: rate(unseenNames.length, names.length),
    nameCount: names.length,
    unmatchedContent: unseen.size,
    unmatchedFraction: rate(unseen.size, distinct.size),
    missingTokens: ratio(words, known),
    missingPairs: novelPairs,
    missingTriples: novelTriples,
    missingKeyPairs: novelKeyPairs,
    longestUnmatched: consecutive(content, known),
    missingQualifiers: negations.filter((w) => !known.has(w)).length,
    qualifierCount: negations.length,
    hasAbstention: +abstaining.test(claim),
    unmatchedQuotes: quotes.filter((s) => !normalizedSource.includes(s)).length,
    leastOverlap: minOverlap,
    averageOverlap: meanOverlap,
    repeated: 1 - rate(distinct.size, content.length),
    wordCount: words.length,
    lengthRatio: rate(words.length, context.length),
    unseenLong: missing.filter((w) => w.length >= 7).length,
    sentences: split(claim).length,
  }
  return details
}

// The word model retains only decision thresholds on alignment features.
// Float32 inputs reproduce the training data at each split boundary.
function wordRisk(data) {
  const values = data.map(Math.fround)
  let score = prior
  for (const tree of trees) {
    let node = tree[0]
    while (node.length > 1) node = tree[values[node[0]] <= node[1] ? node[2] : node[3]]
    score += node[0]
  }
  return 1 / (1 + Math.exp(-score))
}
export function alignmentSignals(premise, answer) {
  const tokens = alignWords(premise, answer).map(({ start, end, data }) => ({
    start,
    end,
    risk: wordRisk(data),
  }))
  const sequence = tokens.length ? tokens.map((t) => t.risk) : [0]
  const sorted = [...sequence].sort((a, b) => b - a)
  const peak = sequence.indexOf(sorted[0])
  const total = (xs) => xs.reduce((a, b) => a + b, 0)
  const mean = (xs) => total(xs) / xs.length
  let burst = 0
  for (let i = 0; i < sequence.length; i++) burst = Math.max(burst, total(sequence.slice(i, i + 4)) / 4)
  const localTotal = total(sequence)
  return {
    tokens,
    features: {
      maxLocal: sorted[0],
      meanLocal: mean(sequence),
      peakWindow: mean(sequence.slice(Math.max(0, peak - 2), peak + 3)),
      topThree: mean(sorted.slice(0, 3)),
      upperRange: mean(sorted.slice(0, 10)),
      localCount: sequence.filter((x) => x >= 0.15).length,
      localTotal,
      rootTotal: localTotal / Math.sqrt(sequence.length),
      burst,
    },
  }
}

// This fallback is calibrated for English prose that comes with a source.
// Short records, incomplete excerpts and tasks with tool traces have their own checks.
export function canCompareLine(quote) {
  return (
    !abstaining.test(quote) &&
    !/\b(?:assuming|for example|i think|recommend|it might|hypothetically|probably|suggest(?:ion)?|perhaps|it seems|may be|can't say|not known|i (?:do not|don't) know)\b/i.test(
      quote,
    )
  )
}
export function textOnlyRisk(input) {
  if (input.partial || input.useGuard || input.tools?.length || input.evidence?.length !== 1) return
  const premise = input.evidence[0]?.text,
    answer = input.text
  if (
    typeof premise !== 'string' ||
    typeof answer !== 'string' ||
    premise.length < 440 ||
    premise.length > 12000 ||
    answer.length < 16 ||
    answer.length > 2600 ||
    premise.includes('[…]') ||
    answer.includes('```') ||
    !/[a-z]{3} [a-z]{2}/i.test(answer) ||
    (answer.match(/[a-z]/gi) || []).length < answer.length * 0.52
  )
    return
  const features = documentSignals(premise, answer)
  if (features.wordCount < 5 || features.lengthRatio > 2.5) return
  if (
    /\b(?:brainstorm|recommend|propose|outside (?:knowledge|sources)|personal opinion|make up|hypothetical|infer from|speculate)\b/i.test(
      input.prompt || '',
    )
  )
    return
  if (features.unmatchedContent === 0 && features.numericAdditions === 0) return
  const { features: local, tokens } = alignmentSignals(premise, answer)
  Object.assign(features, local)
  const logit = Object.keys(coefficients).reduce(
    (total, key) => total + features[key] * coefficients[key],
    intercept,
  )
  if (!Number.isFinite(logit)) return
  const value = 1 / (1 + Math.exp(-logit))
  return { value, features, tokens }
}
