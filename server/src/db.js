// ============================================
// MySQL 数据库（宝塔面板自带 MySQL 环境，mysql2 连接池）
// 表设计（条目级合并同步，手册 §11.2）：
//   users  —— 注册用户（多账户，登录区分）
//   rows   —— 业务数据行（user + table + rowId 唯一，行级 last-write-wins）
// 环境变量：DB_HOST / DB_PORT / DB_USER / DB_PASS / DB_NAME
// ============================================

import mysql from 'mysql2/promise'

const DB_NAME = process.env.DB_NAME || 'zhaiwu'

export const db = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASS || '',
  database: DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
  charset: 'utf8mb4_general_ci'
})

await db.query(`
CREATE TABLE IF NOT EXISTS users (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  username   VARCHAR(64) NOT NULL UNIQUE,
  pass_hash  VARCHAR(100) NOT NULL,
  created_at BIGINT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
`)

await db.query(`
CREATE TABLE IF NOT EXISTS rows (
  user_id    INT NOT NULL,
  table_name VARCHAR(32) NOT NULL,
  row_id     VARCHAR(64) NOT NULL,
  data       LONGTEXT NOT NULL,
  updated_at BIGINT NOT NULL,
  deleted    TINYINT NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, table_name, row_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
`)

try {
  await db.query(`CREATE INDEX idx_rows_user_updated ON rows (user_id, updated_at);`)
} catch (e) {
  if (e.code !== 'ER_DUP_KEYNAME') throw e // 索引已存在
}

// 事务辅助：fn 接收连接，事务内查询统一用 conn.execute
export async function withTransaction(fn) {
  const conn = await db.getConnection()
  try {
    await conn.beginTransaction()
    const result = await fn(conn)
    await conn.commit()
    conn.release()
    return result
  } catch (e) {
    try { await conn.rollback() } catch { /* 连接已断开时忽略 */ }
    conn.release()
    throw e
  }
}

// 允许同步的业务表（与客户端 state 的顶层集合一一对应）
export const SYNC_TABLES = ['debts', 'cards', 'receivables', 'ledger_entries', 'settings']
