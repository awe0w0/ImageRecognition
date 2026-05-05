const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopApi', {
  init: () => ipcRenderer.invoke('app:init'),
  loadConfig: () => ipcRenderer.invoke('config:load'),
  saveConfig: (config) => ipcRenderer.invoke('config:save', config),
  pickFile: (options) => ipcRenderer.invoke('dialog:pick-file', options),
  pickFolder: () => ipcRenderer.invoke('dialog:pick-folder'),
  checkAdb: (config) => ipcRenderer.invoke('adb:status', config),
  capture: (config) => ipcRenderer.invoke('adb:capture', config),
  recognize: (input) => ipcRenderer.invoke('image:recognize', input),
  fileToDataUrl: (filePath) => ipcRenderer.invoke('file:data-url', filePath),
  listResImages: () => ipcRenderer.invoke('res:list'),
  onEvent: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('app:event', listener);
    return () => ipcRenderer.removeListener('app:event', listener);
  }
});
