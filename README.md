# 个人财务管家（安卓离线版 + 云同步）软件开发手册

> 版本：v3.0.0　|　日期：2026-12-12　|　Vue 3 + Tauri 2 + Rust + Fastify + MySQL 多账户云同步

---

## 1. 项目概述

### 1.1 改编目标

将现有网页版负债管理应用（zhaiwu-main，Vue 3 + Vite + localStorage）改编为**可输出安卓安装包（APK）的本地离线记账软件**，新增记账账本、资产管理、工资自动记账等模块，四大功能导航：

| 导航栏 | 模块 | 核心职责 |
|--------|------|----------|
| 1️⃣ 记账 | TabLedger | 收支账本的增删改查，与负债联动 |
| 2️⃣ 负债 | TabDebts | 债务明细、还款计划、提前还款 |
| 3️⃣ 资产管理 | TabAssets | 银行卡管理、余额、总资产 |
| 4️⃣ 我的 | TabProfile | 设置、工资设置、数据备份 |

### 1.2 核心原则

- **离线优先**：无网络时记账/负债/资产管理全部可用，数据存设备本地（App 私有目录 state.json，Rust 原子写入）
- **可选云同步**：登录账号后数据自动双向同步到自建服务器（Fastify + MySQL 多账户），条目级 last-write-wins 合并；未登录/断网照常记账，联网自动补同步
- **记账独立于负债**：记账账本可自由加减账目，自成体系；负债通过「关联标记」与记账联动，互不污染
- **单一数据源**：业务数据全部由 Rust 核心层持有并持久化，Vue 前端仅缓存副本用于展示，任何修改通过 `invoke` command 走 Rust 落盘

### 1.3 现有资产盘点（可复用）

| 现有文件 | 复用情况 |
|----------|----------|
| `src/store.js` | ✅ 直接复用，扩展记账/资产 action |
| `src/lib/data.js` | ✅ 复用债务计算逻辑（月度计划、时间线），新增记账计算 |
| `TabDebts.vue` | ✅ 基本复用，增加联动入口 |
| `TabOverview.vue` / `TabPlan.vue` / `TabCalendar.vue` | ⚠️ 部分合并进「记账」与「负债」页 |
| `TabProfile.vue` | ✅ 复用改造 |
| 数据种子 `DEFAULT_DEBTS` | ⚠️ 过期，需按 2026-12-12 总账本 CSV 重新灌入 |

---

## 2. 技术方案

### 2.1 技术栈

```
┌──────────────────────────────────────────────────────┐
│  UI 层：Vue 3 + 现有组件（复用，WebView 渲染）        │
│    仅负责展示与交互，业务逻辑通过 invoke 调用 Rust    │
├──────────────────────────────────────────────────────┤
│  业务核心层：Rust（src-tauri，编译为原生 .so）        │
│   ├─ 数据模型与持久化（serde + JSON 文件 / SQLite）  │
│   ├─ 记账 CRUD、余额增减与回滚、余额校正             │
│   ├─ 债务计算（月度计划、逐期表、提前还款）          │
│   ├─ 联动引擎（债务↔记账↔资产）与月末对账           │
│   └─ 工资定时调度（通过自写原生插件触发）            │
├──────────────────────────────────────────────────────┤
│  桥接层：Tauri 2                                     │
│   ├─ tauri-plugin-notification → 本地通知（官方）    │
│   ├─ tauri-plugin-fs / dialog    → 备份导入导出      │
│   └─ 自写 AlarmPlugin（~150 行 Kotlin）             │
│        AlarmManager 精确闹钟 + BOOT_COMPLETED        │
│        开机重注册，触发后回调 Rust 调度器            │
├──────────────────────────────────────────────────────┤
│  原生层：Android（Gradle 构建 → APK）                │
└──────────────────────────────────────────────────────┘
```

**选择理由**：Rust 核心层类型安全、计算可靠（逐期还款、对账等关键金额逻辑不易出错）；Vue 界面 100% 复用。相比 Capacitor 方案，通知/文件有官方插件覆盖，唯一缺口是「精确闹钟 + 开机重注册」，需自写一个约 150 行的 Kotlin 插件（一次性投入）。

### 2.2 前后端职责划分

| 职责 | 归属 | 说明 |
|------|------|------|
| 数据模型、增删改查、余额计算、对账 | Rust | 单一事实源在 Rust 侧，前端不直接持有数据 |
| UI 渲染、表单交互、图表 | Vue | 通过 `invoke('cmd', args)` 调用 Rust command，结果经事件推送刷新 |
| 定时任务（发薪日、还款日） | Rust + Kotlin 插件 | 插件唤醒 → Rust 判定应记条目 → 发通知/写入 |

### 2.3 持久化方案

| 层级 | 机制 | 用途 |
|------|------|------|
| 主数据 | Rust 侧 JSON 文件（`serde` + 原子写入：写临时文件后 rename） | 所有业务数据，存储于 App 私有目录 |
| 可选升级 | `rusqlite`（SQLite） | 若后期数据量大或需要历史对账查询再切换，接口层已隔离 |
| 降级兼容 | 开发期 `tauri dev` 运行在桌面端，同一套 Rust 核心可直接调试 | 桌面 = 移动共用逻辑 |
| 备份 | fs 插件写入 `Download/finance_backup/` | 手动/自动 JSON 备份 |

> 数据量级小（<1MB），JSON 文件 + 每次写盘防抖即可，无需一开始就上 SQLite。

---

## 3. 数据模型

> 以下结构在 Rust 侧定义为 serde 结构体（`struct AppState` 等），前端看到的即其 JSON 序列化形式。金额统一用整数「分」存储（`i64 cents`），避免浮点误差。

```js
state = {
  // ── 模块一：记账账本（独立） ──────────────
  ledger: {
    entries: [
      {
        id: 'e1712...',
        date: '2026-12-12',
        time: '12:30',
        type: 'expense' | 'income' | 'transfer',
        amount: 25.0,
        category: '餐饮' | '交通' | '债务还款' | '工资' | ...,
        note: '',
        cardId: 'c1',            // 扣款/入账卡
        debtId: 'd1' | null,     // 关联债务（联动关键）
        receivableId: 'r1' | null, // 关联借出款（借出/收回联动）
        autoSource: null | 'salary:s1' | 'debt-due',  // 自动记账来源（工资规则id/还款日联动）
        createdAt: ISO
      }
    ]
  },

  // ── 模块二：负债（复用现有 debts 结构） ────
  debts: [ /* 现有结构不变：id/name/type/principal/monthlyPayment/
              remainingPeriods/dueDay/paidHistory/note... */ ],

  // ── 模块三：资产管理 ─────────────────────
  cards: [ /* 同前 */ ],

  // 借出款（应收账款，与记账联动）
  receivables: [
    {
      id: 'r1',
      name: '借款人',            // 借款人
      principal: 10000,          // 总借出
      outstanding: 4100,         // 当前未还
      note: '',
      records: [                 // 借出/收回流水
        { date, type: 'lend' | 'collect', amount, note, ledgerEntryId }
      ],
      hidden: false
    }
  ],

  // ── 模块四：设置（我的） ──────────────────
  settings: {
    // 工资/定时收入规则（支持多套：工资、滴滴等）
    salaryRules: [
      {
        id: 's1',
        name: '工资',              // 规则名
        enabled: true,
        payDay: 10,                // 每月几号发
        amount: 4000,              // 发多少
        cardId: 'c1',              // 发到哪张卡
        category: '工资',          // 记入账本的分类
        needConfirm: true          // true=通知确认后写入；false=自动写入
      }
      // 支持多套规则（工资、兼职收入等），每套独立 payDay/amount/cardId
    ],
    // 自动扣款规则（包月会员等固定支出，每月自动记一笔支出）
    autoDeductions: [
      {
        id: 'ad1',
        name: '会员扣费 1',        // 扣费名
        enabled: true,
        day: 5,                    // 每月几号扣款
        amount: 68,                // 扣多少
        cardId: 'c1',              // 从哪张卡扣
        category: '订阅会员',      // 记入账本的分类
        needConfirm: false         // 固定金额默认全自动写入
      }
    ],
    // 联动设置
    linkage: {
      debtAutoRecord: 'confirm', // 'auto' | 'confirm' | 'remind-only'
      reminderDaysBefore: 1      // 还款日前 N 天提醒
    },
    // 通用
    theme: 'light' | 'dark' | 'auto',
    categories: [...],           // 自定义收支分类
    fixedFees: [...],            // 旧版固定扣费列表（与 autoDeductions 合并展示）
    backup: { autoEnabled: true, lastBackup: null }
  }
}
```

### 3.1 初始数据迁移

种子数据由个人账本源文件（债务组成分析 CSV / 剩余债务.ini / 现金情况.txt）转换生成：`src-tauri/seed/seed-2026-12-12.json`，结构为：

- **债务**：车贷（固定月供）、信用卡分期（每期固定金额）、借呗（先息后本，**逐期精确表** `schedule: [{month, amount}, ...]`，末期含一次性还本）
- **卡片**：借记卡 / 支付宝 / 负余额信用卡（待出账欠款，不计入债务列表）
- **应收借出款**：借款人 + 总借出 + 未还
- **工资规则** 与 **自动扣款规则**：见 §3 `salaryRules` / `autoDeductions`

具体金额与姓名属个人隐私，不入库本手册。已还清债务不灌入、不做归档展示；`data.js` 固定月供模型保留，借呗走逐期表（月份到顶自动结束）。服务器端灌入流程见 `server/scripts/seed-server.mjs`。

### 3.2 已确认的设计决策

| # | 问题 | 决策 |
|---|------|------|
| 1 | 借呗逐期金额 | **逐期录入精确表**，来源剩余债务.ini |
| 2 | 信用卡待出账余额 | **不计入债务列表**，作为资产管理中一张负余额信用卡手动维护 |
| 3 | 卡对卡转账 | **需要**，转账类型：出卡余额−、入卡余额+ |
| 4 | 多工资来源 | **需要**，`salaryRules` 数组支持多套定时收入规则（工资、滴滴） |
| 5 | 应用锁 | **不做** |
| 6 | 已还清债务归档 | **不做**，账本只含在还债务 |

---

## 4. 模块功能规格

### 4.1 记账（TabLedger）

**页面结构**：顶部当月收支汇总（收入 / 支出 / 结余）→ 快捷记账按钮 → 账目列表（按日分组）

| 功能 | 说明 |
|------|------|
| 手动记账 | 弹窗输入：类型（支出/收入/转账）、金额、分类、日期时间、备注、**扣款卡** |
| 加减账目 | 每条记录支持编辑、删除、复制；支持「调整」类条目用于修正余额 |
| 关联债务 | 记支出时可选「关联债务」下拉（负债列表），选择后：该笔计入负债的还款进度，扣减剩余本金 |
| 分类管理 | 预置分类（餐饮、交通、购物、居住、医疗、娱乐、工资、理财、债务还款…），可在「我的」中增删 |
| 筛选统计 | 按月/分类/卡片筛选；月度分类占比图 |
| 联动展示 | 今日/本月有还款时，列表顶部显示「本月待还款 ¥xxxx，涉及 N 笔债务」横幅，点击跳负债页 |

**规则**：
- 记账账本记录**不反向修改**负债数据，除非该条目带 `debtId` 关联标记
- 每条记录必须选卡（可在设置中设默认卡），选中即触发资产余额变动（见 4.3）

### 4.2 负债（TabDebts）

**复用现有功能**：债务列表（小额优先排序）、债务详情、编辑债务、月度还款计划、逐月时间线、提前还款（`prepayDebt`）。

**新增/改造**：

| 功能 | 说明 |
|------|------|
| 联动开关（每笔债务） | 债务详情中可开启「自动记账」，遵循全局联动模式设置 |
| 还款日联动 | 到还款日（或提前 N 天）触发：按联动模式 → 自动写入 / 通知确认 / 仅提醒 |
| 提前还款联动 | 手动提前还款时可勾选「同时记入账本」→ 生成带 `debtId` 的支出记录并扣对应卡余额 |
| 统计引用记账 | 「本月已还款」「累计已还」统计直接取 ledger 中 `debtId` 关联的支出合计，与 `paidHistory` 对账 |
| 债务状态 | 已还清即从列表移除（不做归档展示）；每笔债务记录 `schedule` 或固定月供，借呗逐期表到期自动结束 |

### 4.3 资产管理（TabAssets）

| 功能 | 说明 |
|------|------|
| 卡片列表 | 卡片式 UI 展示：名称、银行、类型、余额；信用卡显示「额度 / 已用」 |
| 添加银行卡 | 名称、银行、类型（借记/信用）、初始余额、备注 |
| 余额自动增减 | 记账支出 → 选卡余额 −amount；收入/工资 → +amount；转账 → 出卡 −、入卡 +；删除/编辑记录 → **反向回滚**余额变动 |
| 余额校正 | 每张卡支持「余额校正」：输入实际余额，系统自动生成一笔「调整」记录补差，保证账实相符且留痕 |
| 待出账信用卡 | 特殊卡：初始余额为负（负余额表示待出账欠款）；信用卡消费记支出时可勾选记到此卡继续累负，出账还款时手动校正余额；该卡余额**不计入总负债**（避免与债务列表重复计算） |
| 借出款管理 | 借款人列表：记借出 = 卡余额 −、应收 +；记收回 = 卡余额 +、应收 −；两种操作都自动生成记账条目（带 receivableId）；收回时可选「计入本月收入」或「仅视为本金收回」 |
| 总资产总览 | 总资产 = Σ卡片余额（无欠款口径）+ **应收借出款**；总负债 = Σ债务剩余本金；**净资产 = 总资产 − 总负债**；趋势简图（按月净资产曲线） |

### 4.4 我的（TabProfile）

| 分组 | 功能 |
|------|------|
| 工资设置 | 多套定时收入规则（工资、滴滴等）：每套含名称、发薪日、金额、到账卡、分类、模式（通知确认/全自动）；**下方为自动扣款规则**（包月会员等固定支出：名称、每月扣款日、金额、扣款卡、分类），到日子自动处理（见 §5） |
| 联动设置 | 债务还款联动模式（auto / confirm / remind-only）、提前提醒天数 |
| 显示设置 | 主题（浅色/深色/跟随系统）、首页默认 Tab、金额隐私遮罩（一键打码） |
| 分类管理 | 收支分类增删排序 |
| 数据管理 | JSON 导出/导入（复用现有）、备份到本地文件、从 CSV 导入债务总账本、清空重置 |
| 关于 | 版本号、使用说明 |

---

## 5. 定时自动记账：工资/定时收入 + 自动扣款（离线后台方案）

**方案：自写 Kotlin AlarmPlugin（AlarmManager 精确闹钟）+ Rust 调度器 + 通知确认**

> 调度器统一管理两类规则：
> - **salaryRules**（收入）：工资、兼职收入等定时到账规则
> - **autoDeductions**（支出）：包月会员等固定扣费，每月固定日期自动记一笔支出并扣对应卡余额

```
闹钟每天 00:05 触发一次（AlarmPlugin 精确闹钟，绕过 Doze）
    │
    ▼
Kotlin 插件被系统唤醒 → invoke Rust 调度器
    │
    ▼
Rust 遍历所有启用的 salaryRules：
    判定「今天 = 该规则 payDay 且本月尚无 autoSource='salary:<ruleId>' 记录」
    ├─ needConfirm=true → 发通知「💰 <规则名> ¥<金额> 已到账？」
    │     ├─ 点「记入账本」→ 写入 income 条目（autoSource 标记规则）→ 卡余额 +amount
    │     ├─ 点「忽略本月」→ 标记该月已忽略，不再提醒
    │     └─ 不理会 → 通知保留，下次打开 App 时再次提示补记
    └─ needConfirm=false → 直接写入账本，仍发通知告知

Rust 遍历所有启用的 autoDeductions：
    判定「今天 = 该规则 day 且本月尚无 autoSource='deduction:<ruleId>' 记录」
    → 写入 expense 条目（分类「订阅会员」）→ 卡余额 −amount → 发通知告知（可撤销）
兜底：每次冷启动 App，Rust 检查「各规则上一个触发日是否有记录」，缺失则弹补记卡片
```

**可靠性设计**：
1. 闹钟在设备重启后需重新注册 → AlarmPlugin 监听 `BOOT_COMPLETED` 广播，重注册所有未触发的闹钟；即使失败也退化为「打开 App 补记」兜底
2. 通知按钮动作由 Kotlin 插件接收 → 传递给 Rust 执行写入（Rust 状态持久化后立即落盘）
3. 所有自动写入的条目带 `autoSource` 标记，可在记账页筛选「自动记录」查看，防重复（幂等：同月同源只允许一条）、可撤销
4. 债务还款日联动复用同一套调度器：闹钟每天 00:10 触发一次检查，Rust 计算当日到期债务并按联动模式处理

---

## 6. 联动机制详细设计

```
            ┌──────────────┐
            │   debts      │
            │  (负债数据)   │
            └──┬───────┬───┘
      dueDay到达 │       │ prepayDebt 提前还款
      联动模式判定 │       │ 勾选「同时记账」
               ▼       ▼
            ┌──────────────┐      debtId 关联
            │   ledger     │◄───────────────── 手动记账选关联债务
            │ (记账账本)    │
            └──┬───────────┘
     cardId 出/入账 ▼
            ┌──────────────┐
            │   cards      │
            │ (资产余额)    │
            └──────────────┘
```

**三种联动模式**（全局设置，债务级可覆盖）：

| 模式 | 行为 | 适用 |
|------|------|------|
| `auto` | 还款日 00:10 自动写入支出条目并扣卡 | 扣款金额固定、卡内余额足够 |
| `confirm` | 还款日发通知，点击确认后写入 | ✅ 默认推荐，兼顾准确与省心 |
| `remind-only` | 只提醒不写入，用户手动记 | 想完全手动掌控 |

**一致性保障**：
- 每笔债务月末对账：`paidHistory 合计` vs `ledger 中 debtId 条目合计`，不一致在负债页标黄提示
- 删除关联条目 → 提示「将回滚卡余额，且负债已还进度不随之减少」，由用户选择是否同时回滚本金

---

## 7. 智能还款优化引擎与经济压力值

### 7.1 还款优化建议（雪崩法 · 建议模式）

目标：在每月可支配结余内最大化利息节省。只建议、不自动执行，用户点「执行」才走提前还款流程。

**有效利率计算（排序依据）**：
- 固定月供型：由（剩余本金、月供、剩余期数）解月度 IRR × 12 得年化
- schedule 逐期型（借呗）：按逐期现金流解 IRR
- 无息债务（如分期4）利率 = 0，永远排最后

**优先序**：有效利率降序 → 同利率按「最近到期还本日」升序 → 再按剩余本金升序。

**每月建议流程**（数据全部来自记账实际记录，非估算）：

```
本月预期收入 = min(salaryRules 合计, 记账近 3 个月实际收入均值)
本月硬性支出 = 当月债务应还合计 + autoDeductions + fixedFees + 生活费基准(近3个月记账支出均值)
结余 = 收入 − 支出
    ├─ 结余 ≤ 0 → 显示「本月无结余，缺口 ¥X」不建议提前还款
    └─ 结余 > 0 → 按优先序给出目标债务 + 建议金额 + 预计省息
                  （省息 ≈ 提前还款额 × 目标债务月利率 × 剩余期数）
```

**到期高峰保护**：未来 3 个月内存在到期还本额 > 3×月结余时，优先建议积累「到期储备」而不是提前还款。

**展示**：负债页顶部「💡 还款优化」卡片：本月建议还【借呗3】¥X · 预计省息 ¥Y；展开显示优先序全表（每笔债务的有效利率、建议顺序）。

### 7.2 经济压力值仪表盘（资产页）

0~100 综合评分（越高压力越大），三项加权，每项可展开看明细并跳转数据来源：

| 维度 | 权重 | 计算 | 满分档 |
|------|------|------|--------|
| 债务收入比 | 40% | 当月应还合计 ÷ 月收入 | ≥60% |
| 结余率 | 35% | 近 3 个月记账（收入−支出）÷ 收入 | ≤0 |
| 应急储备月数 | 25% | 卡片可用余额（不含信用卡）÷ 月硬性支出 | <1 个月 |

分档：<40 🟢 宽松 / 40~70 🟡 紧绷 / >70 🔴 高危。

---

## 8. 打包与发布流程（实际工作流）

```
npm run build:tauri                     # 1. Vue 构建产物（tauri 模式）
npx tauri android build --apk           # 2. 四 ABI release 构建，产出 unsigned APK
zipalign -f 4 <unsigned> <aligned>      # 3. 对齐（build-tools 36.0.0）
apksigner sign --ks zhaiwu-release.keystore --ks-pass pass:*** \
  --ks-key-alias zhaiwu --out 个人财务管家.apk <aligned>   # 4. 签名交付
```

- keystore：`src-tauri/gen/android/zhaiwu-release.keystore`（alias `zhaiwu`）
- 构建前需停止 vite dev 服务器；桌面调试用 `npm run dev` + `cargo tauri dev`

| 项 | 配置 |
|----|------|
| appId | `com.personal.finance` |
| appName | 个人财务管家 |
| 最低支持 | Android 8.0 (API 26) |
| 权限 | `POST_NOTIFICATIONS`、`SCHEDULE_EXACT_ALARM`、`RECEIVE_BOOT_COMPLETED`、`INTERNET`（plugin-http） |
| 图标 | `docs/icons/icon.svg` 转 Android 自适应图标 |

---

## 9. 开发阶段划分

| 阶段 | 内容 | 验收标准 |
|------|------|----------|
| **M1 骨架迁移** | 四 Tab 导航重构、Tauri 2 集成、Rust 核心层搭建（数据模型/持久化 command）、localStorage 迁移为 Rust 文件存储、种子数据更新为 2026-12-12 账本 | APK 可安装，负债数据完整展示 |
| **M2 记账模块** | Rust 记账 command（CRUD/分类/月汇总）+ Vue 记账页 | 记账独立可用，数据可编辑删除 |
| **M3 资产管理** | 卡片 CRUD、余额自动增减/回滚（Rust 事务式处理）、余额校正、总资产与净资产、**经济压力值仪表盘（§7.2）** | 记一笔即扣余额，账实一致 |
| **M4 联动机制 + 还款优化** | Rust 联动引擎：债务↔记账三种联动模式、月末对账、提前还款勾选记账；**还款优化建议引擎（§7.1 雪崩法）** | 还款日确认后自动生成记录且扣卡；每月给出优化建议且可一键执行 |
| **M5 工资/自动扣款定时记账** | 自写 AlarmPlugin（Kotlin ~150 行）+ Rust 调度器（salaryRules + autoDeductions）+ 通知确认 + 重启重注册 + App 内补记兜底 | 断网杀后台仍能在触发日弹通知/自动记账 |
| **M6 我的 & 收尾** | 主题、隐私遮罩、备份、CSV 导入、release 签名 APK | 正式安装包交付 |

---

## 10. 已确认问题（2026-12-12 全部拍板）

原 6 个待确认问题已全部确认，决策见 §3.2「已确认的设计决策」，正文已按决策更新：

1. 借呗逐期金额 → 逐期录入精确表，来源个人账本源文件
2. 信用卡待出账余额 → 资产管理中一张负余额信用卡，手动维护
3. 卡对卡转账 → 需要
4. 多工资来源 → 需要，`salaryRules` 多套规则（含滴滴）
5. 应用锁 → 不做
6. 已还清归档 → 不做

无遗留待确认事项，可直接按 §9 里程碑开工。

---

## 附录 A：目录结构规划

```
zhaiwu-main/
├── src/                        # Vue 前端（UI 层，仅展示与交互）
│   ├── components/
│   │   ├── TabLedger.vue      # 新增：记账
│   │   ├── TabDebts.vue       # 复用改造
│   │   ├── TabAssets.vue      # 新增：资产管理
│   │   ├── TabProfile.vue     # 复用改造
│   │   └── ...（弹窗/通用组件）
│   ├── lib/
│   │   └── api.js             # 新增：invoke() 封装 + 事件监听，前端唯一数据入口
│   └── store.js               # 轻量化：仅缓存 Rust 推送的状态副本
├── src-tauri/                  # Rust 业务核心（编译进 APK 的原生代码）
│   ├── src/
│   │   ├── main.rs            # Tauri 入口 + command 注册
│   │   ├── models.rs          # serde 数据结构（Ledger/Debt/Card/Settings）
│   │   ├── ledger.rs          # 记账 CRUD、余额增减回滚
│   │   ├── debts.rs           # 债务计算、月度计划、提前还款（迁移自 data.js）
│   │   ├── linkage.rs         # 联动引擎与月末对账
│   │   ├── scheduler.rs       # 发薪日/还款日调度判定
│   │   └── storage.rs         # JSON 原子读写（写临时文件后 rename）
│   ├── plugins/alarm/         # 自写 Kotlin AlarmPlugin（~150 行）
│   ├── Cargo.toml
│   └── tauri.conf.json
├── gen/android/                # cargo tauri android init 生成
└── seed/seed-*.json          # 种子数据（由个人账本转换，含隐私仅存本地，已 gitignore）
```

---

## 11. S 阶段：双端同步（已完成：S1 服务端 + S2 安卓接入）

目标：同一套代码适配 **iOS + 安卓**，账本数据存入香港服务器 MySQL，多账户登录隔离，两端离线可用、联网自动同步。

**已确认决策**：服务端 Node.js + Fastify；数据库 **MySQL**（宝塔面板环境，库名/用户 `zhaiwu`）；同步策略条目级合并；**多账户登录制**（无内置账号，App 内登录/注册）。

### 11.1 整体架构

```
┌─ 安卓 App（Tauri 2 + Kotlin 闹钟，现有）──┐
│                                         ├──→ 香港服务器 Fastify REST API ──→ MySQL
└─ iOS App（同一套 Vue + Rust，CI 云构建）──┘       （http://<服务器IP>:3000，无域名 HTTP 明文）
                     离线优先：断网照常记账，联网后 push/pull 自动同步
                     PM2 守护 + pm2 startup 开机自启；服务器地址内置 App 不展示
```

### 11.2 同步协议（条目级合并，已实现）

- 所有业务实体（debts/cards/receivables/ledger_entries/settings）每行带 `updatedAt`（毫秒时间戳）与 `deleted`（软删除墓碑）
- **push**：`POST /api/sync` 携带本地变更行（id + updatedAt + data）；服务端按 (user, table, id) upsert，**仅当来行 updatedAt 更新时覆盖**（last-write-wins per row）
- **pull**：同一响应返回 `updated_at > since` 的变更行（含墓碑）+ 服务器时间；客户端按 id 合并进本地状态
- **多账户**：注册/登录（密码 bcrypt）→ JWT token；数据按 user_id 隔离；App 退出登录清空本机数据（云端保留）
- 客户端可靠性设计（踩坑后加固）：
  - 变更队列持久化到 `settings.server.queue`（App 被杀不丢推送）
  - 首次同步**先拉取后推送**（本地默认数据不会覆盖服务器）
  - 墓碑 LWW：本地行比墓碑新时不删除，推送复活
  - 双设备自动记账去重：同月同 `autoSource` 只保留最早一条
  - `settings` 行整行覆盖 + 更新时间戳持久化
  - pull 合并仅行覆盖，不触发记账联动扣款

### 11.3 服务端（S1 ✅）

```
server/
├── src/index.js          # Fastify 入口（路由/鉴权/健康检查，启动时校验 MySQL 连通）
├── src/db.js             # mysql2 连接池 + 自动建表（users/rows）+ 事务辅助
├── src/auth.js           # 注册/登录/JWT（bcrypt，账号入 MySQL）
├── src/sync.js           # /api/sync 条目级合并（事务内 upsert + 增量 pull）
├── scripts/seed-server.mjs   # 种子数据导入指定账号（登录→不存在自动注册→全量推送）
├── deploy/pack.ps1       # 打包 zip（排除 node_modules/data）
├── deploy/DEPLOY.md      # 部署手册（Rocky9 + 宝塔：建库 → 上传 zip → PM2 → 环境变量）
└── package.json          # fastify + @fastify/jwt + bcryptjs + mysql2
```

部署要点（详见 `server/deploy/DEPLOY.md`）：宝塔建库 `zhaiwu`(utf8mb4) → 上传 zip 解压 → `npm install --omit=dev` → PM2 启动时内联环境变量（`JWT_SECRET` 随机、`DB_HOST/DB_PORT/DB_NAME/DB_USER/DB_PASS`）→ `pm2 save` + `pm2 startup` 开机自启 → 宝塔/安全组放行 3000。

### 11.4 客户端接入（S2 ✅）

- `@tauri-apps/plugin-http`（Rust reqwest）：支持 `http://` 明文地址，绕过 Android WebView cleartext 限制；capabilities 显式放行服务器地址
- `api.js`：`serverPost()` 封装（浏览器开发降级 window.fetch）
- `store.js`：行级变更队列（快照 diff 自动捕获增/改/删）+ `syncNow()`（push+pull）+ LWW 合并 + 墓碑删除
- 「我的 → 数据备份与同步」卡片：登录/注册新账号、同步状态与上次同步时间、自动同步开关、立即同步、退出登录（清空本机）、JSON 导出/导入、CSV 导入；服务器地址固定内置不显示
- 服务器数据初始化：`node server/scripts/seed-server.mjs`（登录指定账号→不存在自动注册→全量推送）

### 11.5 iOS 端（S3，待做）

- **构建**：Windows 无法出 ipa（Tauri iOS 需 macOS/Xcode），改用 GitHub Actions `macos-latest` 云构建，仓库打 tag 自动产出 ipa（需 Apple 开发者账号 ¥688/年 做 TestFlight 分发；免费证书侧载 7 天过期）
- **定时记账**：Kotlin 闹钟替换为 UNUserNotificationCenter 本地通知（Tauri iOS 插件），确认/自动落账逻辑复用 Rust 调度器
- **同步**：同一套 Vue/Rust 同步层直接可用

### 11.6 里程碑（S1、S2 已完成并验证）

| 阶段 | 内容 | 状态 |
|------|------|------|
| **S1 服务端** | Fastify + MySQL 多账户 + /api/sync + 部署手册 | ✅ 已上线（PM2 守护） |
| **S2 安卓接入** | 同步层 + 变更队列持久化 + LWW/墓碑/去重 + 登录 UI | ✅ 已交付签名 APK |
| **S3 iOS 端** | GitHub Actions macos 云构建 ipa + iOS 本地通知插件 | ⏳ 待做（后期另一台 Mac 处理） |

