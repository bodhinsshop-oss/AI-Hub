const skipped = 'button, [role="button"], input, textarea, select, script, style, svg, [contenteditable="true"], phantom-reply-score'
const excluded = 'pre, code, blockquote, [role="blockquote"], details'
const hidden = '[hidden], [aria-hidden="true"], [inert]'
const outsideChat = 'header, footer, nav, aside, form, dialog, [role="navigation"], [role="complementary"], [role="dialog"], [role="menu"]'
const breaks = 'p, li, ul, ol, pre, blockquote, h1, h2, h3, h4, h5, h6, tr, div, section'
const limit = 40_000

function visuallyHidden(style) {
  return style.display === 'none' || style.visibility !== 'visible' || style.opacity === '0'
    || style.contentVisibility === 'hidden' || style.clip === 'rect(0px, 0px, 0px, 0px)'
    || style.clipPath === 'inset(50%)'
}

function visible(element) {
  if (element.closest(hidden) || !element.getClientRects().length) return false
  if (element.checkVisibility) {
    if (!element.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false
  }
  return !visuallyHidden(getComputedStyle(element))
}

function collect(element, response = false) {
  let text = ''
  const parts = []
  function newline() {
    if (text && !text.endsWith('\n') && text.length < limit) text += '\n'
  }
  function visit(node) {
    if (text.length >= limit) return
    if (node.nodeType === Node.TEXT_NODE) {
      const value = node.data.slice(0, limit - text.length)
      if (!value.trim() && !text) return
      if (response) parts.push({ node, value, start: text.length, end: text.length + value.length })
      text += value
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE || node.matches(skipped) || node.matches(hidden)
      || node.matches(outsideChat)) return
    if (response && node.matches(excluded)) {
      newline()
      return
    }
    if (node.matches('br')) {
      newline()
      return
    }
    const style = getComputedStyle(node)
    if (visuallyHidden(style)) return
    const breakLine = node !== element && node.matches(breaks)
    if (breakLine) newline()
    for (const child of node.childNodes) visit(child)
    if (breakLine) newline()
  }
  visit(element)
  return { text, parts }
}

export function readChat(provider) {
  const main = 'main, [role="main"]'
  const hasMain = Boolean(document.querySelector(main))
  const inChat = (element) => !element.closest(outsideChat) && (!hasMain || Boolean(element.closest(main)))
  const visibleMessages = (selector) => [...document.querySelectorAll(selector)]
    .filter((element) => inChat(element) && visible(element) && !element.parentElement?.closest(selector))
  const assistantNodes = visibleMessages(provider.assistant)
  const userNodes = visibleMessages(provider.user)
  const turns = []
  let userIndex = -1
  let prompt = ''
  const first = Math.max(0, assistantNodes.length - 10)
  for (const element of assistantNodes.slice(Math.max(0, first - 1))) {
    const previousIndex = userIndex
    while (userIndex + 1 < userNodes.length
      && (element.compareDocumentPosition(userNodes[userIndex + 1]) & Node.DOCUMENT_POSITION_PRECEDING)) {
      userIndex++
    }
    const carryOnly = first > 0 && element === assistantNodes[first - 1]
    const prompts = userNodes.slice(Math.max(previousIndex + 1, userIndex - (carryOnly ? 0 : 7)), userIndex + 1)
      .map((message) => collect(message).text.trim().slice(-4_000)).filter(Boolean)
    if (prompts.length) prompt = prompts.join('\n').slice(-4_000)
    if (carryOnly) continue
    const reply = collect(element, true)
    if (reply.text.trim()) turns.push({ element, prompt, ...reply })
  }
  return {
    turns,
    streaming: [...document.querySelectorAll(provider.streaming)].some(visible),
  }
}

export function rangesFor(turn, finding) {
  const { start, end, quote } = finding
  const ranges = []
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start
    || end > turn.text.length || !quote || !turn.text.slice(start, end).startsWith(quote)) return ranges
  for (const part of turn.parts) {
    if (part.end <= start || part.start >= end) continue
    if (!turn.element.contains(part.node) || !part.node.data.startsWith(part.value)
      || !visible(part.node.parentElement)
      || part.node.parentElement.closest(`${skipped}, ${excluded}, ${outsideChat}`)) return []
    const range = document.createRange()
    range.setStart(part.node, Math.max(0, start - part.start))
    range.setEnd(part.node, Math.min(part.node.length, end - part.start))
    if (!range.collapsed) ranges.push(range)
  }
  return ranges
}
