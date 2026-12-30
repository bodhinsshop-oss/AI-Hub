import panelCss from './panel.css?raw'
import { levelLabels, scoreWidth, statusFor, warning } from './meter.mjs'

function make(tag, className, text) {
  const element = document.createElement(tag)
  if (className) element.className = className
  if (text) element.textContent = text
  return element
}

function button(text, onClick) {
  const element = make('button', '', text)
  element.type = 'button'
  element.addEventListener('click', onClick)
  return element
}

export function makePanel(callbacks) {
  const host = document.createElement('phantom-review')
  const shadow = host.attachShadow({ mode: 'open' })
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(panelCss)
  shadow.adoptedStyleSheets = [sheet]

  const panel = make('aside', 'panel compact')
  panel.setAttribute('aria-label', 'Phantom reply review')
  const heading = make('div', 'heading')
  const ghost = make('span', 'ghost')
  ghost.setAttribute('aria-hidden', 'true')
  const summary = make('span', 'summary', 'Waiting')
  function setOpen(open) {
    details.hidden = !open
    panel.classList.toggle('compact', !open)
    toggle.setAttribute('aria-expanded', String(open))
    toggle.textContent = open ? 'Hide' : 'Details'
  }
  const toggle = button('Details', () => setOpen(details.hidden))
  toggle.setAttribute('aria-expanded', 'false')
  toggle.setAttribute('aria-controls', 'phantom-details')
  const close = button('×', callbacks.destroy)
  close.setAttribute('aria-label', 'Turn off Phantom')
  heading.append(ghost, make('h2', 'title', 'Phantom'), summary, toggle, close)
  const bar = make('div', 'bar')
  bar.setAttribute('aria-hidden', 'true')
  const fill = make('div', 'fill')
  bar.append(fill)
  const alert = make('div', 'alert')
  const details = make('div', 'details')
  details.id = 'phantom-details'
  details.hidden = true
  const tools = make('div', 'tools')
  const select = make('select')
  select.setAttribute('aria-label', 'Reply to review')
  select.addEventListener('change', () => callbacks.select(Number(select.value)))
  const recheck = button('Recheck', callbacks.recheck)
  tools.append(select, recheck)
  const coverage = make('p', 'coverage')
  const trend = make('p', 'trend')
  const findings = make('ul', 'findings')
  const hint = make('p', 'hint status-hint')
  const verifyClaim = button('Verify', () => showVerify(unchecked))
  verifyClaim.hidden = true
  let unchecked
  const verify = make('form', 'verify')
  verify.hidden = true
  const query = make('input')
  let approvedQuery = ''
  query.type = 'text'
  query.id = 'phantom-search-query'
  query.required = true
  query.maxLength = 300
  query.autocomplete = 'off'
  query.addEventListener('input', (event) => {
    if (event.isTrusted) approvedQuery = query.value
  })
  const queryLabel = make('label', '', 'Review the search query')
  queryLabel.htmlFor = query.id
  const verifyHint = make('p', 'hint', 'Google receives the text in this box when you open the search.')
  const search = make('button', '', 'Open Google Search')
  search.type = 'submit'
  const cancel = button('Cancel', () => {
    hideVerify()
    toggle.focus()
  })
  const options = make('div', 'options')
  options.append(search, cancel)
  verify.addEventListener('submit', (event) => event.preventDefault())
  search.addEventListener('click', async (event) => {
    event.preventDefault()
    if (!event.isTrusted || verify.hidden || query.value !== approvedQuery || !query.reportValidity()) return
    const value = query.value.trim()
    if (!value) return
    search.disabled = true
    try {
      if (await callbacks.verify(value)) {
        hideVerify()
        toggle.focus()
      } else {
        verifyHint.textContent = 'Could not open a search tab. You can try again.'
      }
    } finally {
      search.disabled = false
    }
  })
  verify.append(queryLabel, query, verifyHint, options)
  details.append(tools, coverage, trend, findings, hint, verifyClaim, verify)
  panel.append(heading, bar, alert, details)
  shadow.append(panel)
  document.documentElement.append(host)

  function hideVerify() {
    verify.hidden = true
    query.value = ''
    approvedQuery = ''
  }
  function showVerify(finding) {
    query.value = (finding.quote || '').replace(/\s+/g, ' ').trim().slice(0, 180)
    approvedQuery = query.value
    verifyHint.textContent = 'Google receives the text in this box when you open the search.'
    verify.hidden = false
    query.focus()
  }

  let previousResult
  let previousTurn
  let previousStatus
  let previousLength

  function update(turns, selected) {
    const turn = turns[selected]
    const result = turn?.result
    const pending = turn?.pending
    const status = statusFor(turn)
    if (previousLength !== turns.length) {
      const items = turns.map((_, index) => {
        const option = make('option', '', index === turns.length - 1 ? 'Latest reply' : `Earlier reply ${index + 1}`)
        option.value = String(index)
        return option
      })
      select.replaceChildren(...items)
      previousLength = turns.length
    }
    select.value = String(selected)
    select.disabled = !turn
    recheck.disabled = !turn || pending
    if (turn === previousTurn && result === previousResult && status === previousStatus) return
    const level = result?.level || 'waiting'
    const score = result?.score
    panel.dataset.level = level
    summary.textContent = Number.isFinite(score)
      ? `${levelLabels[level]} ${score}/100`
      : status || (result ? 'No score' : levelLabels[level])
    fill.style.width = scoreWidth(score)
    alert.textContent = level === 'high' && !turn.partial ? warning : ''
    if (turn !== previousTurn || result !== previousResult || pending) hideVerify()
    if (turn !== previousTurn || result !== previousResult) {
      findings.replaceChildren(...(result?.findings || []).map((finding) => {
        const entry = make('li')
        const title = make('strong', '', finding.kind.replaceAll(/[-_]/g, ' '))
        const reason = make('p', '', finding.reason)
        entry.append(title, reason)
        if (finding.evidence) entry.append(make('p', 'hint', finding.evidence))
        if (finding.quote) entry.append(make('q', '', finding.quote))
        const actions = make('div', 'options')
        if (callbacks.canHighlight(turn, finding)) actions.append(button('Highlight', () => callbacks.highlight(turn, finding)))
        if (finding.quote) actions.append(button('Verify', () => showVerify(finding)))
        if (actions.childElementCount) entry.append(actions)
        return entry
      }))
    }
    coverage.textContent = 'Limited coverage · Text only. Sources and tool activity are unchecked.'
    if (result?.coverage?.total > 0) {
      coverage.textContent += ` ${result.coverage.checked} of ${result.coverage.total} checks completed.`
    }
    trend.textContent = result?.trend?.some(Number.isFinite)
      ? `Recent risk scores, oldest first · ${result.trend.map((score) => score ?? 'no score').join(' → ')}`
      : ''
    unchecked = !turn?.partial && !result?.findings?.length && result?.claims?.find((claim) => !claim.checked && claim.quote)
    verifyClaim.hidden = !unchecked || Boolean(status)
    if (!turn) hint.textContent = 'No visible reply yet. Open a conversation or wait for a reply.'
    else if (status) hint.textContent = status
    else if (result?.excluded) hint.textContent = result.excluded
    else if (unchecked) hint.textContent = 'This reply includes claims Phantom could not check.'
    else if (result && result.score === null) hint.textContent = 'There was too little evidence to score this reply.'
    else if (!result?.findings?.length) hint.textContent = 'No signals found in the checks available here.'
    else hint.textContent = ''
    previousResult = result
    previousTurn = turn
    previousStatus = status
  }

  return {
    update,
    open() { setOpen(true); toggle.focus() },
    remove() { host.remove() },
    host,
  }
}
