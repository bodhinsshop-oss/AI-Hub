import { loadData } from 'picker:data'
import { inspectTask } from '../desktop/intents.mjs'
import { planRoute } from '../desktop/router.mjs'
import { demoModels, selectionOptions } from './models.mjs'

const taskNames = {
  chat: 'conversation',
  writing: 'writing',
  coding: 'code',
  math: 'math',
  analysis: 'analysis',
  research: 'research',
  tools: 'computer actions',
  extraction: 'structured data',
}

function explain(model, task, candidateCount) {
  const label = taskNames[task.domain] ?? task.domain
  const summary = task.tier === 'deep'
    ? 'This request calls for deeper reasoning about ' + label + '.'
    : task.tier === 'light'
      ? 'The picker recognized this as a short request.'
      : 'This is a ' + label + ' task that needs a developed answer.'
  if (candidateCount === 1) return 'Only ' + model.name + ' is selected. ' + summary
  const comparison = task.tier === 'deep'
    ? 'The picker gave estimated capability more weight in this comparison.'
    : task.tier === 'light'
      ? 'The picker gave estimated speed more weight in this comparison.'
      : 'The picker balanced estimated capability and speed for the selected models.'
  return summary + ' ' + comparison
}

self.addEventListener('message', async ({ data }) => {
  const { id, prompt, models } = data ?? {}
  if (typeof prompt !== 'string' || !prompt.trim()) {
    self.postMessage({ id, error: 'Enter a prompt to try the picker.' })
    return
  }
  if (prompt.length > 12000) {
    self.postMessage({ id, error: 'Keep the prompt to 12,000 characters or fewer.' })
    return
  }
  const candidates = Array.isArray(models) ? demoModels.filter((model) => models.includes(model.key)) : []
  if (!candidates.length) {
    self.postMessage({ id, error: 'Select at least one model.' })
    return
  }
  try {
    await loadData()
    const text = prompt.trim()
    const task = inspectTask({ text })
    const { model } = planRoute(selectionOptions(text, candidates, task)).chosen[0]
    self.postMessage({
      id,
      model: model.key,
      reason: explain(model, task, candidates.length),
      tier: task.tier,
      task: task.domain,
    })
  } catch {
    self.postMessage({ id, error: 'The picker could not load or analyze this prompt. Try again.' })
  }
})
