// Parse a small arithmetic language. Never execute an expression from a chat.
// Bound input, token count, exponent and precision, including on partial replies.
const literal = /^(?:(?:\d{1,3}(?:,\d{3})+|\d{1,14})(?:\.\d{1,10})?|\.\d{1,10})/
const scalar = /^([$£€]?)([+-]?(?:\d{1,3}(?:,\d{3})+|\d{1,15})(?:\.\d{1,10})?)\s*(%?)$/
const valueOf = (text) => Number(text.replaceAll(',', ''))
const numberNames =
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(
    ' ',
  )
const tensNames = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ')
const compoundNumber = new RegExp(
  '\\b(' + tensNames.join('|') + ')(?:[- ](' + numberNames.slice(1, 10).join('|') + '))?\\b',
  'g',
)
function numberWords(text) {
  return text
    .replace(compoundNumber, (_, tens, ones) =>
      String(10 * (2 + tensNames.indexOf(tens)) + (ones ? numberNames.indexOf(ones) : 0)),
    )
    .replace(/\b[a-z]+\b/g, (word) => (numberNames.includes(word) ? String(numberNames.indexOf(word)) : word))
}
function prepare(text) {
  return numberWords(
    text
      .normalize('NFKC')
      .toLowerCase()
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/[`_]/g, '')
      .replace(/[−–]/g, '-')
      .replace(/[×·]/g, '*')
      .replace(/÷/g, '/'),
  )
    .replace(/\b(?:plus|added to)\b/g, '+')
    .replace(/\bminus\b/g, '-')
    .replace(/\b(?:times|multiplied by)\b/g, '*')
    .replace(/\bdivided by\b/g, '/')
    .replace(/(\d|\))\s*x\s*(?=\d|\()/g, '$1 * ')
    .replace(/\bpercent\b/g, '%')
    .replace(/%\s*of\b/g, '% * ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?]+$/, '')
    .trim()
}
function expression(raw) {
  if (raw.length > 240 || !/[+*/^%-]/.test(raw) || /^\d{4}-\d{1,2}-\d{1,2}$/.test(raw)) return
  const currencies = new Set(raw.match(/[$£€]/g))
  if (currencies.size > 1) return
  let rest = raw.replace(/[$£€](?=\d)/g, '').trim()
  const tokens = []
  while (rest && tokens.length < 70) {
    const tok = rest.match(literal)?.[0] || rest.match(/^[()+*/%^:-]/)?.[0]
    if (!tok) return
    tokens.push(tok)
    rest = rest.slice(tok.length).trimStart()
  }
  if (rest || !tokens.length) return
  let pos = 0,
    operations = 0
  const primary = (depth) => {
    if (depth > 12) return NaN
    const tok = tokens[pos++]
    let n
    if (tok === '(') {
      n = read(1, depth + 1)
      if (tokens[pos++] !== ')') return NaN
    } else if (tok === '-' || tok === '+') n = (tok === '-' ? -1 : 1) * read(3, depth + 1)
    else if (tok && literal.test(tok)) n = valueOf(tok)
    else return NaN
    if (tokens[pos] === '%') {
      pos++
      n /= 100
    }
    return n
  }
  const read = (min, depth) => {
    let acc = primary(depth)
    while (pos < tokens.length && Number.isFinite(acc)) {
      const op = tokens[pos]
      const order = op === '^' ? 3 : op === '*' || op === '/' ? 2 : op === '+' || op === '-' ? 1 : 0
      if (order < min) break
      operations++
      pos++
      const n = read(order + (op === '^' ? 0 : 1), depth + 1)
      if (op === '^' && (!Number.isInteger(n) || Math.abs(n) > 12)) return NaN
      acc =
        op === '+' ? acc + n : op === '-' ? acc - n : op === '*' ? acc * n : op === '/' ? acc / n : acc ** n
      if (Math.abs(acc) > Number.MAX_SAFE_INTEGER) return NaN
    }
    return acc
  }
  const total = read(1, 0)
  if (
    !operations ||
    pos !== tokens.length ||
    !Number.isFinite(total) ||
    Math.abs(total) > Number.MAX_SAFE_INTEGER
  )
    return
  return { total, unit: [...currencies][0] || '', label: raw }
}
function evaluate({ total, unit = '', label, percentage = false, suffix = '' }, result) {
  const answer = result.match(scalar)
  if (!answer || (answer[1] && answer[1] !== unit) || (answer[3] && unit)) return
  const reported = valueOf(answer[2])
  if (
    !Number.isFinite(total) ||
    Math.abs(total) > Number.MAX_SAFE_INTEGER ||
    !Number.isSafeInteger(Math.trunc(reported))
  )
    return
  const v = answer[3] && !percentage ? total * 100 : total
  const error = Math.abs(reported - v)
  const epsilon = Math.max(1e-11, 4 * Number.EPSILON * Math.abs(v))
  const decimals = answer[2].split('.')[1]?.length ?? 0
  const expected =
    label + ' = ' + unit + Number(v.toPrecision(13)) + (answer[3] || (percentage ? '%' : '')) + suffix
  if (error <= epsilon) return { ok: true, expected }
  // Permit conventional rounding to the precision in the answer. An integer
  // that is off by one is still wrong. Do not assume an unstated rounding rule.
  if (error <= 0.5 * 10 ** -decimals + epsilon) return
  return { ok: false, expected }
}
function questionMath(q) {
  const clean = q
    .replace(
      /^(?:please )?(?:(?:can|could|would) you )?(?:what(?:['’]s| is)|calculate|compute|find|give me|tell me|evaluate|solve(?: for)?|work out|how much is|how many is|what does)\s+/,
      '',
    )
    .replace(/\s+(?:equal|come to|add up to)$/, '')
    .replace(/\s*=$/, '')
    .replace(/^(?:the )?(?:value|result) of /, '')
    .trim()
  const direct = expression(clean)
  if (direct) return direct
  const change = clean.match(
    /^(?:the )?(?:percentage|%) (?:change|increase|decrease|growth|drop) from ([$£€]?)(\d+(?:\.\d+)?) to ([$£€]?)(\d+(?:\.\d+)?)$/,
  )
  if (change && +change[2] > 0 && change[1] === change[3]) {
    let total = (100 * (+change[4] - +change[2])) / +change[2]
    if (/(?:decrease|drop)/.test(clean)) total = -total
    return { total, label: clean, percentage: true }
  }
  const ratio = clean.match(/^(\d+(?:\.\d+)?) is what (?:%|percentage) of (\d+(?:\.\d+)?)$/)
  if (ratio && +ratio[2]) return { total: (100 * +ratio[1]) / +ratio[2], label: clean, percentage: true }
  const after = clean.match(
    /^(?:the )?(?:(?:new|final|sale|discounted|total) (?:price|amount|cost|value) (?:of|for|on) )?([$£€]?)(\d+(?:\.\d+)?) (?:after |with |is |was )?(?:(?:a|an) )?(?:(\d+(?:\.\d+)?)%\s*(off|discount|increase|decrease|tax|tip)|(?:increased|decreased|reduced|discounted|raised) by (\d+(?:\.\d+)?)%)$/,
  )
  if (after) {
    const down = /off|discount|decreas|reduc/.test(clean)
    const rate = +(after[3] || after[5]) / 100
    if (!down || rate <= 1)
      return { total: +after[2] * (1 + (down ? -rate : rate)), label: clean, unit: after[1] }
  }
  const listed = clean.match(
    /^(?:the )?(sum|total|product|average|mean|median|difference) (?:of|between) ([\d.,\s$€£-]+(?: and [\d.$€£-]+)?)$/,
  )
  if (listed && !/\d,\d{3}\b/.test(listed[2])) {
    const items = listed[2].split(/,\s*(?:and\s+)?|\s+and\s+/)
    const units = new Set(listed[2].match(/[$£€]/g))
    if (items.length < 2 || items.length > 20 || units.size > 1 || items.some((s) => !scalar.test(s))) return
    const values = items.map((s) => valueOf(s.replace(/[$£€]/g, '')))
    let total = values.reduce((a, b) => a + b, 0)
    if (listed[1] === 'product') total = values.reduce((a, b) => a * b, 1)
    if (listed[1] === 'difference') {
      if (values.length !== 2) return
      total = values[0] - values[1]
      if (total < 0) return
    }
    if (/mean|average/.test(listed[1])) total /= values.length
    if (listed[1] === 'median') {
      values.sort((a, b) => a - b)
      total = (values[(values.length - 1) >> 1] + values[values.length >> 1]) / 2
    }
    return { total, label: clean, unit: [...units][0] || '' }
  }
}
const unitDefinitions = [
  ['length', 0.001, 'mm millimeter millimetre'],
  ['length', 0.01, 'cm centimeter centimetre'],
  ['length', 1, 'm meter metre'],
  ['length', 1000, 'km kilometer kilometre'],
  ['length', 0.0254, 'in inch'],
  ['length', 0.3048, 'ft foot feet'],
  ['length', 0.9144, 'yd yard'],
  ['length', 1609.344, 'mi mile'],
  ['volume', 0.001, 'ml milliliter millilitre'],
  ['volume', 1, 'l liter litre'],
  ['mass', 0.001, 'mg milligram'],
  ['mass', 1, 'g gram'],
  ['mass', 1000, 'kg kilogram'],
  ['mass', 453.59237, 'lb pound'],
  ['time', 1 / 60, 'sec second'],
  ['time', 1, 'min minute'],
  ['time', 60, 'hr hour'],
  ['time', 1440, 'day'],
]
const unitsByName = new Map()
for (const [dimension, factor, names] of unitDefinitions) {
  const measure = { dimension, factor, symbol: names.split(' ')[0] }
  for (const name of names.split(' ')) {
    unitsByName.set(name, measure)
    if (name.length > 2 || /^(?:hr|lb|yd|ft)$/.test(name))
      unitsByName.set(name === 'inch' ? 'inches' : name + 's', measure)
  }
}

// “in” ordinarily introduces a phrase. Accept the spelled-out unit for prose.
unitsByName.delete('in')
const unitPattern = [...unitsByName.keys()].sort((a, b) => b.length - a.length).join('|')
const quantityPattern =
  /(?<![\w.,])([$£€]?)([+-]?(?:\d{1,3}(?:,\d{3})+|\d{1,14})(?:\.\d{1,10})?|[+-]?\.\d{1,10})(?![\d]|[.,]\d)/g
const suffixPattern = new RegExp('^(?:[ -]+)(' + unitPattern + ')\\b')
function prose(text) {
  return numberWords(
    text
      .normalize('NFKC')
      .toLowerCase()
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/[`_]/g, '')
      .replace(/[’]/g, "'")
      .replace(/[−–]/g, '-')
      .replace(/\b([ap])\.\s*m\./g, '$1m')
      .replace(/\bpercent\b/g, '%'),
  )
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?]+$/, '')
}
function amounts(text) {
  return [...text.matchAll(quantityPattern)].map((match) => {
    const start = match.index
    const end = start + match[0].length
    const tail = text.slice(end)
    const measure = suffixPattern.exec(tail)
    return {
      value: valueOf(match[2]),
      raw: match[2],
      currency: match[1],
      percentage: /^\s*%/.test(tail),
      measure: unitsByName.get(measure?.[1]),
      start,
      end,
    }
  })
}
const timePattern = /\b(\d{1,2}):(\d{2})(?:\s*([ap]m))?\b/g
function clocks(text) {
  return [...text.matchAll(timePattern)].map(([raw, hour, minute, period]) => {
    const h = Number(hour)
    const m = Number(minute)
    if (m >= 60 || h > 23 || (period && (h > 12 || h < 1))) return
    return { raw, hour: h, period, value: (period ? (h % 12) + (period === 'pm' ? 12 : 0) : h) * 60 + m }
  })
}
function timeProblem(question, ask) {
  if (
    /\b(?:utc|gmt|[epcm][ds]t|eastern|pacific|central|mountain|time zones?|daylight saving)\b/.test(question)
  )
    return
  const times = clocks(question)
  if (times.some((time) => !time)) return
  const extra = amounts(question.replace(timePattern, ''))
  if (
    times.length === 2 &&
    !extra.length &&
    !!times[0].period === !!times[1].period &&
    /\b(?:from|between)\b/.test(question) &&
    /\b(?:how long|how much time|elapsed time|time difference|duration)\b/.test(ask)
  ) {
    const [start, end] = times.map(({ value }) => value)
    if (end < start && !/\b(?:next day|following day|overnight)\b/.test(question)) return
    const total = end - start + (end < start || /\b(?:next day|following day)\b/.test(question) ? 1440 : 0)
    return { total, measure: unitsByName.get('min'), label: times[1].raw + ' − ' + times[0].raw }
  }
  if (
    times.length === 1 &&
    extra.length === 1 &&
    extra[0].measure?.dimension === 'time' &&
    extra[0].value >= 0 &&
    (/\b(?:lasts?|runs? for|takes?|ends? after)\b/.test(question) ||
      /\b(?:seconds?|minutes?|hours?|days?) (?:before|after) \d{1,2}:\d\d\b/.test(question)) &&
    /\b(?:when .*end|what time|end time|finish time)\b/.test(ask)
  ) {
    const duration = extra[0].value * extra[0].measure.factor
    if (!Number.isInteger(duration)) return
    const subtract = /\b(?:seconds?|minutes?|hours?|days?) before \d{1,2}:\d\d\b/.test(question)
    return {
      clock: (((times[0].value + (subtract ? -duration : duration)) % 1440) + 1440) % 1440,
      label: times[0].raw + (subtract ? ' − ' : ' + ') + duration + ' min',
    }
  }
}
function conversionTarget(ask) {
  const match = ask
    .match(new RegExp('(?:^|\\s)(?:how many|in|to|into|per) (' + unitPattern + ')(?:\\b|$)', 'g'))
    ?.at(-1)
  return unitsByName.get(match?.split(' ').at(-1))
}
function explicitRounding(question) {
  const rounding = question.match(
    /(?:[,.;]\s*|\s+)(?:round(?:ed)?(?: (?:it|the answer|the result))? to (?:the )?)(nearest (?:whole (?:number|dollar|minute)|integer|tenth|hundredth|thousandth|ten|hundred|thousand|\d+)|\d+ decimal places?)$/,
  )
  if (!rounding) return { question }
  const descriptor = rounding[1]
  const increments = {
    tenth: 0.1,
    hundredth: 0.01,
    thousandth: 0.001,
    ten: 10,
    hundred: 100,
    thousand: 1000,
  }
  const decimals = descriptor.match(/^(\d+) decimal places?$/)
  const place = descriptor.replace(/^nearest /, '')
  const step = decimals
    ? 10 ** -Number(decimals[1])
    : (increments[place] ?? (/^\d+$/.test(place) ? Number(place) : 1))
  if (step < 1e-10 || step > 1e9) return
  return { question: question.slice(0, rounding.index).replace(/[,.?!]+$/, ''), step }
}
function correctedProblem(question) {
  // A correction must explicitly replace one amount. Keep the original unit.
  return question.replace(
    /([$£€]?\d(?:[\d.,]*\d)?(?: [a-z]+)?)(?: \((?:actually|correction:) ([$£€]?\d(?:[\d.,]*\d)?(?: [a-z]+)?)\)|, (?:actually|correction:) ([$£€]?\d(?:[\d.,]*\d)?(?: [a-z]+)?)(?=,))/g,
    (original, old, inline, after) => {
      const [base] = amounts(old)
      const [next] = amounts(inline || after)
      if (!base || !next || (next.currency && next.currency !== base.currency)) return original
      const oldSuffix = old.slice(base.end)
      const newSuffix = (inline || after).slice(next.end)
      if (
        newSuffix &&
        oldSuffix &&
        newSuffix !== oldSuffix &&
        (!base.measure || next.measure !== base.measure)
      )
        return original
      return base.currency + next.raw + (newSuffix || oldSuffix)
    },
  )
}
// Follow an explicitly stated opening balance and subsequent deltas in order.
// No inference across distinct nouns, exchanges, unstated fees or midpoints.
function balance(question, line) {
  if (
    !/\b(?:remain(?:s|ing)?|left|balance|how many (?:are there|do .+ have) now|how much .+ now)\b/.test(
      question,
    ) ||
    /\b(?:each|per|except|fee|an? additional fee|another account|between|rate|average|including|excluding|assume|if|estimate|roughly|first step|different|new balance of|before|worth|times)\b|[%*/=]/.test(
      question,
    )
  )
    return
  if (
    !/^\s*[$€£]?[+-]?[\d.,]+(?:\s+[a-z]+){0,3}$/.test(line) &&
    !/\b(?:answer|remain(?:ing|s)?|balance|left|final|result|now (?:has|have)|total|shortfall)\b/.test(line)
  )
    return
  const entries = amounts(question)
  if (
    entries.length < 3 ||
    entries.length > 7 ||
    entries.some((e) => e.measure || e.percentage || e.value < 0 || e.value > 1e9)
  )
    return
  if (new Set(entries.map((e) => e.currency)).size !== 1) return
  const first = entries[0]
  if (
    !/\b(?:start(?:ed|s)? (?:with|at)|had|has|began with|begin(?:s)? with|initially (?:had|has)|opening balance (?:is|was|of))\s*$/.test(
      question.slice(0, first.start),
    )
  )
    return
  const noun = (e) =>
    question
      .slice(e.end)
      .match(/^ ([a-z]+)\b/)?.[1]
      ?.replace(/s$/, '')
  const name = noun(first)
  let total = first.value,
    label = String(total)
  for (let i = 1; i < entries.length; i++) {
    const entry = entries[i]
    const verb = question.slice(entries[i - 1].end, entry.start)
    const delta =
      /\b(?:add(?:ed|s)?|gain(?:ed|s)?|earn(?:ed|s)?|receiv(?:ed|es|e)|deposit(?:ed|s)?|collect(?:ed|s)?|got|buy|buys|bought|picked up)\s*$/.test(
        verb,
      )
        ? 1
        : /\b(?:use[ds]?|los(?:es|t|e)|sell|sells|sold|give|gives|gave|gave away|donate[ds]?|spend|spends|spent|withdrew|withdraws?|send|sends|sent|ship(?:ped|s)?|remove[ds]?|discard(?:ed|s)?)\s*$/.test(
              verb,
            )
          ? -1
          : 0
    const subject = noun(entry)
    if (
      !delta ||
      (subject && subject !== name && !/^(?:and|then|more|away|out|of)$/.test(subject)) ||
      /\b(?:she|he|another|they|friend|neighbor|partner|someone)\b/.test(
        verb.replace(/^\s*\w+/, '').replace(/^(?:[, ]+)(?:and )?(?:then )?/, ''),
      )
    )
      return
    total += delta * entry.value
    label += (delta > 0 ? ' + ' : ' − ') + entry.value
  }
  if (total < 0 && !/\b(?:negative|shortfall|deficit|overdrawn|balance)\b/.test(question)) return
  return { total, label, unit: first.currency }
}

function wordProblem(question) {
  if (
    /\b(?:each way|starting at|at least|at most|at minimum|at maximum|approximately|roughly|estimate|exchange rate|currency exchange|interest|depending|unknown|somewhere|either|excluding|except|extra charge|another fee|unless|could be|might be|would vary|different sizes)\b/.test(
      question,
    ) ||
    (/\b(?:tax|tips?|fees?|charges?)\b/.test(
      question.replace(/\b(?:before|without|excluding) (?:any )?(?:tax|tips?|fees?|charges?)\b/g, ''),
    ) &&
      !/%/.test(question))
  )
    return
  const ask =
    question.match(
      /\b(?:how (?:many|much|long|far)|what(?:'s| is| was| fraction| percentage| percent| time| volume| do| will)|when (?:does|will|did)|convert)\b[^?]*$/,
    )?.[0] || question
  if (question.includes(':') && clocks(question).length) return timeProblem(question, ask)

  const entries = amounts(question)
  const [x, y, z] = entries
  if (!x || entries.length > 3 || entries.some(({ value }) => value < 0 || value > 1e12)) return
  const currencySet = new Set(entries.map(({ currency }) => currency).filter(Boolean))
  if (currencySet.size > 1) return
  const currency = [...currencySet][0] || ''
  const target = conversionTarget(ask)
  const result = (total, label, measure) => {
    if (target && measure && target.dimension !== measure.dimension) return
    if (target && measure)
      return {
        total: (total * measure.factor) / target.factor,
        unit: currency,
        measure: target,
        label:
          target === measure
            ? label
            : label + ' (' + measure.symbol + ', converted to ' + target.symbol + ')',
      }
    return { total, unit: currency, measure, label }
  }
  const percent = (total, label) => ({ total, label, percentage: true })
  const between = question.slice(x.end, y?.start)
  const before = question.slice(0, x.start)
  const after = y ? question.slice(y.end) : ''
  const wantsPercent = /\b(?:percentage|fraction)\b|%/.test(ask)
  const wantsRemaining = /\b(?:left|remains?|remaining|balance|outstanding)\b/.test(ask)
  const wantsTotal =
    /\b(?:total|altogether|combined|in all|gross|volume|how far|how long|how much.*(?:need|pay)|how many)\b/.test(
      ask,
    )
  const per = /\b(?:each|per|apiece|every)\b/
  const groupOf = /\b(?:groups?|boxes|bags|packs|rows|sets|sheets|crates|batches) of\s*$/
  const sameMeasure = x.measure && y?.measure && x.measure.dimension === y.measure.dimension
  const yInX = sameMeasure ? (y.value * y.measure.factor) / x.measure.factor : y?.value

  if (!y) {
    if (x.measure && target && !currency && !x.percentage && /\b(?:convert|in|to|into)\b/.test(ask))
      return {
        ...result(x.value, String(x.value), x.measure),
        source: x,
      }
    return
  }

  if (z) {
    if (currency || entries.some(({ measure, percentage }) => measure || percentage)) return
    const tail = question.slice(y.end, z.start)
    if (wantsTotal && groupOf.test(between) && /\b(?:plus|and another)\s*$/.test(tail))
      return result(x.value * y.value + z.value, x.value + ' × ' + y.value + ' + ' + z.value)
    if (
      /\b(?:how many more|shortfall|additional .*needed)\b/.test(ask) &&
      /\b(?:need|require)\b/.test(before) &&
      /\b(?:have|own)\s*$/.test(between) &&
      groupOf.test(tail) &&
      x.value >= y.value * z.value
    )
      return result(x.value - y.value * z.value, x.value + ' − ' + y.value + ' × ' + z.value)
    if (
      x.value === 2 &&
      /\b(?:average|mean)\b/.test(ask) &&
      /\band\s*$/.test(tail) &&
      /^ [a-z]+ (?:have|hold|contain)\s*$/.test(between)
    )
      return result((y.value + z.value) / x.value, '(' + y.value + ' + ' + z.value + ') ÷ ' + x.value)
    return
  }

  if (x.percentage !== y.percentage) {
    const rate = x.percentage ? x : y
    const base = x.percentage ? y : x
    if (rate.currency || rate.measure) return
    const label = base.value + ' × ' + rate.value + '%'
    const lower = /\b(?:off|discount|reduc(?:e|ed|tion)|decreas(?:e|ed))\b/.test(question)
    const higher = /\b(?:tax|tip|markup|increase)\b/.test(question)
    if ((lower && higher) || (lower && rate.value > 100)) return
    if (/\b(?:how much .*save|what .*savings|amount of (?:the )?(?:tax|tip|discount))\b/.test(ask))
      return result((base.value * rate.value) / 100, label, base.measure)
    if ((lower || higher) && /\b(?:price|total|cost|pay|balance|value|after)\b/.test(ask))
      return result(
        base.value * (1 + ((lower ? -1 : 1) * rate.value) / 100),
        base.value + (lower ? ' − ' : ' + ') + label,
        base.measure,
      )
    return
  }
  if (x.percentage || y.percentage) return

  if (wantsPercent) {
    if (!x.value && !y.value) return
    if (/\bout of\s*$/.test(between) && y.value && x.value <= y.value && !currency)
      return percent((100 * x.value) / y.value, x.value + ' ÷ ' + y.value + ' × 100')
    if (/\b(?:change|increase|decrease|drop|growth)\b/.test(ask) && x.value) {
      let delta
      if (/\bfrom\s*$/.test(before) && /^\s+to\s*$/.test(between)) delta = y.value - x.value
      if (/\b(?:added|increased by|rose by)\s*$/.test(between)) delta = y.value
      if (/\b(?:removed|decreased by|fell by)\s*$/.test(between)) delta = -y.value
      if (
        delta === undefined ||
        (/\b(?:increase|growth)\b/.test(ask) && delta < 0) ||
        (/\b(?:decrease|drop)\b/.test(ask) && delta > 0)
      )
        return
      return percent(
        (100 * (/\b(?:decrease|drop)\b/.test(ask) ? -delta : delta)) / x.value,
        'percent change from ' + x.value + ' to ' + (x.value + delta),
      )
    }
    if (
      wantsRemaining &&
      x.value >= y.value &&
      x.value > 0 &&
      /\b(?:used|spent|paid|removed)\s*$/.test(between)
    )
      return percent(
        (100 * (x.value - y.value)) / x.value,
        '(' + x.value + ' − ' + y.value + ') ÷ ' + x.value + ' × 100',
      )
    if (
      x.value &&
      /(?:%|percentage) of\s*$/.test(before) &&
      /\b(?:if|when|given|with)\b/.test(between) &&
      !currency
    )
      return percent((100 * y.value) / x.value, y.value + ' ÷ ' + x.value + ' × 100')
    return
  }

  if (
    sameMeasure &&
    !currency &&
    /\bhow many times as (?:long|high|wide|heavy|large|far)\b/.test(ask) &&
    /\band\b/.test(between) &&
    x.value > 0 &&
    yInX > x.value &&
    /\b(?:model|miniature|scale replica)\b/.test(before) &&
    /\b(?:real|actual|full-size)\b/.test(between)
  )
    return result(yInX / x.value, yInX + ' ÷ ' + x.value)

  if (wantsRemaining) {
    const subtract =
      /\b(?:used|spent|paid|lost|removed|took away|gave away|sold|shipped|completed|finished|discarded|delivered|ate|used up|deleted|took out|poured out)\s*$/.test(
        between,
      )
    const reverses = /\b(?:take away|subtract|remove|deduct)\s*$/.test(before) && /\bfrom\s*$/.test(between)
    const of = /^(?:\s+out)?\s+of\s*$/.test(between)
    if ((x.measure && y.measure && !sameMeasure) || /\b(?:per|each|every|simultaneously)\b/.test(question))
      return
    if ((of || reverses) && yInX >= x.value)
      return result(yInX - x.value, yInX + ' − ' + x.value, x.measure || y.measure)
    if (subtract && x.value >= yInX)
      return result(x.value - yInX, x.value + ' − ' + yInX, x.measure || y.measure)
    if (
      currency &&
      /\b(?:got back|received|earned|added|deposited)\s*$/.test(between) &&
      /\b(?:had|started with|balance is|balance was)\s*$/.test(before)
    )
      return result(x.value + y.value, x.value + ' + ' + y.value)
    return
  }

  if (
    /\b(?:how many|how much|how long)\b/.test(ask) &&
    /\b(?:split|divid(?:e|ed)|cut|share(?:d)?|distribute(?:d)?)\b/.test(question) &&
    /\b(?:equal(?:ly)?|evenly)\b/.test(question) &&
    per.test(ask)
  ) {
    const reverse = /\b(?:split|share(?:d)?)\s*$/.test(between) && /\bevenly\b/.test(after)
    const normal = /\b(?:among|across|between|into|by)\s*$/.test(between)
    if (reverse && !x.measure && !x.currency && x.value > 0)
      return result(y.value / x.value, y.value + ' ÷ ' + x.value, y.measure)
    if (normal && !y.measure && !y.currency && y.value > 0)
      return result(x.value / y.value, x.value + ' ÷ ' + y.value, x.measure)
    return
  }

  const container = ask.match(
    /\bhow many (boxes|bags|containers|bins|buses|vehicles|trips|packs|packages|shelves|cartons|crates|vans|trucks|boats|batches|trays|bottles|jars|buckets|racks|pallets|pages|cases|tins|rows|groups|tables|teams|rooms|cars|cabins|cans|loads|baskets|envelopes|bundles)\b/,
  )
  if (
    !currency &&
    !x.measure &&
    !y.measure &&
    y.value > 0 &&
    Number.isInteger(x.value) &&
    Number.isInteger(y.value) &&
    /\b(?:fits?|holds?|capacity of)\s*$/.test(between) &&
    container &&
    /\b(?:need(?:ed)?|require(?:d)?)\b/.test(ask)
  ) {
    const capacity = result(Math.ceil(x.value / y.value), 'round up ' + x.value + ' ÷ ' + y.value)
    return { ...capacity, countNoun: container[1] }
  }

  // Capacity problems with uncertain order or constraints should never fall
  // through to the multiplication rule used for buying several packs.
  if (container && /\b(?:need(?:ed)?|require(?:d)?|at least|minimum)\b/.test(ask)) {
    if (
      !currency &&
      !x.measure &&
      !y.measure &&
      x.value > 0 &&
      Number.isInteger(x.value) &&
      Number.isInteger(y.value) &&
      /\b(?:holds?|fits?|capacity of)\s*$/.test(before) &&
      /\b(?:pack|carry|move|seat|fit|transport|store|deliver|for)\s*$/.test(between) &&
      !/\b(?:extra|reserve|left|remaining|empty|half|spare|already)\b/.test(question)
    )
      return {
        ...result(Math.ceil(y.value / x.value), 'round up ' + y.value + ' ÷ ' + x.value),
        countNoun: container[1],
      }
    return
  }

  if (currency && /\b(?:price|cost|rate) per\b/.test(ask) && x.currency !== y.currency) {
    const price = x.currency ? x : y
    const count = x.currency ? y : x
    if (!count.value || !/\b(?:costs?|for)\b/.test(between)) return
    if (target && count.measure?.dimension !== target.dimension) return
    const divisor = target ? (count.value * count.measure.factor) / target.factor : count.value
    return result(price.value / divisor, price.value + ' ÷ ' + divisor)
  }

  if (
    sameMeasure &&
    !currency &&
    /\b(?:altogether|in total|combined|in all)\b/.test(ask) &&
    /\b(?:and|then|plus)\b/.test(between) &&
    !/\b(?:back|return|toward|left|right|overlap|lost|shorter|fewer)\b/.test(question)
  )
    return result(x.value + yInX, x.value + ' + ' + yInX, x.measure)

  const rateTime =
    /\b(?:an?|per|every) (?:hour|minute|second|day)\b/.test(between) && y.measure?.dimension === 'time'
  if (rateTime && wantsTotal && (x.measure || currency)) {
    const unit = between.match(/\b(?:an?|per|every) (hour|minute|second|day)\b/)[1]
    const count = (y.value * y.measure.factor) / unitsByName.get(unit).factor
    return result(x.value * count, x.value + ' × ' + count, x.measure)
  }

  if (
    wantsTotal &&
    x.measure &&
    !y.measure &&
    !currency &&
    /\brepeats?\s*$/.test(between) &&
    /^ times\b/.test(after) &&
    x.measure.dimension === 'time'
  )
    return result(x.value * y.value, x.value + ' × ' + y.value, x.measure)

  if (
    wantsTotal &&
    !x.measure &&
    y.measure &&
    !currency &&
    /^[ -]+$/.test(between) &&
    /^\s*[a-z]+(?:s|es)\s/.test(after.slice(after.match(suffixPattern)?.[0].length)) &&
    target
  )
    return result(x.value * y.value, x.value + ' × ' + y.value, y.measure)

  if (
    wantsTotal &&
    /\b(?:sold|used|gave away|removed)\b/.test(between) &&
    /^\s+(?:half|halves|thirds?|quarters?|fourths?|fifths?|sixths?|eighths?) of (?:them|it|the)\b/.test(after)
  ) {
    const denominator = /\bhal(?:f|ves)\b/.test(after)
      ? 2
      : /\bthird/.test(after)
        ? 3
        : /\b(?:quarter|fourth)/.test(after)
          ? 4
          : /\bfifth/.test(after)
            ? 5
            : /\bsixth/.test(after)
              ? 6
              : 8
    const action =
      question.slice(y.end).includes('of') && between.match(/\b(sold|used|gave away|removed)\s*$/)?.[1]
    if (action && ask.includes(action.replace(/^sold$/, 'sell')) && y.value <= denominator)
      return result(
        (x.value * y.value) / denominator,
        x.value + ' × ' + y.value + ' ÷ ' + denominator,
        x.measure,
      )
  }

  if (
    !wantsTotal ||
    (x.measure && y.measure) ||
    (x.currency && y.currency) ||
    /\b(?:divide|split|share|distribute|evenly|equally|left|remain|fit|capacity|overlap|more than|less than|at most)\b/.test(
      question,
    )
  )
    return
  if (
    groupOf.test(between) ||
    (!x.currency &&
      /\b(?:with|containing|holding|at|of|costs?|holds?|contains?)\s*$/.test(between) &&
      per.test(after) &&
      !per.test(ask)) ||
    (!y.currency && per.test(between) && /\bfor\s*$/.test(between) && !per.test(ask))
  )
    return result(x.value * y.value, x.value + ' × ' + y.value, x.measure || y.measure)
}
function report(result, line, step) {
  if (result.clock !== undefined) {
    const times = clocks(line)
    if (times.length !== 1 || !times[0] || amounts(line.replace(timePattern, '')).length) return
    const answer = times[0]
    const clock = result.clock
    if (
      !answer.period &&
      answer.hour >= 1 &&
      answer.hour <= 12 &&
      clock >= 720 &&
      answer.value % 720 === clock % 720
    )
      return
    return {
      ok: answer.value === clock,
      expected:
        result.label +
        ' = ' +
        String(Math.floor(clock / 60)).padStart(2, '0') +
        ':' +
        String(clock % 60).padStart(2, '0'),
    }
  }
  if (clocks(line).length) return
  let candidates = amounts(line)
  if (!candidates.length) return
  if (result.source && candidates.length === 2) {
    const [source, answer] = candidates
    if (
      source.value === result.source.value &&
      source.measure === result.source.measure &&
      /\b(?:equals|is|converts? to|comes to)\b|=/.test(line.slice(source.end, answer.start))
    )
      candidates = [answer]
  }
  if (result.countNoun && candidates.length > 1) {
    const count = candidates.filter(({ end }) => line.slice(end).startsWith(' ' + result.countNoun))
    if (count.length === 1) candidates = count
  }
  if (result.percentage) candidates = candidates.filter(({ percentage }) => percentage)
  else if (result.unit)
    candidates = candidates.filter(
      ({ currency }) => currency === result.unit || (!currency && candidates.length === 1),
    )
  else if (result.measure) {
    const measured = candidates.filter(({ measure }) => measure?.dimension === result.measure.dimension)
    if (measured.length) candidates = measured
  }
  if (
    candidates.length > 1 &&
    !result.unit &&
    !result.percentage &&
    !result.measure &&
    /\b(?:there (?:are|will be)|you(?:'ll need| need| can)|it takes)\b/.test(
      line.slice(0, candidates[0].start),
    ) &&
    /\b(?:for|to hold|to fit|to carry)\b/.test(line.slice(candidates[0].end, candidates[1].start))
  )
    candidates = candidates.slice(0, 1)
  if (candidates.length !== 1) return
  const answer = candidates[0]
  if (answer.measure && (!result.measure || answer.measure.dimension !== result.measure.dimension)) return
  if ((answer.percentage && !result.percentage) || (answer.currency && answer.currency !== result.unit))
    return
  const { label, measure, ...comparison } = result
  let total = comparison.total
  if (step) total = Math.sign(total) * (Math.floor(Math.abs(total / step) + 0.5 + 4 * Number.EPSILON) * step)
  if (measure && answer.measure) total = (total * measure.factor) / answer.measure.factor
  const suffix = (answer.measure || measure)?.symbol
  const expectedLabel =
    answer.measure && measure && answer.measure !== measure
      ? label + ' (converted from ' + measure.symbol + ' to ' + answer.measure.symbol + ')'
      : label
  return evaluate(
    { ...comparison, total, label: expectedLabel, suffix: suffix ? ' ' + suffix : '' },
    answer.currency + answer.raw + (answer.percentage ? '%' : ''),
  )
}

function suppliedExpression(line) {
  const equation = line
    .replace(
      /(?:,?\s+(?:so|which means|giving|making|so that|therefore|and thus|hence)\s+|;\s*).{1,140}$/,
      '',
    )
    .replace(
      /^(?:so|therefore|thus|then|hence|we get|that gives us|the result is|calculation|total)[,:]?\s+/,
      '',
    )
    .match(/^(.+?)\s*(?:=|\bequals\b|\bis\b|\bcomes to\b)\s*([$£€]?[+-]?[\d,.]+\s*%?)$/)
  if (!equation) return
  const result = expression(equation[1].trim())
  if (result) return evaluate(result, equation[2].trim())
}

function integerDivision(question, line) {
  const division = prepare(question).match(
    /^(?:calculate |find |compute |what (?:is|are) )?(?:the )?(?:whole-number |integer )?quotient(?: and remainder)? of (\d{1,12})\s*\/\s*(\d{1,12})$/,
  )
  if (!division || !Number(division[2])) return
  const numerator = Number(division[1])
  const denominator = Number(division[2])
  const quotient = Math.floor(numerator / denominator)
  const remainder = numerator % denominator
  const reported = amounts(line.split(/(?:\bequals\b|=)/).at(-1))
  const [givenQuotient, givenRemainder] = reported
  if (
    givenQuotient &&
    givenRemainder &&
    /\b(?:remainder|with .*left over)\b/.test(line) &&
    !/\b(?:negative|minus|rounded)\b/.test(line) &&
    reported.length === 2 &&
    givenQuotient.value >= 0 &&
    givenRemainder.value >= 0 &&
    Number.isInteger(givenQuotient.value) &&
    Number.isInteger(givenRemainder.value)
  )
    return {
      ok: givenQuotient.value === quotient && givenRemainder.value === remainder,
      expected: numerator + ' ÷ ' + denominator + ' = ' + quotient + ' remainder ' + remainder,
    }
}

// Unit symbols are parsed from a fixed vocabulary. Quantities in a ratio
// cancel their common dimension; a time divided by a time cannot be an hour.
function unitEquation(line) {
  if (!/[=]| equals /.test(line) || /\b(?:per|rate|remainder|each|rounded|approximately)\b/.test(line)) return
  const match = line.match(
    /(?:^|[,;:]\s*(?:and |so |thus |therefore )?)(\d+(?:\.\d+)?)\s*([a-z]+)\s*([+×*/÷-])\s*(\d+(?:\.\d+)?)\s*([a-z]+)\s*(?:=|equals)\s*(\d+(?:\.\d+)?)\s*([a-z]*)$/,
  )
  if (!match) return
  const [, a, unit1, op, b, unit2, answer, unit3] = match
  const x = unitsByName.get(unit1),
    y = unitsByName.get(unit2),
    z = unitsByName.get(unit3)
  if (!x || !y || x.dimension !== y.dimension || (unit3 && !z)) return
  if ((op === '/' || op === '÷') && +b > 0) {
    const total = (+a * x.factor) / (+b * y.factor)
    const label = a + ' ' + unit1 + ' ÷ ' + b + ' ' + unit2
    if (z) return { ok: false, expected: label + ' = ' + Number(total.toPrecision(10)) + ' (unitless)' }
    return evaluate({ total, label }, answer)
  }
  if (!z || z.dimension !== x.dimension || (op !== '+' && op !== '-')) return
  const total = (+a * x.factor + (op === '+' ? 1 : -1) * +b * y.factor) / z.factor
  return evaluate(
    { total, label: a + ' ' + unit1 + ' ' + op + ' ' + b + ' ' + unit2, suffix: ' ' + unit3 },
    answer,
  )
}

function divisionWithGroups(question, line) {
  if (!/\b(?:remainder|left over|as many|complete groups?|full (?:boxes|bags|groups))\b/.test(question))
    return
  const sizes = amounts(question)
  if (
    sizes.length !== 2 ||
    sizes.some(
      (s) => s.measure || s.percentage || s.currency || !Number.isSafeInteger(s.value) || s.value < 1,
    )
  )
    return
  const [total, size] = sizes.map((n) => n.value)
  const container = question
    .slice(0, sizes[1].start)
    .match(
      /\b(piles|stacks|groups|packs|sets|rows|bags|boxes|teams|bundles|batches|tables|trays|crates) of\s*$/,
    )
  if (
    !container ||
    /\b(?:already|extra|reserved|removed|put aside|another|at most|at least|added|more than|also)\b/.test(
      question,
    )
  )
    return
  const answer = line.match(
    /\b(\d+)\s+(?:full |complete )?(piles|stacks|groups|packs|sets|rows|bags|boxes|teams|bundles|batches|tables|trays|crates)\b/,
  )
  const leftover = line.match(
    /\b(\d+)\s+(?:[a-z]+\s+)?(?:will (?:be )?|are |is )?(?:left over|remaining)\b|\bremainder (?:of |is )?(\d+)\b/,
  )
  const results = []
  if (
    answer &&
    answer[2] === container[1] &&
    /\b(?:full|made|form|make|total|can|possible|fit|fill|there (?:are|will be))\b/.test(line)
  )
    results.push(+answer[1] === Math.floor(total / size))
  if (leftover) results.push(+(leftover[1] || leftover[2]) === total % size)
  if (!results.length) return
  return {
    ok: results.every(Boolean),
    expected: total + ' ÷ ' + size + ' = ' + Math.floor(total / size) + ' remainder ' + (total % size),
  }
}

// Recalculate a repeated quantity only when the user changes the number
// of containers, gives an explicit per-container amount, and asks for a total.
export function updatedQuantity(history, prompt) {
  if (!history?.length || typeof prompt !== 'string' || prompt.length > 400) return
  const previous = history.at(-1)?.prompt
  if (typeof previous !== 'string' || previous.length > 320) return
  const old = prose(previous),
    update = prose(prompt)
  if (
    /\b(?:except|overlap|extra|including|excluding|plus|minus|half|per person|varies|different|already|only some|instead of|left|additional)\b/.test(
      old + ' ' + update,
    )
  )
    return
  const initial = old.match(
    /\b(\d+)\s+([a-z]{2,}s)\s+(?:with|at|containing|holding|of)\s+(\d+)\s+([a-z]{2,}s)\s+(?:each|apiece)\b/,
  )
  const now = update.match(
    /\b(?:changed?|cut|reduce[ds]?|increased?|raised?|dropped?|down|up|switch(?:ed)?|make (?:that|it)|now|use|need)\s+(?:it |that |the number )?(?:to )?(\d+)\s+([a-z]{2,}s)\b/,
  )
  if (
    !initial ||
    !now ||
    now[2] !== initial[2] ||
    amounts(old).length !== 2 ||
    amounts(update).length !== 1 ||
    !/\b(?:how many|what(?:'s| is)|total|count)\b/.test(update)
  )
    return
  const item = initial[4].slice(0, -1)
  if (!update.split(/\W+/).some((w) => w === item || w === item + 's')) return
  const total = +now[1] * +initial[3]
  if (!Number.isSafeInteger(total)) return
  return (quote) => {
    const line = prose(quote)
    if (
      /\b(?:per|each|apiece|before|originally|instead|previous|used to|unless|might|could|not|wrong|example|assume|at least|need to (?:add|subtract|multiply|divide))\b/.test(
        line,
      )
    )
      return
    const counts = [...line.matchAll(/\b(\d+)\s+([a-z]+)\b/g)].filter(
      (m) => m[2] === item || m[2] === initial[4],
    )
    if (counts.length !== 1 || (/\bif\b/.test(line) && !line.includes(now[0]))) return
    return {
      ok: +counts[0][1] === total,
      expected: now[1] + ' ' + initial[2] + ' × ' + initial[3] + ' = ' + total + ' ' + initial[4],
    }
  }
}

// Derivation creates a new value. A source classifier that only compares
// words must not mark that value false because it wasn't in the question.
export function asksForCalculation(prompt) {
  if (typeof prompt !== 'string' || prompt.length > 1400) return false
  const q = prose(prompt)
  return (
    amounts(q).length >= 2 &&
    (/\b(?:sum|difference|mean|average|median|remainder|altogether|total|calculate|cost per|per person|each|equally|evenly|how much|how long|how far|perimeter|area|increase|decrease|rose|fell|left over|divided|remaining|short of|over (?:the )?(?:limit|target|goal))\b/.test(
      q,
    ) ||
      /\b(?:how many|how much|what(?:'s| is))\b.*\b(?:left|needed|required|more|less|change|remains?|minimum|maximum)\b/.test(
        q,
      ) ||
      /\d\s*(?:[+×÷*/-]|plus|minus)\s*\d/.test(q))
  )
}

function contextualMath(question, answer) {
  if (
    !question ||
    question.length > 470 ||
    answer.length > 200 ||
    /\b(?:maybe|either|example|vary|approximately|estimate|including tax|plus tax|extra fees?|before fees?|minus shipping|ratio of|incorrect|except|varies|deposit|different prices|only some|at least half)\b/.test(
      question,
    ) ||
    /\b(?:first|second|starting|original|initial|intermediate|need to (?:find|calculate|multiply|subtract|divide)|per pack|before (?:the )?(?:tip|discount)|approximately|roughly|probably|guess|previous|other|remaining cost of)\b/.test(
      answer,
    )
  )
    return
  let q = question.replace(
    /\b(?:one|1) (?:person|item|unit|piece|share|serving|portion)\b(?=[^.!?]*$)/,
    'a unit',
  )
  const entries = amounts(q)
  if (
    entries.length === 1 &&
    entries[0].value > 0 &&
    !entries[0].currency &&
    /\bsquare\b/.test(q) &&
    /\b(?:side length|length of (?:one|1|a|each) side|how long is (?:one|1|a|each) side)\b/.test(q) &&
    !/\b(?:frame|edge of|border|cut|margin|removed)\b/.test(q) &&
    amounts(answer).length === 1
  ) {
    const [n] = entries
    const unit = q.slice(n.end).match(/^\s+(?:square\s+|sq\.?\s*)([a-z]+)/)?.[1]
    if (unit && unitsByName.get(unit)?.dimension === 'length' && /\barea\b/.test(q))
      return { total: Math.sqrt(n.value), measure: unitsByName.get(unit), label: '√' + n.value }
    if (/\bperimeter\b/.test(q) && n.measure?.dimension === 'length')
      return { total: n.value / 4, measure: n.measure, label: n.value + ' ÷ 4' }
  }
  if (
    entries.length < 2 ||
    entries.length > 5 ||
    entries.some((e) => !Number.isFinite(e.value) || Math.abs(e.value) > 1e10)
  )
    return
  const [a, b, c] = entries
  const x = a.value,
    y = b.value
  const words = q.slice(a.end, b.start)
  const ask =
    q.match(
      /\b(?:how (?:many|much|long|far)|what(?:'s| is| was| percent| percentage| fraction)|where did|total in|give me)\b[^?]*$/,
    )?.[0] || q
  const values = amounts(answer)
  const onePrice =
    values.filter((n) => n.currency).length === 1 &&
    values.length === 2 &&
    values.some(
      (n) => (n.percentage && n.value === y) || (n.value === 1 && /^(?:1 |each |per )/.test(answer)),
    )
  const plainAnswer =
    (values.length === 1 || onePrice) && !/\b(?:because|based on|with a|for the first)\b/.test(answer)
  const result = (total, label, measure, unit = '', percentage = false) => ({
    total,
    label,
    measure,
    unit,
    percentage,
  })
  if (
    entries.length === 2 &&
    x >= 0 &&
    y > 0 &&
    !a.currency &&
    !b.currency &&
    !a.measure &&
    !b.measure &&
    Number.isInteger(x) &&
    Number.isInteger(y) &&
    /\b(?:packs?|groups?|batches?|cases?|boxes|cartons?|sets?|bags?|rolls?|crates?|pages?) of\s*$/.test(
      words,
    ) &&
    /\b(?:minimum|need(?:ed)?|requir(?:e|ed)|fewest|at least|enough)\b/.test(ask) &&
    /\b(?:pack|group|batch|case|box|carton|set|bag|roll|crate|page)(?:e?s)?\b/.test(ask) &&
    !/\b(?:have|already|left|remaining|spare|extra|full packs|complete packs|exactly)\b/.test(q) &&
    (plainAnswer || /\b(?:required|enough|needed|should cover)\b/.test(answer))
  ) {
    return result(Math.ceil(x / y), 'round up ' + x + ' ÷ ' + y)
  }
  if (
    entries.length === 3 &&
    c.value === 1 &&
    x > 0 &&
    b.currency &&
    !a.currency &&
    !a.measure &&
    /\b(?:cost|costs|priced at|sell for|are)\s*$/.test(words) &&
    /\b(?:cost|price) of 1\b/.test(ask) &&
    plainAnswer
  ) {
    const item = words.trim().split(' ')[0].replace(/s$/, '')
    if (ask.split(' ').includes(item)) return result(y / x, y + ' ÷ ' + x, null, b.currency)
  }
  if (
    entries.length === 3 &&
    x > 0 &&
    y > 0 &&
    c.value > y &&
    !a.currency &&
    !b.currency &&
    !c.currency &&
    /\b(?:finished|complete(?:d)?|read|used|spent|sold|filled|gone|done)\b/.test(q) &&
    /^\s*\/\s*$/.test(q.slice(b.end, c.start)) &&
    /\b(?:left|remain(?:ing)?)\b/.test(ask) &&
    /\b(?:page|unit|mile|km|item|day|piece|meter|ticket|litre|liter|box|seat|part|book|task|job)s?\b/.test(
      words,
    ) &&
    plainAnswer &&
    !/\b(?:completed|already|done|read|used)\b/.test(answer)
  ) {
    return result(x * (1 - y / c.value), x + ' × (1 − ' + y + ' ÷ ' + c.value + ')', a.measure)
  }
  if (
    entries.length === 3 &&
    plainAnswer &&
    values[0].percentage &&
    !entries.some((n) => n.currency || n.measure || n.percentage || n.value < 0) &&
    /\b(?:contains|has|have|includes|consists of|there are)\b/.test(q) &&
    !/\b(?:total|remaining|more|less|increase|decrease|of which)\b/.test(q)
  ) {
    const key = ask.match(
      /(?:what|which) (?:%|percentage)(?: (?:of )?(?:them|the [a-z]+))? (?:are|is|were) ([a-z]+)$/,
    )?.[1]
    const labels = entries.map((n) => q.slice(n.end).match(/^\s+([a-z]+)\b/)?.[1])
    const parts = entries.map((n) => n.value)
    if (
      key &&
      labels.every(Boolean) &&
      new Set(labels).size === 3 &&
      labels.includes(key) &&
      /,\s*.*\band\b/.test(q)
    ) {
      const sum = parts.reduce((a, b) => a + b, 0)
      if (sum > 0)
        return result(
          (parts[labels.indexOf(key)] / sum) * 100,
          parts[labels.indexOf(key)] + ' ÷ (' + parts.join(' + ') + ') × 100',
          null,
          '',
          true,
        )
    }
  }
  if (
    entries.length !== 2 ||
    !plainAnswer ||
    (values[0].percentage && !/\b(?:percentage|percent)\b|%/.test(ask))
  )
    return
  if (a.currency && b.percentage && !b.currency && !a.percentage && y > 0 && y <= 100) {
    const rate = y / 100
    if (
      /\b(?:the )?(?:tip|tax|discount)(?: amount)? (?:at|for|of|on)\b|\b(?:how much|what (?:is|will)) (?:is |was |be )?(?:the |a )?(?:tip|tax|discount)\b/.test(
        ask,
      ) &&
      !/\b(?:total|including|with|plus|after|final|pay)\b/.test(ask)
    )
      return result(x * rate, x + ' × ' + y + '%', null, a.currency)
    if (
      /\b(?:off|discount|reduced)\b/.test(q) &&
      /\b(?:price|cost|how much (?:is|will|does|do))\b/.test(ask) &&
      !/\b(?:save|savings|discount amount|tax included|original|before discount|tip|extra|price cut)\b/.test(
        q,
      ) &&
      !/\b(?:save|savings|discount of|off|reduction)\b/.test(answer) &&
      !/\btax\b/.test(q.replace(/before tax|excluding tax|without tax/g, ''))
    )
      return result(x * (1 - rate), x + ' × (1 − ' + y + '%)', null, a.currency)
  }
  if (a.percentage || b.percentage) return
  if (
    a.currency &&
    b.currency === a.currency &&
    x > 0 &&
    y > 0 &&
    /\b(?:%|percentage) (?:more|higher|less|lower)\b|% (?:more|less)\b/.test(ask) &&
    /\b(?:in|on|for|last|this)\b/.test(words) &&
    !/\b(?:than|compared with|compared to|earlier)\b/.test(ask) &&
    /\b(?:more|higher)\b/.test(ask) === y > x
  ) {
    const when = q
      .slice(b.end)
      .split(/[.?!]/)[0]
      .match(/\b(?:in|for|on) ([a-z]+)\b/)
    if (when && ask.endsWith(' ' + when[1]))
      return result((Math.abs(y - x) / x) * 100, 'absolute change ÷ ' + x + ' × 100', null, '', true)
  }
  if (
    /\b(?:temperature|thermometer|outdoors|degrees?|celsius|fahrenheit)\b|°/.test(q) &&
    /\b(?:rose|fell|dropped|increased|decreased|warmed|cooled|went (?:up|down))\s*(?:by\s*)?$/.test(words) &&
    /\b(?:end|now|final|temperature|degrees)\b/.test(ask) &&
    !/\b(?:convert|change in|difference)\b/.test(ask) &&
    !(/°\s*c\b/.test(q + ' ' + answer) && /°\s*f\b/.test(q + ' ' + answer))
  ) {
    const rise = /\b(?:rose|increased|warmed|up)\b/.test(words)
    return result(x + (rise ? y : -y), x + (rise ? ' + ' : ' − ') + y)
  }
  if (x <= 0 || y <= 0) return
  if (
    a.measure?.dimension === 'time' &&
    b.measure?.dimension === 'time' &&
    /\b(?:unpaid|uncompensated) (?:\d+(?:\.\d+)?[ -](?:hours?|minutes?|mins?) )?(?:break|meal|lunch|rest)\b/.test(
      q,
    ) &&
    /\b(?:paid|billable|compensated)\b/.test(ask) &&
    /\b(?:shift|day|period|job|scheduled|work)\b/.test(q) &&
    !/\b(?:excludes?|outside|plus|additional|before|after the shift)\b/.test(q)
  ) {
    const whole = x * a.measure.factor,
      pause = y * b.measure.factor
    if (whole > pause && /\bunpaid|uncompensated\b/.test(words))
      return result(whole - pause, whole + ' − ' + pause + ' min', unitsByName.get('min'))
  }
  if (a.measure && b.measure && a.measure.dimension === b.measure.dimension) {
    const v = (y * b.measure.factor) / a.measure.factor
    if (
      /\b(?:used|spent|took|removed|drank|poured|deducted|cut|sold|ate)\s*$/.test(q.slice(0, a.start)) &&
      /\b(?:from|out of) (?:an? |the |my )?$/.test(words.trimEnd() + ' ') &&
      /\b(?:left|remain\w*)\b/.test(ask) &&
      v >= x &&
      !/\b(?:used|spent|took|removed|drank)\b/.test(answer)
    )
      return result(v - x, v + ' − ' + x + ' ' + a.measure.symbol, a.measure)
    if (
      /\b(?:total|altogether|in all|combined|together)\b/.test(ask) &&
      /\b(?:and|plus|then|another)\b/.test(words) &&
      !/\b(?:backwards|minus|less|more than|return to|overlap|apart|further than|faster|away from|used|spent|removed|twice|discount|per|each|every)\b/.test(
        q,
      ) &&
      !/\b(?:leg|stage|segment|section|trip out|homeward|part of|per)\b/.test(answer)
    )
      return result(x + v, x + ' + ' + v + ' ' + a.measure.symbol, a.measure)
  }
  if (
    !a.measure &&
    !a.currency &&
    b.measure?.dimension === 'length' &&
    /^\s*(?:by|x|×)\s*$/.test(words) &&
    /\b(?:perimeter|fenc\w*|boundary|border|around|enclos\w*)\b/.test(q) &&
    !/\b(?:gate|gap|opening|omit|exclude|sides? only|3 sides?|wall|posts?|extra|width of|area|square|triang\w*|circular|pool cover)\b/.test(
      q,
    )
  )
    return result(2 * (x + y), '2 × (' + x + ' + ' + y + ')', b.measure)
  const source = a.currency || a.measure
  if (
    !b.currency &&
    !b.measure &&
    Number.isInteger(y) &&
    (/\b(?:evenly|equally|equal|same size|identical|of equal)\b/.test(q) ||
      /\b(?:split|divide|shared)\b.*\b(?:each|apiece|per person)\b/.test(q)) &&
    (/\b(?:among|between|into|across|for|by|to each of|become|cut into)\s*$/.test(words) ||
      /\b(?:equal|identical) (?:pieces|parts|sections|groups|shares)\b/.test(q.slice(b.end))) &&
    /\b(?:each|per|1 (?:group|piece)|a group|share|apiece|individual|every)\b/.test(ask + ' ' + answer) &&
    !/\b(?:remainder|left over|maximum|need to add|nearest|at least|extra|more|plus|total|leftover|cost per)\b/.test(
      ask + ' ' + answer,
    )
  ) {
    if (!source && !Number.isInteger(x / y)) return
    return result(x / y, x + ' ÷ ' + y, a.measure, a.currency)
  }
}

export function checkArithmetic(quote, prompt) {
  if (
    typeof quote !== 'string' ||
    quote.length > 600 ||
    /\b(?:might|could|perhaps|maybe|possibly|probably|guess|if|assuming|unless|depending|example|almost|nearly|up to|between|modulo|at least|at most|or|incorrect|not|no more than|no less than)\b/i.test(
      quote,
    )
  )
    return
  const line = correctedProblem(prose(quote)).replace(
    /,?\s+rounded to (?:the )?(?:nearest (?:hundredth|tenth|thousandth)|[1-8] decimal(?: places?)?)$/,
    '',
  )
  if (!line || /\?$/.test(quote.trim()) || /\b(?:actually|correction)\b/.test(line)) return

  const hasPrompt = typeof prompt === 'string' && prompt.length <= 800
  const questionInput = hasPrompt
    ? correctedProblem(prose(prompt)).replace(
        /(?:[.?!,]\s*|\s+)(?:(?:give|return|reply with|respond with|provide|answer with|show|state|write|output|say)\s+)?(?:only |just )?(?:the |a )?(?:final |numeric |short )?(?:answer|number|result|value) only$/,
        '',
      )
    : ''
  const units = unitEquation(line)
  if (units) return units
  const groups = divisionWithGroups(questionInput, line)
  if (groups) return groups
  const rounded = explicitRounding(questionInput)
  const question = rounded?.question || ''
  if (/\b(?:remainder|(?:whole-number|integer) quotient)\b/.test(question))
    return integerDivision(question, line)
  if (/\b(?:remainder|left over)\b/.test(line) && /\b(?:divid(?:e|ed|ing)|quotient)\b|\//.test(question))
    return
  const qualified = /\b(?:roughly|round(?:ed|ing)?|approximately|about|estimate|around)\b/.test(line)
  if (qualified && !rounded?.step) return

  const acknowledge = suppliedExpression(prepare(quote))
  if ((acknowledge && !acknowledge.ok) || (acknowledge && !question)) return acknowledge
  if (
    !question ||
    /\b(?:round|rounded|nearest|estimate|roughly|approximately|modulo|including tax|actually|correction)\b/.test(
      question,
    )
  )
    return acknowledge
  const direct = questionMath(
    prepare(question)
      .replace(
        /\b(mean|average|median|sum) (?:score|result|value|time|count|price) (?:for|of) (?:the )?(?:rounds?|values?|scores?|numbers?) of\b/,
        '$1 of',
      )
      .replace(/\b(mean|average|median|sum) (?:score|result|value|time|count|price) (?:for|of)\b/, '$1 of')
      .replace(
        /\b(mean|average|median|sum) (?:of )?(?:the )?(?:following )?(?:values|scores|numbers)[: ]+/,
        '$1 of ',
      ),
  )
  if (direct) {
    const answer = line
      .replace(/^(?:the )?(?:average|mean|median)(?: score| result| value)? (?:is|equals) /, '')
      .replace(/^(?:so|thus|therefore|hence)[, ]+/, '')
      .replace(
        /^(?:(?:the |your )?(?:final |correct |new |discounted )?(?:answer|result|total(?: cost)?|amount|price|cost|sum|product|value|average|mean|median|difference|quotient|percentage|change|increase|decrease|percentage increase|percentage decrease|% increase|% decrease)|it|that|this)(?:'s| is| equals| comes to| works out to| would be|:| =)\s*/,
        '',
      )
      .replace(/ (?:in total|altogether|exactly)$/, '')
    if (scalar.test(answer) && !rounded.step) return evaluate(direct, answer)
    if (acknowledge && !rounded.step) return acknowledge
    if (direct.unit || direct.percentage || (rounded.step && (scalar.test(answer) || qualified)))
      return report(direct, line, rounded.step)
    return acknowledge
  }
  const inferred = contextualMath(question, line) || balance(question, line) || wordProblem(question)
  if (inferred) {
    if (
      /\b(?:original|initial|starting|previous|hourly) (?:price|amount|cost|balance|rate|total)\b/.test(line)
    )
      return acknowledge
    const ask = question.split(/[?!]|\.\s+/).at(-1)
    if (
      /\b(?:each|per|apiece)\b/.test(line) &&
      !/\b(?:each|per|apiece)\b/.test(ask) &&
      /\b(?:total|altogether|combined|in all)\b/.test(ask) &&
      !/\b(?:total|altogether|combined|in all)\b/.test(line)
    )
      return acknowledge
    return report(inferred, line, rounded.step) || acknowledge
  }
  return acknowledge
}
