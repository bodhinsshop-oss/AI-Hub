const { ipcRenderer } = require('electron')
window.addEventListener('DOMContentLoaded', () => {
  for (const action of ['focus', 'stop']) {
    document.getElementById(action).onclick = () => ipcRenderer.send('canopy:indicator-action', action)
  }
  ipcRenderer.on('canopy:indicator', (_, { live, mic, review }) => {
    const state = review ? 'Review action' : live ? 'Sharing' : 'Connecting'
    document.getElementById('status').textContent = state + (mic ? ' · Mic on' : ' · Mic off')
  })
})
