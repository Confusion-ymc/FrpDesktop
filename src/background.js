'use strict'

import { app, protocol, BrowserWindow, ipcMain } from 'electron'
import axios from 'axios'
import path from 'path'
import os from 'os'
import fs from 'fs'
import decompress from 'decompress'
let store;
import { spawn } from 'child_process';

let frpcProcess = null;
let frpcPid = null;
const isDevelopment = !!process.env.VITE_DEV_SERVER_URL

// --- IPC Handlers ---

// Fetches frp releases from GitHub API
async function handleGetReleases() {
  try {
    const token = store.get('github_token');
    const headers = {};
    if (token) {
      headers.Authorization = `token ${token}`;
    }
    const response = await axios.get('https://api.github.com/repos/fatedier/frp/releases', { headers });
    const data = response.data.map(release => ({
      version: release.tag_name,
      assets: release.assets.map(asset => ({
        name: asset.name,
        url: asset.browser_download_url,
        size: asset.size,
      }))
    }));
    return { success: true, data: data };
  } catch (error) {
    console.error('Failed to fetch frp releases:', error.message);
    return { success: false, error: error.message }; // Return structured error
  }
}

// Gets system information
async function handleGetSystemInfo() {
  try {
    return {
      success: true,
      platform: os.platform(),
      arch: os.arch()
    };
  } catch (error) {
    console.error('Error getting system info:', error.message);
    return { success: false, error: error.message };
  }
}

// Downloads and decompresses a frpc version
async function handleDownloadVersion(event, { url, fileName }) {
  console.log(`Received request to download: ${url}`);
  const userDataPath = app.getPath('userData');
  const tempDir = path.join(userDataPath, 'temp');
  const binDir = path.join(userDataPath, 'bin');
  const downloadPath = path.join(tempDir, fileName);

  try {
    // Ensure directories exist
    await fs.promises.mkdir(tempDir, { recursive: true });
    await fs.promises.mkdir(binDir, { recursive: true });

    // Download the file
    console.log(`Downloading to ${downloadPath}...`);
    const response = await axios({
      url,
      method: 'GET',
      responseType: 'arraybuffer',
      onDownloadProgress: (progressEvent) => {
        if (progressEvent.total > 0) { // Ensure total is available
          const percentCompleted = Math.round((progressEvent.loaded * 100) / progressEvent.total);
          // Send progress to renderer process
          if (win && win.webContents) {
            win.webContents.send('download-progress', {
              percent: percentCompleted,
              loaded: progressEvent.loaded,
              total: progressEvent.total,
            });
          }
        } else {
          console.log('Download progress: total size not yet available.');
        }
      },
    });
    await fs.promises.writeFile(downloadPath, response.data);
    console.log('Download complete.');

    // Decompress the archive
    console.log(`Decompressing ${downloadPath}...`);
    const decompressedFiles = await decompress(downloadPath, tempDir);
    console.log('Decompression complete.');

    // Find the frpc executable
    // The executable is usually in a subdirectory with the same name as the archive minus extension
    const frpcExecutableName = os.platform() === 'win32' ? 'frpc.exe' : 'frpc';
    let frpcPath = '';

    for (const file of decompressedFiles) {
      // The path in the decompressed files list is relative to the output dir (tempDir)
      // and often includes the top-level folder from the archive.
      if (path.basename(file.path) === frpcExecutableName) {
        frpcPath = path.join(tempDir, file.path);
        break;
      }
    }

    if (!frpcPath) {
      throw new Error('Could not find frpc executable in the archive.');
    }
    console.log(`Found frpc at: ${frpcPath}`);

    // Move frpc to the bin directory
    const match = fileName.match(/frp_(\d+\.\d+\.\d+)_/);
    const version = (match && match[1]) ? match[1] : 'unknown';
    const finalFrpcPath = path.join(binDir, `frpc_${version}`);
    await fs.promises.rename(frpcPath, finalFrpcPath);
    await fs.promises.chmod(finalFrpcPath, 0o755); // Make it executable
    // Store the current frpc version
    store.set('current_frpc_version', version);
    store.set('current_frpc_path', finalFrpcPath);
    console.log(`[DEBUG] Stored current_frpc_version: ${version}`);
    console.log(`Stored current_frpc_path: ${finalFrpcPath}`);

    // Cleanup
    await fs.promises.rm(tempDir, { recursive: true, force: true });
    console.log('Cleanup complete.');

    return { success: true, path: finalFrpcPath, version: version };
  } catch (error) {
    console.error(`Failed to download and setup ${fileName}:`, error.message);
    // Cleanup on error as well
    await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(e => console.error('Cleanup failed on error:', e));
    return { success: false, error: error.message };
  }
}

// --- Token Handlers ---
async function handleSaveToken(event, token) {
  try {
    store.set('github_token', token);
    return { success: true };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

async function handleGetToken() {
  try {
    const token = store.get('github_token', '');
    return { success: true, token: token };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

// --- App Config Handlers ---
async function handleSaveAppConfig(event, config) {
  try {
    store.set('app_config', config);
    return { success: true };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

async function handleGetAppConfig() {
  try {
    const config = store.get('app_config');
    return { success: true, config: config };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

// --- App State Handlers ---
async function handleGetCurrentFrpcVersion() {
  try {
    const version = store.get('current_frpc_version', 'N/A');
    console.log('[DEBUG] handleGetCurrentFrpcVersion returning:', { success: true, version: version });
    return { success: true, version: version };
  } catch (error) {
    console.error('handleGetCurrentFrpcVersion error:', error.message);
    return { success: false, error: error.message };
  }
}

async function handleGetCurrentFrpcPath() {
  try {
    const path = store.get('current_frpc_path', '');
    console.log('handleGetCurrentFrpcPath returning:', { success: true, path: path });
    return { success: true, path: path };
  } catch (error) {
    console.error('handleGetCurrentFrpcPath error:', error.message);
    return { success: false, error: error.message };
  }
}

// --- Path Handlers ---
async function handleFindFrpcPath() {
  try {
    const binDir = path.join(app.getPath('userData'), 'bin');
    // Ensure the bin directory exists before trying to read it.
    await fs.mkdir(binDir, { recursive: true });
    const files = await fs.promises.readdir(binDir);
    // Find the latest version by sorting
    const frpcFile = files.filter(f => f.startsWith('frpc_')).sort().pop();
    if (frpcFile) {
      return { success: true, path: path.join(binDir, frpcFile) };
    }
    return { success: true, path: null };
  } catch (error) {
    // If for any other reason it fails, return null.
    console.error('Error finding frpc path:', error.message);
    return { success: true, path: null };
  }
}

async function handleGetLocalFrpcVersions() {
  try {
    const binDir = path.join(app.getPath('userData'), 'bin');
    await fs.mkdir(binDir, { recursive: true }); // Ensure bin directory exists
    const files = await fs.promises.readdir(binDir);
    const versions = files
      .filter(f => f.startsWith('frpc_'))
      .map(f => {
        const match = f.match(/frpc_(\d+\.\d+\.\d+)/);
        return  match ? 'v' + match[1] : null;
      })
      .filter(Boolean); // Remove null entries
    return { success: true, versions: versions };
  } catch (error) {
    console.error('Error getting local frpc versions:', error.message);
    return { success: false, error: error.message };
  }
}

// --- Test Handler ---
async function handleTestIpc() {
  console.log('[DEBUG] handleTestIpc called in main process!');
  return { success: true, message: 'IPC test successful!' };
}

// --- Process Handlers ---
async function handleStartFrpc(event, { configData, frpcPath }) {
  if (frpcProcess) {
    return { success: false, error: 'A frpc process is already running.' };
  }

  // Helper to generate TOML from structured data
  const generateTomlConfig = (data) => {
    let config = `serverAddr = "${data.server.address}"\nserverPort = ${data.server.port}\n`;
    if (data.server.token) {
      config += `token = "${data.server.token}"\n`;
    }
    config += '\n';

    data.services.forEach(service => {
      const serviceName = service.name || `proxy_${service.remote_port}`;
      config += `[[proxies]]\n`;
      config += `name = "${serviceName}"\n`;
      config += `type = "tcp"\n`;
      config += `localIP = "${service.local_host || '127.0.0.1'}"\n`;
      config += `localPort = ${service.local_port}\n`;
      config += `remotePort = ${service.remote_port}\n\n`;
    });
    return config;
  }

  try {
    const userDataPath = app.getPath('userData');
    const configPath = path.join(userDataPath, 'frpc_config.toml');
    const tomlConfig = generateTomlConfig(configData);
    console.log('[DEBUG] Generated TOML config:\n', tomlConfig);
    await fs.promises.writeFile(configPath, tomlConfig);

    win.webContents.send('frpc-log', 'Generated config:\n' + tomlConfig + '\n---\n');
    win.webContents.send('frpc-log', 'Starting frpc process...\n');
    frpcProcess = spawn(frpcPath, ['-c', configPath]);
    frpcPid = frpcProcess.pid;

    frpcProcess.stdout.on('data', (data) => {
      const log = data.toString();
      console.log('frpc stdout:', log);
      win.webContents.send('frpc-log', log);
    });

    frpcProcess.stderr.on('data', (data) => {
      const log = data.toString();
      console.error('frpc stderr:', log);
      win.webContents.send('frpc-log', `[ERROR] ${log}`);
    });

    frpcProcess.on('close', (code) => {
      const log = `frpc process exited with code ${code}\n`;
      console.log(log);
      win.webContents.send('frpc-log', log);
      win.webContents.send('frpc-status-update', { isRunning: false }); // Send status update
      frpcProcess = null;
      frpcPid = null;
    });

    frpcProcess.on('error', (err) => {
      const log = `Failed to start frpc process: ${err.message}\n`;
      console.error(log);
      win.webContents.send('frpc-log', log);
      win.webContents.send('frpc-status-update', { isRunning: false }); // Send status update
      frpcProcess = null;
      frpcPid = null;
    });

    return { success: true };
  } catch (error) {
    console.error('Error starting frpc:', error);
    return { success: false, error: error.message };
  }
}

async function handleStopFrpc() {
  if (!frpcProcess) {
    return { success: false, error: 'No frpc process is running.' };
  }
  try {
    frpcProcess.kill();
    frpcProcess = null;
    win.webContents.send('frpc-log', 'frpc process stopped by user.\n');
    return { success: true };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

// Scheme must be registered before the app is ready
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { secure: true, standard: true } }
])

let win; // Define window object globally

async function createWindow() {
  // Create the browser window.
  win = new BrowserWindow({
    width: 800,
    height: 600,
    webPreferences: {
      webSecurity: false,
      // Manually path to preload script, as plugin env var is unreliable.
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true
    }
  })

  win.webContents.openDevTools(); // MOVED HERE

  win.webContents.on('did-fail-load', (event, errorCode, errorDescription, validatedURL) => {
    console.error(`ERROR: Failed to load URL: ${validatedURL}. Error ${errorCode}: ${errorDescription}`);
  });

  const VITE_DEV_SERVER_URL = process.env['VITE_DEV_SERVER_URL']

  if (VITE_DEV_SERVER_URL) {
    // Load the url of the dev server if in development mode
    await win.loadURL(VITE_DEV_SERVER_URL)
  } else {
    // Load the index.html when not in development
    const indexPath = path.join(__dirname, '../dist/index.html');
    // Use local require to get sync fs method and avoid import conflicts
    if (!require('fs').existsSync(indexPath)) {
      throw new Error(`Could not find index.html at path: ${indexPath}`);
    }
    win.loadFile(indexPath);
  }
}

// Quit when all windows are closed.
app.on('window-all-closed', () => {
  // On macOS it is common for applications and their menu bar
  // to stay active until the user quits explicitly with Cmd + Q
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('activate', () => {
  // On macOS it's common to re-create a window in the app when the
  // dock icon is clicked and there are no other windows open.
  if (BrowserWindow.getAllWindows().length === 0) createWindow()
})

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.on('ready', async () => {
  const { default: Store } = await import('electron-store');
  store = new Store();

  if (isDevelopment && !process.env.IS_TEST) {
    // Install Vue Devtools
    try {
      const { default: installExtension, VUEJS3_DEVTOOLS } = require('electron-devtools-installer');
      await installExtension(VUEJS3_DEVTOOLS)
    } catch (e) {
      console.error('Vue Devtools failed to install:', e.toString())
    }
  }

  // Register IPC handlers
  ipcMain.handle('get-frp-releases', handleGetReleases)
  ipcMain.handle('get-system-info', handleGetSystemInfo)
  ipcMain.handle('download-version', handleDownloadVersion)
  ipcMain.handle('save-token', handleSaveToken)
  ipcMain.handle('get-token', handleGetToken)
  ipcMain.handle('start-frpc', handleStartFrpc)
  ipcMain.handle('stop-frpc', handleStopFrpc)
  ipcMain.handle('save-app-config', handleSaveAppConfig)
  ipcMain.handle('get-app-config', handleGetAppConfig)
  ipcMain.handle('get-current-frpc-version', handleGetCurrentFrpcVersion)
  ipcMain.handle('get-current-frpc-path', handleGetCurrentFrpcPath)
  ipcMain.handle('find-frpc-path', handleFindFrpcPath)
  ipcMain.handle('get-local-frpc-versions', handleGetLocalFrpcVersions)
  ipcMain.handle('test-ipc', handleTestIpc)

  createWindow()
})

app.on('will-quit', () => {
  if (frpcPid) {
    console.log('App is quitting, attempting to terminate frpc process by PID...');
    try {
      process.kill(frpcPid);
    } catch (e) {
      // ESRCH means process not found, which is fine (already exited)
      if (e.code !== 'ESRCH') {
        console.warn('Failed to kill frpc process by PID:', e.message);
      }
    }
    frpcPid = null; // Clear PID
  }
  frpcProcess = null; // Also clear the ChildProcess object reference
});

// Exit cleanly on request from parent process in development mode.
if (isDevelopment) {
  if (process.platform === 'win32') {
    process.on('message', (data) => {
      if (data === 'graceful-exit') {
        app.quit()
      }
    })
  } else {
    process.on('SIGTERM', () => {
      app.quit()
    })
  }
}
