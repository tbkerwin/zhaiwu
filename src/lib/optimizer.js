// ============================================
// 还款优化引擎（手册 §7.1 雪崩法 · 建议模式）
// ============================================

import { monthDebtTotal } from './pressure'
import { totalFixedFees } from './data'

/**
 * 计算一笔债务的有效月利率（IRR，二分法）
 * 剩余本金 P，未来现金流 CF = [每期还款...]
 * 无息债务（ΣCF ≤ P）返回 0
 */
function monthlyRate(debt) {
  const P = Number(debt.principal) || 0
  if (P <= 0) return 0

  let cashflows = []
  if (Array.isArray(debt.schedule) && debt.schedule.length > 0) {
    cashflows = debt.schedule.map(s => Number(s.amount) || 0)
  } else {
    const n = Number(debt.remainingPeriods) || 0
    const pay = Number(debt.monthlyPayment) || 0
    cashflows = Array.from({ length: n }, () => pay)
  }
  const total = cashflows.reduce((s, v) => s + v, 0)
  if (cashflows.length === 0 || total <= P * 1.0001) return 0

  const npv = r => {
    let v = -P
    for (let i = 0; i < cashflows.length; i++) v += cashflows[i] / Math.pow(1 + r, i + 1)
    return v
  }
  let lo = 0.0001
  let hi = 0.1 // 月利率上限 10%（年化 120%）
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2
    if (npv(mid) > 0) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

/** 最近到期还本日（schedule 型取末期月份；固定型按起始月+offset+期数推算） */
function bulletMonth(debt) {
  if (Array.isArray(debt.schedule) && debt.schedule.length > 0) {
    return debt.schedule[debt.schedule.length - 1].month
  }
  const start = new Date(debt._startDate || '2026-10-01')
  const d = new Date(start.getFullYear(), start.getMonth() + (debt.startOffset || 0) + (Number(debt.remainingPeriods) || 0) - 1, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

/**
 * 全部在还债务的优先序（雪崩法）
 * 有效利率降序 → 同利率（±0.1pp/月）最近到期还本日升序 → 本金升序
 */
export function rankDebts(state) {
  return (state.debts || [])
    .filter(d => (Number(d.principal) || 0) > 0)
    .map(d => ({
      ...d,
      _rate: monthlyRate(d),
      _annual: monthlyRate(d) * 12,
      _bullet: bulletMonth({ ...d, _startDate: state.settings.startDate })
    }))
    .sort((a, b) => {
      const rateDiff = b._rate - a._rate
      if (Math.abs(rateDiff) > 0.001) return rateDiff
      if (a._bullet !== b._bullet) return a._bullet < b._bullet ? -1 : 1
      return (a.principal || 0) - (b.principal || 0)
    })
    .map((d, i) => ({ ...d, _rank: i + 1 }))
}

/**
 * 未来 months 个月内最大的「到期还本额」（schedule 末期大额）
 */
function biggestBulletAhead(state, months = 3, now = new Date()) {
  let max = { amount: 0, month: null, name: null }
  const today = new Date(now.getFullYear(), now.getMonth(), 1)
  for (const d of state.debts || []) {
    if (!Array.isArray(d.schedule) || d.schedule.length === 0) continue
    const last = d.schedule[d.schedule.length - 1]
    const [y, m] = last.month.split('-').map(Number)
    const bm = new Date(y, m - 1, 1)
    const diffM = (bm.getFullYear() - today.getFullYear()) * 12 + (bm.getMonth() - today.getMonth())
    if (diffM >= 0 && diffM < months && (Number(last.amount) || 0) > max.amount) {
      max = { amount: Number(last.amount) || 0, month: last.month, name: d.name }
    }
  }
  return max
}

/**
 * 每月建议（建议模式）
 * 返回 { mode: 'prepay'|'reserve'|'none', debt, amount, saved, reason,
 *         surplus, income, hardExpense, ranked }
 */
export function monthlySuggestion(state, now = new Date()) {
  const ranked = rankDebts(state)

  // 收入：记账近 3 个月实际均值 vs 规则合计，取低者（保守）
  const entries = (state.ledger && state.ledger.entries) || []
  const incomes = []
  const expenses = []
  for (let i = 0; i < 3; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    const prefix = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    let inc = 0
    let exp = 0
    for (const e of entries) {
      if (!(e.date || '').startsWith(prefix)) continue
      if (e.type === 'income') inc += Number(e.amount) || 0
      else if (e.type === 'expense') exp += Number(e.amount) || 0
    }
    incomes.push(inc)
    expenses.push(exp)
  }
  const avg = a => a.reduce((s, v) => s + v, 0) / a.length
  const rulesIncome = (state.settings.salaryRules || [])
    .filter(r => r.enabled)
    .reduce((s, r) => s + (Number(r.amount) || 0), 0)
  const actualIncome = avg(incomes)
  const income = actualIncome > 0 ? Math.min(actualIncome, rulesIncome || actualIncome) : rulesIncome

  const debt = monthDebtTotal(state, now)
  // totalFixedFees 已含启用中的自动扣款（M6 统一口径），避免重复计数
  const fees = totalFixedFees(state.settings)
  const living = avg(expenses) > 0 ? avg(expenses) : Number(state.settings.monthlyExpense) || 0
  const hardExpense = debt + fees + living
  const surplus = Math.round((income - hardExpense) * 100) / 100

  const base = { income, hardExpense, surplus, ranked }

  // 无结余
  if (surplus <= 0) {
    return { ...base, mode: 'none', reason: `本月无结余，缺口 ¥${fmt(Math.abs(surplus))}，不建议提前还款` }
  }

  // 到期高峰保护：3 个月内存在末期还本 > 3×结余 → 建议攒储备
  const bullet = biggestBulletAhead(state, 3, now)
  if (bullet.amount > surplus * 3) {
    const target = ranked[0]
    return {
      ...base, mode: 'reserve',
      amount: surplus,
      debt: target,
      reason: `${bullet.month} 有到期还本高峰：${bullet.name} ¥${fmt(bullet.amount)}，超过 3 个月结余。建议本月结余攒入储备金，优先用于该高峰`
    }
  }

  // 雪崩法：优先序第一笔
  const target = ranked[0]
  if (!target) return { ...base, mode: 'none', reason: '没有在还债务' }
  const amount = Math.min(surplus, Number(target.principal) || 0)
  const saved = Math.round(amount * target._rate * (Number(target.remainingPeriods) || 1) * 100) / 100
  return {
    ...base, mode: 'prepay',
    debt: target,
    amount,
    saved,
    reason: `按有效利率优先，建议提前还款【${target.name}】（年化 ${(target._annual * 100).toFixed(1)}%），预计省息约 ¥${fmt(saved)}`
  }
}

function fmt(n) {
  return (Number(n) || 0).toLocaleString('zh-CN', { maximumFractionDigits: 0 })
}
