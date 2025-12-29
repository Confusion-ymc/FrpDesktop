import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import electron from 'vite-plugin-electron'

// https://vite.dev/config/
export default defineConfig({
  base: './',
  plugins: [
    vue(),
    electron([
      {
        // Main-Process entry file of the Electron App.
        entry: 'src/background.js',
        vite: {
          build: {
            outDir: 'dist-electron',
            rollupOptions: {
              external: ['axios', 'decompress', 'electron-store', 'electron-devtools-installer']
            }
          }
        }
      },
      {
        entry: 'src/preload.js',
        onstart(options) {
          // Onstart hook work like the Electron ipcMain listen on `vite-electron-plugin-onstart` channel
          options.startup()
        },
      },
    ]),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    },
  },
})