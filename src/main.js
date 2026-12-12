import { createApp } from 'vue'
import App from './App.vue'
import './style.css'
import { initStore } from './store'

// 先从 Rust/本地持久层水合数据，再挂载应用
initStore()
  .catch(err => console.error('初始化数据失败：', err))
  .finally(() => {
    createApp(App).mount('#app')
  })
