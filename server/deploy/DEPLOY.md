# 个人财务管家同步服务器 · 部署手册

> 本手册面向执行部署的 AI 助手（Trae）或运维人员。按顺序逐步执行即可完成部署。
> 服务器：香港 Linux 云服务器，无域名，采用「上传压缩包」方式部署。
> 架构：Node.js 22+ + Fastify + **MySQL**（宝塔面板自带 MySQL 环境），多账户（登录区分）。

---

## 0. 需要准备的信息

| 项 | 说明 |
|----|------|
| 服务器 IP | 例如 `203.0.113.10`（下文以 `<SERVER_IP>` 代替） |
| SSH 登录方式 | 用户名 + 密码 或 密钥（下文以 `ssh <USER>@<SERVER_IP>` 代替） |
| 服务器系统 | **Rocky Linux 9**，已装宝塔面板，Node.js ≥ 22 已装好 |
| 服务端口 | 默认 `3000`（可用环境变量 PORT 修改） |
| 包管理器 | Rocky 用 `dnf`（不是 apt） |

---

## 1. 在开发机上打包（Windows）

```powershell
cd c:\Users\Administrator\Desktop\1\zhaiwu-main\server
powershell -File deploy\pack.ps1
```

产物：`server\deploy\zhaiwu-server.zip`（仅含源码与 package.json，不含 node_modules / 数据）。

> ⚠️ 若 `package-lock.json` 不存在（首次发布前），先在 `server\` 目录跑一次 `npm install` 生成再打包。

---

## 2. 上传压缩包到服务器

已装宝塔面板，最简单：

- 宝塔 → 文件 → 进入 `/tmp`（或 `/www/backup`）→ 上传 → 选择 `zhaiwu-server.zip`

或命令行：

```powershell
scp server\deploy\zhaiwu-server.zip <USER>@<SERVER_IP>:/tmp/
```

---

## 3. 服务器环境准备（SSH 到服务器后执行）

### 3.1 确认 Node 版本（已装 Node 22，只需验证）

```bash
node -v   # 应输出 ≥ v22.x
# 若 which node 路径不是 /usr/bin/node（例如 nvm 装在 ~/.nvm/...），记下完整路径，第 5 步要用
which node
```

### 3.2 创建运行目录并解压

```bash
sudo mkdir -p /opt/zhaiwu-server
sudo chown $USER /opt/zhaiwu-server
cd /opt/zhaiwu-server
unzip -o /tmp/zhaiwu-server.zip
# 若提示 unzip 不存在：sudo dnf install -y unzip
# 也可在宝塔文件管理里直接解压 zip 到 /opt/zhaiwu-server
```

### 3.3 创建 MySQL 数据库（宝塔面板）

- 宝塔 → 数据库 → 添加数据库
  - 数据库名：`zhaiwu`
  - 用户名：`zhaiwu`
  - 密码：自定（下文记为 `<DB_PASS>`）
  - 字符集：`utf8mb4`
- 数据表（users / rows）由服务端首次启动时自动创建，无需手动导入 SQL

### 3.4 安装依赖

```bash
cd /opt/zhaiwu-server
npm ci --omit=dev    # 严格按 package-lock.json 安装生产依赖（含 mysql2）
```

---

## 4. 配置环境变量

```bash
cd /opt/zhaiwu-server
# 生成随机 JWT 密钥并写入 .env（只需生成一次，勿泄露）
echo "JWT_SECRET=$(head -c 32 /dev/urandom | base64)" > .env
echo "PORT=3000" >> .env
echo "DB_HOST=127.0.0.1" >> .env
echo "DB_PORT=3306" >> .env
echo "DB_NAME=zhaiwu" >> .env
echo "DB_USER=zhaiwu" >> .env
echo "DB_PASS=<DB_PASS>" >> .env    # 替换为 §3.3 设置的数据库密码
chmod 600 .env
```

---

## 5. systemd 常驻服务

创建 `/etc/systemd/system/zhaiwu.service`（内容如下，整段粘贴执行）：

```bash
sudo tee /etc/systemd/system/zhaiwu.service > /dev/null <<'EOF'
[Unit]
Description=Zhaiwu Sync Server (Fastify + SQLite)
After=network.target

[Service]
Type=simple
User=%USERNAME%
WorkingDirectory=/opt/zhaiwu-server
EnvironmentFile=/opt/zhaiwu-server/.env
ExecStart=/usr/bin/env node /opt/zhaiwu-server/src/index.js
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
```

> 执行前把 `%USERNAME%` 替换为实际运行用户（一般是你当前 SSH 用户，`whoami` 查看）。
> 若 `which node` 显示的路径不是 /usr/bin/node，把 ExecStart 中 `node` 换为 `which node` 的完整路径。

启动并设置开机自启：

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now zhaiwu
systemctl status zhaiwu --no-pager   # 应看到 active (running)
```

---

## 6. 放行端口（宝塔 + 云安全组 两处）

1. **宝塔面板**：安全 → 防火墙 → 添加端口规则 → `3000/TCP` 放行
2. **云厂商控制台**：安全组 / 防火墙同样放行 **TCP 3000**（宝塔的防火墙不等于云安全组，两边都要放）

---

## 7. 验证部署（在开发机或任意能访问服务器的机器执行）

```bash
# 7.1 健康检查
curl http://<SERVER_IP>:3000/api/health
# 期望：{"ok":true,"time":17xxxxxxxxxxx}

# 7.2 注册账号（只需一次，用户名密码自定，密码 ≥ 6 位）
curl -X POST http://<SERVER_IP>:3000/api/register \
  -H "Content-Type: application/json" \
  -d '{"username":"myaccount","password":"你的密码"}'
# 期望：{"token":"eyJ...","uid":1}

# 7.3 登录
curl -X POST http://<SERVER_IP>:3000/api/login \
  -H "Content-Type: application/json" \
  -d '{"username":"myaccount","password":"你的密码"}'
# 期望同上。把返回的 token 记下，供 App 端配置或调试用

# 7.4 同步接口连通性（token 换成上一步的）
curl -X POST http://<SERVER_IP>:3000/api/sync \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" -d '{"changes":[],"since":0}'
# 期望：{"serverTime":17...,"applied":0,"rows":[]}
```

**App 端配置**：在 App「我的 → 数据备份与同步」里填服务器地址 `http://<SERVER_IP>:3000` 与用户名密码登录（多账户，各账号数据独立）。

**导入初始账本到指定账号**（在开发机执行，账号不存在会自动创建）：

```powershell
node server/scripts/seed-server.mjs http://<SERVER_IP>:3000
# 当前配置：账号 kerwin / 密码 kerwin20，写入种子债务数据（12 笔债务 + 3 卡 + 1 应收 + 设置）
```

> ⚠️ 当前无域名走 HTTP 明文：token 与数据在公网裸传。记账数据风险可接受，但建议尽早按 §9 绑域名上 HTTPS。

---

## 8. 日常运维

### 8.1 更新版本（发新包后）

```bash
# 服务器上：先备份数据，再换代码重启
cd /opt/zhaiwu-server
sudo systemctl stop zhaiwu
cp -r data data.bak.$(date +%Y%m%d)     # 数据备份
unzip -o /tmp/zhaiwu-server.zip          # 上传新 zip 后
npm ci --omit=dev
sudo systemctl start zhaiwu
systemctl status zhaiwu --no-pager
```

> 更新不会动 `data/` 目录（数据库）与 `.env`（密钥）。

### 8.2 数据备份（MySQL，建议加 cron 每日一次）

```bash
crontab -e
# 添加一行（每天 03:00 备份数据库到 /opt/backups）：
0 3 * * * mkdir -p /opt/backups && mysqldump -uzhaiwu -p'<DB_PASS>' zhaiwu | gzip > /opt/backups/zhaiwu_$(date +\%Y\%m\%d).sql.gz
```

### 8.3 日志与排查

```bash
journalctl -u zhaiwu -f          # 实时日志
journalctl -u zhaiwu -n 200      # 最近 200 行
```

---

## 9. 可选：绑域名启用 HTTPS（有域名后执行）

1. 域名 DNS 添加 A 记录指向 `<SERVER_IP>`，域名需备案情况按云厂商要求（香港服务器通常免备案）
2. 二选一：
   - **宝塔自带 Nginx（推荐，面板点几下即可）**：网站 → 添加站点（填域名，不建数据库）→ 站点设置 → 反向代理 → 目标 URL 填 `http://127.0.0.1:3000` → SSL 页签申请 Let's Encrypt 证书并开启强制 HTTPS
   - **Caddy（命令行）**：

```bash
sudo dnf install -y epel-release && sudo dnf install -y caddy
sudo tee /etc/caddy/Caddyfile > /dev/null <<'EOF'
<你的域名> {
    reverse_proxy 127.0.0.1:3000
}
EOF
sudo systemctl restart caddy
```

3. App 端服务器地址改为 `https://<你的域名>`，宝塔与云安全组放行 80/443

---

## 10. 故障排查速查

| 现象 | 原因与处理 |
|------|-----------|
| `systemctl status` 显示 failed | `journalctl -u zhaiwu -n 50` 看报错；常见：Node 路径不对（改 ExecStart）、`.env` 缺 JWT_SECRET |
| 启动日志输出「MySQL 连接失败」 | 检查 `.env` 的 DB_HOST/DB_USER/DB_PASS/DB_NAME；宝塔数据库是否已创建；`mysql -uzhaiwu -p zhaiwu` 手动验证 |
| 启动报 `EADDRINUSE` | 3000 端口被占用：`ss -tlnp \| grep 3000` 找到进程，或改 `.env` 的 PORT |
| curl health 不通 | 安全组未放行 3000；服务器防火墙；服务未 running |
| 注册返回 409 | 用户名已存在，换用户名或直接登录 |
| sync 返回 401 | token 过期/未带 Bearer 头；重新登录获取 |
| npm ci 报 node 版本不满足 | `node -v` 必须 ≥ 22，按 §3.1 升级 |

---

## 附：API 一览

| 方法 | 路径 | 鉴权 | 说明 |
|------|------|------|------|
| GET | `/api/health` | 无 | 健康检查 |
| POST | `/api/register` | 无 | 注册 `{username, password}` → `{token, uid}` |
| POST | `/api/login` | 无 | 登录 `{username, password}` → `{token, uid}` |
| POST | `/api/sync` | Bearer | 同步 `{changes:[{table,id,data,updatedAt,deleted}], since}` → `{serverTime, applied, rows}` |

可同步 table：`debts` / `cards` / `receivables` / `ledger_entries` / `settings`（settings 恒用 id=`main`）。
合并规则：行级 last-write-wins（`updatedAt` 大者胜），删除以 `deleted:true` 墓碑同步。
