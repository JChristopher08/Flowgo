const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('flowgoAPI', {
  isElectron: true,
  openFlowDialog: () => ipcRenderer.invoke('flow:open-dialog'),
  saveFlowDialog: (payload) => ipcRenderer.invoke('flow:save-dialog', payload),
  exportPngDialog: (payload) => ipcRenderer.invoke('flow:export-png', payload),
  exportZipDialog: (payload) => ipcRenderer.invoke('flow:export-zip', payload),
  setWindowTitle: (title) => ipcRenderer.invoke('flow:set-title', title),
  onMenuAction: (callback) => {
    const handler = (_event, action) => callback(action);
    ipcRenderer.on('menu-action', handler);
    return () => ipcRenderer.removeListener('menu-action', handler);
  },
});
