// Align reply words to nearby source phrases. Use offsets from the original
// reply, even when Unicode normalization changes the length of a word.
const pieces = /[\p{L}\d]+(?:[.'’\-][\p{L}\d]+)*%?/gu
const minor = new Set(
  'a an the and or on in is to i we there their they have has had do does did you he she him his her hers are be is was been were being of any for so not it its as this by with that then than from your which where who why what at on how when can could may might should also if answer another but whether one such into given some many each most more other include includes including will these those based according source sources passage passages text report information provided documents article'.split(
    ' ',
  ),
)
const qualifier =
  /\b(?:all|only|never|not|cannot|no|without|every|first|last|most|least|quite|more|less|many|some|always|same|different|since|just|before|after|around|less|higher|lower|with|within|primarily|mainly|about|around|must|today|currently|largest|oldest|smallest|recent|also|now|previously|originally|another|however|other|both|second|third|earliest|latest|widely|rather|often|usually|typically|including|over|under|next|between)\b/i
const credited =
  /\b(?:passage|source|document|according|provided|suggests?|states?|mentions?|tells?|information|given|explicitly|evidence|based|implies?|report|article|context|text)\b/i
const stem = (x) =>
  x.length < 4
    ? x
    : x
        .replace(/['’]s$/, '')
        .replace(/ies$/, 'y')
        .replace(/(?:ing|ed|ly|s)$/, '')
        .replace(/e$/, '')
const words = (text) =>
  [...text.matchAll(pieces)].map(({ 0: word, index }) => {
    const value = word.toLowerCase().normalize('NFKC')
    const key = stem(value)
    return { word, value, key, start: index, end: index + word.length, minor: minor.has(value) }
  })
const grams = (key) => {
  const chunks = []
  for (let i = 0; i < key.length - 2; i++) chunks.push(key.slice(i, i + 3))
  return chunks
}
const ratio = (n, d) => (d ? n / d : 0)

export function alignWords(source, answer) {
  const doc = words(source.slice(0, 12000))
  const reply = words(answer.slice(0, 3200))
  const lookup = new Map(),
    raw = new Set(),
    triples = new Set(),
    pairs = new Set(),
    sections = new Map()
  let section = 0
  for (const [i, token] of doc.entries()) {
    if (i && /[.!?\n]/.test(source.slice(doc[i - 1].end, token.start))) section++
    raw.add(token.value)
    if (i) pairs.add(doc[i - 1].key + ' ' + token.key)
    for (const gram of grams(token.key)) triples.add(gram)
    if (!lookup.has(token.key)) lookup.set(token.key, [])
    if (lookup.get(token.key).length < 48) lookup.get(token.key).push(i)
    if (!sections.has(token.key)) sections.set(token.key, new Set())
    sections.get(token.key).add(section)
  }
  const hits = reply.map((w) => lookup.get(w.key) || [])
  const repeated = new Map()
  for (const w of reply) repeated.set(w.key, (repeated.get(w.key) || 0) + 1)
  const isPair = (i) => i > 0 && i < reply.length && pairs.has(reply[i - 1].key + ' ' + reply[i].key)
  const seen = (i) => +(hits[i]?.length > 0)
  const n = reply.length
  let left = 0
  const lines = []
  for (let i = 0; i < n; i++) {
    if (i && /[.!?\n]/.test(answer.slice(reply[i - 1].end, reply[i].start))) left = i
    lines[i] = left
  }
  let right = n
  return reply.map((token, i) => {
    if (i === 0 || lines[i] !== lines[i - 1]) {
      right = i + 1
      while (right < n && lines[right] === lines[i]) right++
    }
    const list = hits[i]
    const group = sections.get(token.key)
    const g = grams(token.key)
    const position = list.length ? list[0] : -1
    const prev = reply[i - 1],
      next = reply[i + 1]
    let run = 0,
      longest = 0,
      localNew = 0,
      localCount = 0,
      localKey = 0,
      localNovel = 0
    let near = 0,
      nearSameLine = 0,
      ordered = 0,
      innerNew = 0,
      afterMissing = 0
    const start = Math.max(lines[i], i - 6),
      end = Math.min(right, i + 7)
    for (let j = start; j < end; j++) {
      const item = reply[j]
      localCount++
      if (!item.minor) localKey++
      if (!seen(j)) {
        localNew++
        if (!item.minor) localNovel++
        if (j > i) afterMissing++
        if (Math.abs(j - i) <= 2) innerNew++
        run++
        longest = Math.max(longest, run)
      } else run = 0
      if (j === i || item.minor || !list.length || !seen(j)) continue
      let close = false,
        correctOrder = false
      for (const v of hits[j]) {
        if (close && correctOrder) break
        for (const u of list) {
          if (Math.abs(v - u) <= 13) {
            close = true
            if ((v - u) * (j - i) > 0) {
              correctOrder = true
              break
            }
          }
        }
      }
      if (close) near++
      if (correctOrder) ordered++
      if (group)
        for (const s of sections.get(item.key)) {
          if (group.has(s)) {
            nearSameLine++
            break
          }
        }
    }
    const { word, value, key } = token
    const data = [
      +raw.has(value),
      list.length,
      ratio(position, doc.length),
      ratio(triples.size, doc.length),
      +token.minor,
      word.length,
      +/^[A-Z]/.test(word),
      +/^[A-Z]{2,}$/.test(word),
      +/\d/.test(word),
      +/%/.test(word),
      +qualifier.test(value),
      +credited.test(value),
      repeated.get(key),
      ratio(g.filter((v) => triples.has(v)).length, g.length),
      i,
      n - 1 - i,
      ratio(i, n),
      n,
      doc.length,
      ratio(n, doc.length),
      i - lines[i],
      right - i,
      right - lines[i],
      seen(i - 2),
      seen(i - 1),
      seen(i + 1),
      seen(i + 2),
      +isPair(i),
      +isPair(i + 1),
      +(prev?.minor || false),
      +(next?.minor || false),
      +((prev && /^[A-Z]/.test(prev.word)) || false),
      +((next && /^[A-Z]/.test(next.word)) || false),
      +((prev && credited.test(prev.value)) || false),
      localNew,
      innerNew,
      afterMissing,
      localNovel,
      longest,
      ratio(localNovel, localKey),
      ratio(localNew, localCount),
      near,
      nearSameLine,
      ordered,
      ratio(near, localKey),
      ratio(nearSameLine, localKey),
      ratio(ordered, localKey),
      +/[,;:]/.test(answer.slice(prev?.end || 0, token.start)),
      +/["“‘]/.test(answer.slice(Math.max(0, token.start - 2), token.start)),
    ]
    return { start: token.start, end: token.end, data }
  })
}
