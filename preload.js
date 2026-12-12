const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('backchat', {
  platform: process.platform,
  openDialog: () => ipcRenderer.invoke('open-dialog'),
  loadChat: (p) => ipcRenderer.invoke('load-chat', p),
  getRecents: () => ipcRenderer.invoke('get-recents'),
  updateRecent: (entry) => ipcRenderer.invoke('update-recent', entry),
  removeRecent: (dir) => ipcRenderer.invoke('remove-recent', dir),
  openFile: (id, rel) => ipcRenderer.invoke('open-file', id, rel),
  showFile: (id, rel) => ipcRenderer.invoke('show-file', id, rel),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  pathForFile: (file) => webUtils.getPathForFile(file),
  on: (channel, fn) => {
    if (['menu-open', 'menu-find', 'open-path'].includes(channel)) {
      ipcRenderer.on(channel, (_e, ...args) => fn(...args));
    }
  },
});
