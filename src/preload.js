// src/preload.js

const { contextBridge, ipcRenderer } = require('electron')

// Expose protected methods that allow the renderer process to use
// the ipcRenderer without exposing the entire object
contextBridge.exposeInMainWorld('api', {
  invoke: (channel, data) => {
    // whitelist channels for invoke
    const validInvokeChannels = ['get-frp-releases', 'get-system-info', 'download-version', 'save-token', 'get-token', 'start-frpc', 'stop-frpc', 'save-app-config', 'get-app-config', 'find-frpc-path', 'get-current-frpc-version', 'get-current-frpc-path', 'test-ipc','get-local-frpc-versions'];
    if (validInvokeChannels.includes(channel)) {
      return ipcRenderer.invoke(channel, data);
    }
  },
  on: (channel, callback) => {
    // whitelist channels for on
    const validOnChannels = ['frpc-log', 'download-progress', 'frpc-status-update'];
    if (validOnChannels.includes(channel)) {
      // Deliberately strip event as it includes `sender`
      ipcRenderer.on(channel, (event, ...args) => callback(...args));
    }
  }
})
