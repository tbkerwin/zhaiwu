<template>
  <div class="page">
    <!-- 经济压力值仪表盘 -->
    <div class="card">
      <div class="section-title">
        <span>经济压力值</span>
        <button class="btn-link" @click="pressureOpen = !pressureOpen">
          {{ pressureOpen ? '收起明细' : '展开明细' }}
        </button>
      </div>
      <div class="pressure-head">
        <div class="pressure-score" :style="{ color: tierColor }">{{ pressure.score }}</div>
        <div class="pressure-meta">
          <div class="pressure-tier">{{ tierLabel }}</div>
          <div class="pressure-bar">
            <div class="pressure-zones">
              <div style="width:40%"></div><div style="width:30%"></div><div style="width:30%"></div>
            </div>
            <div class="pressure-fill" :style="{ width: pressure.score + '%', background: tierColor }"></div>
          </div>
        </div>
      </div>
      <div v-if="pressureOpen" class="pressure-dims">
        <div v-for="d in pressure.dims" :key="d.key" class="pressure-dim">
          <div class="item-head">
            <div class="item-name">{{ d.label }}（权重 {{ d.weight }}%）</div>
            <div class="item-value">{{ d.score }} 分</div>
          </div>
          <div class="item-meta">{{ d.value }}</div>
        </div>
      </div>
    </div>

    <!-- 总资产总览 -->
    <div class="card">
      <div class="section-title">总览</div>
      <div class="card-row">
        <span class="row-label">总资产（卡片余额合计）</span>
        <span class="row-value">{{ fmt(assetTotals.cardSum) }}</span>
      </div>
      <div class="card-row">
        <span class="row-label">借出未收（应收）</span>
        <span class="row-value" style="color: #f59e0b">{{ fmt(assetTotals.receivableSum) }}</span>
      </div>
      <div class="card-row">
        <span class="row-label">总负债（在还债务）</span>
        <span class="row-value" style="color: #ff3b30">{{ fmt(totals.debt) }}</span>
      </div>
      <div class="card-row">
        <span class="row-label">待出账欠款（信用卡余额卡）</span>
        <span class="row-value">{{ fmt(assetTotals.cardDebt) }}</span>
      </div>
      <div class="card-row">
        <span class="row-label">净资产（含应收）</span>
        <span class="row-value" :style="{ color: assetTotals.netAsset >= 0 ? '#34c759' : '#ff3b30' }">
          {{ fmt(assetTotals.netAsset) }}
        </span>
      </div>
    </div>

    <!-- 银行卡 -->
    <div class="section-title" style="margin-top: 4px">
      <span>银行卡</span>
      <button class="btn-link" @click="openCardForm()">+ 添加</button>
    </div>

    <div v-if="cards.length === 0" class="empty">
      <div class="empty-icon">🏦</div>
      <div>还没有添加银行卡</div>
    </div>

    <div v-for="c in cards" :key="c.id" class="item" style="margin-bottom: 10px">
      <div class="item-head">
        <div class="item-main">
          <div class="item-icon">{{ c.type === 'credit' ? '💳' : '🏦' }}</div>
          <div style="min-width: 0">
            <div class="item-name">{{ c.name }}</div>
            <div class="item-meta">
              {{ c.type === 'credit' ? '信用卡' : '借记卡' }}{{ c.bank ? ' · ' + c.bank : '' }}
            </div>
          </div>
        </div>
        <div style="text-align: right; flex: none">
          <div class="item-value" :style="{ color: (c.balance || 0) < 0 ? '#ff3b30' : '' }">
            {{ fmt(c.balance) }}
          </div>
          <div style="margin-top: 4px">
            <button class="btn-link" @click.stop="openAdjust(c)">校正</button>
            <button class="btn-link" @click.stop="openCardForm(c)">编辑</button>
            <button class="btn-link" style="color: #ff3b30" @click.stop="removeCard(c)">删除</button>
          </div>
        </div>
      </div>
      <div v-if="c.note" class="item-meta">{{ c.note }}</div>
    </div>

    <!-- 借出款 -->
    <div class="section-title" style="margin-top: 4px">
      <span>借出款</span>
      <button class="btn-link" @click="openRecForm()">+ 添加</button>
    </div>

    <div v-if="receivables.length === 0" class="muted" style="padding: 0 4px">暂无借出款</div>

    <div v-for="r in receivables" :key="r.id" class="item" style="margin-bottom: 10px">
      <div class="item-head">
        <div class="item-main">
          <div class="item-icon">🤝</div>
          <div style="min-width: 0">
            <div class="item-name">{{ r.name }}</div>
            <div class="item-meta">总借出 {{ fmt(r.principal) }} · 已收回 {{ fmt((r.principal || 0) - (r.outstanding || 0)) }}</div>
          </div>
        </div>
        <div style="text-align: right; flex: none">
          <div class="item-value" style="color: #f59e0b">{{ fmt(r.outstanding) }}</div>
          <div class="item-meta">
            未还 ·
            <button class="btn-link" @click.stop="openRecForm(r)">编辑</button>
            <button class="btn-link" style="color: #ff3b30" @click.stop="removeRec(r)">删除</button>
          </div>
        </div>
      </div>
      <div v-if="r.note" class="item-meta">{{ r.note }}</div>
      <div class="item-meta">借出/收回请在「记账」页选「借出 / 收回」类型，自动联动此处的应收金额</div>
    </div>

    <!-- 卡片表单 -->
    <BaseModal
      :open="cardOpen"
      :title="cardEditingId ? '编辑银行卡' : '添加银行卡'"
      @close="cardOpen = false"
      @save="saveCardForm"
    >
      <div class="field">
        <label>名称</label>
        <input v-model="cardForm.name" type="text" placeholder="例如：邮储银行">
      </div>
      <div class="field">
        <label>类型</label>
        <select v-model="cardForm.type">
          <option value="debit">借记卡 / 现金账户</option>
          <option value="credit">信用卡</option>
        </select>
      </div>
      <div class="field">
        <label>银行 / 渠道（可选）</label>
        <input v-model="cardForm.bank" type="text">
      </div>
      <div class="field">
        <label>{{ cardForm.type === 'credit' ? '当前欠款（负数表示余额）' : '当前余额' }}</label>
        <input v-model="cardForm.balance" type="number" inputmode="decimal" placeholder="0.00">
      </div>
      <div v-if="cardForm.type === 'credit'" class="field">
        <label>信用额度（可选）</label>
        <input v-model="cardForm.creditLimit" type="number" inputmode="decimal" placeholder="0.00">
      </div>
      <div class="field">
        <label>备注（可选）</label>
        <input v-model="cardForm.note" type="text">
      </div>
      <template #footer>
        <button v-if="cardEditingId" class="btn btn-danger" @click="removeCard(cardEditing)">删除此卡</button>
      </template>
    </BaseModal>

    <!-- 余额校正 -->
    <BaseModal
      :open="adjustOpen"
      title="余额校正"
      @close="adjustOpen = false"
      @save="saveAdjust"
    >
      <div v-if="adjustCard" class="muted" style="margin-bottom: 12px">
        {{ adjustCard.name }} · 记账余额 {{ fmt(adjustCard.balance) }}
      </div>
      <div class="field">
        <label>实际余额（元）</label>
        <input v-model="adjustValue" type="number" inputmode="decimal" placeholder="0.00">
      </div>
      <div class="muted">
        差额将自动生成一笔「余额校正」记录留在账本中，保证账实相符且可追溯。
      </div>
    </BaseModal>

    <!-- 借出款表单 -->
    <BaseModal
      :open="recOpen"
      :title="recEditingId ? '编辑借出款' : '添加借出款'"
      @close="recOpen = false"
      @save="saveRecForm"
    >
      <div class="field">
        <label>借款人</label>
        <input v-model="recForm.name" type="text" placeholder="例如：王亮">
      </div>
      <div class="field">
        <label>总借出金额（元）</label>
        <input v-model="recForm.principal" type="number" inputmode="decimal" placeholder="0.00">
      </div>
      <div class="field">
        <label>当前未还（元，新借一笔默认等于总借出）</label>
        <input v-model="recForm.outstanding" type="number" inputmode="decimal" placeholder="0.00">
      </div>
      <div class="field">
        <label>备注（可选）</label>
        <input v-model="recForm.note" type="text">
      </div>
      <div class="muted">后续借出/收回请在记账页操作，自动更新此处金额。</div>
      <template #footer>
        <button v-if="recEditingId" class="btn btn-danger" @click="removeRec(recEditing)">删除此借出款</button>
      </template>
    </BaseModal>
  </div>
</template>

<script setup>
import { ref, reactive, computed } from 'vue'
import BaseModal from './BaseModal.vue'
import {
  state, totals, assetTotals,
  addCard, updateCard, deleteCard, adjustCardBalance,
  addReceivable, updateReceivable, deleteReceivable
} from '../store'
import { formatMoney } from '../lib/data'
import { computePressure } from '../lib/pressure'
import { showToast } from '../lib/toast'

const fmt = formatMoney

const cards = computed(() => (state.cards || []).filter(c => !c.hidden))
const receivables = computed(() => (state.receivables || []).filter(r => !r.hidden))

// ===== 压力值 =====
const pressure = computed(() => computePressure(state))
const pressureOpen = ref(false)
const tierColor = computed(() =>
  pressure.value.tier === 'safe' ? '#34c759' : pressure.value.tier === 'tight' ? '#f59e0b' : '#ff3b30'
)
const tierLabel = computed(() =>
  pressure.value.tier === 'safe' ? '🟢 宽松' : pressure.value.tier === 'tight' ? '🟡 紧绷' : '🔴 高危'
)

// ===== 卡片 CRUD =====
const cardOpen = ref(false)
const cardEditingId = ref(null)
const cardEditing = ref(null)
const cardForm = reactive({
  name: '', type: 'debit', bank: '', balance: '', creditLimit: '', note: ''
})

function openCardForm(card = null) {
  cardEditingId.value = card ? card.id : null
  cardEditing.value = card
  Object.assign(cardForm, {
    name: card ? card.name : '',
    type: card ? card.type : 'debit',
    bank: card ? (card.bank || '') : '',
    balance: card ? String(card.balance) : '',
    creditLimit: card && card.creditLimit ? String(card.creditLimit) : '',
    note: card ? (card.note || '') : ''
  })
  cardOpen.value = true
}

function saveCardForm() {
  if (!cardForm.name.trim()) {
    showToast('请填写名称')
    return
  }
  const data = {
    name: cardForm.name.trim(),
    type: cardForm.type,
    bank: cardForm.bank.trim(),
    balance: parseFloat(cardForm.balance) || 0,
    creditLimit: cardForm.creditLimit ? parseFloat(cardForm.creditLimit) : null,
    note: cardForm.note.trim()
  }
  if (cardEditingId.value) {
    updateCard(cardEditingId.value, data)
    showToast('已保存')
  } else {
    addCard(data)
    showToast('已添加')
  }
  cardOpen.value = false
}

function removeCard(card) {
  const id = typeof card === 'string' ? card : card.id
  if (!confirm('确定删除此卡吗？历史账目保留，但不再计入资产。')) return
  deleteCard(id)
  cardOpen.value = false
  showToast('已删除')
}

// ===== 余额校正 =====
const adjustOpen = ref(false)
const adjustCard = ref(null)
const adjustValue = ref('')

function openAdjust(card) {
  adjustCard.value = card
  adjustValue.value = String(card.balance)
  adjustOpen.value = true
}

function saveAdjust() {
  const v = parseFloat(adjustValue.value)
  if (isNaN(v)) {
    showToast('请输入有效余额')
    return
  }
  adjustCardBalance(adjustCard.value.id, v)
  adjustOpen.value = false
  showToast('已校正')
}

// ===== 借出款 CRUD =====
const recOpen = ref(false)
const recEditingId = ref(null)
const recEditing = ref(null)
const recForm = reactive({ name: '', principal: '', outstanding: '', note: '' })

function openRecForm(rec = null) {
  recEditingId.value = rec ? rec.id : null
  recEditing.value = rec
  Object.assign(recForm, {
    name: rec ? rec.name : '',
    principal: rec ? String(rec.principal) : '',
    outstanding: rec ? String(rec.outstanding) : '',
    note: rec ? (rec.note || '') : ''
  })
  recOpen.value = true
}

function saveRecForm() {
  if (!recForm.name.trim()) {
    showToast('请填写借款人')
    return
  }
  const principal = parseFloat(recForm.principal) || 0
  const outstanding = recForm.outstanding === '' ? principal : (parseFloat(recForm.outstanding) || 0)
  const data = {
    name: recForm.name.trim(),
    principal,
    outstanding,
    note: recForm.note.trim()
  }
  if (recEditingId.value) {
    updateReceivable(recEditingId.value, data)
    showToast('已保存')
  } else {
    addReceivable(data)
    showToast('已添加')
  }
  recOpen.value = false
}

function removeRec(rec) {
  const id = typeof rec === 'string' ? rec : rec.id
  if (!confirm('确定删除此借出款吗？')) return
  deleteReceivable(id)
  recOpen.value = false
  showToast('已删除')
}
</script>

<style scoped>
.pressure-head {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 8px 0;
}
.pressure-score {
  font-size: 44px;
  font-weight: 700;
  line-height: 1;
  min-width: 72px;
  text-align: center;
}
.pressure-meta {
  flex: 1;
  min-width: 0;
}
.pressure-tier {
  font-size: 15px;
  font-weight: 600;
  margin-bottom: 8px;
}
.pressure-bar {
  position: relative;
  height: 12px;
  border-radius: 999px;
  overflow: hidden;
  background: #e5e7eb;
}
.pressure-zones {
  position: absolute;
  inset: 0;
  display: flex;
  opacity: 0.35;
}
.pressure-zones div:nth-child(1) { background: #34c759; }
.pressure-zones div:nth-child(2) { background: #f59e0b; }
.pressure-zones div:nth-child(3) { background: #ff3b30; }
.pressure-fill {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  border-radius: 999px;
  opacity: 0.9;
  transition: width 0.2s ease;
}
.pressure-dims {
  margin-top: 12px;
  border-top: 1px solid rgba(128, 128, 128, 0.2);
  padding-top: 10px;
}
.pressure-dim {
  margin-bottom: 10px;
}
</style>
