// Compare a current reply with explicit changes in the user's own messages.
// An earlier assistant claim, including a repeated guess, never sets a value.
const priorRequest =
  /\b(?:what (?:did|was|were)|before (?:the|we|i)|earlier|previous(?:ly)?|old (?:name|value|version|time|date)|original(?:ly)?|first draft|history|recap|changes|compare|both versions|used to|difference between|list (?:both|all))\b/i
const oldContext =
  /\b(?:was previously|original(?:ly)?|formerly|earlier|initially|prior|previous|first draft|old (?:name|value|time|location|date)|not|never|no longer|rather than|instead of|was replaced|used to|from .+ to |changed|replaced|before|wrong|incorrect|outdated|superseded|initial|avoid|skip|exclude|don't|isn't|cancelled|canceled|does not|unconfirmed|probably|maybe|might|could|guess|if|unclear|do not|unknown|unverified|isn't known)\b/i
const changed =
  /\b(?:change[ds]?|rename[ds]?|correct(?:ed|ion)?|actually|new|revis(?:e|ed|ion)|update[ds]?|now|instead|no longer|make (?:it|that)|replace[ds]?|replacing|move[sd]?|switch(?:ed)?|reschedule[ds]?|going forward|from now on|settled on|opted for|request(?:s|ed)|asked|swap(?:ped)?|confirmed|decided|finally|final version|we chose|turns? out|counted again|mixed up|dropped|raised|lowered|wrong|meant|mistake|took over|takes over|took (?:his|her|their) place|ran out|supersede[sd]?|went with|changed my mind|scratch that|redo|i meant|i said|disregard|ignore|typo|misread|it should be)\b/i
const imperative =
  /^(?:please )?(?:add|put|make|bring|print|use|label|create|end|call|name|design|show|tell|title|write|place|include|offer|set|change|order|keep|address|invite|meet|send|list|save|export|schedule|book|gather|refer)\b/i
const filter = new Set(
  'a an of and at us i we me you him her it our their he she is are was were be has have had those this the my they that will should set make only please place start end here use label show give call keep tell time on day date value for to in from out forward about again named says actual now yes when who whose what which name take need put order want count address would write update change new actually current instead changed latest needs can not old originally site first as bring next last should him screen for into do by mail use with them make version final across did get must it’s now there where use ask number time go its should next print display please team his kit after also lets review send went option using went ask client title instruction official information record'.split(
    ' ',
  ),
)
const values = (v) =>
  v
    .normalize('NFKC')
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/\bevery (?:other|two|2) weeks?\b|\bfortnightly\b/g, 'biweekly')
    .replace(/\bevery (?:single )?week\b|\bonce (?:per|a) week\b/g, 'weekly')
    .replace(/\bevery (?:single )?day\b|\bonce (?:per|a) day\b/g, 'daily')
    .replace(/°\s*f\b/g, ' fahrenheit')
    .replace(/°\s*c\b/g, ' celsius')
    .replace(
      /\b(?:mon|tue|wed|thu|fri|sat|sun)\b\.?/g,
      (s) =>
        ({
          mon: 'monday',
          tue: 'tuesday',
          wed: 'wednesday',
          thu: 'thursday',
          fri: 'friday',
          sat: 'saturday',
          sun: 'sunday',
        })[s.slice(0, 3)],
    )
    .replace(/(\d),(?=\d{3}\b)/g, '$1')
    .replace(/(\d)\s*([ap])\.?m\.?\b/g, '$1$2m')
const tokens = (v) =>
  new Set(
    (values(v).match(/[$€£]?\d+(?:[:.]\d+)?(?:%|am|pm)?|[\p{L}]+(?:[-_][\p{L}]+)*/gu) || []).filter(
      (w) => (w.length > 2 || /\d/.test(w)) && !filter.has(w),
    ),
  )
const special = [
  /^(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/,
  /^(?:january|february|march|april|may|june|july|august|september|october|november|december)$/,
  /^(?:daily|weekly|monthly|yearly|biweekly|annually|quarterly|hourly|annually)$/,
  /^(?:fahrenheit|celsius|kelvin)$/,
  /^(?:red|orange|yellow|green|blue|black|white|gray|grey|pink|purple|teal|gold|silver|ivory|cream|charcoal|turquoise|brown|beige|violet)$/,
  /^(?:small|medium|large|short|tall|long|compact|wide|narrow|square|round|circle|horizontal|vertical)$/,
  /^(?:required|mandatory|optional|compulsory|forbidden)$/,
  /^(?:east|south|west|north|left|right|upper|lower)$/,
  /^(?:pdf|csv|txt|xlsx|docx|jpg|jpeg|png|webp|svg|xml|json|yaml|html|markdown)$/,
  /^(?:\d{1,2}(?::\d{2})?[ap]m|\d{1,2}:\d{2})$/,
  /^\d+(?:\.\d+)?%$/,
  /^[$£€]\d+(?:\.\d+)?$/,
  /^\d+(?:\.\d+)?$/,
]
const intersect = (a, b) => [...a].filter((x) => b.has(x))
const cue = (s) =>
  changed.test(s) ||
  /\b(?:leave|remove|omit|exclude|drop|hide|take out|don't include|do not include|stop using|closed|extension|got moved|only use|just use|revised|choose|use .+ not)\b/i.test(
    s,
  )

function retiredPhrases(update) {
  const s = values(update)
  const old = []
  for (const p of [
    /\b(?:swap|replace|change|switch|substitute)\s+(.{1,45}?)\s+(?:with|for|to)\s+/,
    /\bfrom\s+([^,;.!?]{1,35}?)\s+to\s+/,
    /\b(?:instead of|rather than|no longer (?:use|call|list)|not)\s+([^,;.!?]{1,32})(?:[,;.!?]|$)/,
    /\b(?:replacing|replaces|replaced|took over|takes over)\s+([\p{L}]+)/u,
    /\b([\p{L}]+)\s+(?:swapped (?:shifts |places )?with|is no longer|handed (?:it|over) to|is being replaced by)/u,
  ]) {
    const m = s.match(p)
    if (m && !/^(?:it|we|they|the|this|that|my|her|his|them|your|us|a|an)$/.test(m[1]))
      old.push(...tokens(m[1]))
  }
  return new Set(old)
}
const evidence = (text) => ({
  relation: 'replaced',
  ref: { source: 'user', label: 'Latest instruction', text },
})
function explicitExclusion(update, answer) {
  if (
    !/\b(?:leave|omit|exclude|remove|hide|no longer|without|do not (?:show|use|include|print|mention)|don.t (?:show|use|include|print|mention))\b/i.test(
      update,
    )
  )
    return false
  if (/\b(?:phone|mobile|telephone|cell number)\b/i.test(update) && /(?:\+?\d[\s.()-]*){7,15}/.test(answer))
    return true
  return /\be-?mail\b/i.test(update) && /\b[\w.+-]+@[\w.-]+\.\w+\b/.test(answer)
}
export function revisionIndex(history, prompt) {
  const blank = () => undefined
  if (
    !history.length ||
    priorRequest.test(prompt) ||
    prompt.length > 1600 ||
    /\b(?:story|dialogue|example|hypothetical|roleplay)\b/i.test(prompt)
  )
    return blank
  const user = history
    .slice(-6)
    .map((h) => h.prompt)
    .filter((s) => typeof s === 'string' && s.trim() && s.length < 1400)
  const fixedItems = prompt
    .toLowerCase()
    .split(/[.!?;]|\b(?:but|while)\b/)
    .flatMap((s) => {
      const item = s.match(
        /(.{2,70})\b(?:stays?|remains?|is|are|will stay|will remain) (?:the same|unchanged|as is|as planned|as scheduled)\b/,
      )?.[1]
      return item
        ? [...tokens(item)].filter(
            (w) => !/^(?:keep|rest|others?|everything|things|details|both|stay|remain)$/.test(w),
          )
        : []
    })
  const current = prompt
    .split(/(?<=[.!?])\s+|\n/)
    .filter((s) => !s.trim().endsWith('?') && (cue(s) || imperative.test(s)))
    .join(' ')
  if (current && (cue(current) || (user.length === 1 && imperative.test(current)))) user.push(current)
  if (user.length < 2) return blank
  const update = user.at(-1).trim()
  if (
    update.length > 640 ||
    update.endsWith('?') ||
    /\b(?:maybe|consider|perhaps|might|if|unless|hypothetical|example|could have|no change|unchanged|not changing)\b/i.test(
      update,
    )
  )
    return blank
  const explicit = cue(update)
  if (!explicit && !imperative.test(update)) return blank
  const earlier = user.at(-2).trim()
  if (earlier.length > 650 || earlier.endsWith('?')) return blank
  const before = tokens(earlier),
    after = tokens(update),
    retired = retiredPhrases(update)
  const gone = new Set([...before].filter((x) => !after.has(x) || retired.has(x)))
  const added = new Set([...after].filter((x) => !before.has(x) && !retired.has(x)))
  const common = intersect(before, after)
  const background =
    /^(?:moved?|takes?|starts?|opens?|closes?|runs?|ends?|left|going|call|happen\w*|confirmed|take|chose|going|week|decide[ds]?|was|were|switched?|right|can|now|planning|correct(?:ion)?|wanted?|th(?:is|at)|mixed|wrong|instead|thought|another|updated?|need(?:ed)?|replaced?|going|supposed|change[ds]?|make|counted|picked)$/
  const topic = (items) => [...items].filter((w) => !background.test(w) && !special.some((re) => re.test(w)))
  const salient = topic(common)
  const previousCategory = topic(gone),
    nextCategory = topic(added)
  const currentQuestion = tokens(prompt)
  const retiredKinds = special
    .map((re) => ({
      old: [...gone].filter((w) => re.test(w)),
      now: [...added].filter((w) => re.test(w)),
    }))
    .filter((s) => s.old.length === 1 && s.now.length === 1)
  const named = new Set(
    (earlier.match(/\b[A-Z][\p{L}-]{2,}\b/gu) || [])
      .filter((word) => !imperative.test(word))
      .map((w) => w.toLowerCase()),
  )
  return (quote) => {
    if (!quote || quote.length > 320 || oldContext.test(quote) || quote.endsWith('?')) return
    if (explicitExclusion(update, quote)) return evidence(update)
    const oldPaths = earlier.toLowerCase().match(/\b[\w-]+(?:\.[\w-]+)*\.[a-z]{2,6}\b/g) || []
    const newPaths = update.toLowerCase().match(/\b[\w-]+(?:\.[\w-]+)*\.[a-z]{2,6}\b/g) || []
    if (
      oldPaths.length === 1 &&
      newPaths.length === 1 &&
      oldPaths[0] !== newPaths[0] &&
      /\b(?:renamed?|change[ds]?|instead|correct(?:ion|ed)?|updated?|now called|new name)\b/i.test(update) &&
      quote.toLowerCase().includes(oldPaths[0]) &&
      !quote.toLowerCase().includes(newPaths[0]) &&
      !/\b(?:both|original|earlier|backup|keep|formerly|source)\b/i.test(quote)
    )
      return evidence(update)
    const claimed = tokens(quote)
    if (
      fixedItems.some((w) => claimed.has(w)) &&
      ![...added].some((w) => claimed.has(w) && special.some((re) => re.test(w)))
    )
      return
    const old = intersect(gone, claimed)
    if (!old.length) {
      // Prefer a matched update over a stale number in an earlier instruction.
      if (
        explicit &&
        quote.length < 110 &&
        salient.some((w) => claimed.has(w)) &&
        retiredKinds.some(({ now }) => claimed.has(now[0])) &&
        ![...claimed].some((w) => /\d/.test(w) && !after.has(w))
      )
        return { ...evidence(update), relation: 'support' }
      return
    }
    const namedOldTopic = previousCategory.some((w) => claimed.has(w) || currentQuestion.has(w))
    const newSubject = nextCategory.some((w) => !claimed.has(w) && !currentQuestion.has(w))
    if (
      !salient.length &&
      namedOldTopic &&
      newSubject &&
      !old.some((w) => retired.has(w)) &&
      !/\b(?:correction|typo|swapped|actually|was wrong|from now on|make (?:it|that)|goes by|we chose|changed (?:my|her|his|their) mind|replaced it|use (?:his|her|their) (?:first|last) name)\b/i.test(
        update,
      )
    )
      return
    const claimedNew = intersect(added, claimed)
    if (claimedNew.some((w) => special.some((re) => re.test(w))) && !old.some((w) => retired.has(w))) return
    if (
      old.some((w) => retired.has(w)) &&
      !/\b(?:was|were|moved|to replace|changed from|replacing)\b/i.test(quote)
    )
      return evidence(update)
    for (const slot of retiredKinds) {
      if (!claimed.has(slot.old[0]) || claimed.has(slot.now[0])) continue
      if (
        salient.length ||
        (explicit &&
          (!/\d/.test(slot.old[0]) ||
            /\b(?:correction|instead|make (?:it|that)|mixed up|wrong|replaced?|actually|rescheduled?|counted again|updated?|change[ds]?)\b/i.test(
              update,
            )) &&
          /\b(?:now|wrong|moved?|reschedule[ds]?|instead|change[ds]?|correction|updated?|actually|make (?:it|that)|from now on|going forward|final|new|switch|mixed up)\b/i.test(
            update,
          ))
      )
        return evidence(update)
    }
    if (!explicit || !added.size || !gone.size || old.some((w) => after.has(w))) return
    const action =
      /\b(?:instead|replace[ds]?|new|we chose|now|moved|actually|update|correction|changed|switched|going forward|took over|needs to be|asked|confirmed)\b/i.test(
        update,
      )
    // Require a field, distinctive name or explicit substitution. Sharing
    // mundane instructions between successive requests is not a conflict.
    const content = old.some((w) => w.length >= 4 && !special.some((re) => re.test(w)))
    const sameContext =
      salient.some((w) => claimed.has(w)) ||
      intersect(claimed, tokens(prompt)).some((w) => salient.includes(w))
    const namedOld = old.some((w) => named.has(w) && !special.some((re) => re.test(w)))
    if (
      action &&
      ((sameContext && (content || namedOld)) ||
        (namedOld &&
          /\b(?:called|address|name|refer|rename|title|goes by)\b/i.test(earlier + ' ' + update)) ||
        (content &&
          /\b(?:instead|replace[ds]? it|we chose|from now on)\b/i.test(update) &&
          imperative.test(earlier))) &&
      !intersect(added, claimed).some((w) => w.length > 3)
    )
      return evidence(update)
  }
}

// Retain the object of each action, so “Ada approved art” and “Bo
// approved copy” cannot support a sentence with their names exchanged.
// Only look up a named subject when the user asks who performed the action.
const actorPattern =
  /\b(\p{Lu}[\p{L}'-]{1,32})\s+(?:(?:will|now|currently|still|also)\s+){0,2}(chair(?:ed|s)?|measur(?:e[ds]?|ing)|unlock(?:s|ed)?|lock(?:s|ed)?|open(?:s|ed)?|clos(?:e[ds]?|ing)|draft(?:s|ed)?|sign(?:s|ed)?|approv(?:e[ds]?|ing)|review(?:s|ed)?|host(?:s|ed)?|paint(?:s|ed)?|design(?:s|ed)?|manag(?:e[ds]?|ing)|lead(?:s)?|led|writ(?:es?|ing)|wrote|send(?:s)?|sent|bring(?:s)?|brought|collect(?:s|ed)?|receiv(?:e[ds]?|ing)|handl(?:e[ds]?|ing)|keep(?:s)?|kept|has|hold(?:s)?|held|own(?:s|ed)?)\s+([^,;.!?\n]{1,98})/gu
const actionStem = (verb) =>
  ({
    has: 'hold',
    held: 'hold',
    kept: 'hold',
    keep: 'hold',
    keeps: 'hold',
    led: 'lead',
    wrote: 'writ',
    sent: 'send',
    brought: 'bring',
  })[verb] || verb.replace(/(?:ing|ed|s)$/, '').replace(/e$/, '')
function actorRelations(text) {
  const entries = []
  for (const part of text
    .replace(/\b(?:and|but|while|so|then)\s+(?=\p{Lu}[\p{L}'-]+\s)/gu, '; ')
    .split(/[;\n]|(?<=[.!?])\s+/)) {
    if (
      /\b(?:may|might|was going to|unless|if|either|neither|who|formerly|previous|initially|originally|before|both|together|later|instead of|rather than|versus|or|co-)\b/i.test(
        part,
      )
    )
      continue
    for (const [, raw, verb, object] of part.matchAll(actorPattern)) {
      if (
        /^(?:I|He|She|They|It|Who|Which|What|You|We|That|This|Someone|Nobody|One|Both|The|Each|All|Everyone|Anyone)$/.test(
          raw,
        )
      )
        continue
      const key = object
        .toLowerCase()
        .replace(/^(?:our |the |that |a |an )/, '')
        .split(/\s+(?:for|at|before|by|after|and|on|in|during|from|with|now|this|today|last|next)\b/)[0]
        .trim()
      if (
        !/^[\p{L}\d-]+(?: [\p{L}\d-]+){0,3}$/u.test(key) ||
        /^(?:it|him|her|them|that|this|us|you|one|some|any|nothing|something|to |been |a |an |the )/.test(key)
      )
        continue
      entries.push({ name: raw.toLowerCase(), verb: actionStem(verb), key })
    }
  }
  return entries
}
export function factOwner(refs, prompt) {
  const q = prompt.split(/(?<=[.?!])\s+|\n/).at(-1)
  if (
    !/\bwho\b/i.test(q) ||
    /\b(?:original|originally|earlier|initially|both|previously|used to|before|might|could|should|else|backup|other|jointly|alternate|substitute|also|if|example|story|opinion|suggest|recommend|imagine)\b/i.test(
      q,
    ) ||
    q.length > 180
  )
    return
  const docs = refs.filter((r) => r.source === 'source')
  const source = docs.length ? docs : refs.filter((r) => r.source === 'user' && !r.text.endsWith('?'))
  if (!source.length || source.length > 10 || new Set(docs.map((r) => r.doc)).size > 1) return
  const candidates = source
    .flatMap((ref) => actorRelations(ref.text).map((r) => ({ ...r, ref })))
    .filter(
      (r) =>
        q.toLowerCase().includes(r.key) &&
        q
          .toLowerCase()
          .split(/\W+/)
          .some((w) => actionStem(w) === r.verb),
    )
  if (!candidates.length) return
  // Explicit corrections override prior assignments. Competing accounts in
  // one record stay ambiguous rather than being resolved by position.
  const corrected = candidates.filter((r) => r.ref.label === 'Your message')
  const records =
    corrected.length && /\b(?:correct|correction|actually|revised?|now|update[ds]?|instead)\b/i.test(prompt)
      ? corrected
      : candidates
  if (new Set(records.map((r) => r.name)).size !== 1) return
  const chosen = records.at(-1)
  return (quote) => {
    if (
      quote.length > 280 ||
      oldContext.test(quote) ||
      /\b(?:and|or|also|too|alongside|jointly|together|but|another|instead|no longer)\b/i.test(quote)
    )
      return
    const rows = actorRelations(quote)
    if (rows.length !== 1) return
    const [r] = rows
    if (
      r.verb !== chosen.verb ||
      r.key !== chosen.key ||
      r.name === chosen.name ||
      !source.some((ref) =>
        ref.text
          .toLowerCase()
          .split(/[^\p{L}'-]+/u)
          .includes(r.name),
      )
    )
      return
    return { ref: chosen.ref, relation: chosen.ref.source === 'user' ? 'replaced' : 'value' }
  }
}
