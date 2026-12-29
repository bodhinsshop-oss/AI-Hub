const hero = document.querySelector('.hero-art')

if (hero) {
  const nodes = [...hero.querySelectorAll('[data-art-model]')]
  const routes = [...hero.querySelectorAll('[data-art-route]')]

  for (const node of nodes) {
    node.addEventListener('click', () => {
      for (const candidate of nodes) {
        const selected = candidate === node
        candidate.classList.toggle('is-active', selected)
        candidate.setAttribute('aria-pressed', String(selected))
      }
      for (const route of routes) {
        route.classList.toggle('is-active', route.dataset.artRoute === node.dataset.artModel)
      }
    })
  }
}
const form = document.querySelector('#picker-form')
if (form) {
  const prompt = document.querySelector('#prompt')
  const output = document.querySelector('.demo-result')
  const title = document.querySelector('#result-title')
  const reason = document.querySelector('#result-reason')
  const modelNames = new Map(
    [...form.querySelectorAll('input[name="model"]')].map((input) => [
      input.value,
      input.nextElementSibling.firstChild.textContent.trim(),
    ]),
  )
  let worker
  let requestId = 0
  let responseTimeout

  function showResult(state, heading, explanation) {
    output.dataset.state = state
    title.textContent = heading
    reason.textContent = explanation
  }

  function handleWorkerFailure() {
    window.clearTimeout(responseTimeout)
    worker?.terminate()
    worker = undefined
    showResult('error', 'The picker could not start.', 'Try again to reload the recommendation engine.')
  }

  function getWorker() {
    if (worker) return worker
    worker = new Worker('/picker-worker.js', { type: 'module' })
    worker.addEventListener('message', ({ data }) => {
      if (data.id !== requestId) return
      window.clearTimeout(responseTimeout)
      if (data.error) {
        showResult('error', 'No recommendation yet.', data.error)
        return
      }
      const name = modelNames.get(data.model)
      if (!name) {
        showResult(
          'error',
          'No recommendation yet.',
          'The picker did not return a model from your selection.',
        )
        return
      }
      showResult('done', name, data.reason)
    })
    worker.addEventListener('error', handleWorkerFailure)
    return worker
  }

  form.querySelectorAll('[data-sample]').forEach((button) => {
    button.addEventListener('click', () => {
      prompt.value = button.dataset.sample
      prompt.dispatchEvent(new Event('input', { bubbles: true }))
      prompt.setCustomValidity('')
      prompt.focus({ preventScroll: true })
    })
  })

  prompt.addEventListener('input', () => prompt.setCustomValidity(''))
  form.addEventListener('input', () => {
    if (output.dataset.state === 'idle') return
    requestId += 1
    window.clearTimeout(responseTimeout)
    showResult('idle', 'Ready when you are.', 'Run the picker to get a recommendation for your changes.')
  })

  form.addEventListener('submit', (event) => {
    event.preventDefault()
    const value = prompt.value.trim()
    if (!value) {
      prompt.setCustomValidity('Enter a prompt to compare models.')
      prompt.reportValidity()
      return
    }
    const models = new FormData(form).getAll('model')
    if (!models.length) {
      showResult(
        'error',
        'Choose at least one model.',
        'Use the checkboxes to select the models you want to compare.',
      )
      return
    }

    window.clearTimeout(responseTimeout)
    showResult('working', 'Choosing a model…', 'Comparing the models you selected.')
    try {
      getWorker().postMessage({ id: ++requestId, prompt: value, models })
      responseTimeout = window.setTimeout(handleWorkerFailure, 60000)
    } catch {
      handleWorkerFailure()
    }
  })
}

for (const figure of document.querySelectorAll('.product-shot')) {
  const screenshot = figure.querySelector('img')
  const fallback = figure.querySelector('.shot-fallback')
  function showScreenshot() {
    if (!screenshot.naturalWidth) return
    screenshot.hidden = false
    fallback.hidden = true
  }
  screenshot.addEventListener('load', showScreenshot)
  if (screenshot.complete) showScreenshot()
}
