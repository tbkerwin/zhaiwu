// ============================================
// 应用状态：Rust 持久化 + 前端 reactive 副本
// 单一事实源在 Rust（state.json），前端改动防抖后整体落盘
// ============================================

import { reactive, computed, watch } from 'vue'
import {
  getEmptyData,
  normalizeData,
  generateId,
  totalDebt,
  totalOriginal,
  totalPaid,
  totalRemainingPeriods,
  monthlyDisposable,
  totalFixedFees,
  currentMonthPayment,
  getCurrentStage,
  buildMonthlyPlan,
  buildMonthTimelines
} from './lib/data'
import { loadState, saveState, writeAlarmConfig, readPendingActions, exportBackup, listBackups, restoreBackup, serverPost, DEFAULT_SYNC_URL, isTauri } from './lib/api'
import { applyEntryEffects, genEntryId } from './lib/ledger'
import { computePressure } from './lib/pressure'

// 同步初始化默认值（空账本；有本地存档或服务器数据后水合覆盖）
export const state = reactive(getEmptyData())

let hydrated = false

// ============================================
// iOS 小组件：当月收支 + 压力值，经原生桥写入 App Group
// ============================================

export function updateWidgetSummary() {
  if (typeof window === 'undefined' || typeof window.updateWidget !== 'function') return
  try {
    const now = new Date()
    const prefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
    let income = 0
    let expense = 0
    for (const e of (state.ledger && state.ledger.entries) || []) {
      if (!(e.date || '').startsWith(prefix)) continue
      if (e.type === 'income') income += Number(e.amount) || 0
      else if (e.type === 'expense') expense += Number(e.amount) || 0
    }
    const p = computePressure(state, now)
    window.updateWidget(JSON.stringify({
      month: prefix,
      income,
      expense,
      balance: income - expense,
      pressure: p.score,
      tier: p.tier,
      debt: p.debt,
      updatedAt: Date.now()
    }))
  } catch (e) {
    console.error('更新小组件数据失败：', e)
  }
}

// 补全 v8 新增字段（旧数据/种子数据缺失时）
function ensureV8Fields() {
  if (!state.ledger || !Array.isArray(state.ledger.entries)) {
    state.ledger = { entries: [] }
  }
  if (!Array.isArray(state.cards)) state.cards = []
  if (!Array.isArray(state.receivables)) state.receivables = []
  const s = state.settings
  if (!Array.isArray(s.salaryRules)) s.salaryRules = []
  if (!Array.isArray(s.autoDeductions)) s.autoDeductions = []
  if (!s.linkage) s.linkage = { debtAutoRecord: 'confirm', reminderDaysBefore: 1 }
  if (!s.theme) s.theme = 'auto'
  if (typeof s.privacyMask !== 'boolean') s.privacyMask = false
  if (!s.backup) s.backup = { autoEnabled: false, lastBackup: null }
  if (!s.server) s.server = { url: DEFAULT_SYNC_URL, username: '', token: '', boundUrl: '', lastSync: null, since: 0, settingsUpdatedAt: 0, autoSync: true }
  if (!s.server.url) s.server.url = DEFAULT_SYNC_URL
  if (typeof s.server.settingsUpdatedAt !== 'number') s.server.settingsUpdatedAt = 0
  if (!Array.isArray(s.server.queue)) s.server.queue = []
  migrateFixedFeesToDeductions()
  migrateLoanPrincipals()
}

// M6：旧的 fixedFees（固定扣费）统一并入 autoDeductions（自动扣款）
// 同名同额的自动扣款已存在时跳过，避免与种子数据重复；迁移后 fixedFees 清空
function migrateFixedFeesToDeductions() {
  const fees = state.settings.fixedFees || []
  if (fees.length === 0) return
  const ded = state.settings.autoDeductions || []
  for (const f of fees) {
    const dup = ded.find(r => r.name === f.name && Number(r.amount) === Number(f.amount))
    if (dup) continue
    ded.push({
      id: f.id || generateId('ad'),
      name: f.name || '固定扣费',
      enabled: true,
      day: 5,
      amount: Number(f.amount) || 0,
      cardId: null,
      category: '订阅会员',
      needConfirm: false,
      note: '由固定扣费迁移'
    })
  }
  state.settings.autoDeductions = ded
  state.settings.fixedFees = []
}

// 旧版本数据没有「原始总本金」字段：按债务名称自动补齐（覆盖安装场景）
// 与种子数据同源（剩余债务.ini / 债务组成分析 CSV）；用户手动填过的值不覆盖
const LOAN_PRINCIPAL_DEFAULTS = {
  '车贷': 116000,
  '信用卡分期1': 2338.66,
  '信用卡分期2': 2000,
  '信用卡分期3': 5024.86,
  '信用卡分期4': 5380,
  '信用卡分期5': 1500,
  '借呗1': 12000,
  '借呗2': 1410,
  '借呗3': 2500,
  '借呗4': 500,
  '借呗5': 3887,
  '借呗6': 2000
}

function migrateLoanPrincipals() {
  for (const d of state.debts || []) {
    if (!(d.loanPrincipal > 0) && LOAN_PRINCIPAL_DEFAULTS[d.name] != null) {
      d.loanPrincipal = LOAN_PRINCIPAL_DEFAULTS[d.name]
    }
  }
}

/**
 * 从持久层水合状态。main.js 在 mount 前调用。
 */
export async function initStore() {
  try {
    const data = await loadState()
    if (data) {
      Object.assign(state, normalizeData(data))
    }
    ensureV8Fields()
  } catch (e) {
    console.error('加载数据失败，使用默认数据：', e)
    ensureV8Fields()
  }
  hydrated = true
  updateWidgetSummary()
  // S2：恢复持久化的待同步队列（App 被杀前未推送完的变更不丢），再建行快照
  syncQueue = (state.settings.server.queue || []).slice()
  rowSnapshot = snapshotTables()
  const srv = state.settings.server
  if (srv.token && srv.autoSync !== false) {
    setTimeout(() => syncNow().catch(e => console.error('自动同步失败：', errMsg(e))), 1500)
  }
  // M5：消费通知确认结果 + 下发当日规则（仅 Tauri 环境）
  if (isTauri) {
    await applyPendingActions().catch(e => console.error('待落账处理失败：', e))
    await publishTodayAlarmConfig().catch(e => console.error('闹钟配置写入失败：', e))
  }
}

// 深度 watch：任何改动防抖 500ms 后整体写回 Rust
let saveTimer = null
watch(state, () => {
  if (!hydrated) return
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    // S2：比对行快照，把变更行加入待同步队列（先入队，随本次状态一起落盘）
    queueDirtyRows()
    saveState(JSON.parse(JSON.stringify(state))).catch(err => {
      console.error('保存数据失败：', err)
    })
    // 设置变化后同步当日闹钟配置
    publishTodayAlarmConfig().catch(() => {})
    scheduleAutoSync()
    updateWidgetSummary()
  }, 500)
}, { deep: true })

// ============================================
// 派生数据
// ============================================

export const totals = computed(() => ({
  debt: totalDebt(state),
  original: totalOriginal(state),
  paid: totalPaid(state),
  remainingPeriods: totalRemainingPeriods(state),
  paidPercent: totalOriginal(state) > 0
    ? Math.round((totalPaid(state) / totalOriginal(state)) * 100)
    : 0,
  disposable: monthlyDisposable(state.settings),
  fixedFees: totalFixedFees(state.settings),
  monthPayment: currentMonthPayment(state),
  stage: getCurrentStage()
}))

// 债务按剩余本金升序（小额优先）
export const sortedDebts = computed(() =>
  [...state.debts].sort((a, b) => (a.principal || 0) - (b.principal || 0))
)

export const monthlyPlan = computed(() => buildMonthlyPlan(state))

// 日级时间线：每月按日列出收入与还款，含每日余额与资金流向
export const monthTimelines = computed(() => buildMonthTimelines(state))

// 资产派生：卡片余额合计（含负余额信用卡）、应收借出款、净资产
export const assetTotals = computed(() => {
  const cards = state.cards.filter(c => !c.hidden)
  const cardSum = cards.reduce((s, c) => s + (Number(c.balance) || 0), 0)
  // 信用卡负余额属于待出账欠款，不计入债务合计（避免与债务列表重复）
  const cardDebt = cards.reduce((s, c) => {
    const b = Number(c.balance) || 0
    return s + (b < 0 ? -b : 0)
  }, 0)
  // 借出款：未还金额属于债权资产
  const receivableSum = (state.receivables || [])
    .filter(r => !r.hidden)
    .reduce((s, r) => s + (Number(r.outstanding) || 0), 0)
  const debt = totalDebt(state)
  return {
    cardSum: cardSum + cardDebt, // 总资产按「无欠款口径」计
    receivableSum,
    cardDebt,
    netAsset: cardSum + cardDebt + receivableSum - debt
  }
})

// ============================================
// 记账账本操作（带卡余额/债务/应收联动）
// ============================================

function pushEntry(entry) {
  state.ledger.entries.push(entry)
  applyEntryEffects(entry, state, 1)
}

/** 新增账目：form 由 TabLedger 表单构造，含联动字段 */
export function addEntry(form) {
  const entry = {
    id: genEntryId(),
    date: form.date,
    time: form.time,
    type: form.type,
    amount: parseFloat(form.amount) || 0,
    category: form.category,
    note: form.note || '',
    cardId: form.cardId || null,
    toCardId: form.toCardId || null,
    debtId: form.debtId || null,
    receivableId: form.receivableId || null,
    receivableType: form.receivableType || null,
    autoSource: form.autoSource || null,
    createdAt: new Date().toISOString()
  }
  pushEntry(entry)
  return entry
}

/** 编辑账目：回滚旧影响，应用新影响 */
export function updateEntry(id, patch) {
  const idx = state.ledger.entries.findIndex(e => e.id === id)
  if (idx < 0) return
  const old = state.ledger.entries[idx]
  applyEntryEffects(old, state, -1)
  const next = { ...old, ...patch }
  next.amount = parseFloat(next.amount) || 0
  applyEntryEffects(next, state, 1)
  state.ledger.entries[idx] = next
}

/** 删除账目：回滚影响 */
export function deleteEntry(id) {
  const idx = state.ledger.entries.findIndex(e => e.id === id)
  if (idx < 0) return
  const old = state.ledger.entries[idx]
  applyEntryEffects(old, state, -1)
  state.ledger.entries.splice(idx, 1)
}

// ============================================
// 资产卡片操作（M3）
// ============================================

export function addCard(form) {
  const card = {
    id: generateId('c'),
    name: form.name || '未命名卡',
    bank: form.bank || '',
    type: form.type === 'credit' ? 'credit' : 'debit',
    balance: parseFloat(form.balance) || 0,
    creditLimit: form.creditLimit ? parseFloat(form.creditLimit) : null,
    color: form.color || '#3B82F6',
    hidden: false,
    note: form.note || ''
  }
  state.cards.push(card)
  return card
}

export function updateCard(id, patch) {
  const idx = state.cards.findIndex(c => c.id === id)
  if (idx < 0) return
  state.cards[idx] = { ...state.cards[idx], ...patch }
}

export function deleteCard(id) {
  state.cards = state.cards.filter(c => c.id !== id)
}

/** 余额校正：差额自动生成一笔「调整」记录留痕 */
export function adjustCardBalance(cardId, actualBalance, note) {
  const card = state.cards.find(c => c.id === cardId)
  if (!card) return
  const diff = (parseFloat(actualBalance) || 0) - (Number(card.balance) || 0)
  if (Math.abs(diff) < 0.005) return
  const d = new Date()
  const entry = {
    id: genEntryId(),
    date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
    time: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
    type: 'adjust',
    amount: diff,
    category: '余额校正',
    note: note || `校正 ${card.name}：${card.balance} → ${actualBalance}`,
    cardId,
    toCardId: null,
    debtId: null,
    receivableId: null,
    receivableType: null,
    autoSource: null,
    createdAt: new Date().toISOString()
  }
  state.ledger.entries.push(entry)
  card.balance = parseFloat(actualBalance) || 0
}

// ============================================
// 借出款操作（M3）
// ============================================

export function addReceivable(form) {
  const rec = {
    id: generateId('r'),
    name: form.name || '未命名',
    principal: parseFloat(form.principal) || 0,
    outstanding: parseFloat(form.outstanding) || parseFloat(form.principal) || 0,
    note: form.note || '',
    records: [],
    hidden: false
  }
  state.receivables.push(rec)
  return rec
}

export function updateReceivable(id, patch) {
  const idx = (state.receivables || []).findIndex(r => r.id === id)
  if (idx < 0) return
  state.receivables[idx] = { ...state.receivables[idx], ...patch }
}

export function deleteReceivable(id) {
  state.receivables = (state.receivables || []).filter(r => r.id !== id)
}

// ============================================
// M5 定时记账：待落账消费 + 当日规则下发
// ============================================

function hasAutoRecord(ym, autoSource) {
  return (state.ledger.entries || []).some(
    e => e.autoSource === autoSource && (e.date || '').startsWith(ym)
  )
}

/** App 打开时消费 Kotlin 通知按钮写入的待落账清单 */
async function applyPendingActions() {
  const pending = await readPendingActions().catch(() => [])
  for (const line of pending) {
    const [kind, ruleId, date, amount, name, apply] = line.split('|')
    if (apply !== '1') continue // 「忽略本月」
    const ym = (date || '').slice(0, 7)
    const autoSource = `${kind}:${ruleId}`
    if (hasAutoRecord(ym, autoSource)) continue // 幂等
    const rule = kind === 'salary'
      ? (state.settings.salaryRules || []).find(r => r.id === ruleId)
      : (state.settings.autoDeductions || []).find(r => r.id === ruleId)
    addEntry({
      type: kind === 'salary' ? 'income' : 'expense',
      amount: parseFloat(amount) || 0,
      category: (rule && rule.category) || (kind === 'salary' ? '工资' : '订阅会员'),
      cardId: (rule && rule.cardId) || (state.cards[0] && state.cards[0].id),
      debtId: null,
      date: date,
      time: '00:05',
      note: `自动记账 ${name}`,
      autoSource
    })
  }
  if (pending.some(l => l.split('|')[5] === '1')) {
    const { showToast } = await import('./lib/toast')
    // 延迟到 UI 挂载后提示
    setTimeout(() => showToast('已按通知确认自动记账'), 1500)
  }
}

/** 把「今日应触发」的规则写入文件，供每日 00:05 闹钟读取 */
async function publishTodayAlarmConfig() {
  const now = new Date()
  const day = now.getDate()
  const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  const date = `${ym}-${String(day).padStart(2, '0')}`
  const lines = []
  for (const r of state.settings.salaryRules || []) {
    if (!r.enabled || r.payDay !== day) continue
    if (hasAutoRecord(ym, `salary:${r.id}`)) continue
    lines.push(['salary', r.id, date, r.amount, r.name, r.needConfirm ? '1' : '0'].join('|'))
  }
  for (const r of state.settings.autoDeductions || []) {
    if (!r.enabled || r.day !== day) continue
    if (hasAutoRecord(ym, `deduction:${r.id}`)) continue
    lines.push(['deduction', r.id, date, r.amount, r.name, r.needConfirm ? '1' : '0'].join('|'))
  }
  await writeAlarmConfig(lines).catch(() => {})
}

// ============================================
// 债务操作
// ============================================

export function saveDebt(debt) {
  const idx = state.debts.findIndex(d => d.id === debt.id)
  if (idx >= 0) {
    state.debts[idx] = { ...state.debts[idx], ...debt }
    // 原始本金未填或清空时回落为当前剩余本金
    const cur = state.debts[idx]
    if (!(cur.loanPrincipal > 0)) cur.loanPrincipal = null
  } else {
    state.debts.push({
      id: generateId('d'),
      paidHistory: [],
      originalPrincipal: debt.principal || 0,
      loanPrincipal: debt.loanPrincipal > 0 ? debt.loanPrincipal : null,
      ...debt
    })
  }
}

export function deleteDebt(id) {
  state.debts = state.debts.filter(d => d.id !== id)
}

// 提前还款：减少剩余本金，本金归零时结束该笔债务
export function prepayDebt(id, amount) {
  const debt = state.debts.find(d => d.id === id)
  if (!debt || !amount || amount <= 0) return
  debt.paidHistory = debt.paidHistory || []
  debt.paidHistory.push({ date: new Date().toISOString(), amount })
  debt.principal = Math.max(0, debt.principal - amount)
  if (debt.principal === 0) debt.remainingPeriods = 0
}

/** 提前还款 + 可选同时记入账本（M4 联动） */
export function prepayDebtWithLedger(id, amount, withLedger = true, cardId = null) {
  const debt = state.debts.find(d => d.id === id)
  if (!debt || !amount || amount <= 0) return
  if (withLedger) {
    const d = new Date()
    const debtEntry = {
      type: 'expense',
      amount,
      category: '债务还款',
      cardId: cardId || (state.cards[0] && state.cards[0].id),
      debtId: id,
      date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
      time: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
      note: `提前还款 ${debt.name}`
    }
    const err = validateEntrySimple(debtEntry)
    if (err) throw new Error(err)
    addEntry(debtEntry)
  } else {
    prepayDebt(id, amount)
  }
}

function validateEntrySimple(e) {
  if (!e.cardId || !state.cards.some(c => c.id === e.cardId)) return '请选择有效的扣款卡'
  if (!(e.amount > 0)) return '金额无效'
  return null
}

/** 今日到期债务（M4 到期提醒，App 打开时检查） */
export function todaysDueDebts() {
  const today = new Date()
  const day = today.getDate()
  const ym = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`
  return (state.debts || []).filter(d => {
    if ((Number(d.principal) || 0) <= 0) return false
    if (d.dueDay !== day && !isScheduleDue(d, ym, day)) return false
    // 本月已有关联还款记录则不提醒
    const recorded = (state.ledger.entries || []).some(
      e => e.debtId === d.id && (e.date || '').startsWith(ym)
    )
    return !recorded
  })
}

function isScheduleDue(d, ym, day) {
  if (!Array.isArray(d.schedule)) return false
  const item = d.schedule.find(s => s.month === ym)
  return !!item && Number(d.dueDay) === day
}

// ============================================
// 自动扣款（M6：固定扣费统一并入此处，包月会员等）
// ============================================

export function saveAutoDeduction(rule) {
  const list = state.settings.autoDeductions
  const idx = list.findIndex(r => r.id === rule.id)
  if (idx >= 0) {
    list[idx] = { ...list[idx], ...rule }
  } else {
    list.push({
      id: generateId('ad'),
      name: '自动扣款',
      enabled: true,
      day: 5,
      amount: 0,
      cardId: null,
      category: '订阅会员',
      needConfirm: false,
      ...rule
    })
  }
}

export function deleteAutoDeduction(id) {
  state.settings.autoDeductions = state.settings.autoDeductions.filter(r => r.id !== id)
}

// ============================================
// 设置与数据管理
// ============================================

export function updateSettings(patch) {
  Object.assign(state.settings, patch)
}

export function exportJSON() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `负债数据_${new Date().toISOString().slice(0, 10)}.json`
  a.click()
  URL.revokeObjectURL(url)
}

export async function importJSON(file) {
  const text = await file.text()
  const data = normalizeData(JSON.parse(text))
  if (!Array.isArray(data.debts) || !data.settings) {
    throw new Error('数据格式不正确')
  }
  Object.assign(state, data)
  ensureV8Fields()
}

export function resetAll() {
  Object.assign(state, getEmptyData())
  ensureV8Fields()
}

// ============================================
// M6：CSV 导入债务总账本 + 备份强化
// ============================================

/** 解析 CSV 文本为字符串矩阵（支持引号包裹字段，含逗号/换行） */
function parseCsvRows(text) {
  const rows = []
  let row = []
  let cell = ''
  let inQuotes = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++ } else inQuotes = false
      } else cell += ch
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      row.push(cell); cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cell); cell = ''
      if (row.some(c => c.trim() !== '')) rows.push(row)
      row = []
    } else {
      cell += ch
    }
  }
  row.push(cell)
  if (row.some(c => c.trim() !== '')) rows.push(row)
  return rows
}

/** 解码 CSV 原始字节：优先 UTF-8，失败回退 GBK（Excel 导出的中文 CSV 常见） */
export async function decodeCsvFile(file) {
  const buf = await file.arrayBuffer()
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf)
  } catch (e) {
    try {
      return new TextDecoder('gbk').decode(buf)
    } catch (e2) {
      return new TextDecoder('utf-8').decode(buf)
    }
  }
}

/**
 * 从 CSV 导入债务总账本（覆盖式替换 debts，其余数据不动）
 * 表头：序号,债务名称,类型,剩余本金(元),剩余期数,每期还款(元),扣款日,还款区间,备注
 * 「按月不等」的借呗行自动沿用现有同名债务的逐期表 schedule 与利率
 * 「待出账」类行（如信用卡余额）跳过，应在资产管理中以负余额信用卡维护
 */
export function importCsvDebts(text) {
  const rows = parseCsvRows(text)
  // 定位表头行
  const headerIdx = rows.findIndex(r => r.some(c => c.trim() === '债务名称'))
  if (headerIdx < 0) throw new Error('未找到表头行（需包含「债务名称」列）')
  const head = rows[headerIdx].map(c => c.trim())
  const col = name => head.findIndex(h => h.startsWith(name))
  const iName = col('债务名称')
  const iType = col('类型')
  const iPrincipal = head.findIndex(h => h.includes('剩余本金'))
  const iPeriods = head.findIndex(h => h.includes('剩余期数'))
  const iPay = head.findIndex(h => h.includes('每期还款'))
  const iDue = col('扣款日')
  const iNote = col('备注')
  if (iName < 0 || iPrincipal < 0) throw new Error('CSV 列不完整（需含债务名称/剩余本金）')

  const num = s => {
    const v = parseFloat(String(s || '').replace(/[^0-9.\-]/g, ''))
    return isNaN(v) ? null : v
  }

  const imported = []
  let skipped = 0
  let scheduleKept = 0
  for (const r of rows.slice(headerIdx + 1)) {
    const name = (r[iName] || '').trim()
    if (!name) continue
    const principal = num(r[iPrincipal])
    const periods = num(r[iPeriods])
    const perPeriod = num(r[iPay])
    // 待出账/无期数行（如「信用卡余额」）跳过
    if (principal === null || (periods === null && perPeriod === null)) {
      skipped++
      continue
    }
    const dueMatch = String(r[iDue] || '').match(/(\d+)\s*日/)
    const dueDay = dueMatch ? parseInt(dueMatch[1], 10) : 5
    const note = (r[iNote] || '').trim()
    // 从备注提取原始总本金（如「本金2338.66分24期」）
    const loanMatch = note.match(/本金([\d,]+(?:\.\d+)?)/)
    const loanPrincipal = loanMatch ? parseFloat(loanMatch[1].replace(/,/g, '')) : null
    const base = {
      id: generateId('d'),
      name,
      type: (r[iType] || '其他').trim(),
      principal,
      monthlyPayment: perPeriod === null ? 0 : perPeriod,
      remainingPeriods: periods === null ? 0 : Math.round(periods),
      dueDay,
      note,
      originalPrincipal: principal,
      loanPrincipal: loanPrincipal > 0 ? loanPrincipal : null,
      paidHistory: [],
      startOffset: 0,
      autoRecord: true,
      schedule: null
    }
    // 「按月不等」：沿用现有同名债务的逐期表与利率信息
    const existing = state.debts.find(d => d.name === name)
    if (perPeriod === null && existing && Array.isArray(existing.schedule) && existing.schedule.length) {
      imported.push({
        ...existing,
        ...base,
        loanPrincipal: base.loanPrincipal || existing.loanPrincipal || null,
        schedule: existing.schedule,
        annualRate: existing.annualRate ?? existing.rate ?? null
      })
      scheduleKept++
    } else {
      imported.push(base)
    }
  }
  if (imported.length === 0) throw new Error('未解析到有效债务行')
  state.debts = imported
  return { imported: imported.length, skipped, scheduleKept }
}

// ===== 备份强化 =====

/** 立即备份当前状态（Tauri 写入 App 私有目录，保留最近 10 份） */
export async function backupNow() {
  const name = await exportBackup(JSON.parse(JSON.stringify(state)))
  state.settings.backup = { ...(state.settings.backup || {}), lastBackup: new Date().toISOString() }
  return name
}

export function getBackups() {
  return listBackups()
}

/** 从备份恢复：水合备份 JSON 到当前状态 */
export async function restoreFromBackup(name) {
  const data = await restoreBackup(name)
  const norm = normalizeData(data)
  if (!Array.isArray(norm.debts) || !norm.settings) {
    throw new Error('备份数据格式不正确')
  }
  Object.assign(state, norm)
  ensureV8Fields()
}

// 清理 Service Worker 与缓存后重新加载（仅旧 PWA 模式需要，Tauri 下为空操作）
export async function forceUpdate() {
  if (isTauri) return
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations()
      await Promise.all(regs.map(r => r.unregister()))
    }
    if (window.caches) {
      const keys = await caches.keys()
      await Promise.all(keys.map(k => caches.delete(k)))
    }
  } catch (e) { /* 忽略 */ }
  const url = new URL(location.href)
  url.searchParams.set('t', Date.now())
  location.replace(url.toString())
}

// ============================================
// S2 服务器同步：行级变更队列 + last-write-wins 合并
// 可同步表：debts / cards / receivables / ledger_entries / settings（单行 main）
// 合并规则：updatedAt 大者胜；删除走墓碑（deleted=true）
// 注意：pull 合并仅做行覆盖，不做 applyEntryEffects（余额由各端本地记录推导）
// ============================================

const SYNC_TABLES = ['debts', 'cards', 'receivables', 'ledger_entries', 'settings']

// 同步状态（供 UI 读取）
export const syncStatus = reactive({ busy: false, error: null })

let rowSnapshot = null      // 各表行快照：Map(id -> JSON 字符串)
let syncQueue = []          // 待推送变更 [{table,id,data,updatedAt,deleted}]
let autoSyncTimer = null
// settings 行的本地 updatedAt（持久化在 settings.server.settingsUpdatedAt，跨重启保持 LWW 正确）

function tableRows(table) {
  if (table === 'settings') return null
  if (table === 'ledger_entries') return state.ledger.entries
  return state[table]
}

/** 待同步队列持久化（内容变化才写入，避免触发 watcher 死循环） */
function persistQueue() {
  const srv = state.settings.server
  const key = JSON.stringify(syncQueue)
  if (JSON.stringify(srv.queue || []) !== key) {
    srv.queue = JSON.parse(key)
  }
}

/** settings 推送数据：剔除 server 连接信息（since/lastSync 不跨设备共享，token 各端自行登录） */
function settingsData() {
  const { server, ...rest } = JSON.parse(JSON.stringify(state.settings))
  return rest
}

function snapshotTables() {
  const snap = {}
  for (const table of SYNC_TABLES) {
    const m = new Map()
    if (table === 'settings') {
      m.set('main', JSON.stringify(settingsData()))
    } else {
      for (const row of tableRows(table) || []) {
        if (row && row.id != null) m.set(String(row.id), JSON.stringify(row))
      }
    }
    snap[table] = m
  }
  return snap
}

/** 比对快照，把新增/修改/删除行加入待推送队列（含水合后整体替换场景） */
function queueDirtyRows() {
  if (!rowSnapshot) return
  const now = Date.now()
  for (const table of SYNC_TABLES) {
    const prev = rowSnapshot[table]
    if (table === 'settings') {
      const key = JSON.stringify(settingsData())
      if (prev.get('main') !== key) {
        state.settings.server.settingsUpdatedAt = now
        syncQueue.push({ table, id: 'main', data: JSON.parse(key), updatedAt: now, deleted: false })
        prev.set('main', key)
      }
      continue
    }
    const arr = tableRows(table) || []
    const seen = new Set()
    for (const row of arr) {
      if (!row || row.id == null) continue
      const id = String(row.id)
      seen.add(id)
      if (prev.get(id) !== JSON.stringify(row)) {
        row.updatedAt = now
        syncQueue.push({ table, id, data: JSON.parse(JSON.stringify(row)), updatedAt: now, deleted: false })
        prev.set(id, JSON.stringify(row))
      }
    }
    for (const id of [...prev.keys()]) {
      if (!seen.has(id)) {
        syncQueue.push({ table, id, data: null, updatedAt: now, deleted: true })
        prev.delete(id)
      }
    }
  }
  persistQueue()
}

/** 服务端 pull 行合并进本地 state（仅行覆盖，不触发联动扣款） */
function mergePulledRows(rows) {
  for (const r of rows) {
    if (!r || !SYNC_TABLES.includes(r.table) || r.id == null) continue
    if (r.table === 'settings') {
      if (r.deleted) continue
      if ((r.updatedAt || 0) > (state.settings.server.settingsUpdatedAt || 0)) {
        const keepServer = state.settings.server
        const data = typeof r.data === 'object' && r.data ? r.data : {}
        Object.keys(data).forEach(k => { if (k !== 'server') state.settings[k] = data[k] })
        state.settings.server = keepServer
        state.settings.server.settingsUpdatedAt = r.updatedAt || 0
      }
      continue
    }
    const arr = tableRows(r.table)
    if (!arr) continue
    const idx = arr.findIndex(x => x && String(x.id) === String(r.id))
    if (r.deleted) {
      // LWW：本地行比墓碑新（离线期间又修改过）时不删除，稍后推送复活该行
      if (idx >= 0 && (arr[idx].updatedAt || 0) <= (r.updatedAt || 0)) arr.splice(idx, 1)
    } else if (!r.data || typeof r.data !== 'object') {
      continue
    } else if (idx < 0) {
      arr.push({ ...r.data })
    } else if ((arr[idx].updatedAt || 0) < (r.updatedAt || 0)) {
      arr[idx] = { ...r.data }
    }
  }
}

/**
 * 自动记账去重：双设备同月各自触发同一规则（工资/自动扣款）会生成
 * autoSource 相同但 id 不同的两条账目，pull 合并后按 autoSource+月份
 * 保留最早一条，多余的推墓碑。在每次 pull 合并后、快照刷新前调用。
 */
function dedupeAutoEntries() {
  const arr = state.ledger.entries
  const seen = new Set()
  const removed = []
  const sorted = [...arr].sort((a, b) =>
    String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
  )
  for (const e of sorted) {
    if (!e || !e.autoSource) continue
    const key = `${e.autoSource}:${String(e.date || '').slice(0, 7)}`
    if (seen.has(key)) removed.push(e)
    else seen.add(key)
  }
  if (removed.length === 0) return
  const now = Date.now()
  for (const e of removed) {
    const idx = arr.findIndex(x => x && x.id === e.id)
    if (idx >= 0) arr.splice(idx, 1)
    syncQueue.push({ table: 'ledger_entries', id: String(e.id), data: null, updatedAt: now, deleted: true })
  }
  persistQueue()
  console.warn(`自动记账去重：移除 ${removed.length} 条重复账目`)
}

/** 立即同步：推送本地变更 + 拉取远端变更（手动按钮与自动同步共用） */
export async function syncNow() {
  const srv = state.settings.server
  if (!srv || !srv.token) throw new Error('请先登录同步账号')
  if (!srv.url) throw new Error('请先填写服务器地址')
  if (syncStatus.busy) return
  syncStatus.busy = true
  syncStatus.error = null
  const url = srv.url.replace(/\/+$/, '') + '/api/sync'
  try {
    if (!srv.lastSync) {
      // 首次同步：先只拉取，让服务器数据水合本地（全新安装的本地默认数据
      // 时间戳较新，直接推送会把服务器数据覆盖成默认值）；再推送
      // ① 队列中的真实本地增量 ② 本地比服务器新的行（离线修改后未推送过的）
      const pullRes = await serverPost(url, { changes: [], since: Number(srv.since) || 0 }, srv.token)
      mergePulledRows(pullRes.rows || [])
      dedupeAutoEntries()
      srv.since = pullRes.serverTime
      srv.lastSync = new Date().toISOString()
      rowSnapshot = snapshotTables()
      queueDirtyRows()
      // 本地行比服务器对应行新（或服务器没有）时补推，防止离线修改丢失
      const serverRows = new Map((pullRes.rows || []).map(r => [`${r.table}:${r.id}`, r]))
      const now = Date.now()
      const extra = []
      for (const table of SYNC_TABLES) {
        if (table === 'settings') continue // settings 走 queueDirtyRows 已覆盖
        for (const row of tableRows(table) || []) {
          if (!row || row.id == null) continue
          const sr = serverRows.get(`${table}:${row.id}`)
          if (sr && (row.updatedAt || 0) <= (sr.updatedAt || 0)) continue
          if (!row.updatedAt) row.updatedAt = now
          extra.push({ table, id: String(row.id), data: JSON.parse(JSON.stringify(row)), updatedAt: row.updatedAt, deleted: false })
          rowSnapshot[table].set(String(row.id), JSON.stringify(row))
        }
      }
      const local = syncQueue.concat(extra)
      syncQueue = []
      if (local.length) {
        let pushRes
        try {
          pushRes = await serverPost(url, { changes: local, since: srv.since }, srv.token)
        } catch (e) {
          syncQueue = local.concat(syncQueue)
          throw e
        }
        mergePulledRows(pushRes.rows || [])
        dedupeAutoEntries()
        srv.since = pushRes.serverTime
        rowSnapshot = snapshotTables()
      }
      persistQueue()
      updateWidgetSummary()
      return
    }
    const changes = syncQueue
    syncQueue = []
    let res
    try {
      res = await serverPost(url, { changes, since: Number(srv.since) || 0 }, srv.token)
    } catch (e) {
      if (changes.length) syncQueue = changes.concat(syncQueue)
      throw e
    }
    mergePulledRows(res.rows || [])
    dedupeAutoEntries()
    srv.since = res.serverTime
    srv.lastSync = new Date().toISOString()
    rowSnapshot = snapshotTables()
    persistQueue()
    updateWidgetSummary()
  } catch (e) {
    syncStatus.error = errMsg(e)
    throw e
  } finally {
    syncStatus.busy = false
  }
}

/** 自动同步：队列非空且已登录时 3 秒防抖触发 */
function scheduleAutoSync() {
  const srv = state.settings.server
  if (!srv || !srv.token || srv.autoSync === false || syncQueue.length === 0) return
  clearTimeout(autoSyncTimer)
  autoSyncTimer = setTimeout(() => {
    syncNow().catch(e => console.error('自动同步失败：', errMsg(e)))
  }, 3000)
}

function normalizeServerUrl(url) {
  let u = String(url || '').trim().replace(/\/+$/, '')
  if (u && !/^https?:\/\//.test(u)) u = 'http://' + u
  return u
}

function applyServerAuth(url, username, token) {
  const srv = state.settings.server
  srv.url = url
  srv.username = username
  srv.token = token
  srv.boundUrl = url
  srv.lastSync = null
  srv.since = 0
  rowSnapshot = snapshotTables()
}

/** 登录（多账户模式：以登录账号区分数据） */
export async function serverLogin(url, username, password) {
  const base = normalizeServerUrl(url)
  if (!base) throw new Error('请填写服务器地址')
  if (!username || !username.trim()) throw new Error('请填写用户名')
  const res = await serverPost(base + '/api/login', { username: username.trim(), password })
  applyServerAuth(base, username.trim(), res.token)
  return res
}

/** 注册新账号并登录（账号写入服务器数据库） */
export async function serverRegister(url, username, password) {
  const base = normalizeServerUrl(url)
  if (!base) throw new Error('请填写服务器地址')
  if (!username || !username.trim()) throw new Error('请填写用户名')
  const res = await serverPost(base + '/api/register', { username: username.trim(), password })
  applyServerAuth(base, username.trim(), res.token)
  return res
}

/** 退出登录：清空 token 与本机数据（云端数据保留，重新登录自动拉回） */
export function serverLogout() {
  const srv = state.settings.server
  srv.token = ''
  srv.username = ''
  srv.boundUrl = ''
  srv.lastSync = null
  srv.since = 0
  srv.settingsUpdatedAt = 0
  srv.queue = []
  syncQueue = []
  rowSnapshot = null
  Object.assign(state, getEmptyData())
  state.cards = []
  state.receivables = []
  state.ledger = { entries: [] }
  ensureV8Fields()
}

/** 兼容插件层抛出的非 Error 异常（Tauri invoke 拒绝时可能为字符串） */
export function errMsg(e) {
  return e && e.message ? e.message : String(e)
}
