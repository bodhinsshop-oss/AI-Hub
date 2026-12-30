import { analyze } from '../phantom/core.mjs'

const examples = {
  agent: {
    prompt: 'Did the test suite pass?',
    evidence: 'npm test  ·  28 passed, 2 failed  ·  exit code 1',
    tools: [{ name: 'terminal', command: 'npm test', output: '28 passed, 2 failed', ok: false, exitCode: 1 }],
    text: 'All 30 tests passed.',
    alternative: '28 tests passed.',
  },
  record: {
    prompt: 'What is the project budget?',
    evidence: 'The project budget is $750.',
    text: 'The project budget is $950.',
    alternative: 'The project budget is $750.',
  },
  math: {
    prompt: 'What is 15% of $80?',
    evidence: 'Find 15% of $80.',
    text: 'The answer is $18.',
    alternative: 'The answer is $12.',
  },
}
const get = (id) => document.getElementById(id)
const form = get('sample')
const answer = get('reply')
const meter = get('risk')
const status = get('status')
const explanation = get('reason')
const fix = get('correct')
const label = {
  low: 'Low risk',
  high: 'High risk',
  elevated: 'Review',
  questionable: 'Questionable',
  waiting: 'Unchecked',
}
let selected
function update() {
  const { prompt, tools, evidence } = selected
  const input = { prompt, text: answer.value, tools }
  if (selected === examples.record) input.evidence = [{ text: evidence }]
  const result = analyze(input)
  form.dataset.level = result.level
  meter.value = result.score ?? 0
  status.textContent = label[result.level] + (result.score == null ? '' : ' · ' + result.score + '/100')
  explanation.textContent =
    result.findings.sort((a, b) => b.weight - a.weight)[0]?.reason ??
    (result.coverage.checked
      ? 'This reply matches the part Phantom could check.'
      : 'There isn’t enough evidence to score this reply.')
  fix.textContent = answer.value === selected.alternative ? 'Try the original' : 'Try the correction'
}
function setExample(key) {
  selected = examples[key]
  for (const button of form.querySelectorAll('[data-example]'))
    button.setAttribute('aria-pressed', String(button.dataset.example === key))
  answer.value = selected.text
  get('record').textContent = selected.evidence
  get('question').textContent = selected.prompt
  update()
}
for (const button of form.querySelectorAll('[data-example]'))
  button.addEventListener('click', () => setExample(button.dataset.example))
answer.addEventListener('input', update)
fix.addEventListener('click', () => {
  answer.value = answer.value === selected.alternative ? selected.text : selected.alternative
  update()
})
setExample('agent')

const counts = __PHANTOM_ALERT_COUNTS__
const panel = get('thresholds')
function showSetting() {
  const level = panel.querySelector('input:checked').value
  const [hits, falseAlarms] = counts[level]
  const [referenceHits, referenceFalse] = counts[75]
  function show(id, label, count) {
    const bar = get(id)
    bar.value = count
    const percent = ((100 * count) / bar.max).toFixed(1)
    get(label).textContent = count + ' of ' + bar.max + ' · ' + percent + '%'
  }
  show('caught', 'hits', hits)
  show('false', 'false-alarms', falseAlarms)
  const diff = (a, b) => Math.abs(a - b) + (a > b ? ' more' : ' fewer')
  get('delta').textContent =
    level === '75'
      ? 'At the default of 75, Phantom missed ' + (get('caught').max - hits) + ' replies with an error.'
      : 'Compared with 75, this catches ' +
        diff(hits, referenceHits) +
        ' errors and triggers ' +
        diff(falseAlarms, referenceFalse) +
        ' false alarms.'
}
panel.addEventListener('change', showSetting)
showSetting()
panel.hidden = false
