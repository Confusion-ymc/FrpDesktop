"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("api", {
  invoke: (channel, data) => {
    const validInvokeChannels = ["get-frp-releases", "get-system-info", "download-version", "save-token", "get-token", "start-frpc", "stop-frpc", "save-app-config", "get-app-config", "find-frpc-path", "get-current-frpc-version", "get-current-frpc-path", "test-ipc", "get-local-frpc-versions"];
    if (validInvokeChannels.includes(channel)) {
      return ipcRenderer.invoke(channel, data);
    }
  },
  on: (channel, callback) => {
    const validOnChannels = ["frpc-log", "download-progress", "frpc-status-update"];
    if (validOnChannels.includes(channel)) {
      ipcRenderer.on(channel, (event, ...args) => callback(...args));
    }
  }
});
