import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// GitHub Pages 部署在 /zhaiwu/ 子路径下（docs 目录，旧 PWA 模式）
// Tauri 构建（--mode tauri）使用相对路径 base，输出到 dist/
export default defineConfig(({ mode }) => {
  const isTauri = mode === 'tauri'
  return {
    base: isTauri ? './' : '/zhaiwu/',
    plugins: [vue()],
    build: {
      outDir: isTauri ? 'dist' : 'docs',
      emptyOutDir: true
    },
    // Tauri dev 固定端口，devUrl 需与 tauri.conf.json 一致
    server: {
      ...(isTauri ? { port: 5173, strictPort: true } : {}),
      watch: {
        ignored: ['**/src-tauri/gen/**', '**/src-tauri/target/**']
      }
    }
  }
})
