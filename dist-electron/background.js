"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
const electron = require("electron");
const axios = require("axios");
const path = require("path");
const os = require("os");
const fs = require("fs");
const decompress = require("decompress");
const child_process = require("child_process");
let store;
let frpcProcess = null;
let frpcPid = null;
const isDevelopment = !!process.env.VITE_DEV_SERVER_URL;
async function handleGetReleases() {
  try {
    const token = store.get("github_token");
    const headers = {};
    if (token) {
      headers.Authorization = `token ${token}`;
    }
    const response = await axios.get("https://api.github.com/repos/fatedier/frp/releases", { headers });
    const data = response.data.map((release) => ({
      version: release.tag_name,
      assets: release.assets.map((asset) => ({
        name: asset.name,
        url: asset.browser_download_url,
        size: asset.size
      }))
    }));
    return { success: true, data };
  } catch (error) {
    console.error("Failed to fetch frp releases:", error.message);
    return { success: false, error: error.message };
  }
}
async function handleGetSystemInfo() {
  try {
    return {
      success: true,
      platform: os.platform(),
      arch: os.arch()
    };
  } catch (error) {
    console.error("Error getting system info:", error.message);
    return { success: false, error: error.message };
  }
}
async function handleDownloadVersion(event, { url, fileName }) {
  console.log(`Received request to download: ${url}`);
  const userDataPath = electron.app.getPath("userData");
  const tempDir = path.join(userDataPath, "temp");
  const binDir = path.join(userDataPath, "bin");
  const downloadPath = path.join(tempDir, fileName);
  try {
    await fs.promises.mkdir(tempDir, { recursive: true });
    await fs.promises.mkdir(binDir, { recursive: true });
    console.log(`Downloading to ${downloadPath}...`);
    const response = await axios({
      url,
      method: "GET",
      responseType: "arraybuffer",
      onDownloadProgress: (progressEvent) => {
        if (progressEvent.total > 0) {
          const percentCompleted = Math.round(progressEvent.loaded * 100 / progressEvent.total);
          if (win && win.webContents) {
            win.webContents.send("download-progress", {
              percent: percentCompleted,
              loaded: progressEvent.loaded,
              total: progressEvent.total
            });
          }
        } else {
          console.log("Download progress: total size not yet available.");
        }
      }
    });
    await fs.promises.writeFile(downloadPath, response.data);
    console.log("Download complete.");
    console.log(`Decompressing ${downloadPath}...`);
    const decompressedFiles = await decompress(downloadPath, tempDir);
    console.log("Decompression complete.");
    const frpcExecutableName = os.platform() === "win32" ? "frpc.exe" : "frpc";
    let frpcPath = "";
    for (const file of decompressedFiles) {
      if (path.basename(file.path) === frpcExecutableName) {
        frpcPath = path.join(tempDir, file.path);
        break;
      }
    }
    if (!frpcPath) {
      throw new Error("Could not find frpc executable in the archive.");
    }
    console.log(`Found frpc at: ${frpcPath}`);
    const match = fileName.match(/frp_(\d+\.\d+\.\d+)_/);
    const version = match && match[1] ? match[1] : "unknown";
    const finalFrpcPath = path.join(binDir, `frpc_${version}`);
    await fs.promises.rename(frpcPath, finalFrpcPath);
    await fs.promises.chmod(finalFrpcPath, 493);
    store.set("current_frpc_version", version);
    store.set("current_frpc_path", finalFrpcPath);
    console.log(`[DEBUG] Stored current_frpc_version: ${version}`);
    console.log(`Stored current_frpc_path: ${finalFrpcPath}`);
    await fs.promises.rm(tempDir, { recursive: true, force: true });
    console.log("Cleanup complete.");
    return { success: true, path: finalFrpcPath, version };
  } catch (error) {
    console.error(`Failed to download and setup ${fileName}:`, error.message);
    await fs.promises.rm(tempDir, { recursive: true, force: true }).catch((e) => console.error("Cleanup failed on error:", e));
    return { success: false, error: error.message };
  }
}
async function handleSaveToken(event, token) {
  try {
    store.set("github_token", token);
    return { success: true };
  } catch (error) {
    return { success: false, error: error.message };
  }
}
async function handleGetToken() {
  try {
    const token = store.get("github_token", "");
    return { success: true, token };
  } catch (error) {
    return { success: false, error: error.message };
  }
}
async function handleSaveAppConfig(event, config) {
  try {
    store.set("app_config", config);
    return { success: true };
  } catch (error) {
    return { success: false, error: error.message };
  }
}
async function handleGetAppConfig() {
  try {
    const config = store.get("app_config");
    return { success: true, config };
  } catch (error) {
    return { success: false, error: error.message };
  }
}
async function handleGetCurrentFrpcVersion() {
  try {
    const version = store.get("current_frpc_version", "N/A");
    console.log("[DEBUG] handleGetCurrentFrpcVersion returning:", { success: true, version });
    return { success: true, version };
  } catch (error) {
    console.error("handleGetCurrentFrpcVersion error:", error.message);
    return { success: false, error: error.message };
  }
}
async function handleGetCurrentFrpcPath() {
  try {
    const path2 = store.get("current_frpc_path", "");
    console.log("handleGetCurrentFrpcPath returning:", { success: true, path: path2 });
    return { success: true, path: path2 };
  } catch (error) {
    console.error("handleGetCurrentFrpcPath error:", error.message);
    return { success: false, error: error.message };
  }
}
async function handleFindFrpcPath() {
  try {
    const binDir = path.join(electron.app.getPath("userData"), "bin");
    await fs.mkdir(binDir, { recursive: true });
    const files = await fs.promises.readdir(binDir);
    const frpcFile = files.filter((f) => f.startsWith("frpc_")).sort().pop();
    if (frpcFile) {
      return { success: true, path: path.join(binDir, frpcFile) };
    }
    return { success: true, path: null };
  } catch (error) {
    console.error("Error finding frpc path:", error.message);
    return { success: true, path: null };
  }
}
async function handleGetLocalFrpcVersions() {
  try {
    const binDir = path.join(electron.app.getPath("userData"), "bin");
    await fs.mkdir(binDir, { recursive: true });
    const files = await fs.promises.readdir(binDir);
    const versions = files.filter((f) => f.startsWith("frpc_")).map((f) => {
      const match = f.match(/frpc_(\d+\.\d+\.\d+)/);
      return match ? "v" + match[1] : null;
    }).filter(Boolean);
    return { success: true, versions };
  } catch (error) {
    console.error("Error getting local frpc versions:", error.message);
    return { success: false, error: error.message };
  }
}
async function handleTestIpc() {
  console.log("[DEBUG] handleTestIpc called in main process!");
  return { success: true, message: "IPC test successful!" };
}
async function handleStartFrpc(event, { configData, frpcPath }) {
  if (frpcProcess) {
    return { success: false, error: "A frpc process is already running." };
  }
  const generateTomlConfig = (data) => {
    let config = `serverAddr = "${data.server.address}"
serverPort = ${data.server.port}
`;
    if (data.server.token) {
      config += `token = "${data.server.token}"
`;
    }
    config += "\n";
    data.services.forEach((service) => {
      const serviceName = service.name || `proxy_${service.remote_port}`;
      config += `[[proxies]]
`;
      config += `name = "${serviceName}"
`;
      config += `type = "tcp"
`;
      config += `localIP = "${service.local_host || "127.0.0.1"}"
`;
      config += `localPort = ${service.local_port}
`;
      config += `remotePort = ${service.remote_port}

`;
    });
    return config;
  };
  try {
    const userDataPath = electron.app.getPath("userData");
    const configPath = path.join(userDataPath, "frpc_config.toml");
    const tomlConfig = generateTomlConfig(configData);
    console.log("[DEBUG] Generated TOML config:\n", tomlConfig);
    await fs.promises.writeFile(configPath, tomlConfig);
    win.webContents.send("frpc-log", "Generated config:\n" + tomlConfig + "\n---\n");
    win.webContents.send("frpc-log", "Starting frpc process...\n");
    frpcProcess = child_process.spawn(frpcPath, ["-c", configPath]);
    frpcPid = frpcProcess.pid;
    frpcProcess.stdout.on("data", (data) => {
      const log = data.toString();
      console.log("frpc stdout:", log);
      win.webContents.send("frpc-log", log);
    });
    frpcProcess.stderr.on("data", (data) => {
      const log = data.toString();
      console.error("frpc stderr:", log);
      win.webContents.send("frpc-log", `[ERROR] ${log}`);
    });
    frpcProcess.on("close", (code) => {
      const log = `frpc process exited with code ${code}
`;
      console.log(log);
      win.webContents.send("frpc-log", log);
      win.webContents.send("frpc-status-update", { isRunning: false });
      frpcProcess = null;
      frpcPid = null;
    });
    frpcProcess.on("error", (err) => {
      const log = `Failed to start frpc process: ${err.message}
`;
      console.error(log);
      win.webContents.send("frpc-log", log);
      win.webContents.send("frpc-status-update", { isRunning: false });
      frpcProcess = null;
      frpcPid = null;
    });
    return { success: true };
  } catch (error) {
    console.error("Error starting frpc:", error);
    return { success: false, error: error.message };
  }
}
async function handleStopFrpc() {
  if (!frpcProcess) {
    return { success: false, error: "No frpc process is running." };
  }
  try {
    frpcProcess.kill();
    frpcProcess = null;
    win.webContents.send("frpc-log", "frpc process stopped by user.\n");
    return { success: true };
  } catch (error) {
    return { success: false, error: error.message };
  }
}
electron.protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { secure: true, standard: true } }
]);
let win;
async function createWindow() {
  win = new electron.BrowserWindow({
    width: 800,
    height: 600,
    webPreferences: {
      webSecurity: false,
      // Manually path to preload script, as plugin env var is unreliable.
      preload: path.join(__dirname, "preload.js"),
      nodeIntegration: false,
      contextIsolation: true
    }
  });
  win.webContents.openDevTools();
  win.webContents.on("did-fail-load", (event, errorCode, errorDescription, validatedURL) => {
    console.error(`ERROR: Failed to load URL: ${validatedURL}. Error ${errorCode}: ${errorDescription}`);
  });
  const VITE_DEV_SERVER_URL = process.env["VITE_DEV_SERVER_URL"];
  if (VITE_DEV_SERVER_URL) {
    await win.loadURL(VITE_DEV_SERVER_URL);
  } else {
    const indexPath = path.join(__dirname, "../dist/index.html");
    if (!require("fs").existsSync(indexPath)) {
      throw new Error(`Could not find index.html at path: ${indexPath}`);
    }
    win.loadFile(indexPath);
  }
}
electron.app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    electron.app.quit();
  }
});
electron.app.on("activate", () => {
  if (electron.BrowserWindow.getAllWindows().length === 0) createWindow();
});
electron.app.on("ready", async () => {
  const { default: Store } = await import("electron-store");
  store = new Store();
  if (isDevelopment && !process.env.IS_TEST) {
    try {
      const { default: installExtension, VUEJS3_DEVTOOLS } = require("electron-devtools-installer");
      await installExtension(VUEJS3_DEVTOOLS);
    } catch (e) {
      console.error("Vue Devtools failed to install:", e.toString());
    }
  }
  electron.ipcMain.handle("get-frp-releases", handleGetReleases);
  electron.ipcMain.handle("get-system-info", handleGetSystemInfo);
  electron.ipcMain.handle("download-version", handleDownloadVersion);
  electron.ipcMain.handle("save-token", handleSaveToken);
  electron.ipcMain.handle("get-token", handleGetToken);
  electron.ipcMain.handle("start-frpc", handleStartFrpc);
  electron.ipcMain.handle("stop-frpc", handleStopFrpc);
  electron.ipcMain.handle("save-app-config", handleSaveAppConfig);
  electron.ipcMain.handle("get-app-config", handleGetAppConfig);
  electron.ipcMain.handle("get-current-frpc-version", handleGetCurrentFrpcVersion);
  electron.ipcMain.handle("get-current-frpc-path", handleGetCurrentFrpcPath);
  electron.ipcMain.handle("find-frpc-path", handleFindFrpcPath);
  electron.ipcMain.handle("get-local-frpc-versions", handleGetLocalFrpcVersions);
  electron.ipcMain.handle("test-ipc", handleTestIpc);
  createWindow();
});
electron.app.on("will-quit", () => {
  if (frpcPid) {
    console.log("App is quitting, attempting to terminate frpc process by PID...");
    try {
      process.kill(frpcPid);
    } catch (e) {
      if (e.code !== "ESRCH") {
        console.warn("Failed to kill frpc process by PID:", e.message);
      }
    }
    frpcPid = null;
  }
  frpcProcess = null;
});
if (isDevelopment) {
  if (process.platform === "win32") {
    process.on("message", (data) => {
      if (data === "graceful-exit") {
        electron.app.quit();
      }
    });
  } else {
    process.on("SIGTERM", () => {
      electron.app.quit();
    });
  }
}
