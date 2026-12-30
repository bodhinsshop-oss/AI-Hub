const byId = (id) => document.getElementById(id)
const pair = byId('pair')
const chats = byId('chats')
const chat = byId('chat')
const conversation = byId('conversation')
const followup = byId('follow-up')
const draft = followup.elements.text
const stop = byId('stop')
const report = (text = '') => {
  byId('notice').textContent = text
}

let selected = ''
let snapshot
let draftVersion
let busy = false
let refreshing = false
let paired = false
let token = new URLSearchParams(location.hash.slice(1)).get('pair')
if (location.hash) history.replaceState(null, '', '/')
const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0')
byId('code').textContent = code

async function api(path, data) {
  const response = await fetch(path, {
    cache: 'no-store',
    signal: AbortSignal.timeout(data === undefined ? 8000 : 70_000),
    ...(data === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        }),
  })
  const result = await response.json()
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status })
  return result
}

function renderTranscript(data) {
  if (snapshot?.version !== data.version) {
    byId('title').textContent = data.title
    byId('messages').replaceChildren(
      ...data.messages.map((message) => {
        const item = document.createElement('li')
        item.dataset.role = message.role
        const author = document.createElement('strong')
        author.textContent = message.role === 'user' ? 'You' : message.model || 'AI Hub'
        const text = document.createElement('p')
        text.textContent = message.text
        item.append(author, text)
        return item
      }),
    )
  }
  snapshot = data
  stop.hidden = !data.taskId
  followup.querySelector('button').disabled = !!data.taskId || busy
  conversation.hidden = false
}

function clearTranscript() {
  snapshot = undefined
  draftVersion = undefined
  draft.value = ''
  useUpdate.hidden = true
  byId('messages').replaceChildren()
  byId('title').textContent = ''
  conversation.hidden = true
}

async function refresh({ silent = false } = {}) {
  if (busy || refreshing || !paired) return
  refreshing = true
  try {
    const list = await api('/api/chats')
    byId('device').textContent = list.name
    chats.hidden = !list.chats.length
    if (!list.chats.some((item) => item.id === selected)) {
      clearTranscript()
      selected = list.chats[0]?.id || ''
    }
    chat.replaceChildren(
      ...list.chats.map((item) => new Option(item.title + (item.running ? ' (running)' : ''), item.id)),
    )
    chat.value = selected
    if (!selected) {
      report('Choose a chat to share with this browser in the desktop Devices panel.')
      return
    }
    const id = selected
    const data = await api('/api/chat/' + encodeURIComponent(id))
    if (selected === id) renderTranscript(data)
    if (!silent || byId('notice').dataset.offline) report()
    delete byId('notice').dataset.offline
  } catch (error) {
    if (error.status === 401 || error.status === 404) {
      clearTranscript()
      report(error.message)
      if (error.status === 401) {
        paired = false
        chats.hidden = true
        byId('device').textContent = ''
      }
    } else {
      byId('notice').dataset.offline = 'true'
      report('Desktop unavailable. Any draft stays here while this page is open.')
    }
  } finally {
    refreshing = false
  }
}

function lock(value) {
  busy = value
  chat.disabled = value
  stop.disabled = value
  draft.disabled = value
  pair.querySelector('button').disabled = value
  followup.querySelector('button').disabled = value || !snapshot || !!snapshot.taskId
}

pair.addEventListener('submit', async (event) => {
  event.preventDefault()
  if (busy || !token) return
  lock(true)
  report('Waiting for approval on the desktop…')
  try {
    await api('/api/pair', { name: pair.elements.namedItem('name').value, token, code })
    token = undefined
    pair.hidden = true
    paired = true
  } catch (error) {
    report(error.status ? error.message : 'Pairing could not finish. Check the desktop and try again.')
  } finally {
    lock(false)
  }
  if (paired) await refresh()
})

chat.addEventListener('change', () => {
  if (draft.value && !confirm('Switch chats and discard this draft?')) {
    chat.value = selected
    return
  }
  selected = chat.value
  clearTranscript()
  void refresh()
})
byId('refresh').addEventListener('click', () => void refresh())
draft.addEventListener('input', () => {
  if (!draft.value) draftVersion = undefined
  else draftVersion ??= snapshot?.version
})

async function request(path, data) {
  if (busy || !snapshot) return
  lock(true)
  report('Waiting for approval on the desktop…')
  let message
  try {
    await api(path, { id: selected, ...data })
    if (path === '/api/follow-up') {
      draft.value = ''
      draftVersion = undefined
    }
    message = path === '/api/stop' ? 'Task stopped.' : 'Follow-up accepted.'
  } catch (error) {
    message = error.status
      ? error.message
      : 'Connection lost. Check the chat before sending this request again.'
    if (error.status === 409 && path === '/api/follow-up')
      message += ' Use the updated chat button to keep your draft against the latest version.'
  } finally {
    lock(false)
  }
  await refresh()
  report(message)
  if (draftVersion && snapshot && snapshot.version !== draftVersion) byId('use-update').hidden = false
}

followup.addEventListener('submit', (event) => {
  event.preventDefault()
  if (!draft.value.trim()) return
  void request('/api/follow-up', { text: draft.value, version: draftVersion || snapshot?.version })
})
stop.addEventListener('click', () => void request('/api/stop', { taskId: snapshot?.taskId }))

const useUpdate = document.createElement('button')
useUpdate.id = 'use-update'
useUpdate.type = 'button'
useUpdate.textContent = 'Use updated chat with my draft'
useUpdate.hidden = true
useUpdate.addEventListener('click', () => {
  draftVersion = snapshot?.version
  useUpdate.hidden = true
  report('Draft kept. You can request to send it when ready.')
})
followup.append(useUpdate)

if (token) {
  pair.hidden = false
  report()
} else {
  paired = true
  void refresh()
}
setInterval(() => {
  if (document.visibilityState === 'visible') void refresh({ silent: true })
}, 5000)
