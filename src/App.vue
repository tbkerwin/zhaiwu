<template>
  <div class="safe-top"></div>

  <header class="app-header">
    <h1 class="app-title">
      个人财务管家<span class="app-version">v{{ APP_VERSION }}</span>
    </h1>
    <div>
      <button class="icon-btn" :title="state.settings.privacyMask ? '显示金额' : '隐藏金额'"
        @click="togglePrivacy">
        {{ state.settings.privacyMask ? '🙈' : '👁️' }}
      </button>
      <button class="icon-btn" @click="active = 'profile'">⚙️</button>
    </div>
  </header>

  <main class="app-main">
    <TabLedger v-if="active === 'ledger'" />
    <TabDebts v-else-if="active === 'debts'" />
    <TabAssets v-else-if="active === 'assets'" />
    <TabProfile v-else-if="active === 'profile'" />
  </main>

  <nav class="tab-bar">
    <button
      v-for="tab in tabs"
      :key="tab.id"
      class="tab-btn"
      :class="{ active: active === tab.id }"
      @click="active = tab.id"
    >
      <span class="tab-icon">{{ tab.icon }}</span>
      <span>{{ tab.label }}</span>
    </button>
  </nav>

  <div v-if="toastText" class="toast">{{ toastText }}</div>
  <div v-if="errorText" class="error-banner">出错了：{{ errorText }}</div>
</template>

<script setup>
import { ref, watch, onMounted, onUnmounted, onErrorCaptured } from 'vue'
import { toastText } from './lib/toast'
import { state } from './store'
import TabLedger from './components/TabLedger.vue'
import TabDebts from './components/TabDebts.vue'
import TabAssets from './components/TabAssets.vue'
import TabProfile from './components/TabProfile.vue'

const APP_VERSION = '3.0.0'

// 四大导航：记账 / 负债 / 资产管理 / 我的
const tabs = [
  { id: 'ledger', label: '记账', icon: '✏️' },
  { id: 'debts', label: '负债', icon: '💳' },
  { id: 'assets', label: '资产', icon: '🏦' },
  { id: 'profile', label: '我的', icon: '👤' }
]

const active = ref('ledger')
const errorText = ref('')

// ===== 主题：跟随设置（auto / light / dark），auto 跟随系统 =====
const media = window.matchMedia('(prefers-color-scheme: dark)')
function applyTheme() {
  const t = state.settings.theme || 'auto'
  const dark = t === 'dark' || (t === 'auto' && media.matches)
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light')
}
watch(() => state.settings.theme, applyTheme, { immediate: true })
const onSysTheme = () => { if ((state.settings.theme || 'auto') === 'auto') applyTheme() }

// ===== 隐私遮罩：一键给所有金额打码 =====
watch(() => state.settings.privacyMask, v => {
  document.body.classList.toggle('privacy', !!v)
}, { immediate: true })

function togglePrivacy() {
  state.settings.privacyMask = !state.settings.privacyMask
}

// 渲染异常直接显示在页面顶部，避免「白屏却不知道原因」
onErrorCaptured(err => {
  errorText.value = err && err.message ? err.message : String(err)
  return false
})

onMounted(() => {
  media.addEventListener('change', onSysTheme)
  window.addEventListener('error', e => {
    errorText.value = e.message || '未知错误'
  })
  window.addEventListener('unhandledrejection', e => {
    const r = e.reason
    errorText.value = (r && (r.message || r)) || '未知异步错误'
  })
})

onUnmounted(() => {
  media.removeEventListener('change', onSysTheme)
})
</script>
