<template>
  <div class="page">
    <!-- 外观与隐私（M6） -->
    <div class="card">
      <div class="section-title">🎨 外观与隐私</div>
      <div class="field">
        <label>主题模式</label>
        <div class="seg-row">
          <button
            v-for="t in themeOptions"
            :key="t.value"
            class="seg-btn"
            :class="{ active: (state.settings.theme || 'auto') === t.value }"
            @click="setTheme(t.value)"
          >{{ t.label }}</button>
        </div>
      </div>
      <div class="card-row">
        <div>
          <div class="row-label">金额隐私遮罩</div>
          <div class="muted" style="font-size: 12px; margin-top: 2px">
            开启后所有金额自动打码，公共场合防偷窥
          </div>
        </div>
        <button class="seg-btn" :class="{ active: state.settings.privacyMask }" @click="toggleMask">
          {{ state.settings.privacyMask ? '已开启 🙈' : '已关闭 👁️' }}
        </button>
      </div>
    </div>

    <!-- 固定扣费（M6：与自动扣款合并，统一管理 + 增删改） -->
    <div class="card">
      <div class="section-title">
        <span>🔁 固定扣费（硬性支出）</span>
        <button class="btn-link" @click="openFee()">+ 添加</button>
      </div>

      <div v-if="feeList.length === 0" class="muted">暂无固定扣费</div>

      <div
        v-for="r in feeList"
        :key="r.id"
        class="item"
        style="margin-bottom: 8px"
        @click="openFee(r)"
      >
        <div class="item-head">
          <div class="item-main">
            <div class="item-name">{{ r.name }}{{ r.enabled ? '' : '（已停用）' }}</div>
            <div class="item-meta">
              每月 {{ r.day }} 日 · 从「{{ cardName(r.cardId) }}」扣 ·
              {{ r.needConfirm ? '通知确认后记账' : '自动记账' }}
            </div>
          </div>
          <div class="item-value" style="color: #ef4d5a">-{{ fmt(r.amount) }}</div>
        </div>
      </div>

      <div v-if="feeList.length > 0" class="card-row">
        <span class="row-label">每月合计</span>
        <span class="row-value">{{ fmt(totals.fixedFees) }}</span>
      </div>
      <div class="muted" style="margin-top: 6px">
        到扣款日将自动在记账账本记一笔支出并扣减卡余额；已计入每月可支配测算
      </div>
    </div>

    <!-- 每月资金 -->
    <div class="card">
      <div class="section-title">每月资金</div>
      <div class="field">
        <label>每月工资（元）</label>
        <input v-model="form.monthlyIncome" type="number" inputmode="decimal">
      </div>
      <div class="field">
        <label>每月生活费（元）</label>
        <input v-model="form.monthlyExpense" type="number" inputmode="decimal">
      </div>
      <div class="field">
        <label>预备役月收入（元，每月28日固定到账）</label>
        <input v-model="form.didiIncome" type="number" inputmode="decimal">
      </div>
      <div class="field">
        <label>初始备用存款（元）</label>
        <input v-model="form.initialSavings" type="number" inputmode="decimal">
      </div>
      <div class="field">
        <label>应急储备底线（元，原则上不动用）</label>
        <input v-model="form.emergencyReserve" type="number" inputmode="decimal">
      </div>
      <div class="field">
        <label>计划起始月</label>
        <input v-model="form.startDate" type="date">
      </div>
      <div class="card-row">
        <span class="row-label">当前生效的月可支配</span>
        <span class="row-value">{{ fmt(totals.disposable) }}</span>
      </div>
      <button class="btn btn-primary" @click="saveSettingsForm">保存设置</button>
    </div>

    <!-- 工资/定时收入设置（M5 接入自动记账） -->
    <div class="card">
      <div class="section-title">💰 工资与定时收入</div>
      <div v-if="salaryRules.length === 0" class="muted">暂无规则</div>
      <div v-for="r in salaryRules" :key="r.id" class="item" style="margin-bottom: 8px">
        <div class="item-head">
          <div class="item-main">
            <div class="item-name">{{ r.name }}{{ r.enabled ? '' : '（已停用）' }}</div>
            <div class="item-meta">
              每月 {{ r.payDay }} 日 · 发到「{{ cardName(r.cardId) }}」 ·
              {{ r.needConfirm ? '通知确认后记账' : '自动记账' }}
            </div>
          </div>
          <div class="item-value">{{ fmt(r.amount) }}</div>
        </div>
      </div>
      <div class="muted" style="margin-top: 6px">
        到发薪日将弹通知确认后自动记入账本（自动调度 M5 上线）
      </div>
    </div>

    <!-- 联动设置（M4） -->
    <div class="card">
      <div class="section-title">🔗 联动设置</div>
      <div class="field">
        <label>债务还款日联动模式</label>
        <select v-model="linkageForm.debtAutoRecord">
          <option value="confirm">确认后记账（推荐）</option>
          <option value="remind-only">仅提醒，手动记</option>
          <option value="auto">全自动记账</option>
        </select>
      </div>
      <div class="field">
        <label>还款日前提醒天数</label>
        <input v-model="linkageForm.reminderDaysBefore" type="number" inputmode="numeric">
      </div>
      <button class="btn btn-primary" @click="saveLinkage">保存联动设置</button>
      <div class="muted" style="margin-top: 6px">
        「确认后记账」：还款日打开 App 时，记账页顶部会出现一键记账横幅；后台定时提醒将在 M5 接入系统通知
      </div>
    </div>

    <!-- 服务器同步（S2） -->
    <div class="card">
      <div class="section-title">☁️ 服务器同步</div>
      <template v-if="!srv.token">
        <div class="field">
          <label>服务器地址</label>
          <input v-model="srvForm.url" type="url" inputmode="url" :placeholder="DEFAULT_SYNC_URL">
        </div>
        <div class="field">
          <label>用户名</label>
          <input v-model="srvForm.username" type="text" autocomplete="username">
        </div>
        <div class="field">
          <label>密码（至少 6 位）</label>
          <input v-model="srvForm.password" type="password" autocomplete="current-password">
        </div>
        <div class="seg-row">
          <button class="seg-btn" :disabled="syncStatus.busy" @click="onRegister">注册并绑定</button>
          <button class="seg-btn" :disabled="syncStatus.busy" @click="onLogin">登录</button>
        </div>
        <div class="muted" style="margin-top: 6px">
          首次使用请「注册并绑定」；另一台设备用同一账号「登录」后点「立即同步」即可双向同步
        </div>
      </template>
      <template v-else>
        <div class="card-row">
          <span class="row-label">账号</span>
          <span class="row-value">{{ srv.username }}</span>
        </div>
        <div class="card-row">
          <span class="row-label">服务器</span>
          <span class="row-value" style="font-size: 13px">{{ srv.url }}</span>
        </div>
        <div class="card-row">
          <span class="row-label">上次同步</span>
          <span class="row-value">{{ srv.lastSync ? lastSyncLabel(srv.lastSync) : '从未同步' }}</span>
        </div>
        <div class="card-row">
          <div>
            <div class="row-label">自动同步</div>
            <div class="muted" style="font-size: 12px; margin-top: 2px">数据变化后数秒内自动推拉</div>
          </div>
          <button class="seg-btn" :class="{ active: srv.autoSync !== false }" @click="toggleAutoSync">
            {{ srv.autoSync !== false ? '已开启' : '已关闭' }}
          </button>
        </div>
        <button class="btn btn-primary" :disabled="syncStatus.busy" @click="onSyncNow">
          {{ syncStatus.busy ? '同步中…' : '立即同步' }}
        </button>
        <button class="btn btn-secondary" @click="onLogout">退出登录（保留本机数据）</button>
      </template>
    </div>

    <!-- 数据管理 -->
    <div class="card">
      <div class="section-title">数据管理</div>
      <button class="btn btn-secondary" @click="onBackupNow">立即备份（保留最近 10 份）</button>
      <button class="btn btn-secondary" @click="openBackups">从备份恢复</button>
      <button class="btn btn-secondary" @click="exportJSON">导出数据（JSON）</button>
      <button class="btn btn-secondary" @click="csvInput.click()">导入债务总账本（CSV）</button>
      <button class="btn btn-secondary" @click="fileInput.click()">导入数据（JSON，全量覆盖）</button>
      <button class="btn btn-danger" @click="onReset">重置数据</button>
      <input
        ref="fileInput"
        type="file"
        accept=".json"
        style="display: none"
        @change="onImport"
      >
      <input
        ref="csvInput"
        type="file"
        accept=".csv"
        style="display: none"
        @change="onImportCsv"
      >
      <div class="muted" style="margin-top: 6px">
        CSV 需包含表头：债务名称 / 类型 / 剩余本金 / 剩余期数 / 每期还款 / 扣款日；支持 UTF-8 与 GBK 编码
      </div>
    </div>

    <!-- 关于 -->
    <div class="card">
      <div class="section-title">关于</div>
      <div class="muted">个人财务管家（离线记账 · 债务消除）</div>
      <div class="muted" style="margin-top: 4px">
        数据默认仅保存在本机 App 私有目录；开启「服务器同步」后才会上传到你自行部署的同步服务器
      </div>
      <div class="muted" style="margin-top: 4px">版本 v3.0.0（Vue 3 + Tauri 2 + Rust）</div>
    </div>

    <!-- 备份恢复列表 -->
    <BaseModal :open="backupsOpen" title="从备份恢复" @close="backupsOpen = false">
      <div v-if="backupsLoading" class="muted">加载中…</div>
      <div v-else-if="backups.length === 0" class="muted">暂无备份，请先「立即备份」</div>
      <div
        v-for="b in backups"
        :key="b"
        class="item"
        style="margin-bottom: 8px"
      >
        <div class="item-head">
          <div class="item-main">
            <div class="item-icon">🗂️</div>
            <div>
              <div class="item-name">{{ backupLabel(b) }}</div>
              <div class="item-meta">{{ b }}</div>
            </div>
          </div>
          <button class="btn-link" @click="onRestore(b)">恢复</button>
        </div>
      </div>
      <div class="muted" style="margin-top: 6px">
        恢复会覆盖当前全部数据（债务/账本/卡片/设置），建议先「立即备份」
      </div>
    </BaseModal>

    <!-- 固定扣费编辑 -->
    <BaseModal
      :open="feeOpen"
      :title="feeEditingId ? '编辑扣费项' : '添加扣费项'"
      @close="feeOpen = false"
      @save="saveFeeItem"
    >
      <div class="field">
        <label>名称</label>
        <input v-model="feeForm.name" type="text" placeholder="例如：视频会员">
      </div>
      <div class="field">
        <label>每月金额（元）</label>
        <input v-model="feeForm.amount" type="number" inputmode="decimal" placeholder="0.00">
      </div>
      <div class="field">
        <label>扣款日（每月几号）</label>
        <input v-model="feeForm.day" type="number" inputmode="numeric" placeholder="5">
      </div>
      <div class="field">
        <label>扣款卡</label>
        <select v-model="feeForm.cardId">
          <option value="">未设置（记账时默认第一张卡）</option>
          <option v-for="c in cards" :key="c.id" :value="c.id">
            {{ c.name }}（余额 {{ fmt(c.balance) }}）
          </option>
        </select>
      </div>
      <div class="field">
        <label>记账方式</label>
        <select v-model="feeForm.needConfirm">
          <option :value="false">自动记账（到日自动记入账本）</option>
          <option :value="true">通知确认后记账</option>
        </select>
      </div>
      <div class="field">
        <label>
          <input v-model="feeForm.enabled" type="checkbox" style="width: auto">
          启用此扣费项（停用后不计入每月合计）
        </label>
      </div>

      <template #footer>
        <button v-if="feeEditingId" class="btn btn-danger" @click="removeFeeItem">删除此扣费项</button>
      </template>
    </BaseModal>
  </div>
</template>

<script setup>
import { ref, reactive, computed } from 'vue'
import BaseModal from './BaseModal.vue'
import {
  state,
  totals,
  updateSettings,
  exportJSON,
  importJSON,
  resetAll,
  forceUpdate,
  saveAutoDeduction,
  deleteAutoDeduction,
  importCsvDebts,
  decodeCsvFile,
  backupNow,
  getBackups,
  restoreFromBackup,
  syncNow,
  serverRegister,
  serverLogin,
  serverLogout,
  syncStatus
} from '../store'
import { formatMoney } from '../lib/data'
import { DEFAULT_SYNC_URL } from '../lib/api'
import { showToast } from '../lib/toast'

const fmt = formatMoney
const fileInput = ref(null)
const csvInput = ref(null)

// ===== 外观与隐私（M6） =====
const themeOptions = [
  { value: 'auto', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' }
]
function setTheme(v) {
  updateSettings({ theme: v })
  showToast(v === 'auto' ? '主题：跟随系统' : v === 'dark' ? '主题：深色' : '主题：浅色')
}
function toggleMask() {
  state.settings.privacyMask = !state.settings.privacyMask
}

// ===== 备份强化（M6） =====
const backupsOpen = ref(false)
const backups = ref([])
const backupsLoading = ref(false)

async function onBackupNow() {
  try {
    const name = await backupNow()
    showToast('已备份' + (name === 'browser-download' ? '（已下载 JSON）' : '：' + name))
  } catch (e) {
    showToast('备份失败：' + e.message)
  }
}

async function openBackups() {
  backupsOpen.value = true
  backupsLoading.value = true
  try {
    backups.value = await getBackups()
  } catch (e) {
    backups.value = []
  }
  backupsLoading.value = false
}

function backupLabel(name) {
  const m = name.match(/finance_(\d{10,})\.json/)
  if (!m) return name
  const d = new Date(parseInt(m[1], 10) * 1000)
  const pad = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

async function onRestore(name) {
  if (!confirm('恢复该备份将覆盖当前全部数据，确定继续？')) return
  try {
    await restoreFromBackup(name)
    backupsOpen.value = false
    showToast('已从备份恢复')
  } catch (e) {
    showToast('恢复失败：' + e.message)
  }
}

// ===== CSV 导入债务总账本（M6） =====
async function onImportCsv(e) {
  const file = e.target.files && e.target.files[0]
  if (!file) return
  try {
    if (!confirm('导入将覆盖现有全部债务（卡片/账本/设置保留），继续？')) return
    const text = await decodeCsvFile(file)
    const r = importCsvDebts(text)
    showToast(`已导入 ${r.imported} 笔债务` + (r.scheduleKept ? `（${r.scheduleKept} 笔沿用逐期表）` : '') + (r.skipped ? `，跳过待出账 ${r.skipped} 行` : ''))
  } catch (err) {
    showToast('导入失败：' + err.message)
  }
  e.target.value = ''
}

// ===== 工资/定时收入规则展示 =====
const salaryRules = computed(() => state.settings.salaryRules || [])
function cardName(id) {
  const c = (state.cards || []).find(c => c.id === id)
  return c ? c.name : '未设置'
}

// ===== 固定扣费（M6：统一到自动扣款规则，支持增删改） =====
const cards = computed(() => state.cards || [])
const feeList = computed(() => state.settings.autoDeductions || [])
const feeOpen = ref(false)
const feeEditingId = ref(null)
const feeForm = reactive({ name: '', amount: '', day: 5, cardId: '', needConfirm: false, enabled: true })

function openFee(rule = null) {
  feeEditingId.value = rule ? rule.id : null
  Object.assign(feeForm, {
    name: rule ? rule.name : '',
    amount: rule ? String(rule.amount) : '',
    day: rule ? (rule.day || 5) : 5,
    cardId: rule ? (rule.cardId || '') : '',
    needConfirm: rule ? !!rule.needConfirm : false,
    enabled: rule ? rule.enabled !== false : true
  })
  feeOpen.value = true
}

function saveFeeItem() {
  if (!feeForm.name.trim()) {
    showToast('请填写名称')
    return
  }
  saveAutoDeduction({
    id: feeEditingId.value || undefined,
    name: feeForm.name.trim(),
    amount: parseFloat(feeForm.amount) || 0,
    day: parseInt(feeForm.day, 10) || 5,
    cardId: feeForm.cardId || null,
    needConfirm: !!feeForm.needConfirm,
    enabled: !!feeForm.enabled,
    category: (state.settings.autoDeductions || []).find(r => r.id === feeEditingId.value)?.category || '订阅会员'
  })
  feeOpen.value = false
  showToast('已保存')
}

function removeFeeItem() {
  if (!feeEditingId.value) return
  if (!confirm('确定删除此扣费项吗？删除后到扣款日不再自动记账。')) return
  deleteAutoDeduction(feeEditingId.value)
  feeOpen.value = false
  showToast('已删除')
}

// ===== 联动设置 =====
const linkageForm = reactive({
  debtAutoRecord: (state.settings.linkage && state.settings.linkage.debtAutoRecord) || 'confirm',
  reminderDaysBefore: (state.settings.linkage && state.settings.linkage.reminderDaysBefore) || 1
})
function saveLinkage() {
  updateSettings({
    linkage: {
      debtAutoRecord: linkageForm.debtAutoRecord,
      reminderDaysBefore: parseInt(linkageForm.reminderDaysBefore, 10) || 1
    }
  })
  showToast('联动设置已保存')
}

// ===== 设置 =====
const form = reactive({
  monthlyIncome: state.settings.monthlyIncome,
  monthlyExpense: state.settings.monthlyExpense,
  didiIncome: state.settings.didiIncome,
  initialSavings: state.settings.initialSavings,
  emergencyReserve: state.settings.emergencyReserve,
  startDate: state.settings.startDate
})

function saveSettingsForm() {
  updateSettings({
    monthlyIncome: parseFloat(form.monthlyIncome) || 0,
    monthlyExpense: parseFloat(form.monthlyExpense) || 0,
    didiIncome: parseFloat(form.didiIncome) || 0,
    initialSavings: parseFloat(form.initialSavings) || 0,
    emergencyReserve: parseFloat(form.emergencyReserve) || 0,
    startDate: form.startDate || state.settings.startDate
  })
  showToast('设置已保存')
}

// ===== 服务器同步（S2） =====
const srv = state.settings.server
const srvForm = reactive({
  url: srv.url || DEFAULT_SYNC_URL,
  username: srv.username || '',
  password: ''
})

async function onRegister() {
  if (!srvForm.url.trim() || !srvForm.username.trim() || !srvForm.password) {
    showToast('请填写服务器地址、用户名和密码')
    return
  }
  try {
    await serverRegister(srvForm.url, srvForm.username.trim(), srvForm.password)
    showToast('注册成功，开始首次同步…')
    await syncNow()
    showToast('首次同步完成')
  } catch (e) {
    showToast('注册失败：' + e.message)
  }
}

async function onLogin() {
  if (!srvForm.url.trim() || !srvForm.username.trim() || !srvForm.password) {
    showToast('请填写服务器地址、用户名和密码')
    return
  }
  try {
    await serverLogin(srvForm.url, srvForm.username.trim(), srvForm.password)
    showToast('登录成功，开始同步…')
    await syncNow()
    showToast('同步完成')
  } catch (e) {
    showToast('登录失败：' + e.message)
  }
}

async function onSyncNow() {
  try {
    await syncNow()
    showToast('同步完成')
  } catch (e) {
    showToast('同步失败：' + e.message)
  }
}

function toggleAutoSync() {
  srv.autoSync = srv.autoSync === false
}

function onLogout() {
  if (!confirm('退出后不再自动同步（本机数据保留），确定？')) return
  serverLogout()
  srvForm.password = ''
  showToast('已退出登录')
}

function lastSyncLabel(iso) {
  const d = new Date(iso)
  const pad = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

// ===== 数据管理 =====
async function onImport(e) {
  const file = e.target.files && e.target.files[0]
  if (!file) return
  try {
    await importJSON(file)
    showToast('数据已导入')
  } catch (err) {
    showToast('导入失败：' + err.message)
  }
  e.target.value = ''
}

function onReset() {
  if (!confirm('确定要重置所有数据吗？此操作不可恢复！')) return
  resetAll()
  showToast('已重置为初始数据')
}

async function onForceUpdate() {
  showToast('正在检查更新…')
  await forceUpdate()
}
</script>

<style scoped>
.seg-row {
  display: flex;
  gap: 8px;
}

.seg-btn {
  flex: 1;
  border: 1px solid var(--glass-edge);
  border-radius: 12px;
  padding: 9px 6px;
  font-size: 14px;
  font-weight: 600;
  font-family: inherit;
  color: var(--muted);
  background: var(--chip);
  -webkit-backdrop-filter: blur(8px);
  backdrop-filter: blur(8px);
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}

.seg-btn.active {
  color: #fff;
  background: linear-gradient(135deg, #4f7cff 0%, #7e60f5 100%);
  border-color: transparent;
  box-shadow: 0 4px 12px rgba(79, 124, 255, 0.35);
}
</style>
