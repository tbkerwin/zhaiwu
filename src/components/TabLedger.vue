<template>
  <div class="page">
    <!-- 今日工资/自动扣款待确认（M5） -->
    <div v-if="todayRules.length > 0" class="card" style="border-left: 3px solid var(--orange)">
      <div class="section-title">今日定时记账（{{ todayRules.length }} 条）</div>
      <div v-for="r in todayRules" :key="r.autoSource" class="item-head" style="margin-bottom: 8px">
        <div class="item-main">
          <div class="item-text">
            <div class="item-name">{{ r.name }}（{{ r.kind === 'salary' ? '收入' : '扣款' }}）</div>
            <div class="item-meta">到账/扣款卡：{{ cardName(r.cardId) }}</div>
          </div>
        </div>
        <button class="btn btn-secondary" style="flex: none; width: auto; padding: 8px 14px; font-size: 13px; margin-bottom: 0" @click="quickAutoRecord(r)">
          {{ r.kind === 'salary' ? '+' : '-' }}{{ fmt(r.amount) }} 记入账本
        </button>
      </div>
      <div class="item-meta">到达触发日时也会通过系统通知确认；此处为打开 App 的补记入口</div>
    </div>

    <!-- 今日到期还款提醒（M4 联动） -->
    <div v-if="dueDebts.length > 0" class="card" style="border-left: 3px solid var(--orange)">
      <div class="section-title">今日到期还款（{{ dueDebts.length }} 笔）</div>
      <div v-for="d in dueDebts" :key="d.id" class="item-head" style="margin-bottom: 8px">
        <div class="item-main">
          <div class="item-text">
            <div class="item-name">{{ d.name }}</div>
            <div class="item-meta">剩 {{ fmt(d.principal) }}</div>
          </div>
        </div>
        <button class="btn btn-secondary" style="flex: none; width: auto; padding: 8px 14px; font-size: 13px; margin-bottom: 0" @click="quickRecord(d)">
          记入账本 {{ fmt(dueAmount(d)) }}
        </button>
      </div>
      <div class="item-meta">模式：{{ linkageLabel }} · 可在「我的」中调整联动模式</div>
    </div>

    <!-- 当月收支汇总 + 月份切换 -->
    <div class="card">
      <div class="section-title">
        <button class="btn-link" style="font-size: 18px; padding: 2px 8px" @click="shiftMonth(-1)">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
        </button>
        <span>{{ monthLabel }} 收支</span>
        <button class="btn-link" style="font-size: 18px; padding: 2px 8px" @click="shiftMonth(1)">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
        </button>
      </div>
      <div class="card-row">
        <span class="row-label">收入</span>
        <span class="row-value green">{{ fmt(summary.income) }}</span>
      </div>
      <div class="card-row">
        <span class="row-label">支出</span>
        <span class="row-value red">{{ fmt(summary.expense) }}</span>
      </div>
      <div class="card-row">
        <span class="row-label">结余</span>
        <span class="row-value">{{ fmt(summary.income - summary.expense) }}</span>
      </div>
      <div v-if="transferCount > 0" class="item-meta" style="margin-top: 4px">
        另有 {{ transferCount }} 笔转账/借出往来，不计入收支
      </div>
    </div>

    <!-- 记一笔 -->
    <button class="btn btn-primary" style="margin-bottom: 14px" @click="openForm()">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
      记一笔
    </button>

    <!-- 账目列表（按日分组） -->
    <div v-for="g in groupedEntries" :key="g.date" class="card">
      <div class="section-title" style="font-size: 13px; color: var(--muted); font-weight: 600">{{ g.date }}</div>
      <div
        v-for="e in g.items"
        :key="e.id"
        class="item"
        style="margin-bottom: 10px"
      >
        <div class="item-head">
          <div class="item-main">
            <div class="item-text">
              <div class="item-name">
                <span class="type-dot" :class="'type-' + e.type"></span>
                {{ e.category }}
              </div>
              <div class="item-meta">
                {{ e.time }} · {{ cardName(e.cardId) }}
                <template v-if="e.toCardId"> → {{ cardName(e.toCardId) }}</template>
                <template v-if="e.debtId"> · 关联【{{ debtName(e.debtId) }}】</template>
                <template v-if="e.receivableId"> · {{ e.receivableType === 'collect' ? '收回' : '借出' }}【{{ receivableName(e.receivableId) }}】</template>
              </div>
              <div v-if="e.note" class="item-meta">{{ e.note }}</div>
            </div>
          </div>
          <div style="text-align: right; flex: none">
            <div class="item-value" :class="amountColor(e)">
              {{ amountSign(e) }}{{ fmt(e.amount) }}
            </div>
            <div style="margin-top: 4px; display: flex; gap: 4px; justify-content: flex-end">
              <button class="btn-link" @click.stop="openForm(e)">编辑</button>
              <button class="btn-link red" @click.stop="removeEntry(e)">删除</button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div v-if="entries.length === 0" class="empty">
      <div class="empty-icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>
        </svg>
      </div>
      <div>本月暂无账目，点击「记一笔」开始</div>
    </div>

    <!-- 记账表单 -->
    <BaseModal
      :open="formOpen"
      :title="editingId ? '编辑账目' : '记一笔'"
      @close="formOpen = false"
      @save="saveForm"
    >
      <div class="field">
        <label>类型</label>
        <select v-model="form.type">
          <option value="expense">支出</option>
          <option value="income">收入</option>
          <option value="transfer" :disabled="!lendTarget">转账 / 借出 / 收回</option>
        </select>
      </div>

      <!-- 借出/收回选择 -->
      <div v-if="form.type === 'transfer'" class="field">
        <label>往来性质</label>
        <select v-model="form.receivableType" @change="onLendTypeChange">
          <option value="">仅卡对卡转账</option>
          <option value="lend">借出（应收 +）</option>
          <option value="collect">收回（应收 −）</option>
        </select>
      </div>
      <div v-if="form.type === 'transfer' && form.receivableType" class="field">
        <label>借出对象</label>
        <select v-model="form.receivableId">
          <option v-for="r in receivables" :key="r.id" :value="r.id">
            {{ r.name }}（当前未还 {{ fmt(r.outstanding) }}）
          </option>
        </select>
      </div>
      <div v-else-if="form.type === 'transfer'" class="field">
        <label>转入卡</label>
        <select v-model="form.toCardId">
          <option v-for="c in cards" :key="c.id" :value="c.id">{{ c.name }}</option>
        </select>
      </div>

      <div class="field">
        <label>金额（元）</label>
        <input v-model="form.amount" type="number" inputmode="decimal" placeholder="0.00">
      </div>
      <div class="field">
        <label>{{ form.type === 'income' ? '收入分类' : '支出分类' }}</label>
        <select v-model="form.category">
          <option v-for="c in categoryOptions" :key="c" :value="c">{{ c }}</option>
        </select>
      </div>
      <div class="field">
        <label>{{ form.type === 'income' ? '入账卡' : '扣款卡' }}</label>
        <select v-model="form.cardId">
          <option v-for="c in cards" :key="c.id" :value="c.id">
            {{ c.name }}（余额 {{ fmt(c.balance) }}）
          </option>
        </select>
      </div>

      <!-- 关联债务（仅支出） -->
      <div v-if="form.type === 'expense'" class="field">
        <label>关联债务（可选，记为还款将扣减剩余本金）</label>
        <select v-model="form.debtId">
          <option value="">不关联</option>
          <option v-for="d in state.debts" :key="d.id" :value="d.id">
            {{ d.name }}（剩 {{ fmt(d.principal) }}）
          </option>
        </select>
      </div>

      <div class="field">
        <label>日期</label>
        <input v-model="form.date" type="date">
      </div>
      <div class="field">
        <label>时间</label>
        <input v-model="form.time" type="time">
      </div>
      <div class="field">
        <label>备注（可选）</label>
        <input v-model="form.note" type="text">
      </div>

      <template #footer>
        <button v-if="editingId" class="btn btn-danger" @click="removeEntry(editing)">删除此账目</button>
      </template>
    </BaseModal>
  </div>
</template>

<script setup>
import { ref, reactive, computed } from 'vue'
import BaseModal from './BaseModal.vue'
import { state, addEntry, updateEntry, deleteEntry, todaysDueDebts } from '../store'
import { formatMoney } from '../lib/data'
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES, summarizeMonth, validateEntry } from '../lib/ledger'
import { showToast } from '../lib/toast'

const fmt = formatMoney

// ===== 今日定时记账规则（工资/自动扣款，未记录的） =====
const todayRules = computed(() => {
  const now = new Date()
  const day = now.getDate()
  const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  const has = (autoSource) => (state.ledger.entries || []).some(
    e => e.autoSource === autoSource && (e.date || '').startsWith(ym)
  )
  const out = []
  for (const r of state.settings.salaryRules || []) {
    if (!r.enabled || r.payDay !== day) continue
    if (has(`salary:${r.id}`)) continue
    out.push({ kind: 'salary', id: r.id, name: r.name, amount: r.amount, cardId: r.cardId, category: r.category })
  }
  for (const r of state.settings.autoDeductions || []) {
    if (!r.enabled || r.day !== day) continue
    if (has(`deduction:${r.id}`)) continue
    out.push({ kind: 'deduction', id: r.id, name: r.name, amount: r.amount, cardId: r.cardId, category: r.category })
  }
  return out
})

function quickAutoRecord(r) {
  const cardId = r.cardId || (state.cards[0] && state.cards[0].id)
  if (!cardId) {
    showToast('请先在资产页添加银行卡')
    return
  }
  addEntry({
    type: r.kind === 'salary' ? 'income' : 'expense',
    amount: r.amount,
    category: r.category,
    cardId,
    debtId: null,
    date: todayStr(),
    time: nowTime(),
    note: `定时记账 ${r.name}`,
    autoSource: `${r.kind}:${r.id}`
  })
  showToast(`已记入：${r.name} ${fmt(r.amount)}`)
}

// ===== 今日到期还款（联动模式 confirm：一键确认记账） =====
const dueDebts = computed(() => todaysDueDebts())
const linkageLabel = computed(() => {
  const m = (state.settings.linkage && state.settings.linkage.debtAutoRecord) || 'confirm'
  return { auto: '全自动记账', confirm: '确认后记账', 'remind-only': '仅提醒' }[m]
})

function dueAmount(d) {
  const ym = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`
  if (Array.isArray(d.schedule)) {
    const item = d.schedule.find(s => s.month === ym)
    if (item) return item.amount
  }
  return d.monthlyPayment
}

function quickRecord(d) {
  const amount = dueAmount(d)
  if (!(amount > 0)) {
    showToast('该债务本月无应还金额')
    return
  }
  const cardsList = state.cards.filter(c => c.type !== 'credit')
  const cardId = (cardsList[0] && cardsList[0].id) || (state.cards[0] && state.cards[0].id)
  if (!cardId) {
    showToast('请先在资产页添加银行卡')
    return
  }
  addEntry({
    type: 'expense',
    amount,
    category: '债务还款',
    cardId,
    debtId: d.id,
    date: todayStr(),
    time: nowTime(),
    note: `到期还款 ${d.name}`
  })
  showToast(`已记录 ${d.name} 还款 ${fmt(amount)}`)
}

// ===== 月份导航 =====
const viewYear = ref(new Date().getFullYear())
const viewMonth = ref(new Date().getMonth() + 1) // 1-12

const monthPrefix = computed(
  () => `${viewYear.value}-${String(viewMonth.value).padStart(2, '0')}`
)
const monthLabel = computed(() => `${viewYear.value} 年 ${viewMonth.value} 月`)

function shiftMonth(dir) {
  let m = viewMonth.value + dir
  if (m < 1) { m = 12; viewYear.value-- }
  if (m > 12) { m = 1; viewYear.value++ }
  viewMonth.value = m
}

// ===== 数据 =====
const entries = computed(() =>
  (state.ledger?.entries || [])
    .filter(e => (e.date || '').startsWith(monthPrefix.value))
    .slice()
    .sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || '')))
)

const summary = computed(() => summarizeMonth(entries.value, monthPrefix.value))

const transferCount = computed(
  () => entries.value.filter(e => e.type === 'transfer').length
)

const groupedEntries = computed(() => {
  const map = new Map()
  for (const e of entries.value) {
    if (!map.has(e.date)) map.set(e.date, [])
    map.get(e.date).push(e)
  }
  return [...map.entries()].map(([date, items]) => ({ date, items }))
})

const cards = computed(() => state.cards || [])
const receivables = computed(() => state.receivables || [])
const lendTarget = computed(() => receivables.value.length > 0)

function cardName(id) {
  const c = cards.value.find(c => c.id === id)
  return c ? c.name : '—'
}
function debtName(id) {
  const d = state.debts.find(d => d.id === id)
  return d ? d.name : '—'
}
function receivableName(id) {
  const r = receivables.value.find(r => r.id === id)
  return r ? r.name : '—'
}

function typeBadge(e) {
  if (e.type === 'income') return '📈'
  if (e.type === 'transfer') return e.receivableType === 'collect' ? '💰' : e.receivableType === 'lend' ? '🤝' : '🔁'
  return '📉'
}
function amountSign(e) {
  if (e.type === 'income') return '+'
  if (e.type === 'expense') return '-'
  return e.receivableType === 'collect' ? '+' : ''
}
function amountColor(e) {
  if (e.type === 'income') return 'green'
  if (e.type === 'expense') return 'red'
  return ''
}

const categoryOptions = computed(() =>
  form.type === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES
)

// ===== 表单 =====
const formOpen = ref(false)
const editingId = ref(null)
const editing = ref(null)

function todayStr() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function nowTime() {
  const d = new Date()
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function blankForm() {
  return {
    type: 'expense',
    receivableType: '',
    receivableId: '',
    amount: '',
    category: EXPENSE_CATEGORIES[0],
    cardId: '',
    toCardId: '',
    debtId: '',
    date: todayStr(),
    time: nowTime(),
    note: ''
  }
}

// reactive form
const form = reactive(blankForm())

function openForm(entry = null) {
  editingId.value = entry ? entry.id : null
  editing.value = entry
  const base = blankForm()
  base.cardId = (cards.value[0] && cards.value[0].id) || ''
  if (entry) {
    Object.assign(base, {
      type: entry.type,
      receivableType: entry.receivableType || '',
      receivableId: entry.receivableId || '',
      amount: String(entry.amount),
      category: entry.category,
      cardId: entry.cardId || '',
      toCardId: entry.toCardId || '',
      debtId: entry.debtId || '',
      date: entry.date,
      time: entry.time,
      note: entry.note || ''
    })
  }
  Object.assign(form, base)
  formOpen.value = true
}

function onLendTypeChange() {
  if (form.receivableType && receivables.value.length > 0) {
    form.receivableId = receivables.value[0].id
  }
}

function saveForm() {
  const err = validateEntry(form, state)
  if (err) {
    showToast(err)
    return
  }
  const patch = {
    type: form.type,
    receivableType: form.type === 'transfer' ? (form.receivableType || null) : null,
    receivableId: form.type === 'transfer' && form.receivableType ? form.receivableId : null,
    amount: form.amount,
    category: form.category,
    cardId: form.cardId,
    toCardId: form.type === 'transfer' && !form.receivableType ? form.toCardId : null,
    debtId: form.type === 'expense' ? (form.debtId || null) : null,
    date: form.date,
    time: form.time,
    note: form.note.trim()
  }
  if (editingId.value) {
    updateEntry(editingId.value, patch)
    showToast('已更新')
  } else {
    addEntry(patch)
    showToast('已记账')
  }
  formOpen.value = false
}

function removeEntry(entryOrId) {
  const id = typeof entryOrId === 'string' ? entryOrId : entryOrId.id
  if (!confirm('确定删除此账目吗？卡余额和关联数据将同步回滚。')) return
  deleteEntry(id)
  formOpen.value = false
  showToast('已删除')
}
</script>
