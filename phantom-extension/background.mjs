import { visibleInput } from './input.mjs'
import { analyze } from '../phantom/core.mjs'
import { providerFor } from './providers.mjs'

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id) return
  if (!providerFor(tab.url)) {
    await chrome.action.setTitle({
      tabId: tab.id,
      title: 'Phantom supports ChatGPT, Claude and Gemini',
    })
    return
  }
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] })
  } catch {
    // The tab may have closed or navigated while the click was being handled.
  }
})

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !sender.tab || sender.frameId !== 0 || !providerFor(sender.url))
    return

  if (message?.type === 'phantom:analyze') {
    try {
      const input = visibleInput(message.input)
      if (!input) return
      const result = analyze(input)
      reply({ result })
    } catch {
      reply({ error: 'The local check failed.' })
    }
    return
  }

  if (message?.type === 'phantom:verify' && typeof message.query === 'string') {
    const query = message.query.trim().slice(0, 300)
    if (!query) return
    const url = new URL('https://www.google.com/search')
    url.searchParams.set('q', query)
    chrome.tabs.create({ url: url.href, openerTabId: sender.tab.id }).then(
      () => reply({ opened: true }),
      () => reply({ opened: false }),
    )
    return true
  }
})
