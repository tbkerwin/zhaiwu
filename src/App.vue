<template>
  <div class="safe-top"></div>

  <header class="app-header">
    <h1 class="app-title">
      个人财务管家<span class="app-version">v{{ APP_VERSION }}</span>
    </h1>
    <div style="display: flex; align-items: center">
      <button class="icon-btn" :title="state.settings.privacyMask ? '显示金额' : '隐藏金额'"
        @click="togglePrivacy">
        <svg v-if="!state.settings.privacyMask" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>
        </svg>
        <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/>
        </svg>
      </button>
      <button class="icon-btn" @click="active = 'profile'">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>
        </svg>
      </button>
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
      <span class="tab-icon">
        <!-- 记账 -->
        <svg v-if="tab.id === 'ledger'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>
        </svg>
        <!-- 负债 -->
        <svg v-else-if="tab.id === 'debts'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <rect x="1" y="4" width="22" height="16" rx="3"/><line x1="1" y1="10" x2="23" y2="10"/>
        </svg>
        <!-- 资产 -->
        <svg v-else-if="tab.id === 'assets'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M21 12V7H5a2 2 0 0 1 0-4h14v4"/><path d="M3 5v14a2 2 0 0 0 2 2h16v-5"/><path d="M18 12a2 2 0 0 0 0 4h4v-4h-4z"/>
        </svg>
        <!-- 我的 -->
        <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>
        </svg>
      </span>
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
  { id: 'ledger', label: '记账' },
  { id: 'debts', label: '负债' },
  { id: 'assets', label: '资产' },
  { id: 'profile', label: '我的' }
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
