import { requestBody } from './effort.mjs'
import { topicScores } from './semantic.mjs'
/** Resolve a turn against recent work locally. Ambiguous requests keep context.
 * A topic switch never deletes anything from the visible transcript. */
const switchTopic =
  /^(?:(?:ok(?:ay)?|hey|btw|also|quick question|anyway)[, .]+)*(?:unrelated\b|(?:a )?(?:different|new|separate|another|other|random) (?:question|topic|subject|task|thing|request)\b|(?:switch(?:ing)?|chang(?:e|ing)) (?:topics?|gears|subjects?)\b|random (?:but|one)\b|(?:(?:can|could|would) (?:you|u) )?(?:help (?:me )?with |do )?something else\b|on (?:another|a different) note\b|off[- ]topic\b|forget (?:that|it|the last .+?)[,:.]|start (?:over|fresh)\b)/i
const resume =
  /\b(?:back to (?:the |our |that |my )?|return (?:to|to the) |going back|go back and|resume (?:the |our |that )?|bring back|pick (?:it |that )?back up|where (?:we|you) left off|earlier (?:task|project|one|draft)|original (?:task|question|version|problem|plan)|we (?:planned|discussed)|as before)\b/i
const connective =
  /^(?:(?:ok(?:ay)?|please|yes|yeah|no|then|well|just|actually|and)[, .]+)*(?:now\b|but\b|also\b|instead\b|next\b|same\b|what (?:if|about)\b|how about\b|could (?:it|that)\b|(?:wait|still|continue|again|keep going|carry on|go ahead|retry|try again|one more)\b)/i
const dependent =
  /\b(?:it|its|that|them|those|there|these|itself|him|her|they|you (?:said|wrote|gave|made|used|mentioned|called)|we (?:just |already )?(?:made|used|had)|i (?:said|told|gave|sent|asked|mentioned)|previous|earlier|last (?:one|answer|reply|version)|same|above|below|(?:your|the) (?:last |first |previous )?(?:answer|result|draft|reply|example|response|summary|output|title|second one|original|other one)|again|our|before that|as well)\b/i
const filler = new Set(
  'please should could would about what where when which with that this those there into from then than their some still just make write tell your give explain another asked need want going back again return answer using only much when last question original previous earlier instead first become thing help other have like more change also build show today'.split(
    ' ',
  ),
)
function words(text) {
  return new Set(
    (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
      .filter((w) => w.length > 3 && !filler.has(w))
      .map((w) => w.replace(/s$/, '').replace(/(al|ive|able)ity$/, '$1')),
  )
}
// Remove common words about response format before comparing subjects.
const boilerplate = new Set(
  'reply short quick once simple first second third final really able design please prepare without using draft thing issue example question think problem work sentence include paragraph understand detail around today three four five little separate wording longer shorter answer assume heading total case clear number text'.split(
    ' ',
  ),
)
function subjectTerms(text) {
  return [...words(text)]
    .filter((w) => !boilerplate.has(w) && !/^\d+$/.test(w))
    .slice(0, 90)
    .join(' ')
}
function topicAffinity(text, past) {
  const q = subjectTerms(text)
  if (!q) return 0
  const recent = past.slice(-4).map((t) => subjectTerms(turnText(t)))
  return Math.max(0, ...topicScores(q, recent))
}
function turnText(turn) {
  return requestBody([turn.text, ...(turn.changes || [])].join(' ').slice(0, 3000))
}
function overlap(q, turn, includeAnswer = false) {
  if (!q.size) return 0
  const recent = includeAnswer
    ? turn.replies?.findLast((r) => r.status === 'done')?.text?.slice(-1600) || ''
    : ''
  const prior = words(turnText(turn) + ' ' + recent)
  let n = 0
  for (const word of q) if (prior.has(word)) n++
  return n
}
const persistent = (t) =>
  /\b(?:for (?:the )?(?:rest|remainder) of (?:this|the) (?:chat|conversation|session)|from now on|always (?:reply|answer|respond|use)|throughout this (?:chat|conversation))\b/i.test(
    t.text,
  )
// Revisions can start with "another question" or "start over". If they
// refer to existing work or requirements, keep their source in scope.
const priorReference =
  /\b(?:(?:the |our |that )?same (?!time\b|day\b|place\b|price\b)\w+|(?:my|our|their|the|all|both|previous|those|these|earlier|existing) (?:[\w-]+ ){0,2}(?:restrictions|constraints|guidelines|requirements|limitations|preferences|instructions|criteria|rules|conditions|specifications|specs|feedback)|(?:about|regarding|concerning) (?:it|that|this|our)(?:\b|$)|(?:in|on|for|keeping|using|from) (?:your|our|that) (?:draft|code|answer|proposal|plan|version|list|example)|as (?:before|above|discussed)|you (?:just )?(?:said|wrote|mentioned|recommended))\b/i
export function conversationFocus(past, turn) {
  let last = past.at(-1)
  if (!last || turn.kind === 'helper' || turn.mode !== 'auto') return { previous: last }
  const text = requestBody(turn.changes?.at(-1) || turn.text).slice(0, 2500)
  const switchText = text.match(switchTopic)
  if (switchText && !priorReference.test(text.slice(switchText[0].length))) return { independent: true }
  // A courtesy exchange need not include the previous draft in its own
  // prompt, but it must not break the next edit's path back to that draft.
  if (
    last.profile?.social &&
    !/\b(?:greeting|hello|goodbye|thank.?you|just (?:said|replied|answered))\b/i.test(text)
  )
    last = past.findLast((t) => !t.profile?.social) ?? last
  // Find the most relevant substantial request, even with a quick detour in between.
  const returning = resume.test(text)
  const continuing =
    /^(?:ok(?:ay)?[, ]+|yes[, ]+|anyway[, ]+|please )*(?:go ahead|continue|resume|finish it|keep going|carry on|do it|implement (?:it|that)|now (?:implement|build|finish) (?:it|that))\b/i.test(
      text,
    )
  // A correction can refer to the original details while fixing the last answer.
  const correcting = /^(?:no|still|sorry|wrong|incorrect|wait|that'?s wrong|try again)\b/i.test(text)
  if (
    !correcting &&
    (returning ||
      (continuing &&
        (last.profile?.social ||
          last.profile?.quick ||
          (last.profile?.independent && last.profile?.tier === 'light'))))
  ) {
    const keys = words(text)
    let best,
      score = -1
    for (let i = past.length - 1; i >= 0; i--) {
      const t = past[i]
      if (t.profile?.social) continue
      const rank =
        overlap(keys, t) * 5 +
        (t.profile?.tier === 'deep' ? 2 : t.profile?.tier === 'standard' ? 1 : 0) -
        (t.profile?.quick ? 1 : 0)
      if (rank > score) {
        best = t
        score = rank
      }
    }
    if (best) return { previous: best, returning: true }
  }
  return { previous: last }
}
// A detailed brief can introduce a new subject without an explicit "new
// topic" prefix. Fragments, antecedents, and adaptations keep their source.
function fullBrief(text, past, profile) {
  if (profile.shortChange || profile.repair || profile.follow || text.length < 72) return false
  if (
    /\b(?:this (?:one|plan|code|time|same|example)|these|those|your (?!new)|we (?:planned|discussed)|you (?:said|wrote|gave|recommended|mentioned)|our (?:earlier|last|previous)|from (?:it|this|that|there)|for (?:it|this|that)|based on|as (?:above|before|you)|earlier|previous|again|same (?:as|idea|one|plan|approach|format|style)|instead|revisit|above|following (?:up|on)|(?:use|adapt|change|extend|modify|alter|revise|update|turn|make|take) (?:it|them|that|this|the)\b)\b/i.test(
      text,
    )
  )
    return false
  const direct =
    /^(?:(?:would|can|could) you |please |help me )?(?:create|write|draft|design|build|make|compose|give me|plan|implement|develop|prepare|suggest|word)\s+(?:me )?(?:an?|some|new|one|two|three|four|five|\d+)\s/i.test(
      text,
    )
  const situation =
    /^(?:i(?:'m| am| have| need| want| run)|we (?:run|publish|need|have|organize)|an? \w+|(?:two|three|four|five|\d+) \w+)\b/i.test(
      text,
    ) &&
    (text.length > 130 || /\d/.test(text))
  if (!direct && !situation && !/^(?:tell me what to bring|one more \w+ (?:thing|question))\b/i.test(text))
    return false
  const terms = words(text)
  if (terms.size < 7) return false
  // A self-contained-looking assignment can still refer to "that invoice"
  // or "this experiment". Check the noun against both sides of recent turns.
  const recent = past.slice(-4)
  for (const match of text.matchAll(/\b(?:this|that)\s+([\p{L}\p{N}]+)/giu)) {
    const reference = words(match[1])
    if (reference.size && recent.some((t) => overlap(reference, t, true))) return false
  }
  const shared = Math.max(...recent.map((t) => overlap(terms, t, true)))
  if (shared > 0 && (terms.size < 12 || shared / terms.size >= 0.12)) return false
  // One subject in common matters more than several shared formatting words.
  // Keep it when the user supplies a longer, more constrained continuation.
  const subject = new Set(subjectTerms(text).split(' ').filter(Boolean))
  if (recent.at(-1)?.profile?.parentTurn && overlap(subject, recent.at(-1), true)) return false
  return topicAffinity(text, recent) < 0.55
}
export function independentTurn(past, turn, profile, focus) {
  if (turn.kind === 'helper' || turn.mode !== 'auto' || !past.length) return false
  if (focus.independent || profile.social) return true
  if (profile.assignmentInput) return false
  if (focus.returning || profile.repair || turn.changes?.length || turn.files?.length || turn.actions?.length)
    return false
  const text = requestBody(turn.text).slice(0, 2400)
  if (priorReference.test(text)) return false
  // Ordinal references and ellipses need their source even when phrased
  // as complete questions with few words in common with the last request.
  if (
    /\b(?:the (?:first|second|third|last|next|previous|other) (?:one|two|three|option|choice|point|impact|effect|reason|result|example|method|case|version|step|suggestion)|(?:make|do|draft|write|show|build|give me|create) (?:one|another) (?:for|with|like)|(?:a|the) (?:decent |better |new |good )?subject line[?.! ]*$)/i.test(
      text,
    )
  )
    return false
  if (past.every((t) => t.profile?.social)) return !dependent.test(text)
  if (profile.quick && profile.domain === 'math') return true
  if (connective.test(text) || profile.follow) return false
  if (
    /\b(?:your (?:own |first |second |third |last |next )?(?:proposal|response|code|idea|answer|example|plan|work|draft|suggestion|solution|version|message)|(?:give|provide|add|include|share|explain|expand) (?:me )?(?:some )?more (?:detail|information|examples?)|option (?:[a-z]|\d+)|(?:day|part|step|section|version|example|point) \d+)\b/i.test(
      text,
    )
  )
    return false
  if (
    past.some((t) =>
      /^(?:(?:please|can you|i want you to) )*(?:act as|take the role of|pretend (?:you're|to be)|you are (?:an? |my )|be my )/i.test(
        requestBody(t.text),
      ),
    )
  )
    return false
  if (
    /\b(?:formula|spreadsheet|column|cell|rows?|excel)\b/i.test(text) &&
    past.slice(-3).some((t) => /\b(?:spreadsheet|column|cell|rows?|excel|formula)\b/i.test(turnText(t)))
  )
    return false
  if (
    /\b(?:from|with|given|carry|of|for)\s*\[[0-9., \-]+\]/i.test(text) &&
    !/\b(?:same|again|previous|instead|earlier|your|above)\b/i.test(text)
  )
    return true
  // A newly supplied record or a complete word problem can contain
  // pronouns that refer to its own first sentence.
  if (
    (profile.fieldLookup || profile.quantifiedRelations) &&
    !/\b(?:earlier|again|other|same|previous|your|as before|original|above|that (?:one|record)|what (?:if|about)|instead|last (?:time|one)|continue|another)\b/i.test(
      text,
    )
  ) {
    if (
      profile.fieldLookup &&
      /(?:[|:;]|\s\/\s|, )/.test(text) &&
      /(?:[A-Z0-9-]*\d[A-Z0-9-]*|[\w.-]+@[\w.-]+)/i.test(text) &&
      /\b(?:what(?:'s| is)|which|identify|find|extract)\b/i.test(text.slice(12))
    )
      return true
    if (
      profile.quantifiedRelations &&
      /^(?!(?:He|She|It|That|This|Everyone|Each|Who|Nobody|One|Someone)\b)[\p{Lu}][\p{L}-]+ (?:has|owns|bought|sells|makes|sees|collects|gave|receives)\b/u.test(
        text,
      )
    ) {
      const subject = words(text.split(/[.!?]/, 1)[0])
      if (subject.size && !past.slice(-4).some((t) => overlap(subject, t, true))) return true
    }
  }
  if (fullBrief(text, past, profile)) return true
  // A direct explanation question with its own subject can stand alone.
  if (
    /^(?:(?:can|could|would) you |please )?(?:explain|describe|tell me) (?:how|why|what) (?:an? |the )?[\w-]+ /i.test(
      text,
    ) &&
    !dependent.test(text) &&
    !/\b(?:this|my|your|our|same|we|such|above|original)\b/i.test(text) &&
    !past.slice(-4).some((t) => overlap(words(text), t, true))
  )
    return true
  if (
    /^(?:uppercase|lowercase|title case|sentence case|headline case|capitalize|punctuate|spell.?check)\b[^:\n]{0,45}[:\n]\s*.+/i.test(
      text,
    )
  )
    return true
  if (dependent.test(text)) return false
  if (
    /\b(?:a |the |any )?(?:friendlier|better|clearer|shorter|less \w+|more \w+|another|different) (?:name|word|phrase|label|heading|way to say|wording)\b/i.test(
      text,
    ) &&
    !text.includes(':')
  )
    return false
  if (
    /\b(?:this|the)\s+(?:file|document|data|image|project|attachment|text|idea|plan|one|article|list|problem|code|function|design|story|reason|trade.?off)\b/i.test(
      text,
    ) &&
    !text.includes(':')
  )
    return false
  const acronym = text.match(/^what (?:do|does) ([\w.-]+) stand for[?. ]*$/i)
  if (acronym)
    return !past
      .slice(-3)
      .some((t) => t.replies?.some((r) => r.text?.toLowerCase().includes(acronym[1].toLowerCase())))
  // Self-contained language and fact questions are frequent detours.
  // Honor an actual reference to a word or example just discussed.
  if (
    /^(?:what (?:does .{1,28} mean (?:in|on)|rhymes? with)|what(?:'s| is) (?:another word|a synonym) for |how (?:long|tall|wide|old) (?:is|was) (?:a|an) |(?:uk|us|british|american) spelling (?:of|for) |(?:do|does|is|are) [\w-]+ (?:always |usually )?(?:have |[0-9]+|before |after |[\w-]+[?.! ]*$)|when (?:should|can) (?:two|three|multiple) )/i.test(
      text,
    ) &&
    !dependent.test(text) &&
    !past.slice(-3).some((t) => overlap(words(text), t, true))
  )
    return true
  if (profile.shortChange && !text.includes(':')) return false
  const keys = words(text)
  const recent = past.slice(-4)
  const shared = Math.max(...recent.map((t) => overlap(keys, t, true)))
  // A complete question with an unrelated subject does not need to carry
  // earlier requests into a new model. Short fragments stay attached.
  if (
    keys.size >= 3 &&
    text.length >= 32 &&
    shared <= 1 &&
    /^(?:how (?:would|do|does|should|can|could|is|are)|why (?:is|are|do|does|can|would)|what (?:kind|(?:file )?format|are|would|makes)|(?:can|could|would) you (?:give|describe|show|suggest|explain)|(?:is|are) (?:a |an )?[\w-]+ )/i.test(
      text,
    ) &&
    !/\b(?:also|and the|this|next|your|mine|me too|my|we|another|one of|second|rest of|each one|either|other|now|more|best one|the two|those|here|above)\b/i.test(
      text,
    ) &&
    topicAffinity(text, recent) < (shared ? 0.2 : 0.35)
  )
    return true
  if (shared) return false
  if (
    /^(?:what(?:'s|s| is| are| does)|who (?:is|was|wrote)|where is|when (?:is|did|was)|how (?:many|much|do i|can i|does)|translate\b|define\b|spell\b|calculate\b|compute\b)/i.test(
      text,
    ) &&
    !/\b(?:my|me|this|we|you|the next)\b/i.test(text)
  )
    return true
  if (
    /^(?:fix|rewrite|proofread|translate|summari[sz]e|format|extract|convert|classify|return|spell)\b[^:\n]{0,110}[:\n].+/i.test(
      text,
    )
  )
    return true
  if (
    /\b(?:given|assume|i (?:have|need)|each (?:has|holds|costs))\b/i.test(text) &&
    /\d/.test(text) &&
    keys.size >= 4
  )
    return true
  if (/\b(?:can you|please)\s+(?:explain|define|describe)\s+(?!the\b|this\b|my\b)\w+/i.test(text)) return true
  if (
    profile.tier === 'deep' &&
    keys.size >= 7 &&
    /^(?:my|a|an|we have|i (?:have|want|need))\s/i.test(text) &&
    !/\b(?:again|still|that|this|your|mentioned|discussed)\b/i.test(text)
  )
    return true
  return false
}
export function relevantHistory(past, task) {
  if (task.social) return []
  if (task.independent) return past.filter(persistent)
  // Follow the links between replies. Legacy conversations have no links and
  // retain their original chronological order.
  if (!task.parentTurn) return past
  const byId = new Map(past.map((t) => [t.id, t]))
  const used = new Set()
  let t = byId.get(task.parentTurn)
  if (!t) return past
  while (t && !used.has(t)) {
    used.add(t)
    if (t.profile?.independent) break
    if (!t.profile?.parentTurn) {
      for (const older of past.slice(0, past.indexOf(t))) used.add(older)
      break
    }
    t = byId.get(t.profile.parentTurn)
  }
  return past.filter((t) => used.has(t) || persistent(t))
}
