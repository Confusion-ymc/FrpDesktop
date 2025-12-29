<template>
  <div id="app-container">
    <div class="column column-left">
      <div class="settings-card">
        <h2>Server</h2>
        <div class="server-form">
          <div class="form-field">
            <label>Address:</label>
            <input v-model="config.server.address" placeholder="frps.example.com" :disabled="isRunning" />
          </div>
          <div class="form-field">
            <label>Port:</label>
            <input v-model.number="config.server.port" type="number" placeholder="7000" :disabled="isRunning" />
          </div>
          <div class="form-field">
            <label>Token:</label>
            <input v-model="config.server.token" type="password" placeholder="Your server token"
              :disabled="isRunning" />
          </div>
        </div>
      </div>

      <div class="settings-card">
        <h2>Services</h2>
        <div v-for="(service, index) in config.services" :key="index" class="service-item">
          <div class="form-field">
            <label>Name: </label>
            <input v-model="service.name" placeholder="Proxy Name (e.g., ssh)" :disabled="isRunning" />
          </div>
          <div class="form-field">
            <label>Local IP: </label>
            <input v-model="service.local_host" placeholder="Local IP (e.g., 127.0.0.1)" :disabled="isRunning" />
          </div>
          <div class="form-field">
            <label>Local Port: </label>
            <input v-model.number="service.local_port" type="number" placeholder="Local Port (e.g., 22)"
                   :disabled="isRunning" />
          </div>
          <div class="form-field">
            <label>Remote Port: </label>
            <input v-model.number="service.remote_port" type="number" placeholder="Remote Port (e.g., 6000)"
                   :disabled="isRunning" />
          </div>
          <el-button @click="removeService(index)" :disabled="isRunning" type="danger">x</el-button>
        </div>
        <el-button @click="addService" :disabled="isRunning" type="primary" plain>+ Add Service</el-button>
      </div>

      <div class="control-group">
        <el-button @click="startFrpc" :disabled="isRunning || !frpcPath" type="success">Start</el-button>
        <el-button @click="stopFrpc" :disabled="!isRunning" type="danger">Stop</el-button>
        <p>Status: <span :class="{ 'status-running': isRunning, 'status-stopped': !isRunning }">{{ statusText }}</span>
        </p>
      </div>
      <div class="settings-card">
        <h2>Version Management</h2>
        <div class="version-manager">
          <select v-model="selectedReleaseAsset" @mousedown="handleVersionDropdownClick"
            :disabled="isQuerying || isDownloading" placeholder="-- Select a Version --">
            <option v-if="isQuerying" :value="null" disabled label="Querying..."></option>
            <option v-else-if="!availableReleases.length" :value="null" disabled label="Query versions"></option>
            <option v-else :value="null" disabled label="-- Version --"></option>
            <option v-for="asset in compatibleAssets" :key="asset.url" :value="asset"
              :label="`${asset.version} ${asset.isLocal ? '- (Installed)' : ''}`">
            </option>
          </select>
          <!-- <span v-if="isQuerying" class="loading-spinner"></span> -->
          <el-button @click="downloadSelectedVersion"
            :disabled="!selectedReleaseAsset || isDownloading || isQuerying || selectedReleaseAsset.isLocal"
            type="primary">
            {{ isDownloading ? 'Downloading...' : (selectedReleaseAsset && selectedReleaseAsset.isLocal ? 'Installed' : 'Install') }}
          </el-button>
          <div v-if="isDownloading" class="download-progress-bar-container">
            <div class="download-progress-bar" :style="{ width: downloadProgress + '%' }">
              {{ downloadProgress }}%
            </div>
          </div>
        </div>
        <p>Current frpc Version: {{ currentFrpcVersion }}</p>
      </div>
    </div>
    <div class="column column-right">
      <h2>Logs</h2>
      <pre class="log-view" ref="logView" v-html="formattedFrpcLog"></pre>
    </div>
  </div>
</template>

<script setup>
import { ref, reactive, computed, watch, onMounted, nextTick } from 'vue';
import AnsiUp from 'ansi_up';
import { ElMessage } from 'element-plus';

// Template refs
const logView = ref(null);

// AnsiUp instance
const ansiUp = new AnsiUp();

// Core App State
const frpcPath = ref('');
const frpcLog = ref('Logs will appear here...\n');
const isRunning = ref(false);
const currentFrpcVersion = ref('N/A');

// Computed for log formatting
const formattedFrpcLog = computed(() => {
  return ansiUp.ansi_to_html(frpcLog.value);
});

// Loading States
const isQuerying = ref(false);
const isDownloading = ref(false);
const downloadProgress = ref(0);

// Version Management
const systemInfo = ref(null);
const availableReleases = ref([]);
const localFrpcVersions = ref([]);
const selectedReleaseAsset = ref(null);

// User Configuration
const config = reactive({
  server: { address: '', port: 7000, token: '' },
  services: [
    { name: 'ssh', local_host: '127.0.0.1', local_port: 22, remote_port: 6000 }
  ]
});

// Computed
const statusText = computed(() => isRunning.value ? 'Running' : 'Stopped');

const compatibleAssets = computed(() => {
  if (!systemInfo.value || !availableReleases.value.length) {
    return [];
  }
  const platform = systemInfo.value.platform === 'win32' ? 'windows' : systemInfo.value.platform;
  const arch = systemInfo.value.arch === 'x64' ? 'amd64' : systemInfo.value.arch;
  const searchString = `${platform}_${arch}`;

  const assets = [];
  for (const release of availableReleases.value) {
    const foundAsset = release.assets.find(a => a.name.includes(searchString));
    if (foundAsset) {
      console.log('Found compatible asset:', foundAsset.name);
      assets.push({
        ...foundAsset,
        version: release.version,
        isLocal: localFrpcVersions.value.includes(release.version) // Add this line
      });
    }
  }
  return assets;
});

const updateLocalFrpcVersions = async () => {
  console.log('[DEBUG] Updating local frpc versions...');
  const localVersionsResp = await window.api.invoke('get-local-frpc-versions');
  if (localVersionsResp && localVersionsResp.success) {
    localFrpcVersions.value = localVersionsResp.versions;
  }
}

// Watchers
watch(config, (newConfig) => {
  const plainConfig = JSON.parse(JSON.stringify(newConfig));
  window.api.invoke('save-app-config', plainConfig);
}, { deep: true });

// Lifecycle Hooks
onMounted(async () => {
  // Load saved config
  const configResp = await window.api.invoke('get-app-config');
  if (configResp && configResp.success && configResp.config) {
    Object.assign(config, configResp.config);
  }

  // Get system info for filtering
  const sysInfo = await window.api.invoke('get-system-info');
  if (sysInfo && sysInfo.success) {
    systemInfo.value = { platform: sysInfo.platform, arch: sysInfo.arch };
  }

  // Get local frpc versions
  // console.log('[DEBUG] Querying local frpc versions...');
  // const localVersionsResp = await window.api.invoke('get-local-frpc-versions');
  // console.log('[DEBUG] get-local-frpc-versions response:', localVersionsResp);
  // if (localVersionsResp && localVersionsResp.success) {
  //   localFrpcVersions.value = localVersionsResp.versions;
  // }
  await updateLocalFrpcVersions();

  // IPC Test
  const testResp = await window.api.invoke('test-ipc');
  if (testResp) {
    console.log('IPC Test Response:', testResp);
  }

  // Get current frpc version and path      
  const versionResp = await window.api.invoke('get-current-frpc-version');
  if (versionResp && versionResp.success) {
    currentFrpcVersion.value = versionResp.version;
  }

  const pathResp = await window.api.invoke('get-current-frpc-path');
  if (pathResp && pathResp.success && pathResp.path) {
    frpcPath.value = pathResp.path;
    frpcLog.value += `Using frpc from: ${pathResp.path}\n`;
  } else {    // If no path is stored, try to find one (existing logic)
    const findPathResp = await window.api.invoke('find-frpc-path');
    if (findPathResp && findPathResp.success && findPathResp.path) {
      frpcPath.value = findPathResp.path;
      frpcLog.value += `Found existing frpc at: ${findPathResp.path}\n`;
    }
  }

  // Listen for logs from the main process
  window.api.on('frpc-log', (log) => {
    frpcLog.value += log;
    // Detect specific error messages that indicate frpc failed to start a proxy
    if (log.includes('start error: proxy [www] already exists') || log.includes('failed to connect')) {
      isRunning.value = false;
    }
    nextTick(() => {
      if (logView.value) {
        logView.value.scrollTop = logView.value.scrollHeight;
      }
    });
  });

  // Listen for download progress from the main process
  window.api.on('download-progress', (progress) => {
    downloadProgress.value = progress.percent;
    frpcLog.value += `Download progress: ${progress.percent}\n`;
    nextTick(() => {
      if (logView.value) {
        logView.value.scrollTop = logView.value.scrollHeight;
      }
    });
  });

  // Listen for frpc status updates
  window.api.on('frpc-status-update', ({ isRunning: newIsRunning }) => {
    isRunning.value = newIsRunning;
  });
});

// Methods
const addService = () => {
  config.services.push({ name: '', local_host: '127.0.0.1', local_port: 0, remote_port: 0 });
};

const removeService = (index) => {
  config.services.splice(index, 1);
};

const handleVersionDropdownClick = () => {
  if (availableReleases.value.length === 0 && !isQuerying.value) {
    queryReleases();
  }
};

const queryReleases = async () => {
  isQuerying.value = true;
  // 显示loading toast
  const loadingMessage = ElMessage({
    message: 'Querying versions from GitHub...',
    type: 'info',
    duration: 0, // 设置为0表示不自动关闭
    icon: 'Loading'
  });

  frpcLog.value += 'Querying versions from GitHub...\n';
  try {
    const releasesResponse = await window.api.invoke('get-frp-releases');
    if (releasesResponse.success) {
      availableReleases.value = releasesResponse.data;
      frpcLog.value += `Found ${releasesResponse.data.length} releases. Compatible versions are now in the dropdown.\n`;
      // 显示成功消息
      ElMessage({
        message: `Found ${releasesResponse.data.length} releases`,
        type: 'success',
        duration: 3000
      });
    } else {
      frpcLog.value += `Failed to query releases: ${releasesResponse.error}\n`;
      // 显示错误消息
      ElMessage({
        message: `Failed to query releases: ${releasesResponse.error}`,
        type: 'error',
        duration: 5000
      });
    }
  } finally {
    isQuerying.value = false;
    // 关闭loading toast
    loadingMessage.close();
  }
};

const downloadSelectedVersion = async () => {
  if (!selectedReleaseAsset.value) {
    alert('Please query and select a version to download first.');
    return;
  }

  const { url, name } = selectedReleaseAsset.value;
  isDownloading.value = true;
  try {
    frpcLog.value = `Starting download for ${name}...\n`;
    const downloadResponse = await window.api.invoke('download-version', { url, fileName: name });

    if (downloadResponse.success) {
      frpcPath.value = downloadResponse.path;
      currentFrpcVersion.value = downloadResponse.version;
      frpcLog.value += `Successfully downloaded and installed frpc to: ${frpcPath.value}\n`;
      await updateLocalFrpcVersions();
    } else {
      throw new Error(downloadResponse.error);
    }
  } catch (error) {
    frpcLog.value += `Download process failed: ${error.message}\n`;
  }
  finally {
    isDownloading.value = false;
  }
};

const startFrpc = async () => {
  if (!frpcPath.value) {
    alert('Please download frpc first.');
    return;
  }
  frpcLog.value = ''; // Clear logs
  isRunning.value = true;
  const plainConfig = JSON.parse(JSON.stringify(config));
  const response = await window.api.invoke('start-frpc', { configData: plainConfig, frpcPath: frpcPath.value });
  if (!response.success) {
    isRunning.value = false;
    frpcLog.value = `Failed to start frpc: ${response.error}`;
  }
};

const stopFrpc = async () => {
  const response = await window.api.invoke('stop-frpc');
  if (!response.success) {
    alert(`Failed to stop frpc: ${response.error}`);
  }
  isRunning.value = false;
};
</script>


<style>
body,
html {
  margin: 0;
  padding: 0;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  background-color: #f0f2f5;
}

#app-container {
  display: flex;
  height: 100vh;
}

.column {
  padding: 20px;
  height: 100vh;
  box-sizing: border-box;
  overflow-y: auto;
}

.column-left {
  width: 50%;
  border-right: 1px solid #dcdfe6;
  background-color: #fff;
}

.column-right {
  width: 50%;
  background-color: #ffffff;
  color: #000000;
}

.settings-card {
  background-color: #fdfdfd;
  border: 1px solid #ebeef5;
  border-radius: 4px;
  padding: 20px;
  margin-bottom: 20px;
}

h2 {
  margin-top: 0;
  color: #303133;
}

.server-form .form-field {
  margin-bottom: 15px;
}

.server-form label {
  display: block;
  margin-bottom: 5px;
  text-align: left;
  font-size: 14px;
  color: #606266;
}

.server-form input {
  width: 100%;
  box-sizing: border-box;
}

.service-item {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  padding: 15px;
  border: 1px solid #ebeef5;
  border-radius: 4px;
  margin-bottom: 10px;
}

.service-item input {
  flex: 1 1 120px;
  /* Grow, shrink, and have a base width */
}

input {
  padding: 8px 12px;
  border: 1px solid #dcdfe6;
  border-radius: 4px;
}

.log-view {
  width: 100%;
  height: 98%;
  white-space: pre-wrap;
  word-wrap: break-word;
  font-family: monospace;
  font-size: 12px;
}

.status-running {
  color: #67c23a;
  font-weight: bold;
}

.status-stopped {
  color: #f56c6c;
  font-weight: bold;
}

.version-manager {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 10px;
  align-items: center;
  margin-bottom: 10px;
}

.version-manager select {
  padding: 8px 12px;
  border: 1px solid #dcdfe6;
  border-radius: 4px;
  background-color: #fff;
  /* Style to prevent breaking layout */
  width: 100%;
  min-width: 0;
  /* Allows the select to shrink below its content width */
}

.download-progress-bar-container {
  width: 100%;
  background-color: #e0e0e0;
  border-radius: 4px;
  margin-top: 5px;
  overflow: hidden;
}

.download-progress-bar {
  height: 20px;
  background-color: #4CAF50;
  text-align: center;
  line-height: 20px;
  color: white;
  border-radius: 4px;
  transition: width 0.3s ease-in-out;
}

/* Simple spinner for querying */
.loading-spinner {
  border: 2px solid #f3f3f3;
  border-top: 2px solid #3498db;
  border-radius: 50%;
  width: 16px;
  height: 16px;
  animation: spin 1s linear infinite;
  display: inline-block;
  vertical-align: middle;
  margin-left: 5px;
}

@keyframes spin {
  0% {
    transform: rotate(0deg);
  }

  100% {
    transform: rotate(360deg);
  }
}
</style>