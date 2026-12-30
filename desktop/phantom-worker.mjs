import { parentPort, workerData } from 'node:worker_threads'
import { analyze, withInference } from '../phantom/core.mjs'
// Electron's Node worker does not always expose the main process resources path.
if (!process.resourcesPath && workerData?.resources) process.resourcesPath = workerData.resources
async function review(input, base) {
  if (!base) return analyze(input)
  if (!base.claims.length || base.excluded) return base
  try {
    const nli = await import('./phantom-nli/index.mjs')
    if (!nli.available()) return withInference(base, [], null)
    let rank
    if (input.deep) {
      const { topicScores } = await import('./semantic.mjs')
      rank = (claim, passages) => {
        if (!passages.length) return -1
        const scores = topicScores(claim, passages.slice(-90))
        const best = Math.max(...scores)
        return best >= 0.55 ? Math.max(0, passages.length - 90) + scores.indexOf(best) : -1
      }
    }
    const { reviewEvidence } = await import('./phantom-nli/review.mjs')
    return await reviewEvidence(input, base, rank)
  } catch {
    return withInference(base, [], null)
  }
}
let queue = Promise.resolve()
parentPort.on('message', ({ id, input, base }) => {
  queue = queue
    .then(() => review(input, base))
    .then(
      (report) => parentPort.postMessage({ id, report }),
      () => parentPort.postMessage({ id, error: true }),
    )
})
