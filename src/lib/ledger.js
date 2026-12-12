// ============================================
// 记账账本业务逻辑（纯函数，供 store 调用）
// 类型：expense 支出 | income 收入 | transfer 转账/借出/收回
// ============================================

export const EXPENSE_CATEGORIES = [
  '餐饮', '交通', '购物', '居住', '医疗', '娱乐',
  '订阅会员', '债务还款', '借出', '其他支出'
]

export const INCOME_CATEGORIES = [
  '工资', '预备役', '兼职收入', '收回借款', '其他收入'
]

/**
 * 计算一条账目对卡余额的影响
 * 返回 [{cardId, delta}]（delta 为正 = 余额增加）
 */
export function entryCardEffects(entry) {
  const amount = Number(entry.amount) || 0
  const effects = []
  if (entry.type === 'expense') {
    if (entry.cardId) effects.push({ cardId: entry.cardId, delta: -amount })
  } else if (entry.type === 'income') {
    if (entry.cardId) effects.push({ cardId: entry.cardId, delta: amount })
  } else if (entry.type === 'transfer') {
    // 借出/收回也归入 transfer：只动一张卡 + 应收
    if (entry.cardId) {
      effects.push({ cardId: entry.cardId, delta: entry.receivableType === 'collect' ? amount : -amount })
    }
    if (entry.toCardId) {
      effects.push({ cardId: entry.toCardId, delta: amount })
    }
  }
  return effects
}

/**
 * 应用账目影响（sign=1 生效 / sign=-1 回滚）
 * 修改 state.cards 余额；关联债务则扣/还剩余本金
 */
export function applyEntryEffects(entry, state, sign = 1) {
  for (const eff of entryCardEffects(entry)) {
    const card = state.cards.find(c => c.id === eff.cardId)
    if (card) card.balance = (Number(card.balance) || 0) + eff.delta * sign
  }

  // 关联债务：支出记还款 → 扣减剩余本金
  if (entry.debtId && entry.type === 'expense') {
    const debt = state.debts.find(d => d.id === entry.debtId)
    if (debt) {
      const amt = Number(entry.amount) || 0
      if (sign === 1) {
        debt.paidHistory = debt.paidHistory || []
        debt.paidHistory.push({ date: entry.date, amount: amt })
        debt.principal = Math.max(0, (Number(debt.principal) || 0) - amt)
        if (debt.principal === 0) debt.remainingPeriods = 0
      } else {
        // 回滚：本金加回，移除对应还款历史
        debt.principal = (Number(debt.principal) || 0) + amt
        debt.paidHistory = (debt.paidHistory || []).filter(
          h => !(h.date === entry.date && Number(h.amount) === amt)
        )
        if (debt.principal > 0 && debt.remainingPeriods === 0) {
          debt.remainingPeriods = 1
        }
      }
    }
  }

  // 关联借出款：借出 = 应收+ / 收回 = 应收-
  if (entry.receivableId && entry.type === 'transfer') {
    const rec = (state.receivables || []).find(r => r.id === entry.receivableId)
    if (rec) {
      const amt = Number(entry.amount) || 0
      const dir = entry.receivableType === 'collect' ? -1 : 1
      rec.outstanding = Math.max(0, (Number(rec.outstanding) || 0) + dir * amt * sign)
      if (sign === 1 && entry.receivableType === 'lend') {
        rec.principal = (Number(rec.principal) || 0) + amt
      } else if (sign === -1 && entry.receivableType === 'lend') {
        rec.principal = Math.max(0, (Number(rec.principal) || 0) - amt)
      }
    }
  }
}

/**
 * 校验账目输入，返回错误消息或 null
 */
export function validateEntry(form, state) {
  const amount = parseFloat(form.amount)
  if (!amount || amount <= 0) return '请输入有效金额'
  if (!form.type) return '请选择类型'
  if (form.type === 'transfer' && !form.receivableId && !form.toCardId) {
    return '转账需要选择目标卡'
  }
  if (form.type === 'transfer' && form.toCardId && form.toCardId === form.cardId) {
    return '转出卡与转入卡不能相同'
  }
  if (!form.cardId) return '请选择卡'
  const cardExists = state.cards.some(c => c.id === form.cardId)
  if (!cardExists) return '所选卡不存在'
  if (form.toCardId && !state.cards.some(c => c.id === form.toCardId)) {
    return '目标卡不存在'
  }
  if (form.debtId && form.type !== 'expense') return '关联债务仅支持支出类型'
  return null
}

/** 生成账目 id */
export function genEntryId() {
  return 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5)
}

/** 按 YYYY-MM 分组汇总：收入/支出（转账与借出不计入收支） */
export function summarizeMonth(entries, prefix) {
  return entries
    .filter(e => (e.date || '').startsWith(prefix))
    .reduce(
      (s, e) => {
        if (e.type === 'income') s.income += Number(e.amount) || 0
        else if (e.type === 'expense') s.expense += Number(e.amount) || 0
        return s
      },
      { income: 0, expense: 0 }
    )
}
