const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld(
  'hub',
  Object.freeze({
    invoke: (op, payload) => ipcRenderer.invoke('hub', op, payload),
    listenCanopy: (fn) => {
      const listener = (_, data) => fn(data)
      ipcRenderer.on('canopy:state', listener)
      return () => ipcRenderer.removeListener('canopy:state', listener)
    },
    listen: (fn) => {
      const listener = (_, data) => fn(data)
      ipcRenderer.on('state', listener)
      return () => ipcRenderer.removeListener('state', listener)
    },
  }),
)
