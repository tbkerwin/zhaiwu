// ============================================
// 个人财务管家同步服务器
// Fastify + better-sqlite3，JWT 鉴权
// 环境变量：PORT（默认 3000）、JWT_SECRET（必填）、DATA_DIR（默认 server/data）
// 启动：JWT_SECRET=xxx node src/index.js
// ============================================

import Fastify from 'fastify'
import fastifyJwt from '@fastify/jwt'
import { db } from './db.js'
import { registerHandler, loginHandler } from './auth.js'
import { syncHandler } from './sync.js'

const PORT = Number(process.env.PORT) || 3000
const JWT_SECRET = process.env.JWT_SECRET

if (!JWT_SECRET) {
  console.error('缺少环境变量 JWT_SECRET（用于签发 token，请设置随机长字符串）')
  process.exit(1)
}

const app = Fastify({
  bodyLimit: 8 * 1024 * 1024, // 全量首同步可能较大
  logger: { level: process.env.LOG_LEVEL || 'info' }
})

app.register(fastifyJwt, { secret: JWT_SECRET })

// 请求需携带 Authorization: Bearer <token>
app.decorate('auth', async (req, reply) => {
  try {
    await req.jwtVerify()
  } catch {
    return reply.code(401).send({ error: '未登录或 token 过期' })
  }
})

app.get('/api/health', async () => ({ ok: true, time: Date.now() }))

app.post('/api/register', registerHandler(db))
app.post('/api/login', loginHandler(db))
app.post('/api/sync', { preHandler: [app.auth] }, syncHandler(db))

app.listen({ host: '0.0.0.0', port: PORT })
  .then(() => console.log(`同步服务器已启动：0.0.0.0:${PORT}`))
  .catch(err => {
    console.error('启动失败：', err)
    process.exit(1)
  })
