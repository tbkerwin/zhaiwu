// ============================================
// 经济压力值引擎（手册 §7.2）
// 0~100 综合评分，越高压力越大
// ============================================

import { totalFixedFees } from './data'

/**
 * 当月债务应还合计（含借呗等 schedule 逐期债务）
 */
export function monthDebtTotal(state, date = new Date()) {
  const ym = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
  const start = new Date(state.settings.startDate)
  const elapsed = isNaN(start.getTime()) ? 0
    : (date.getFullYear() - start.getFullYear()) * 12 + (date.getMonth() - start.getMonth())

  return (state.debts || []).reduce((sum, d) => {
    // schedule 型：查当月精确金额
    if (Array.isArray(d.schedule) && d.schedule.length > 0) {
      const item = d.schedule.find(s => s.month === ym)
      return sum + (item ? Number(item.amount) || 0 : 0)
    }
    const idx = elapsed - (d.startOffset || 0)
    if (idx < 0 || idx >= (d.remainingPeriods || 0)) return sum
    return sum + (Number(d.monthlyPayment) || 0)
  }, 0)
}

/**
 * 近 N 个月记账实际收入/支出均值（不含转账）
 */
export function ledgerAverages(entries, now = new Date(), months = 3) {
  const income = []
  const expense = []
  for (let i = 0; i < months; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    const prefix = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    let inc = 0
    let exp = 0
    for (const e of entries || []) {
      if (!(e.date || '').startsWith(prefix)) continue
      if (e.type === 'income') inc += Number(e.amount) || 0
      else if (e.type === 'expense') exp += Number(e.amount) || 0
    }
    income.push(inc)
    expense.push(exp)
  }
  const avg = arr => arr.reduce((s, v) => s + v, 0) / arr.length
  return { income: avg(income), expense: avg(expense) }
}

/**
 * 经济压力值：0~100，三项加权
 * 债务收入比 40% + 结余率 35% + 应急储备月数 25%
 */
export function computePressure(state, now = new Date()) {
  const entries = (state.ledger && state.ledger.entries) || []

  // ── 维度 1：债务收入比（40%）──
  const debt = monthDebtTotal(state, now)
  const avg = ledgerAverages(entries, now, 3)
  const incomeSetting = (Number(state.settings.monthlyIncome) || 0) +
    (Number(state.settings.didiIncome) || 0)
  // 收入取「记账实际均值」与「设置规则」中的高者（记账未跑满时用规则兜底）
  const income = Math.max(avg.income, incomeSetting)
  const ratio = income > 0 ? debt / income : 1
  const debtScore = Math.min(1, ratio / 0.6) * 100

  // ── 维度 2：结余率（35%）──
  const expBase = avg.expense > 0 ? avg.expense
    : Number(state.settings.monthlyExpense) || 0
  const savingsRate = income > 0 ? (income - expBase) / income : 0
  // ≤0 满分档；≥0.3 零分档
  const savingsScore = Math.max(0, Math.min(1, (0.3 - savingsRate) / 0.3)) * 100

  // ── 维度 3：应急储备月数（25%）──
  const available = (state.cards || [])
    .filter(c => !c.hidden && c.type !== 'credit')
    .reduce((s, c) => s + (Number(c.balance) || 0), 0)
  // totalFixedFees 已含启用中的自动扣款（M6 统一口径），避免重复计数
  const fees = totalFixedFees(state.settings)
  const hardExpense = debt + fees + expBase
  const reserveMonths = hardExpense > 0 ? available / hardExpense : 3
  // <1 个月满分档；≥3 个月零分档
  const reserveScore = Math.max(0, Math.min(1, (3 - reserveMonths) / 3)) * 100

  const score = Math.round(debtScore * 0.4 + savingsScore * 0.35 + reserveScore * 0.25)

  return {
    score,
    tier: score < 40 ? 'safe' : score <= 70 ? 'tight' : 'danger',
    debt,
    income,
    ratio,
    savingsRate,
    reserveMonths,
    available,
    hardExpense,
    dims: [
      {
        key: 'debtRatio', label: '债务收入比', weight: 40,
        value: `${(ratio * 100).toFixed(0)}%（应还 ${fmtN(debt)} ÷ 收入 ${fmtN(income)}）`,
        score: Math.round(debtScore)
      },
      {
        key: 'savings', label: '结余率（近3个月）', weight: 35,
        value: `${(savingsRate * 100).toFixed(0)}%（收入 ${fmtN(income)} − 支出 ${fmtN(expBase)}）`,
        score: Math.round(savingsScore)
      },
      {
        key: 'reserve', label: '应急储备月数', weight: 25,
        value: `${reserveMonths.toFixed(1)} 个月（可用 ${fmtN(available)} ÷ 月硬支出 ${fmtN(hardExpense)}）`,
        score: Math.round(reserveScore)
      }
    ]
  }
}

function fmtN(n) {
  return '¥' + (Number(n) || 0).toLocaleString('zh-CN', { maximumFractionDigits: 0 })
}
