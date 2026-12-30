import { providerFor } from './providers.mjs'
import { readChat, rangesFor } from './chat-dom.mjs'
import { makePanel } from './panel.mjs'
import { makeMeter } from './meter.mjs'

const activation = '__phantomReviewActivation'
const highlightName = 'phantom-review-flagged-line'

function attach(provider) {
  const initialUrl = location.href
  const highlightSheet = new CSSStyleSheet()
  highlightSheet.replaceSync(`::highlight(${highlightName}) {
    background: #ece9ff;
    color: #2b2044;
    text-decoration: underline #5945ed 2px;
  }`)
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, highlightSheet]
  let turns = []
  let chosen = null
  let highlighted = null
  let scanTimer
  let settleTimer
  let checking = false
  let active = true
  const warned = new WeakSet()
  const ownHosts = new WeakSet()

  function selectedIndex() {
    const index = chosen ? turns.indexOf(chosen) : -1
    return index >= 0 ? index : turns.length - 1
  }
  function render() {
    for (const turn of turns) turn.meter.update(turn)
    panel.update(turns, selectedIndex())
  }
  function clearHighlight() {
    highlighted = null
    CSS.highlights?.delete(highlightName)
  }
  function highlight(turn, finding) {
    checkNavigation()
    if (!active || !turns.includes(turn) || !turn.result?.findings?.includes(finding)
      || !globalThis.CSS?.highlights || !globalThis.Highlight) return
    const ranges = rangesFor(turn, finding)
    if (!ranges.length) return
    highlighted = { turn, finding }
    CSS.highlights.set(highlightName, new Highlight(...ranges))
    const line = ranges[0].startContainer.parentElement
    line?.scrollIntoView({ block: 'center' })
  }
  function destroy() {
    if (!active) return
    active = false
    observer.disconnect()
    clearInterval(navigationTimer)
    clearTimeout(scanTimer)
    clearTimeout(settleTimer)
    window.removeEventListener('pagehide', destroy)
    window.removeEventListener('popstate', checkNavigation)
    window.navigation?.removeEventListener('currententrychange', checkNavigation)
    clearHighlight()
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== highlightSheet)
    for (const turn of turns) turn.meter.host.remove()
    panel.remove()
    if (globalThis[activation] === destroy) delete globalThis[activation]
  }
  function checkNavigation() {
    if (location.href !== initialUrl) destroy()
  }
  function select(turn) {
    checkNavigation()
    if (!active) return
    chosen = turn
    clearHighlight()
    render()
  }
  const panel = makePanel({
    destroy,
    select(index) {
      select(index < turns.length - 1 ? turns[index] : null)
    },
    recheck() {
      const turn = turns[selectedIndex()]
      if (!turn) return
      turn.key = null
      turn.failed = false
      turn.revision++
      runChecks()
    },
    highlight,
    canHighlight(turn, finding) {
      return Boolean(globalThis.CSS?.highlights && globalThis.Highlight && rangesFor(turn, finding).length)
    },
    async verify(query) {
      if (!active || location.href !== initialUrl) return false
      try {
        const answer = await chrome.runtime.sendMessage({ type: 'phantom:verify', query })
        return answer?.opened === true
      } catch {
        return false
      }
    },
  })
  ownHosts.add(panel.host)

  function inputFor(turn) {
    const history = turns.slice(0, turns.indexOf(turn)).map(({ text, prompt, result, partial }) => ({
      text: text.slice(0, 4_000), prompt, score: result?.score,
      disputed: partial ? [] : (result?.claims || []).filter(({ status }) => status === 'conflict')
        .map(({ quote }) => quote).slice(-10),
    }))
    return { text: turn.text, prompt: turn.prompt, partial: turn.partial, history }
  }

  async function runChecks() {
    checkNavigation()
    if (!active || checking) return
    checking = true
    try {
      for (const turn of [...turns]) {
        checkNavigation()
        if (!active) break
        if (!turns.includes(turn)) continue
        const input = inputFor(turn)
        const key = JSON.stringify(input)
        if (turn.key === key) continue
        const revision = turn.revision
        turn.key = key
        turn.pending = true
        render()
        try {
          const reply = await chrome.runtime.sendMessage({
            type: 'phantom:analyze',
            input,
          })
          checkNavigation()
          if (!active || !turns.includes(turn) || turn.revision !== revision
            || JSON.stringify(inputFor(turn)) !== key) continue
          turn.failed = !reply?.result
          turn.result = reply?.result
          if (!turn.partial && turn.result?.level === 'high' && !warned.has(turn.element)) {
            warned.add(turn.element)
            turn.meter.warn()
          }
        } catch {
          if (turn.revision === revision) {
            turn.failed = true
            turn.result = undefined
          }
        } finally {
          turn.pending = false
          if (active) render()
        }
      }
    } finally {
      checking = false
      if (active && turns.some((turn) => turn.key !== JSON.stringify(inputFor(turn)))) runChecks()
    }
  }

  function scan() {
    checkNavigation()
    if (!active) return
    const snapshot = readChat(provider)
    const previous = new Map(turns.map((turn) => [turn.element, turn]))
    const now = performance.now()
    let historyChanged = false
    turns = snapshot.turns.map((fresh, index) => {
      let turn = previous.get(fresh.element)
      historyChanged ||= turns[index] !== turn
      if (!turn) {
        turn = { key: null, revision: 0 }
        turn.meter = makeMeter(() => {
          select(turn)
          panel.open()
        })
        ownHosts.add(turn.meter.host)
      }
      previous.delete(fresh.element)
      const changed = turn.text !== fresh.text || turn.prompt !== fresh.prompt
      const latest = fresh === snapshot.turns.at(-1)
      if (changed && (turn.text !== undefined || turns.length)) turn.changedAt = now
      const partial = latest && (snapshot.streaming || now - (turn.changedAt ?? -Infinity) < 1300)
      const stateChanged = changed || partial !== turn.partial
      if (historyChanged || stateChanged) {
        turn.failed = false
        turn.result = undefined
        if (highlighted?.turn === turn) clearHighlight()
        turn.key = null
        turn.revision++
      }
      historyChanged ||= stateChanged
      if (highlighted?.turn === turn && fresh.parts.some((part, i) => part.node !== turn.parts[i]?.node)) clearHighlight()
      Object.assign(turn, fresh, { partial })
      if (turn.element.nextSibling !== turn.meter.host) turn.element.after(turn.meter.host)
      return turn
    })
    for (const turn of previous.values()) turn.meter.host.remove()
    if (chosen && !turns.includes(chosen)) chosen = null
    if (highlighted && !turns.includes(highlighted.turn)) clearHighlight()
    clearTimeout(settleTimer)
    const last = turns.at(-1)
    if (last?.partial && !snapshot.streaming) {
      settleTimer = setTimeout(scan, Math.max(0, 1305 - (now - (last.changedAt ?? -Infinity))))
    }
    render()
    runChecks()
  }

  function scheduleScan() {
    if (scanTimer !== undefined) return
    scanTimer = setTimeout(() => {
      scanTimer = undefined
      scan()
    }, 200)
  }
  const observer = new MutationObserver((records) => {
    if (highlighted && records.some(({ target }) => highlighted.turn.element.contains(target))) clearHighlight()
    if (records.some(({ target, type, addedNodes, removedNodes }) => !ownHosts.has(target)
      && (type !== 'childList' || [...addedNodes, ...removedNodes].some((node) => !ownHosts.has(node))))) scheduleScan()
  })
  observer.observe(document.documentElement, {
    subtree: true, childList: true, characterData: true, attributes: true,
    attributeFilter: ['aria-hidden', 'aria-label', 'class', 'data-message-author-role',
      'data-testid', 'data-test-id', 'hidden', 'inert', 'style'],
  })
  const navigationTimer = setInterval(checkNavigation, 350)
  window.addEventListener('popstate', checkNavigation)
  window.navigation?.addEventListener('currententrychange', checkNavigation)
  window.addEventListener('pagehide', destroy)
  globalThis[activation] = destroy
  scan()
}

const provider = providerFor(location.href)
if (globalThis[activation]) globalThis[activation]()
else if (provider) attach(provider)
