const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('desktop', {
  window: action => ipcRenderer.send('window', action),
  showPortal: box => ipcRenderer.send('portal:bounds', box),
  portal: action => ipcRenderer.invoke('portal:action', action),
  readTimetable: source => ipcRenderer.invoke('mis:timetable', source),
  inspect: course => ipcRenderer.invoke('mis:inspect', course),
  submit: (ticket, autoConfirm) => ipcRenderer.invoke('mis:submit', ticket, autoConfirm),
  release: course => ipcRenderer.send('mis:release', course),
  cancelSelection: () => ipcRenderer.send('mis:cancel'),
  observePortal: callback => {
    const listener = (_event, state) => callback(state)
    ipcRenderer.on('portal:state', listener)
    return () => ipcRenderer.removeListener('portal:state', listener)
  },
  alert: kind => ipcRenderer.send('alert', kind),
  // Credentials: the password is write-only from the renderer's point of view. `status` returns
  // the account label only, and `save` never echoes the secret back.
  vault: {
    status: () => ipcRenderer.invoke('vault:status'),
    save: (account, secret) => ipcRenderer.invoke('vault:save', account, secret),
    clear: () => ipcRenderer.invoke('vault:clear'),
    verify: (account, secret) => ipcRenderer.invoke('vault:verify', account, secret),
  },
  // Scheduled automation: the renderer arms it with the current plan, and listens for progress.
  auto: {
    arm: plan => ipcRenderer.invoke('auto:arm', plan),
    stop: () => ipcRenderer.invoke('auto:stop'),
    state: () => ipcRenderer.invoke('auto:state'),
    reload: () => ipcRenderer.invoke('auto:reload'),
    observe: callback => {
      const listener = (_event, payload) => callback(payload)
      ipcRenderer.on('autopilot:event', listener)
      return () => ipcRenderer.removeListener('autopilot:event', listener)
    },
  },
  versions: { electron: process.versions.electron, chromium: process.versions.chrome, platform: process.platform },
})
