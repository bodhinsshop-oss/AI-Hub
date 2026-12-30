const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld(
  'companion',
  Object.freeze({
    invoke: (op, payload) => ipcRenderer.invoke('hub:native-companion', op, payload),
  }),
)
