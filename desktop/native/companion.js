const element = (id) => document.getElementById(id)
let mode = ''
let threadId = ''
let lastRecordedText = ''
let polling = false
let busy = false
let error = ''
let errorUntil = 0

function render(state) {
  if (!state) return
  if (state.mode !== mode) {
    mode = state.mode
    element('chat').hidden = mode !== 'chat'
    element('dictation').hidden = mode !== 'dictation'
    lastRecordedText = ''
    element('transcript').value = ''
    if (mode === 'chat') element('message').focus()
  }
  if (mode === 'chat') {
    if (threadId && threadId !== state.threadId) element('message').value = ''
    threadId = state.threadId
    element('thread').textContent = state.title || 'Current chat'
    const answer = element('answer')
    if (answer.textContent !== (state.text || '')) answer.textContent = state.text || ''
    element('send').disabled = busy || state.waiting
    element('status').textContent =
      Date.now() < errorUntil ? error : state.error || (state.waiting ? 'Waiting for AI Hub…' : '')
    return
  }
  if (state.text !== lastRecordedText) {
    element('transcript').value = state.text || ''
    lastRecordedText = state.text
  }
  element('destination').textContent = state.target ? 'Original app: ' + state.target : ''
  element('transcript').readOnly = state.listening || state.busy
  element('stop').hidden = !state.listening
  element('copy').disabled = state.listening || state.busy || busy
  element('insert').disabled = state.listening || state.busy || busy || !state.target
  element('status').textContent = Date.now() < errorUntil ? error : state.status
}
async function call(op, payload) {
  try {
    const result = await window.companion.invoke(op, payload)
    if (!result.ok) throw new Error(result.error)
    render(result.value)
    return true
  } catch (failure) {
    error = failure.message
    errorUntil = Date.now() + 6000
    element('status').textContent = error
    return false
  }
}
async function act(op, payload) {
  if (busy) return false
  busy = true
  try {
    return await call(op, payload)
  } finally {
    busy = false
  }
}
element('chat-form').addEventListener('submit', async (event) => {
  event.preventDefault()
  if (await act('send', { text: element('message').value, threadId })) element('message').value = ''
})
element('message').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) element('chat-form').requestSubmit()
})
element('main').addEventListener('click', () => act('main'))
element('stop').addEventListener('click', () => act('stop'))
for (const op of ['copy', 'insert']) {
  element(op).addEventListener('click', () => act(op, { text: element('transcript').value }))
}
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') void act('close')
})
async function poll() {
  if (polling || busy) return
  polling = true
  try {
    await call('state')
  } finally {
    polling = false
  }
}
void poll()
setInterval(poll, 250)
