import { pairsFor, withInference, withSupport } from '../../phantom/core.mjs'
import { available, inferPairs } from './index.mjs'
import { hasGuard, supportScores } from './guard.mjs'

// Keep the actual benchmark path identical to an offline desktop review.
export async function reviewEvidence(input, base, rank) {
  if (!base.claims.length || base.excluded) return base
  if (!available()) return withInference(base, [], null)
  const pairs = pairsFor(input, base, rank)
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
