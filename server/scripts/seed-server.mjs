// ============================================
// 把种子数据（src-tauri/seed/seed-2026-12-12.json）上传到同步服务器，
// 作为指定账号的云端初始数据。
// 用法：node scripts/seed-server.mjs <服务器地址> <用户名> <密码>
// 例如：node scripts/seed-server.mjs http://<服务器IP>:3000 myuser mypass
// 幂等：同一行重复上传按 updatedAt 比较，不会产生重复
// ============================================

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const [BASE = '', USER = '', PASS = ''] = process.argv.slice(2)
if (!BASE || !USER || !PASS) {
  console.error('用法：node scripts/seed-server.mjs <服务器地址> <用户名> <密码>')
  process.exit(1)
}

const seedPath = join(dirname(fileURLToPath(import.meta.url)), '../../src-tauri/seed/seed-2026-12-12.json')
const seed = JSON.parse(readFileSync(seedPath, 'utf8'))

async function post(path, body, token) {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: JSON.stringify(body)
  })
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`)
  return json
}

async function login() {
  try {
    return (await post('/api/login', { username: USER, password: PASS })).token
  } catch {
    return (await post('/api/register', { username: USER, password: PASS })).token
  }
}

const now = Date.now()
const changes = []
const rowsOf = (table, list) => {
  for (const r of list || []) {
    changes.push({ table, id: String(r.id), data: r, updatedAt: now, deleted: false })
  }
}
rowsOf('debts', seed.debts)
rowsOf('cards', seed.cards)
rowsOf('receivables', seed.receivables)
rowsOf('ledger_entries', seed.ledger?.entries)
changes.push({ table: 'settings', id: 'main', data: seed.settings, updatedAt: now, deleted: false })

const token = await login()
const res = await post('/api/sync', { changes, since: 0 }, token)
console.log(`上传完成：本地 ${changes.length} 行（debt ${seed.debts?.length || 0} / card ${seed.cards?.length || 0} / receivable ${seed.receivables?.length || 0} / settings 1），服务器新收 ${res.applied} 行`)
