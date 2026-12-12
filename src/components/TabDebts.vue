<template>
  <div class="page">
    <!-- 还款优化建议（雪崩法） -->
    <div class="card">
      <div class="section-title">
        <span>还款优化</span>
        <button class="btn-link" @click="optOpen = !optOpen">
          {{ optOpen ? '收起优先序' : '查看优先序' }}
        </button>
      </div>
      <div class="item-name" style="font-size: 16px; line-height: 1.5">{{ suggestion.modeText }}</div>
      <div class="item-meta" style="margin-top: 6px">{{ suggestion.reason }}</div>
      <div class="item-meta" style="margin-top: 2px">
        本月结余 {{ fmt(suggestion.surplus) }}（收入 {{ fmt(suggestion.income) }} − 硬性支出 {{ fmt(suggestion.hardExpense) }}）
      </div>
      <button
        v-if="suggestion.mode === 'prepay' && suggestion.debt"
        class="btn btn-primary"
        style="margin-top: 12px"
        @click="acceptSuggestion"
      >
        执行：提前还款【{{ suggestion.debt.name }}】{{ fmt(suggestion.amount) }}
      </button>
      <div v-if="optOpen" style="margin-top: 12px">
        <div v-for="d in ranked" :key="d.id" class="item" style="margin-bottom: 6px">
          <div class="item-head">
            <div class="item-main">
              <div class="item-text">
                <div class="item-name">
                  <span class="rank-badge">{{ d._rank }}</span>
                  {{ d.name }}
                </div>
                <div class="item-meta">到期还本月 {{ d._bullet }}</div>
              </div>
            </div>
            <div style="text-align: right; flex: none">
              <div class="item-value" style="font-size: 13px">年化 {{ (d._annual * 100).toFixed(1) }}%</div>
              <div class="item-meta">剩 {{ fmt(d.principal) }}</div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="section-title">
      <span style="display: flex; align-items: center; gap: 6px">
        所有债务
        <select v-model="sortMode" style="font-size: 12px; padding: 3px 24px 3px 8px; border-radius: 8px; background-color: var(--chip); border: none; color: var(--text-soft)">
          <option value="small">小额优先</option>
          <option value="priority">优化优先序</option>
        </select>
      </span>
      <button class="btn-link" @click="openDebt()">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="vertical-align: -2px"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        添加
      </button>
    </div>

    <div v-if="sortedDebts.length === 0" class="empty">
      <div class="empty-icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">
          <rect x="1" y="4" width="22" height="16" rx="3"/><line x1="1" y1="10" x2="23" y2="10"/><line x1="6" y1="15" x2="10" y2="15"/>
        </svg>
      </div>
      <div>还没有债务记录</div>
    </div>

    <div
      v-for="d in sortedDebts"
      :key="d.id"
      class="item"
      @click="openDebt(d)"
    >
      <div class="item-head">
        <div class="item-main">
          <div class="item-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <rect x="1" y="4" width="22" height="16" rx="3"/><line x1="1" y1="10" x2="23" y2="10"/>
            </svg>
          </div>
          <div style="min-width: 0">
            <div class="item-name">{{ d.name }}</div>
            <div class="item-meta">
              {{ d.type }} · 每月 {{ fmt(d.monthlyPayment) }} · {{ d.dueDay }} 日
            </div>
            <div class="item-meta">首期 {{ firstDueLabel(d) }}</div>
          </div>
        </div>
        <div style="text-align: right; flex: none">
          <div class="item-value">{{ fmt(d.principal) }}</div>
          <div class="item-meta">剩 {{ d.remainingPeriods }} 期</div>
        </div>
      </div>
      <div class="progress">
        <div class="progress-fill" :style="{ width: paidPercent(d) + '%' }"></div>
      </div>
      <div class="item-meta">
        <template v-if="loanBase(d)">
          已还 {{ fmt(loanBase(d) - d.principal) }} / {{ fmt(loanBase(d)) }} · {{ paidPercent(d) }}%
        </template>
        <template v-else>
          已还 {{ paidPercent(d) }}%（编辑债务填写「原始总本金」后显示真实进度）
        </template>
        <span v-if="reconcileWarn(d)" class="orange"> · 账实不符{{ reconcileWarn(d) }}</span>
      </div>
      <div v-if="d.note" class="item-meta">{{ d.note }}</div>
      <button class="btn btn-secondary" style="margin-top: 10px; padding: 10px; font-size: 13px" @click.stop="openPrepay(d)">
        提前还款
      </button>
    </div>

    <!-- 债务编辑 -->
    <BaseModal
      :open="debtOpen"
      :title="editingId ? '编辑债务' : '添加债务'"
      @close="debtOpen = false"
      @save="saveDebtItem"
    >
      <div class="field">
        <label>名称</label>
        <input v-model="form.name" type="text" placeholder="例如：信用卡 1">
      </div>
      <div class="field">
        <label>类型</label>
        <select v-model="form.type">
          <option v-for="t in DEBT_TYPES" :key="t" :value="t">{{ t }}</option>
        </select>
      </div>
      <div class="field">
        <label>剩余本金（元）</label>
        <input v-model="form.principal" type="number" inputmode="decimal" placeholder="0.00">
      </div>
      <div class="field">
        <label>原始总本金（元，用于还款进度条，可留空）</label>
        <input v-model="form.loanPrincipal" type="number" inputmode="decimal" placeholder="例如分期总额 2338.66">
      </div>
      <div class="field">
        <label>每月还款额（元）</label>
        <input v-model="form.monthlyPayment" type="number" inputmode="decimal" placeholder="0.00">
      </div>
      <div class="field">
        <label>剩余期数</label>
        <input v-model="form.remainingPeriods" type="number" inputmode="numeric" placeholder="0">
      </div>
      <div class="field">
        <label>还款日（每月几号）</label>
        <input v-model="form.dueDay" type="number" inputmode="numeric" placeholder="5">
      </div>
      <div class="field">
        <label>首期延后月数（0 = 计划起始月当月开始）</label>
        <input v-model="form.startOffset" type="number" inputmode="numeric" placeholder="0">
      </div>
      <div class="field">
        <label>备注（可选）</label>
        <input v-model="form.note" type="text">
      </div>

      <template #footer>
        <button v-if="editingId" class="btn btn-danger" @click="removeDebtItem">删除此债务</button>
      </template>
    </BaseModal>

    <!-- 提前还款 -->
    <BaseModal
      :open="prepayOpen"
      title="提前还款"
      @close="prepayOpen = false"
      @save="doPrepay"
    >
      <div v-if="prepayTarget" class="muted" style="margin-bottom: 12px">
        {{ prepayTarget.name }} · 当前剩余本金 {{ fmt(prepayTarget.principal) }}
      </div>
      <div class="field">
        <label>提前还款金额（元）</label>
        <input v-model="prepayAmount" type="number" inputmode="decimal" placeholder="0.00">
      </div>
      <div class="field">
        <label>
          <input v-model="prepayWithLedger" type="checkbox" style="width: auto">
          同时记入账本并扣减卡余额
        </label>
      </div>
      <div v-if="prepayWithLedger" class="field">
        <label>扣款卡</label>
        <select v-model="prepayCardId">
          <option v-for="c in cards" :key="c.id" :value="c.id">
            {{ c.name }}（余额 {{ fmt(c.balance) }}）
          </option>
        </select>
      </div>
      <div class="muted">本金归零后，该笔债务视为已结清。</div>
    </BaseModal>
  </div>
</template>

<script setup>
import { ref, reactive, computed } from 'vue'
import BaseModal from './BaseModal.vue'
import { state, saveDebt, deleteDebt, prepayDebtWithLedger } from '../store'
import { formatMoney, getDebtTypeIcon, debtFirstDueMonth, DEBT_TYPES } from '../lib/data'
import { monthlySuggestion, rankDebts } from '../lib/optimizer'
import { showToast } from '../lib/toast'

const fmt = formatMoney
const typeIcon = getDebtTypeIcon

// ===== 还款优化 =====
const optOpen = ref(false)
const suggestion = computed(() => {
  const s = monthlySuggestion(state)
  const modeText = {
    prepay: s.debt ? `建议提前还款【${s.debt.name}】${fmt(s.amount)}` : '',
    reserve: `建议攒储备金 ${fmt(s.amount)}`,
    none: '本月无提前还款建议'
  }[s.mode]
  return { ...s, modeText }
})
const ranked = computed(() => rankDebts(state))

function acceptSuggestion() {
  const s = suggestion.value
  if (s.mode !== 'prepay' || !s.debt) return
  openPrepay(s.debt, s.amount)
}

// ===== 排序 =====
const sortMode = ref('small')
const sortedDebts = computed(() => {
  const list = [...state.debts]
  if (sortMode.value === 'priority') {
    const order = new Map(rankDebts(state).map(d => [d.id, d._rank]))
    return list.sort((a, b) => (order.get(a.id) || 99) - (order.get(b.id) || 99))
  }
  return list.sort((a, b) => (a.principal || 0) - (b.principal || 0))
})

// ===== 月末对账：paidHistory 合计 vs 记账关联合计 =====
const cards = computed(() => state.cards || [])

function reconcileWarn(d) {
  const paid = (d.paidHistory || []).reduce((s, h) => s + (Number(h.amount) || 0), 0)
  const fromLedger = (state.ledger.entries || [])
    .filter(e => e.debtId === d.id && e.type === 'expense')
    .reduce((s, e) => s + (Number(e.amount) || 0), 0)
  if (fromLedger === 0) return '' // 无记账关联，不对账
  const diff = Math.round((paid - fromLedger) * 100) / 100
  return Math.abs(diff) >= 0.01 ? `（还款记录 ${fmt(paid)} vs 账本 ${fmt(fromLedger)}）` : ''
}

function paidPercent(d) {
  const base = loanBase(d)
  if (!base || base <= 0) return 0
  return Math.min(100, Math.max(0, Math.round(((base - d.principal) / base) * 100)))
}

// 进度口径：原始总本金（放款/分期总额）优先，缺失时回落为录入时的剩余本金
function loanBase(d) {
  return d.loanPrincipal > 0 ? d.loanPrincipal : d.originalPrincipal
}

// 首期年月展示：如「2026/11 · 5 日」
function firstDueLabel(d) {
  const m = debtFirstDueMonth(d, state.settings.startDate)
  if (!m) return '—'
  return `${m.year}/${String(m.month).padStart(2, '0')} · ${d.dueDay} 日`
}

// ===== 编辑债务 =====
const debtOpen = ref(false)
const editingId = ref(null)
const form = reactive({
  name: '', type: '信用卡', principal: '', loanPrincipal: '', monthlyPayment: '',
  remainingPeriods: '', dueDay: 5, startOffset: 0, note: ''
})

function openDebt(debt = null) {
  editingId.value = debt ? debt.id : null
  Object.assign(form, {
    name: debt ? debt.name : '',
    type: debt ? debt.type : '信用卡',
    principal: debt ? String(debt.principal) : '',
    loanPrincipal: debt && debt.loanPrincipal ? String(debt.loanPrincipal) : '',
    monthlyPayment: debt ? String(debt.monthlyPayment) : '',
    remainingPeriods: debt ? String(debt.remainingPeriods) : '',
    dueDay: debt ? String(debt.dueDay) : '5',
    startOffset: debt ? String(debt.startOffset || 0) : '0',
    note: debt ? debt.note : ''
  })
  debtOpen.value = true
}

function saveDebtItem() {
  if (!form.name.trim()) {
    showToast('请填写名称')
    return
  }
  saveDebt({
    id: editingId.value || undefined,
    name: form.name.trim(),
    type: form.type,
    principal: parseFloat(form.principal) || 0,
    loanPrincipal: parseFloat(form.loanPrincipal) || null,
    monthlyPayment: parseFloat(form.monthlyPayment) || 0,
    remainingPeriods: parseInt(form.remainingPeriods, 10) || 0,
    dueDay: parseInt(form.dueDay, 10) || 5,
    startOffset: Math.max(0, parseInt(form.startOffset, 10) || 0),
    note: form.note.trim()
  })
  debtOpen.value = false
  showToast('已保存')
}

function removeDebtItem() {
  if (!editingId.value) return
  if (!confirm('确定删除此债务吗？')) return
  deleteDebt(editingId.value)
  debtOpen.value = false
  showToast('已删除')
}

// ===== 提前还款 =====
const prepayOpen = ref(false)
const prepayTarget = ref(null)
const prepayAmount = ref('')
const prepayWithLedger = ref(true)
const prepayCardId = ref('')

function openPrepay(debt, presetAmount = '') {
  prepayTarget.value = debt
  prepayAmount.value = presetAmount ? String(presetAmount) : ''
  prepayWithLedger.value = true
  prepayCardId.value = (cards.value[0] && cards.value[0].id) || ''
  prepayOpen.value = true
}

function doPrepay() {
  const amount = parseFloat(prepayAmount.value)
  if (!amount || amount <= 0) {
    showToast('请输入有效金额')
    return
  }
  if (prepayWithLedger.value && !prepayCardId.value) {
    showToast('请选择扣款卡')
    return
  }
  try {
    prepayDebtWithLedger(prepayTarget.value.id, amount, prepayWithLedger.value, prepayCardId.value)
    prepayOpen.value = false
    showToast(prepayWithLedger.value ? '已还款并记入账本' : '已记录提前还款')
  } catch (e) {
    showToast(e.message || '操作失败')
  }
}
</script>
