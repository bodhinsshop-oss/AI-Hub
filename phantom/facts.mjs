// Narrow, inspectable comparisons for short records and explicit corrections.
// A value alone is never enough to contradict an unrelated record.
const tidy = (s) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[*_`~]/g, '')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
const literal = (s) =>
  tidy(s)
    .replace(/^['"]|[.?!'",:;]+$/g, '')
    .trim()
const noClaim =
  /\b(?:suggest|guess|assume|perhaps|imagine|allegedly|possibly|might|could|if|unless|probably|approximately|roughly|proposed|planned|expected|claimed|originally|previously|formerly|earlier|prior|previous|old|appears|may be|seems|cannot|can.t|unknown|unverified|unconfirmed|unsure|uncertain|not sure|not specified|not stated|not available|does not say|insufficient|unclear|no evidence|not enough)\b/
const ignored = new Set(
  'a an the our your mine is are was were been be being has have had it its this that there for of to by with from as at in and or on per so also we i you which who when what where why how now new actual latest final current currently only my revised correct correction corrected update updated actually instead use set stated amount total says shows reports report evidence document text data provided source file record notes passage according based fact answer question please tell me remember'.split(
    ' ',
  ),
)
const temporal =
  /\b(?:today|tomorrow|yesterday|last|next|previous|future|past|later|before|after|since|until|then|initially|originally|projected|expected|estimated|compared|starting|ending|q[1-4]|(?:19|20)\d\d)\b/g
const months = 'january february march april may june july august september october november december'.split(
  ' ',
)
const days = 'monday tuesday wednesday thursday friday saturday sunday'.split(' ')
const countWords =
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(
    ' ',
  )
const fieldNames =
  /\b(?:budget|price|cost|rate|cap|limit|quota|salary|fee|total|amount|name|owner|manager|lead|leader|coordinator|author|contact|director|winner|capital|city|state|country|location|venue|place|destination|room|gate|color|colour|status|plan|team|code|id|number|address|channel|language|format|version|priority|size|title|date|day|month|year|time|meeting|deadline|launch|release|start|end|due|opens?|closes?|starts?|ends?|ships?|arrives?|scheduled|held|takes place|assigned|based|located)\b/
const qualifiers =
  /\b(?:at least|at most|over|under|above|below|minimum|maximum|more than|less than|up to|about|between|around|roughly|nearly|approximately|almost|just over|just under|no more than|no less than)\b|[<>≤≥~]/
const opposite = [
  [
    'approved accepted authorized allowed permitted granted enabled',
    'denied refused rejected forbidden prohibited disallowed disabled',
  ],
  ['open opened unlocked', 'closed shut locked'],
  ['available present included supported eligible', 'unavailable absent excluded unsupported ineligible'],
  ['online active running operational', 'offline inactive stopped down'],
  ['increased rose grew higher', 'decreased fell dropped lower'],
  ['true yes', 'false no'],
  ['required mandatory compulsory', 'optional'],
  ['public', 'private'],
]
const polarity = new Map()
for (const [i, groups] of opposite.entries())
  for (const [j, words] of groups.entries())
    for (const word of words.split(' ')) polarity.set(word, (i + 1) * (j ? -1 : 1))
const single = /^(?:[$€£]?\d+(?:\.\d+)?%?|[a-z][a-z'’-]*(?: [a-z][a-z'’-]*){0,3})$/
const normWord = (word) => (word.length > 4 && /[^s]s$/.test(word) ? word.slice(0, -1) : word)
function words(s) {
  return new Set((s.match(/[a-z0-9]+/g) || []).filter((x) => x.length > 1 && !ignored.has(x)).map(normWord))
}
function shared(a, b) {
  let n = 0
  for (const x of a) if (b.has(x)) n++
  return n
}
function simplify(text) {
  return literal(text)
    .replace(/\b(?:according to|based on|as (?:reported|stated) in|per) (?:the )?[^,]{1,65},\s*/g, '')
    .replace(/(?:\[([0-9]{1,3})\]|\b(?:source|reference|passage|point|step|section)\s*#?\d{1,3}\b)/g, '')
    .replace(
      /([$€£])([\d.]+)\s*(k|m|million|billion|thousand)\b/g,
      (_, c, n, m) => c + Number(n) * (m === 'billion' ? 1e9 : /^(?:k|thousand)$/.test(m) ? 1e3 : 1e6),
    )
    .replace(
      /^(?:(?:actually|correction|corrected|updated?|to clarify|remember|no|yes|answer|note|fact|please use|use|the (?:source|text|document|passage|report|file|record) (?:says|states|notes|indicates|shows)(?: that)?)[:, ]+)+/,
      '',
    )
    .replace(
      /\b(?:currently|now|officially|actually|still|remains?|scheduled for|scheduled on|scheduled at|set for|set to)\b/g,
      ' ',
    )
    .replace(/(\d),(?=\d{3}\b)/g, '$1')
    .replace(/\b(\d{1,2})(?:st|nd|rd|th)\b/g, '$1')
    .replace(/\b(?:percent|per cent)\b/g, '%')
    .replace(/\s+%/g, '%')
    .replace(/\b(?:dollars?|usd)\b/g, 'usd')
    .replace(/\b(?:euros?|eur)\b/g, 'eur')
    .replace(/\b(?:colour)\b/g, 'color')
    .replace(/\s+/g, ' ')
    .trim()
}
function atoms(s) {
  const values = []
  const add = (type, value, index, length) => {
    if (values.length < 16) values.push({ type, value, index, length })
  }
  const re =
    /\b(\d{1,2})(?::([0-5]\d))?\s*([ap])\.?m\.?(?!\w)|\b(\d{1,2}):([0-5]\d)\b|(?:[$€£]\s*)?-?\d+(?:\.\d+)?\s*(?:%|usd\b|eur\b)?|[a-z]+/g
  for (const m of s.matchAll(re)) {
    const token = m[0].trim()
    if (m[1] && +m[1] >= 1 && +m[1] <= 12)
      add('clock', ((+m[1] % 12) + (m[3] === 'p' ? 12 : 0)) * 60 + +(m[2] || 0), m.index, token.length)
    else if (m[4] && +m[4] < 24) add('clock', +m[4] * 60 + +m[5], m.index, token.length)
    else if (months.includes(token)) add('month', token, m.index, token.length)
    else if (days.includes(token)) add('weekday', token, m.index, token.length)
    else if (polarity.has(token)) add('polarity', polarity.get(token), m.index, token.length)
    else if (countWords.includes(token)) add('number', countWords.indexOf(token), m.index, token.length)
    else if (/\d/.test(token)) {
      const kind = /[$]|usd/.test(token)
        ? 'usd'
        : /€|eur/.test(token)
          ? 'eur'
          : token.includes('£')
            ? 'gbp'
            : token.includes('%')
              ? '%'
              : 'number'
      add(kind, Number(token.replace(/[^\d.-]/g, '')), m.index, token.length)
    }
  }
  return values
}
function describe(text) {
  if (!text || text.length > 440 || /[?]$/.test(text)) return
  const value = simplify(text)
  if (
    !value ||
    noClaim.test(value) ||
    qualifiers.test(value) ||
    /\b(?:versus|vs|neither|nor|except|alternative|either|depends)\b/.test(value)
  )
    return
  if (
    /^(?:please |could |would |what |how |who |can |when |where |why |find |write |show |list |compare |calculate |explain |suppose |assume )/.test(
      value,
    )
  )
    return
  const parts = atoms(value)

  const split = value.match(
    /^(?:the |our |my |your )?(.{2,75}?)\s*(?:\b(?:is|was|are|were|equals?|will be|has been|takes place|comes to|costs?|located|assigned|based|named|called|scheduled)\b\s*(?:(?:on|at|in|for|to) )?|[:=])\s*(.{1,65})$/,
  )
  let key, slot
  if (split && fieldNames.test(split[1]) && !/[;,]/.test(split[2])) {
    key = [...words(split[1])].sort().join(' ')
    slot = literal(split[2]).replace(/^(?:the |a |an |at |in |on |for )/, '')
  }
  return { value, parts, key, slot, terms: words(value) }
}
function compareDetail(a, b) {
  if (!a || !b) return
  if (a.value === b.value && a.terms.size) return 'support'
  if (a.key && a.key === b.key && a.slot && b.slot) {
    if (a.slot === b.slot) return 'support'
    const aa = words(a.slot),
      bb = words(b.slot)
    // Extra qualifiers, abbreviations and overlapping names are inconclusive.
    if (
      single.test(a.slot) &&
      single.test(b.slot) &&
      !a.parts.length &&
      !b.parts.length &&
      aa.size &&
      bb.size &&
      !shared(aa, bb) &&
      !a.slot.includes(b.slot) &&
      !b.slot.includes(a.slot) &&
      !/\b(?:and|or|not|other|none|different|first|last|latest|same|new|unknown|unspecified|undecided|unchanged|undisclosed|tbd|unlisted)\b/.test(
        a.slot + ' ' + b.slot,
      ) &&
      !/\b(?:status|format|size|language|state|plan|fee|rate|amount|price|cost)\b/.test(a.key)
    )
      return 'value'
  }
  if (!a.parts.length || !b.parts.length || a.parts.length > 6 || b.parts.length > 6) return
  if (
    (a.value.match(temporal) || []).join() !== (b.value.match(temporal) || []).join() &&
    a.parts.length + b.parts.length > 2
  )
    return
  for (const av of a.parts) {
    const candidates = b.parts.filter((p) => p.type === av.type)
    if (candidates.length !== 1 || a.parts.filter((p) => p.type === av.type).length !== 1) continue
    const bv = candidates[0]
    if (av.type === 'polarity' && Math.abs(av.value) !== Math.abs(bv.value)) continue
    const without = (r, p) => words(r.value.slice(0, p.index) + ' ' + r.value.slice(p.index + p.length))
    const aw = without(a, av),
      bw = without(b, bv)
    const n = shared(aw, bw)
    if (!n || (!fieldNames.test(a.value + ' ' + b.value) && n < 2 && !/\d/.test(a.value))) continue
    if (/\b(?:not|never|no|didn.t|isn.t|wasn.t|without)\b/.test(a.value + ' ' + b.value)) continue
    if (
      av.type === 'number' &&
      !/\d/.test(a.value) !== !/\d/.test(b.value) &&
      !/\b(?:one|two|three|four|five|six|seven|eight|nine|ten)\b/.test(a.value + ' ' + b.value)
    )
      continue
    const peers = n === aw.size && n === bw.size
    const close = n >= 2 && n === Math.min(aw.size, bw.size) && n >= Math.max(aw.size, bw.size) - 1
    if (!peers && !close) continue
    // Preserve scope when subjects differ, even if they share a measurement.
    if (!peers && (a.parts.length !== 1 || b.parts.length !== 1 || (av.type === 'number' && n < 3))) continue
    if (
      !peers &&
      /(?:daily|weekly|monthly|quarterly|annual|yearly|each|every|average|minimum|maximum|start|end|on(?:ly)?|per)\b/.test(
        [...aw]
          .filter((w) => !bw.has(w))
          .concat([...bw].filter((w) => !aw.has(w)))
          .join(' '),
      )
    )
      continue
    if (av.value !== bv.value) return av.type === 'polarity' ? 'opposite' : 'value'
    if (peers && a.parts.length === 1 && b.parts.length === 1) return 'support'
  }
}
// A named role, date or measured quantity can appear elsewhere in a record.
// Compare the relevant field before treating a repeated value as support.
const roles = [
  [
    /\b(?:submitted|filed|sent) by ([a-z][a-z'-]*(?: [a-z][a-z'-]*){0,2})$/,
    /^([a-z][a-z'-]*(?: [a-z][a-z'-]*){0,2}) (?:submitted|filed|sent)\b/,
  ],
  [
    /\b(?:drafted|written|authored) by ([a-z][a-z'-]*(?: [a-z][a-z'-]*){0,2})$/,
    /(?:^|credits? )([a-z][a-z'-]*(?: [a-z][a-z'-]*){0,2}) (?:drafted|wrote|authored|with (?:writing|drafting))\b/,
  ],
  [
    /\b(?:approved|authorized) by ([a-z][a-z'-]*(?: [a-z][a-z'-]*){0,2})$/,
    /^([a-z][a-z'-]*(?: [a-z][a-z'-]*){0,2}) (?:approved|authorized)\b/,
  ],
  [/^([a-z][a-z'-]*(?: [a-z][a-z'-]*){0,2}) owns\b/, /^([a-z][a-z'-]*(?: [a-z][a-z'-]*){0,2}) owns\b/],
]
const inferred =
  /\b(?:more|fewer|remaining|left|difference|increase|decrease|added|after|before|earlier|later|average|altogether|combined|calculate|compute|including|each|excluding|multiplied|total|convert|ratio|round|what if|suppose|how much longer|estimated|next|previous|yesterday|tomorrow|plus|minus|except|both|extra)\b|[+*/=]/i
const clockOrDate = (s) =>
  s.match(
    /\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+([1-9]|[12]\d|3[01])\b/,
  )?.[0]
const quantities = (s) =>
  s.match(
    /\b\d+(?:\.\d+)?\s+(?:hours?|days?|weeks?|months?|years?|minutes?|seconds?|bytes?|kilograms?|meters?|metres?|miles?|kilometers?|kilometres?|seats?|tickets?|items?|places?|people|members?|students?|visitors?|guests?|files?|pages?|rows?|units?|entries|records?|requests?|tasks?|points?|participants?)\b/g,
  ) || []
const bareName = /^[A-Z][\p{L}'’-]+(?:\s+[A-Z][\p{L}'’-]+){0,2}[.!]?$/u
const bareNumber =
  /^(?:(?:the |it |that )?(?:answer |value |amount |price |total )?(?:is |was |: ))?(?:[$€£]?\d+(?:\.\d+)?(?:%| usd| eur)?|(?:\d{1,2}:\d\d|\d{1,2})\s*(?:am|pm))$/
function shortValue(a, b, prompt, quote, records) {
  if (
    !b.key ||
    !b.slot ||
    !fieldNames.test(b.key) ||
    !a.value ||
    a.value.length > 65 ||
    b.slot.length > 65 ||
    !/\b(?:who|whose|when|what|how much|how many|which|where|give me|tell me|name)\b/i.test(prompt) ||
    /\b(?:examples?|wrong|formerly|before|was it|used to|original|old|previous|prior|possib\w*|guess|hypothetical|fictional|translate|initial|alternative|other)\b/i.test(
      prompt,
    ) ||
    inferred.test(prompt) ||
    inferred.test(a.value + ' ' + b.value) ||
    /\b(?:not|never|no|neither|either|or|and|unknown|undecided|none|tbd|unavailable|withheld|unconfirmed|missing|sorry|unsure|changed|unclear|new|see|maybe|correct|yes|both)\b/.test(
      a.value + ' ' + b.slot,
    )
  )
    return
  const subject = words(b.key)
  const question = words(
    prompt
      .split(/(?:[.!]|\n)\s*/)
      .at(-1)
      .replace(/\?$/, ''),
  )
  if (!subject.size || (!shared(subject, question) && !(subject.has('location') && /\bwhere\b/.test(prompt))))
    return
  if (records.filter((s) => shared(words(s), subject) > 0).length !== 1) return
  if (a.value === b.slot) return 'support'
  if (
    bareNumber.test(a.value) &&
    bareNumber.test(b.slot) &&
    a.parts.length === 1 &&
    b.parts.length === 1 &&
    a.parts[0].type === b.parts[0].type
  )
    return a.parts[0].value === b.parts[0].value ? 'support' : 'value'
  if (
    !bareName.test(quote.trim()) ||
    !single.test(b.slot) ||
    /^(?:please|sure|thanks|hello|okay|probably|well|possibly|no|yes|unknown|unspecified|undetermined|not |none|the |maybe|sorry|correct|unconfirmed|incorrect|right|it |see |i )/i.test(
      quote,
    )
  )
    return
  if (
    !/\b(?:venue|name|city|country|manager|owner|lead|location|coordinator|director|author|winner|day|month|date|color|capital|destination|contact)\b/.test(
      b.key,
    )
  )
    return
  if (
    !a.terms.size ||
    !words(b.slot).size ||
    shared(a.terms, words(b.slot)) ||
    contains(b.slot, a.value) ||
    contains(a.value, b.slot) ||
    b.slot.includes(a.value) ||
    a.value.includes(b.slot)
  )
    return
  return 'value'
}
// Compare quantities and qualifications in a short, direct lookup. A
// duration, a time of day and a count are separate even in one sentence.
const quantityUnits =
  /\b(\d+(?:\.\d+)?)\s*(%|°\s*[cf]\b|(?:seconds?|minutes?|hours?|days?|weeks?|months?|years?|meters?|metres?|miles?|kilograms?|grams?|kg|cm|mm|liters?|litres?|milliliters?|lb|oz|km|ft|inches?|feet|watts?|bytes?|mb|gb|times|slots?|units?|seats?|guests?|items?|orders?|tickets?|requests?|participants?|files?|pages?|entries|records?|rows?|points?)\b)/g
function unitValues(line) {
  const s = line.replace(/\b[a-z]+\b/g, (w) => (countWords.includes(w) ? String(countWords.indexOf(w)) : w))
  const slots = new Map()
  for (const m of s.matchAll(quantityUnits)) {
    const key = m[2].replace(/\s+/g, '').replace(/s$/, '')
    if (!slots.has(key)) slots.set(key, [])
    slots.get(key).push(+m[1])
  }
  return slots
}
const concept = (s) => new Set([...words(s)].map((w) => w.replace(/(?:ing|ed)$/, '').replace(/e$/, '')))
const likelyCalculated =
  /\b(?:calculate|convert|measure the difference|add up|remaining|total|together|times as|plus|minus|later|earlier|from now|ratio|average|approximately|roughly|around|different|compared|difference|what if|other than|instead|another|old|additional|estimate|assuming|combined|times per|until now)\b/
function distinctSubjects(left, right) {
  const subject = (s) =>
    s.match(
      /^(?:the |our |my |your )?([a-z][a-z'-]*(?: [a-z][a-z'-]*){0,3}?)\s+(?:has|have|needs?|holds?|wants?|keeps?|include[sd]?|exclude[sd]?|had|receive[ds]?|store[ds]?|contain[sed]*|book(?:ed|s)?|reserve[ds]?|rent(?:ed|s)?|own(?:ed|s)?|earn(?:ed|s)?|ship(?:ped|s)?|costs?|starts?|ends?|takes?|can|is|was|paid|bought|gets?|got|sold|uses?|took|takes?|made|count(?:ed|s)?|order(?:ed|s)?|have)\b/,
    )?.[1]
  const a = subject(left),
    b = subject(right)
  if (
    !a ||
    !b ||
    a === b ||
    /^(?:i|there|that|this|they|it|you|we|she|he|total|price|number|count|amount)$/.test(a) ||
    /^(?:i|there|that|this|they|it|you|we|she|he|total|price|number|count|amount)$/.test(b)
  )
    return false
  const qualifiers =
    /\b(?:premium|advanced|basic|standard|plus|pro|free|silver|gold|north|south|east|west|old|new|former|main|other|weekly|monthly|annual|daily|yearly|minimum|maximum|team|individual|student|guest|member|private|public)\b/g
  return (
    (a.match(qualifiers) || []).join() !== (b.match(qualifiers) || []).join() ||
    (!a.includes(b) && !b.includes(a) && !shared(words(a), words(b)))
  )
}
function scopedReading(a, b, question, records) {
  if (
    !a ||
    !b ||
    !question ||
    a.length > 320 ||
    b.length > 450 ||
    likelyCalculated.test([a, b, question].join(' ')) ||
    noClaim.test(a) ||
    /\b(?:never|not|no|without|wrong|no longer|isn.t|wasn.t|if|unless|or more|or fewer|may need|do not|doesn.t|shouldn.t)\b/.test(
      a + ' ' + b,
    )
  )
    return
  const query = concept(question)
  const both = shared(concept(a), concept(b))
  const tied = shared(query, concept(b)) > 0
  if (distinctSubjects(a, b)) return
  if (!both || (!tied && records.length > 1)) return
  if (
    /\b(?:how long|how many|how much|what|which|when|give|specify|explain|state|recall|provide|confirm|exact|quote|according)\b/.test(
      question,
    ) &&
    !/\b(?:every|each|per|hourly|daily|weekly|monthly|annual|yearly|per cent|additional|from|down to|up to|initial|starting|previous|past|increased|decreased|before tax|minimum|maximum|more than|less than|at least|at most)\b/.test(
      a + ' ' + b,
    )
  ) {
    const given = unitValues(a),
      source = unitValues(b)
    for (const [key, values] of given) {
      const target = source.get(key)
      if (
        values.length !== 1 ||
        target?.length !== 1 ||
        values[0] === target[0] ||
        records.filter((r) => unitValues(r).has(key)).length !== 1
      )
        continue
      const close = both >= 2 && shared(query, concept(a)) >= 1 && tied
      const anchored = records.length === 1 && (both >= 2 || (tied && a.split(' ').length < 5))
      const otherSubject =
        [a, b].some((v) =>
          /\b(?:north|south|east|west|upper|lower|other|first|last|morning|evening|second|third|adult|child|member|nonmember)\b/.test(
            v,
          ),
        ) &&
        (
          a.match(
            /\b(?:north|south|east|west|upper|lower|other|first|last|morning|evening|second|third|adult|child|member|nonmember)\b/g,
          ) || []
        ).join() !==
          (
            b.match(
              /\b(?:north|south|east|west|upper|lower|other|first|last|morning|evening|second|third|adult|child|member|nonmember)\b/g,
            ) || []
          ).join()
      if (!otherSubject && (close || anchored) && !/\b(?:19|20)\d\d\b/.test(a + ' ' + b)) return 'value'
    }
  }
  const included =
    /\b(?:include[ds]?|covered|comes? with|included in|at no (?:extra|additional) cost|free of charge)\b/
  const extra =
    /\b(?:exclude[sd]?|costs? extra|for (?:a |an )?(?:separate|additional|extra) (?:fee|charge)|billed separately|sold separately|charged separately|requires? (?:a |an )?(?:separate|additional) (?:fee|payment))\b/
  if (
    ((included.test(a) && extra.test(b)) || (extra.test(a) && included.test(b))) &&
    !(included.test(a) && extra.test(a)) &&
    !(included.test(b) && extra.test(b))
  ) {
    const object = (s) => concept(s.replace(included, ' ').replace(extra, ' '))
    const common = [...object(a)].filter(
      (w) => w.length >= 3 && object(b).has(w) && !/^(?:cost|charg|fe|person|pric|ren|item|servic)$/.test(w),
    )
    if (
      common.length &&
      (tied || records.length <= 2) &&
      !/\b(?:but|for members|except|unless|other|additional users|package [a-z]|premium|basic|plan [a-z])\b/.test(
        a + ' ' + b,
      )
    )
      return 'opposite'
  }
  if (
    records.length === 1 &&
    tied &&
    /\b(?:both|all)\b/.test(b) &&
    /\b(?:must|bring|require[sd]?|needed|necessary|provide|need)\b/.test(b) &&
    /\b(?:either|just one|only one|any one)\b/.test(a) &&
    /\b(?:enough|sufficient|will do|works?|fine|acceptable|is ok|qualif\w*)\b/.test(a)
  )
    return 'opposite'
}
function lookupDetail(a, b, prompt, records) {
  if (
    !a ||
    !b ||
    !prompt ||
    a.value.length > 210 ||
    b.value.length > 240 ||
    /\b(?:not|never|no longer|didn't|wasn't|instead|but|neither|unknown|example|hypothetical|possibly|may be|reportedly|can't|couldn't)\b/.test(
      a.value + ' ' + b.value,
    )
  )
    return
  const question = simplify(prompt)
  if (
    !/\b(?:who|when|how many|how long|what|which|whose|tell me|state|give me|according|summari[sz]e)\b/.test(
      question,
    ) ||
    inferred.test(question + ' ' + a.value + ' ' + b.value)
  )
    return
  if (/\b(?:who|whose|which (?:person|team)|author|owner|assignee)\b/.test(question)) {
    for (const [passive, active] of roles) {
      const reference = b.value.match(passive)?.[1] || b.value.match(active)?.[1]
      const given = a.value.match(active)?.[1] || a.value.match(passive)?.[1]
      if (!reference || !given || reference === given) continue
      if (records.filter((v) => passive.test(v) || active.test(v)).length !== 1) continue
      if (
        /\b(?:they|he|she|someone|we|it|the|one|a|person|team|and|by|was|is|i|you)\b/.test(
          reference + ' ' + given,
        )
      )
        continue
      if (!shared(words(reference), words(given)) && !reference.includes(given) && !given.includes(reference))
        return 'value'
    }
  }
  const ad = clockOrDate(a.value),
    bd = clockOrDate(b.value)
  if (ad && bd && ad !== bd && !/\b(?:19|20)\d{2}\b/.test(a.value + ' ' + b.value)) {
    for (const field of [
      /\b(?:due|deadline)\b/,
      /\b(?:opens?|opening)\b/,
      /\b(?:closes?|closing)\b/,
      /\b(?:starts?|starting)\b/,
      /\b(?:ends?|ending)\b/,
    ]) {
      if (
        field.test(question) &&
        field.test(a.value) &&
        field.test(b.value) &&
        records.filter((v) => field.test(v)).length === 1
      )
        return 'value'
    }
  }
  const x = quantities(a.value),
    y = quantities(b.value)
  if (!x.length || !y.length || records.filter((v) => quantities(v).length).length !== 1) return
  if (
    x.length !== 1 ||
    y.length !== 1 ||
    normWord(x[0].split(' ').at(-1)) !== normWord(y[0].split(' ').at(-1))
  )
    return
  if (
    (a.value.match(/\d+(?:\.\d+)?/g) || []).length !== 1 ||
    (b.value.match(/\d+(?:\.\d+)?/g) || []).length !== 1 ||
    +x[0].split(' ')[0] === +y[0].split(' ')[0]
  )
    return
  const aa = words(a.value.replace(x[0], '')),
    bb = words(b.value.replace(y[0], '')),
    qq = words(question)
  const topic = [...aa].filter((w) => bb.has(w) && qq.has(w))
  const standAlone =
    /^(?:there (?:are|were) )?\d+(?:\.\d+)? [a-z]+$/.test(a.value) && qq.has(normWord(x[0].split(' ').at(-1)))
  if (
    (standAlone ||
      (topic.length > 0 &&
        (shared(aa, bb) >= 2 || (records.length === 1 && topic.some((w) => w.length >= 5))))) &&
    !/\b(?:per|monthly|annual|minimum|maximum|limit of|daily|weekly|from|until|during|past|initial|yearly)\b/.test(
      a.value + ' ' + b.value,
    )
  )
    return 'value'
}

function explicitCorrection(value) {
  // Require language that explicitly retires one value. The older assistant's
  // wording, by itself, never makes a user correction.
  const s = literal(value).replace(/\s+/g, ' ')
  const patterns = [
    /\b(?:replace|change|switch|move|update|correct|revise)\s+(?:(?:the )?[^,;]{1,44}?\s+from\s+)?([^,;]{1,32}?)\s+(?:with|to)\s+([^,;.!?]{1,32})/,
    /\b(?:from)\s+([^,;]{1,25}?)\s+to\s+([^,;.!?]{1,25})/,
    /\bnot\s+([^,;]{1,25}?)[,;]\s*(?:it(?:'s| is)|use|make (?:that|it)|but|the correct \w+ is)\s+([^,;.!?]{1,25})/,
  ]
  for (const [i, p] of patterns.entries()) {
    if (
      i === 1 &&
      !/\b(?:change|correct|updated?|moved?|instead|shifted?|switch|revised?|rescheduled?)\b/.test(s)
    )
      continue
    const m = s.match(p)
    if (m) return [m[1], m[2]]
  }
  const reverse = s.match(
    /(?:\b(?:use|is|it's|make (?:it|that)|now|actually|should be|corrected to|changed to|correction|updated?)\s*[:,]?\s*|^)([^,;]{1,30}?)(?:,\s*|\s+)(?:not|instead of|rather than)\s+([^,;.?!]{1,30})$/,
  )
  if (reverse) return [reverse[2], reverse[1].replace(/^.*\b(?:is|to|at|on|in|for|now|use)\s+/, '')]
}
const contains = (s, v) =>
  (' ' + s.replace(/[^\p{L}\d]+/gu, ' ').trim() + ' ').includes(
    ' ' + v.replace(/[^\p{L}\d]+/gu, ' ').trim() + ' ',
  )
export function factIndex(refs, prompt = '') {
  const sourceRows = refs.filter((r) => r.source === 'source')
  const lookUp =
    prompt.length <= 440 &&
    sourceRows.length > 0 &&
    sourceRows.length <= 6 &&
    sourceRows.reduce((n, r) => n + r.text.length, 0) <= 480 &&
    new Set(sourceRows.map((r) => r.doc)).size === 1
  const userRows = refs.filter((r) => r.source === 'user' && r.label === 'Your message')
  const records = lookUp
    ? sourceRows.map((r) => simplify(r.text))
    : !sourceRows.length && userRows.length === 1
      ? userRows.map((r) => simplify(r.text))
      : []
  const details = refs
    .filter((r) => r.source === 'user' || r.source === 'source')
    .map((ref) => ({
      ref,
      detail: describe(ref.text),
      update: ref.source === 'user' && explicitCorrection(ref.text),
    }))
  return (quote) => {
    const a = describe(quote)
    const directCheck =
      lookUp && !/\b(?:suppose|imagine|invent|fiction|hypothetical|no (?:data|evidence))\b/i.test(prompt)
    if (!a && !directCheck) return
    let source, instruction
    for (const { ref, detail, update } of details) {
      const distinct =
        a && detail && a.parts.some((p) => p.type !== 'polarity') && distinctSubjects(a.value, detail.value)
      if (distinct) continue
      let relation = compareDetail(a, detail)
      if (!relation && directCheck && ref.source === 'source') {
        relation = policyConflict(quote, ref.text, prompt, records)
          ? 'opposite'
          : scopedReading(simplify(quote), simplify(ref.text), simplify(prompt), records)
      }
      if (!a && !relation) continue
      if (
        !relation &&
        a &&
        detail &&
        records.length &&
        (ref.source === 'source' || (!sourceRows.length && ref.label === 'Your message'))
      ) {
        relation = shortValue(a, detail, prompt, quote, records)
        if (!relation && lookUp) relation = lookupDetail(a, detail, prompt, records)
      }
      if (a && update && !/\b(?:not|never|no|from|instead|rather than)\b/.test(a.value)) {
        const [oldValue, current] = update.map((s) => literal(s).replace(/^['"]|['"]$/g, ''))
        if (
          instruction &&
          instruction.relation !== 'support' &&
          oldValue &&
          current &&
          contains(a.value, current) &&
          !contains(a.value, oldValue) &&
          contains(tidy(instruction.ref.text), oldValue)
        )
          relation = 'support'
        if (
          oldValue &&
          current &&
          oldValue !== current &&
          /[\p{L}\d]/u.test(oldValue) &&
          /[\p{L}\d]/u.test(current) &&
          !/^(?:the |a |it$|that$|this$|no$|yes$|and$|or$|my |our |your )/.test(oldValue) &&
          contains(a.value, oldValue) &&
          !contains(a.value, current) &&
          (shared(a.terms, words(literal(ref.text))) >= 1 ||
            a.value === oldValue ||
            a.value.split(' ').length <= 6)
        )
          relation = 'replaced'
      }
      if (!relation) continue
      if (ref.source === 'user') instruction = { ref, relation }
      else if (!source) source = { ref, relation }
      else if (source.relation !== relation) source.ambiguous = true
    }
    if (instruction && source && instruction.relation !== source.relation) return
    return instruction || (source?.ambiguous ? undefined : source)
  }
}

// A few unambiguous policy clauses. A reference to a fee or a limit
// alone is not enough. Bind the item, units and comparison direction.
function policyConflict(answer, source, prompt, records) {
  const q = literal(answer),
    s = literal(source),
    p = literal(prompt)
  if (
    !q ||
    !s ||
    q.length > 190 ||
    noClaim.test(q) ||
    /\b(?:not|no|never|sometimes|usually|except|instead|unconfirmed|other|different|additional|initial|previous|prior|under the old|may|unknown|unclear)\b/.test(
      q,
    ) ||
    /\b(?:if|except|unless|depending|instead|may|formerly|sometimes|only when|normally|usually|limited to)\b/.test(
      s,
    )
  )
    return false
  const requirement = s.match(
    /\b(?:bring|present|provide|require[sd]?|show|include|supply|submit|must have|need)\s+both (?:of )?(?:the |your )?([a-z-]{3,})s\b/,
  )
  const single = q.match(/\b(?:either|one|a single|just a)\s+(?:of (?:the |your )?)?([a-z-]{3,}?)s?\b/)
  if (
    requirement &&
    single &&
    requirement[1] === single[1] &&
    /\b(?:enough|suffices?|sufficient|works?|acceptable|will do|all you need|required|only need|only have to)\b/.test(
      q,
    ) &&
    !/\b(?:and|as well as|plus|another)\b/.test(q) &&
    records.filter((r) => r.includes(requirement[1])).length === 1
  )
    return true
  const included = s.match(
    /\b(?:fee|price|ticket|cost|registration|fare|admission|package|pass|tuition|membership) (?:includes?|covers?) ([\p{L} ,&'-]{3,90})$/u,
  )
  const charge = q.match(
    /^(?:the )?([\p{L}'-]+(?: [\p{L}'-]+){0,2}) (?:costs? extra|is (?:billed|charged) separately|(?:has|requires) (?:a |an )?(?:separate|extra) (?:fee|charge)|is extra)$/u,
  )
  if (
    included &&
    charge &&
    !/\b(?:additional|first|initial|only|basic|standard|excluding|up to|free trial)\b/.test(s) &&
    included[1].split(/\s*(?:,|\band\b|&)\s*/).some((a) => a.replace(/^(?:the|an?) /, '') === charge[1]) &&
    records.filter((r) => contains(r, charge[1])).length === 1
  )
    return true
  // “Longer than” excludes the endpoint. “At least” includes it.
  const rule = s.match(
    /\b(?:longer than|more than|over|shorter than|less than|fewer than|under) (\d+|[a-z]+) (hours?|minutes?|days?|months?|years?|nights?|people|guests?|items?|tickets?)\b/,
  )
  if (
    rule &&
    /\b(?:for|require[sd]?|eligible|available|qualif\w+|covered|included|free)\b/.test(s) &&
    !/\b(?:no|never|not|without|limit|up to)\b/.test(s)
  ) {
    const count = (x) =>
      x.replace(/\b[a-z]+\b/g, (w) => (countWords.includes(w) ? String(countWords.indexOf(w)) : w))
    const n = count(rule[1])
    if (!/^\d+$/.test(n)) return false
    const unit = rule[2].replace(/s$/, '')
    const exact = new RegExp('\\b' + n + '[ -]' + unit + 's?\\b')
    if (
      exact.test(count(p)) &&
      records.length === 1 &&
      /^yes\b/.test(q) &&
      !/\b(?:no|not|never|only if|more than|longer than|under|less than|above|over|at most|too (?:long|short|many|few))\b/.test(
        p,
      ) &&
      /\b(?:qualif\w*|eligible|included|free|covered)\b/.test(p) &&
      (q === 'yes' || exact.test(count(q))) &&
      !/\b(?:under|over|longer than|more than|above|less than)\b/.test(q)
    )
      return true
  }
  return false
}
