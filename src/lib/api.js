// ============================================
// 数据入口：Tauri command 调用，浏览器开发时降级 localStorage
// 前端所有数据读写必须经过本模块，不得直连 localStorage
// ============================================

const LS_KEY = 'zhaiwu_state_v8'

// 内置同步服务器地址（无域名，HTTP 明文；plugin-http 走 Rust reqwest 不受 cleartext 限制）
export const DEFAULT_SYNC_URL = 'http://156.233.228.231:3000'

// 浏览器预览模式：与 Rust 共用同一份种子数据（Vite 构建时内联）
import seedJson from '../../src-tauri/seed/seed-2026-12-12.json'

// Tauri WebView 环境检测
export const isTauri =
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

async function invoke(cmd, args) {
  const { invoke: raw } = await import('@tauri-apps/api/core')
  return raw(cmd, args)
}

function lsRead() {
  try {
    const raw = localStorage.getItem(LS_KEY)
    return raw ? JSON.parse(raw) : null
  } catch (e) {
    console.error('浏览器端读取本地数据失败：', e)
    return null
  }
}

function lsWrite(data) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(data))
  } catch (e) {
    console.error('浏览器端保存本地数据失败：', e)
  }
}

/**
 * 加载全部状态
 * - Tauri：读 App 私有目录 state.json（缺失时 Rust 侧返回种子数据）
 * - 浏览器：localStorage（缺失时返回 null，由 store 层填默认值）
 */
export async function loadState() {
  if (isTauri) {
    return await invoke('load_state')
  }
  return lsRead() || structuredClone(seedJson)
}

/** 保存全部状态（store 层防抖后调用） */
export async function saveState(data) {
  if (isTauri) {
    return await invoke('save_state', { state: data })
  }
  lsWrite(data)
}

/** 写入当日待记规则（Kotlin 闹钟读取；浏览器开发模式为空操作） */
export async function writeAlarmConfig(lines) {
  if (!isTauri) return
  return await invoke('write_alarm_config', { lines })
}

/** 读取并清空待落账清单（Kotlin 通知按钮写入） */
export async function readPendingActions() {
  if (!isTauri) return []
  return await invoke('read_pending_actions')
}

// ============================================
// M6 备份强化（浏览器开发模式降级为空实现）
// ============================================

/** 立即备份：把当前状态快照写入 App 私有目录 backup/（保留最近 10 份） */
export async function exportBackup(data) {
  if (!isTauri) {
    // 浏览器预览：降级为下载 JSON
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `负债数据_${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
    return 'browser-download'
  }
  return await invoke('export_backup', { state: data })
}

/** 列出可用备份（新→旧） */
export async function listBackups() {
  if (!isTauri) return []
  return await invoke('list_backups')
}

/** 从指定备份恢复：返回备份的状态 JSON，由 store 层水合 */
export async function restoreBackup(name) {
  if (!isTauri) throw new Error('浏览器预览模式不支持从备份恢复')
  return await invoke('restore_backup', { name })
}

// ============================================
// S2 服务器同步：POST JSON 请求
// Tauri 端走 plugin-http（Rust reqwest 原生请求，支持 http 明文地址，
// 绕过 Android WebView cleartext 限制）；浏览器开发降级 window.fetch
// ============================================

async function parseResponse(res) {
  const text = await res.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    // 非 JSON 响应（如网关错误页），保留 null
  }
  if (!res.ok) {
    throw new Error((json && json.error) || `请求失败（HTTP ${res.status}）`)
  }
  return json
}

export async function serverPost(url, body, token) {
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  const opts = { method: 'POST', headers, body: JSON.stringify(body) }
  if (isTauri) {
    const { fetch: tFetch } = await import('@tauri-apps/plugin-http')
    return await parseResponse(await tFetch(url, opts))
  }
  // iOS WKWebView 打包版（app:// 源）：跨域 fetch 被 CORS 拦截，
  // 服务器未配 CORS 头，改走原生 HTTP 桥（Swift URLSession）
  if (typeof window !== 'undefined' && window.__nativeHttp) {
    const res = await window.__nativeHttp(url, opts)
    return await parseResponse({
      ok: res.status >= 200 && res.status < 300,
      status: res.status,
      text: () => res.text
    })
  }
  return await parseResponse(await fetch(url, opts))
}
