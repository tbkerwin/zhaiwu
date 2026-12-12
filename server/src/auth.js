// ============================================
// 鉴权：注册 / 登录 / JWT（MySQL 多账户）
// ============================================

import bcrypt from 'bcryptjs'

export function registerHandler(db) {
  return async (req, reply) => {
    const { username, password } = req.body || {}
    if (!username || !password) {
      return reply.code(400).send({ error: '需要 username 与 password' })
    }
    if (String(password).length < 6) {
      return reply.code(400).send({ error: '密码至少 6 位' })
    }
    const hash = bcrypt.hashSync(String(password), 10)
    try {
      const [info] = await db.execute(
        'INSERT INTO users (username, pass_hash, created_at) VALUES (?, ?, ?)',
        [String(username), hash, Date.now()]
      )
      const token = await reply.jwtSign({ uid: info.insertId, username: String(username) })
      return { token, uid: info.insertId }
    } catch (e) {
      if (e.code === 'ER_DUP_ENTRY') {
        return reply.code(409).send({ error: '用户名已存在' })
      }
      throw e
    }
  }
}

export function loginHandler(db) {
  return async (req, reply) => {
    const { username, password } = req.body || {}
    const [rows] = await db.execute(
      'SELECT id, pass_hash, username FROM users WHERE username = ?',
      [String(username || '')]
    )
    const user = rows[0]
    if (!user) return reply.code(401).send({ error: '用户名或密码错误' })
    if (!bcrypt.compareSync(String(password || ''), user.pass_hash)) {
      return reply.code(401).send({ error: '用户名或密码错误' })
    }
    const token = await reply.jwtSign({ uid: user.id, username: user.username })
    return { token, uid: user.id }
  }
}
