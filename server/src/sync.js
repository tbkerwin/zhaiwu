// ============================================
// 同步：条目级合并（手册 §11.2）
// 请求：{ changes: [{ table, id, data, updatedAt, deleted }], since }
// 响应：{ serverTime, applied, rows: [{ table, id, data, updatedAt, deleted }] }
// 合并规则：按 (user, table, id) upsert，仅当来行 updatedAt > 已存 updatedAt 时覆盖
// pull：返回 updated_at > since 的所有行（含墓碑），since 为空返回全量
// ============================================

import { withTransaction, SYNC_TABLES } from './db.js'

export function syncHandler(db) {
  return async (req, reply) => {
    const uid = req.user.uid
    const body = req.body || {}
    const changes = Array.isArray(body.changes) ? body.changes : []
    const since = Number(body.since) || 0

    let applied = 0
    await withTransaction(async (conn) => {
      for (const c of changes) {
        if (!SYNC_TABLES.includes(c.table)) continue
        if (!c.id || !Number.isFinite(Number(c.updatedAt))) continue
        const id = String(c.id)
        const updatedAt = Math.floor(Number(c.updatedAt))
        const data = JSON.stringify(c.data ?? null)
        const deleted = c.deleted ? 1 : 0
        const [existing] = await conn.execute(
          'SELECT updated_at FROM `rows` WHERE user_id = ? AND table_name = ? AND row_id = ? LIMIT 1',
          [uid, c.table, id]
        )
        if (existing.length) {
          if (updatedAt > Number(existing[0].updated_at)) {
            await conn.execute(
              'UPDATE `rows` SET data = ?, updated_at = ?, deleted = ? WHERE user_id = ? AND table_name = ? AND row_id = ?',
              [data, updatedAt, deleted, uid, c.table, id]
            )
            applied++
          }
        } else {
          await conn.execute(
            'INSERT INTO `rows` (user_id, table_name, row_id, data, updated_at, deleted) VALUES (?, ?, ?, ?, ?, ?)',
            [uid, c.table, id, data, updatedAt, deleted]
          )
          applied++
        }
      }
    })

    const serverTime = Date.now()
    const [raw] = await db.execute(
      'SELECT table_name, row_id, data, updated_at, deleted FROM `rows` WHERE user_id = ? AND updated_at > ? ORDER BY updated_at ASC',
      [uid, since]
    )
    const rows = raw.map(r => ({
      table: r.table_name,
      id: r.row_id,
      data: JSON.parse(r.data),
      updatedAt: Number(r.updated_at),
      deleted: !!r.deleted
    }))

    return { serverTime, applied, rows }
  }
}
