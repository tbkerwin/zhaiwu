// ============================================
// SQLite 数据库（Node 22+ 内置 node:sqlite，零原生依赖）
// 表设计（条目级合并同步，手册 §11.2）：
//   users  —— 注册用户
//   rows   —— 业务数据行（user + table + rowId 唯一，行级 last-write-wins）
// ============================================

import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data')
fs.mkdirSync(DATA_DIR, { recursive: true })

export const db = new DatabaseSync(path.join(DATA_DIR, 'finance.db'))
db.exec('PRAGMA journal_mode = WAL;')

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  username   TEXT UNIQUE NOT NULL,
  pass_hash  TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS rows (
  user_id    INTEGER NOT NULL,
  table_name TEXT NOT NULL,
  row_id     TEXT NOT NULL,
  data       TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, table_name, row_id)
);
`)

db.exec(`CREATE INDEX IF NOT EXISTS idx_rows_user_updated ON rows (user_id, updated_at);`)

// 事务辅助：node:sqlite 没有 transaction 包装器，手写 BEGIN/COMMIT/ROLLBACK
export function withTransaction(fn) {
  db.exec('BEGIN')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}

// 允许同步的业务表（与客户端 state 的顶层集合一一对应）
export const SYNC_TABLES = ['debts', 'cards', 'receivables', 'ledger_entries', 'settings']
