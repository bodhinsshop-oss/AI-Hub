import meterCss from './meter.css?raw'

export const levelLabels = {
  waiting: 'Waiting',
  low: 'Low risk',
  elevated: 'Elevated',
  questionable: 'Questionable',
  high: 'High risk',
}

export const warning = 'High risk signal. Verify the flagged claim before relying on this reply.'

export function statusFor(turn) {
  return turn?.pending ? 'Checking…' : turn?.failed ? 'Check failed' : turn?.partial ? 'Streaming…' : ''
}

export function scoreWidth(score) {
  return `${Number.isFinite(score) ? Math.max(0, Math.min(100, score)) : 0}%`
}

export const sheet = new CSSStyleSheet()
sheet.replaceSync(meterCss)

export function makeMeter(openDetails) {
  const host = document.createElement('phantom-reply-score')
  const shadow = host.attachShadow({ mode: 'open' })
  shadow.adoptedStyleSheets = [sheet]

  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'meter'
  button.addEventListener('click', openDetails)
  const ghost = document.createElement('span')
  ghost.className = 'ghost'
  ghost.setAttribute('aria-hidden', 'true')
  const track = document.createElement('span')
  track.className = 'track'
  track.setAttribute('aria-hidden', 'true')
  const fill = document.createElement('span')
  fill.className = 'fill'
  track.append(fill)
  const number = document.createElement('span')
  number.className = 'number'
  number.setAttribute('aria-hidden', 'true')
  button.append(ghost, track, number)
  const alert = document.createElement('span')
  alert.className = 'announcement'
  alert.setAttribute('role', 'alert')
  shadow.append(button, alert)

  return {
    host,
    update(turn) {
      const score = turn.result?.score
      const level = turn.result?.level || 'waiting'
      const status = statusFor(turn)
      const description = status || (Number.isFinite(score) ? `${levelLabels[level]} ${score}/100`
        : turn.result ? 'No score' : levelLabels[level])
      button.dataset.level = level
      button.setAttribute('aria-label', `Review this reply with Phantom. ${description}`)
      button.title = description
      number.textContent = Number.isFinite(score) ? score : '·'
      fill.style.width = scoreWidth(score)
      if (level !== 'high' || turn.partial) alert.textContent = ''
    },
    warn() { alert.textContent = warning },
  }
}
