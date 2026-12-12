// ============================================
// 个人财务管家同步服务器
// Fastify + MySQL（多账户），JWT 鉴权
// 环境变量：PORT（默认 3000）、JWT_SECRET（必填）、
//           DB_HOST / DB_PORT / DB_USER / DB_PASS / DB_NAME
// 启动：JWT_SECRET=xxx DB_USER=... DB_PASS=... node src/index.js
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

// 启动前先验证数据库连通性（db.js 建表失败会直接抛出）
try {
  await db.query('SELECT 1')
} catch (e) {
  console.error('MySQL 连接失败：', e.message, '（检查 .env 中 DB_HOST/DB_USER/DB_PASS/DB_NAME）')
  process.exit(1)
}

app.listen({ host: '0.0.0.0', port: PORT })
  .then(() => console.log(`同步服务器已启动：0.0.0.0:${PORT}（数据库 ${process.env.DB_NAME || 'zhaiwu'}）`))
  .catch(err => {
    console.error('启动失败：', err)
    process.exit(1)
  })
