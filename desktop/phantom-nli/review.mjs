import { pairsFor, withInference, withSupport, withLocalizedEvidence } from '../../phantom/core.mjs'
import { withPromptEvidence, groundingContext } from '../../phantom/context.mjs'
import { hasSpans, spanScores } from './spans.mjs'
import { locateClaims, warningFor } from './localize.mjs'
import { available, inferPairs } from './index.mjs'
import { hasGuard, supportScores } from './guard.mjs'

// Keep the actual benchmark path identical to an offline desktop review.
export async function reviewEvidence(input, base, rank) {
  if (!base.claims.length || base.excluded) return base
  if (!available()) return withInference(base, [], null)
  input = withPromptEvidence(input)
  const pairs = pairsFor(input, base, rank)
  const pendingClaims = base.claims.filter((c) => !c.checked)
  const index = pendingClaims[0]?.sourceIndex
  const bound =
    index != null && pendingClaims.every((c) => c.sourceIndex === index) ? input.evidence?.[index] : undefined
  // Keep an explicitly attributed claim tied to its cited document. A
  // separate document can support the fact but cannot validate the credit.
  if (bound?.text && input.evidence.length > 1) input = { ...input, evidence: [bound] }
  const context = groundingContext(input)
  if (context?.kind === 'document' && bound?.title && context.complete) {
    context.premise = bound.title.slice(0, 250) + ': ' + context.premise
    context.attribution = true
  }
  if (
    context?.complete &&
    input.useGuard !== false &&
    hasSpans() &&
    !input.partial &&
    input.text?.length <= 3200 &&
    base.claims.some((c) => !c.checked) &&
    !base.findings.some((f) => f.weight >= 75 && f.kind === 'missing-source')
  ) {
    try {
      const tokens = await spanScores(context.premise, input.text)
      if (tokens) {
        const reports = locateClaims(input, base, context, tokens, pairs)
        if (reports.length) {
          const top = reports[0].confidence
          let support = null
          if (
            (context.kind === 'document' ||
              (context.kind === 'instruction' && top >= 0.5) ||
              (context.kind === 'tool' && top >= 0.9)) &&
            hasGuard() &&
            context.premise.length <= 7500 &&
            input.text.length <= 2400 &&
            (input.deep ||
              (top >= 0.18 && (top < 0.995 || context.premise.length < 440 || context.kind !== 'document')))
          ) {
            try {
              ;[support] = await supportScores([
                { full: true, premise: context.premise, hypothesis: input.text },
              ])
            } catch {
              base.secondary = 'unavailable'
            }
          }
          for (const r of reports) r.high = warningFor(context, r, support)
          withLocalizedEvidence(base, context, reports, support)
          // Sentence extraction loses surrounding qualifiers. Only run it for
          // unresolved cases or an explicit request for a deeper recheck.
          if (
            !input.deep &&
            (base.score >= 75 || reports.every((r) => r.row.checked) || context.kind === 'document')
          )
            return base
          const pending = pairs.filter(
            (p) => p.overlap >= 0.28 && !base.claims.find((c) => c.start === p.start)?.checked,
          )
          if (!pending.length) return base
          return withInference(base, pending, await inferPairs(pending))
        }
      } else base.localization = 'length'
    } catch {
      base.localization = 'unavailable'
    }
  }
  if (!pairs.length) return base
  const linked = pairs.filter((p) => p.source === 'source')
  if (linked.length && input.useGuard !== false && hasGuard()) {
    try {
      const docs = input.evidence.filter((e) => e?.text)
      const whole = docs.length === 1 && input.text.length <= 2400 && docs[0].text.length <= 7500
      // A sentence taken out of context can look unsupported. Check the
      // source as a whole before attempting to localize an issue.
      if (whole) {
        const [score] = await supportScores([{ full: true, premise: docs[0].text, hypothesis: input.text }])
        if (score != null) {
          base.grounding = 'ready'
          base.document = score < 0.5 ? 'review' : score >= 0.72 ? 'likely supported' : 'inconclusive'
          if (score >= 0.5 && !input.deep) {
            if (linked.length === 1 && base.claims.length === 1 && score >= 0.86)
              return withSupport(base, linked, [score])
            return withSupport(base, [], [])
          }
        }
      }
      const scores = await supportScores(linked.map((p) => ({ ...p, premise: p.context })))
      withSupport(base, linked, scores)
    } catch {
      base.grounding = 'unavailable'
    }
  }
  const unresolved = pairs.filter(
    (p) => p.overlap >= 0.28 && !base.claims.find((c) => c.start === p.start)?.checked,
  )
  if (!unresolved.length) return base
  return withInference(base, unresolved, await inferPairs(unresolved))
}
