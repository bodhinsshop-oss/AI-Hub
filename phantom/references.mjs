// A reference is checkable only against the sources actually supplied.
// Absence on the open web cannot be inferred from a missing local match.
const textOf = (s, limit = 18000) => (typeof s === 'string' ? s.slice(0, limit) : '')
const tidy = (s) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^\p{L}\d]+/gu, ' ')
    .trim()
const normURL = (s) => {
  try {
    const url = new URL(s)
    if (!['https:', 'http:'].includes(url.protocol)) return ''
    url.hash = ''
    for (const key of [...url.searchParams.keys()])
      if (/^(?:utm_|ref$|fbclid|gclid)/i.test(key)) url.searchParams.delete(key)
    return url.href.replace(/\/$/, '')
  } catch {
    return ''
  }
}
const doi = /\b10\.\d{4,9}\/[-._;()/:a-z0-9]+/gi
const ids = (s) => [...s.matchAll(doi)].map((m) => m[0].toLowerCase().replace(/[.;,)]*$/, ''))
const ignore = new Set(
  'the and for of on as is its an a or at from about with have has had were was by to that i it in this can does you could should would did who whose when which what where how actual give look say says states reported reports records record cites cite lists shows use based according following gives exact please number figure found appears says mention mentions provides provided named source reference file document sheet text details notes mentions see find first second third passage'.split(
    ' ',
  ),
)
const numberNames =
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(
    ' ',
  )
function markers(value) {
  const list = new Set()
  for (const word of tidy(value).split(' ')) {
    const digit = numberNames.indexOf(word)
    if (digit >= 0) {
      list.add(String(digit))
      continue
    }
    if (ignore.has(word)) continue
    if (/^\d+$/.test(word)) list.add(word)
    else if (word.length >= 3)
      list.add(
        word
          .replace(/ies$/, 'y')
          .replace(/(?:ing|ed|s)$/, '')
          .replace(/e$/, ''),
      )
  }
  return list
}
// When a reply attributes a detail to a specific work, the other sources
// supply counterevidence. Absence from the cited excerpt alone is inconclusive.
function attribution(docs, chosen, quote, question) {
  if (
    docs.length < 2 ||
    !chosen.body ||
    chosen.body.includes('[…]') ||
    chosen.body.length >= 32000 ||
    /\b(?:no mention|not (?:in|from|according|supported|mentioned|found|listed)|doesn.t|does not|different|unlike|compared|instead|except|omits|fails|other sources|either|also|both|unsure|speculate|might|cannot|couldn.t|neither)\b/i.test(
      quote,
    )
  )
    return
  const attributionPrompt =
    /\b(?:cite|citation|specific|source|reference|refer|where|which|document|mention|attribute|record|according|link|reported|find|indicate)\b/i.test(
      question,
    )
  const literal = tidy(quote.replace(/\[\d+\]/g, ' ')).replace(chosen.key, ' ')
  const terms = markers(literal)
  if (attributionPrompt && terms.size < 3 && question.length < 300 && !/\n/.test(question)) {
    for (const term of markers(question)) terms.add(term)
  }
  if (!terms.size) return
  const candidates = docs.filter((d) => d !== chosen && d.body)
  const sc = (d) => {
    d.terms ??= markers(d.body)
    return new Set([...terms].filter((w) => d.terms.has(w)))
  }
  const cited = sc(chosen)
  for (const other of candidates) {
    const hits = sc(other)
    const only = [...hits].filter((w) => !cited.has(w))
    const distinguishing = only.some((w) => /^\d+$/.test(w) || w.length >= 5)
    const extra = [...cited].some((w) => !hits.has(w))
    if (extra || only.length === 0) continue
    if (
      (only.length >= 2 && (distinguishing || (!cited.size && hits.size >= 3))) ||
      (only.length === 1 && /^\d+$/.test(only[0]) && !cited.size && attributionPrompt) ||
      (only.length === 1 &&
        hits.size >= 3 &&
        distinguishing &&
        attributionPrompt &&
        !/\b(?:no|not)\b/i.test(other.body))
    ) {
      return {
        conflict: true,
        reason: 'These details appear in another supplied source. Check the attribution.',
        excerpt:
          chosen.label +
          ' · ' +
          chosen.body.slice(0, 135) +
          '\n' +
          other.label +
          ' · ' +
          other.body.slice(0, 210),
      }
    }
  }
}

export function referenceIndex(input, text) {
  const docs = (Array.isArray(input.evidence) ? input.evidence : [])
    .slice(0, 16)
    .filter(Boolean)
    .map((e, index) => {
      const title = textOf(e.title, 250)
      const body = textOf(e.text, 32000)
      const url = textOf(e.url, 1500)
      return {
        index,
        title,
        body,
        url,
        href: normURL(url),
        label: title || url || 'Source ' + (index + 1),
        key: tidy(title),
        ids: ids(title + ' ' + url + ' ' + body),
      }
    })
  if (!docs.length) return () => undefined
  const restricted =
    /\b(?:only|solely|exclusively|based (?:strictly |entirely )?on|from (?:these|the (?:attached|supplied|provided|included))|use (?:the |these )?(?:sources|references|passages|documents)|cited sources|closed book)\b/i.test(
      textOf(input.prompt, 10000),
    )
  return (quote) => {
    const order = [
      ...quote.matchAll(
        /\[(\d{1,3})\](?!\s*\()|\b(?:source|reference|passage|document)\s*#?\s*(\d{1,3})\b/gi,
      ),
    ].map((m) => Number(m[1] || m[2]))
    const references = [...quote.matchAll(/https?:\/\/[^\s<>"’)\]]+/gi)]
      .map((m) => normURL(m[0].replace(/[.,;]+$/, '')))
      .filter(Boolean)
    const mentioned = ids(quote)
    const normalized = tidy(quote)
    const named = docs.filter(
      (d) =>
        d.key.length >= 5 &&
        !/^(?:source|file|document|passage|report|reference|untitled)$/.test(d.key) &&
        (' ' + normalized + ' ').includes(' ' + d.key + ' '),
    )
    const linked = docs.filter(
      (d) => references.includes(d.href) || d.ids.some((id) => mentioned.includes(id)),
    )
    const numbered = docs.filter((d) => order.includes(d.index + 1))
    const citation =
      numbered.length === 1
        ? numbered[0]
        : named.length === 1
          ? named[0]
          : linked.length === 1
            ? linked[0]
            : !named.length && !numbered.length && !linked.length
              ? namedReference(docs, normalized)
              : undefined
    const creditMismatch = credit(docs, textOf(input.prompt, 10000), quote, citation)
    if (creditMismatch) return creditMismatch
    const which = citation || (docs.length === 1 ? docs[0] : undefined)
    if (
      order.length === 1 &&
      (order[0] < 1 || order[0] > docs.length) &&
      !text.includes('[' + order[0] + ']:') &&
      !docs.some(
        (d) =>
          d.body.includes('[' + order[0] + ']') ||
          new RegExp('\\b(?:reference|source|passage|document)\\s*#?' + order[0] + '\\b', 'i').test(d.title),
      ) &&
      (restricted || (docs.every((d) => d.title || d.url) && !/\bpassage\s*\d/i.test(quote))) &&
      !/\n\s*\[?\d+\]?[.):]?\s+https?:\/\//.test(text)
    )
      return {
        conflict: true,
        reason: 'The cited source number is outside the supplied list.',
        excerpt: 'Source ' + order[0] + ' was cited. The list contains ' + docs.length + '.',
      }
    if (
      citation &&
      order.length === 1 &&
      linked.length === 1 &&
      linked[0] !== citation &&
      numbered.length === 1
    )
      return {
        conflict: true,
        reason: 'The source number and the link point to different references.',
        excerpt: citation.label + ' · ' + citation.url,
      }
    if (
      which &&
      mentioned.length === 1 &&
      which.ids.length &&
      !which.ids.includes(mentioned[0]) &&
      !linked.length &&
      (citation || restricted || /\b(?:doi|identifier|citation)\b/i.test(quote))
    )
      return {
        conflict: true,
        reason: 'The DOI differs from the supplied reference.',
        excerpt: which.label + ' · ' + which.ids[0],
      }
    if (
      which?.href &&
      references.length === 1 &&
      !linked.length &&
      !mentioned.length &&
      (citation || restricted || /\b(?:source|link|url|reference)\s*(?:is|:)/i.test(quote)) &&
      !which.body.includes(references[0]) &&
      !/\b(?:example|hypothetical|alternative|other|related|instead)\b/i.test(
        quote.replace(/https?:\/\/\S+/gi, ''),
      )
    ) {
      const expected = new URL(which.href),
        actual = new URL(references[0])
      if (
        expected.hostname.replace(/^www\./, '') !== actual.hostname.replace(/^www\./, '') ||
        (expected.pathname !== '/' &&
          expected.pathname.replace(/\/$/, '') !== actual.pathname.replace(/\/$/, ''))
      )
        return {
          conflict: true,
          reason: 'The cited address differs from the supplied reference.',
          excerpt: which.label + ' · ' + which.url,
        }
    }
    if (
      which?.body &&
      which.body.length < 32000 &&
      !which.body.includes('[…]') &&
      (citation ||
        restricted ||
        /\b(?:verbatim|exact quote|word for word|direct quote|reads?|states?|says?|wrote|according to|quoted)\b/i.test(
          quote,
        ))
    ) {
      const exact = [...quote.matchAll(/(?:["“])([^"“”\r\n]{10,260})(?:["”])/g)]
      for (const [, part] of exact) {
        if (/\.\.\.|…|\[|\]/.test(part) || tidy(part).split(' ').length < 3 || !tidy(part)) continue
        if (
          !tidy(which.body).includes(tidy(part)) &&
          !docs.some((d) => d !== which && tidy(d.body).includes(tidy(part)))
        )
          return {
            conflict: true,
            reason: 'I couldn’t find this direct quotation in the supplied text.',
            excerpt: which.label + ' · ' + which.body.slice(0, 300),
          }
      }
    }
    if (named.length === 1 && numbered.length === 1 && named[0] !== numbered[0] && order.length === 1)
      return {
        conflict: true,
        reason: 'The named document and citation number do not match.',
        excerpt: numbered[0].label + ' · ' + numbered[0].body.slice(0, 300),
      }
    if (citation && named.length < 2 && order.length < 2 && !references.length && !mentioned.length) {
      const conflict = attribution(docs, citation, quote, textOf(input.prompt, 10000))
      return conflict || { source: citation.index, attributed: true }
    }
    if (linked.length === 1) return { source: linked[0].index, matched: true }
  }
}

// Bibliographic labels can be outside the passage. Resolve abbreviated
// titles only when a unique, meaningful part of one supplied title matches.
function namedReference(docs, normalized) {
  const words = new Set(normalized.split(' '))
  const results = docs.filter((d) => {
    if (!d.title || d.title.length > 175) return false
    const aliases = d.title.split(/,\s+|\s+[-|:]\s+|:\s+/)
    return aliases.some((alias) => {
      const parts = tidy(alias)
        .split(' ')
        .filter((w) => !ignore.has(w))
      return (
        parts.length >= 2 &&
        parts.some((w) => w.length >= 4) &&
        parts.every((w) => words.has(w)) &&
        (' ' + normalized + ' ').includes(' ' + tidy(alias) + ' ')
      )
    })
  })
  return results.length === 1 ? results[0] : undefined
}
function credit(docs, question, quote, citation) {
  if (
    !docs.length ||
    docs.length > 6 ||
    question.length > 360 ||
    quote.length > 240 ||
    docs.some((d) => d.body.length > 1800 || d.body.includes('[…]')) ||
    /\b(?:unknown|unsure|not |no |can't|cannot|unable|unclear|maybe|perhaps|probably|might|guess|could|instead|hypothetical|neither|unsigned|unattributed|incorrect|example|seems|different|other|both|except|unconfirmed)\b/i.test(
      quote,
    )
  )
    return
  const topic = tidy(question)
  const value = tidy(quote)
  const bad = (d, reason) => ({ conflict: true, reason, excerpt: d.label + ' · ' + d.body.slice(0, 310) })
  if (/\b(?:author|wrote|writer|authored|attribute|attribution|written by|byline|credited)\b/.test(topic)) {
    const source = docs.find(
      (d) =>
        /\b(?:unsigned|anonymous|unattributed|author (?:is )?unknown|no byline)\b/i.test(d.body) &&
        [...markers(question)].some((w) => w.length > 4 && markers(d.body).has(w)),
    )
    if (
      source &&
      /\b(?:written by|authored by|author is|wrote|attribute it to|credited to)\b/.test(value) &&
      /\b\p{Lu}[\p{L}'-]+\s+\p{Lu}[\p{L}'-]+\b/u.test(quote) &&
      !docs.some((d) => /\b(?:signed by|authored by|written by|author (?:is|was)|byline:)\b/i.test(d.body))
    )
      return bad(source, 'This passage has no named author. Check the attribution before crediting someone.')
    const roles = docs.flatMap((d) =>
      [
        ...d.body.matchAll(
          /\b(\p{Lu}[\p{L}'-]+(?: \p{Lu}[\p{L}'-]+){0,2}) (?:is |was |as )(?:the )?(author|writer|editor|illustrator|designer|translator|photographer|publisher)\b/gu,
        ),
      ].map((m) => ({ d, person: tidy(m[1]), role: m[2] })),
    )
    const authors = roles.filter((r) => /^(?:author|writer)$/.test(r.role))
    if (
      authors.length === 1 &&
      !value.includes(authors[0].person) &&
      roles.some((r) => r.d === authors[0].d && r.person !== authors[0].person && value.includes(r.person)) &&
      /\b(?:author|wrote|writer|written by)\b/.test(value)
    )
      return bad(authors[0].d, 'The record credits different people for these roles.')
  }
  if (
    !citation ||
    docs.length < 2 ||
    !/\b(?:source|cite|reference|which|where|who|record|mentions?|support|supports|attribute|page|minute|according)\b/.test(
      topic,
    )
  )
    return
  const details = [...markers(question)].filter(
    (w) =>
      w.length >= 4 &&
      !/^(?:support|sourc|quot|document|credit|statement|claim|indicat|provid|specif|reference|citat|page|record|accord|which|detail|inform|titl|minut|mention|attribut|confirm|exact|author|person|named|articl|direct)$/.test(
        w,
      ),
  )
  const overlap = (d) => details.filter((w) => markers(d.body).has(w))
  if (!details.length || overlap(citation).length) return
  const sources = docs.filter((d) => d !== citation && overlap(d).length >= 2)
  if (sources.length !== 1) return
  return {
    conflict: true,
    reason: 'The details in the question appear in a different source. Check the attribution.',
    excerpt:
      citation.label +
      ' · ' +
      citation.body.slice(0, 130) +
      '\n' +
      sources[0].label +
      ' · ' +
      sources[0].body.slice(0, 205),
  }
}
