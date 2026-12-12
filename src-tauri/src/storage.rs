// ============================================
// 持久化：App 私有目录 state.json，原子写入
// ============================================

use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

use serde_json::Value;
use tauri::Manager;

use crate::models::AppState;

pub const STATE_VERSION: i64 = 8;

pub struct StateMutex(pub Mutex<()>);

fn state_path(app: &tauri::AppHandle) -> PathBuf {
    let dir = app
        .path()
        .app_data_dir()
        .expect("无法获取应用数据目录");
    let _ = fs::create_dir_all(&dir);
    dir.join("state.json")
}

/// 读取状态；文件不存在或损坏时返回种子数据
pub fn load(app: &tauri::AppHandle) -> AppState {
    let path = state_path(app);
    if let Ok(raw) = fs::read_to_string(&path) {
        match serde_json::from_str::<AppState>(&raw) {
            Ok(state) => return state,
            Err(e) => {
                eprintln!("state.json 解析失败，使用种子数据：{e}");
            }
        }
    }
    seed_state()
}

/// 原子写入：先写临时文件再 rename
pub fn save(app: &tauri::AppHandle, state: &AppState) -> Result<(), String> {
    let mutex = app.state::<StateMutex>();
    let _lock = mutex.0.lock().unwrap();
    let path = state_path(app);
    let tmp = path.with_extension("json.tmp");

    let json = serde_json::to_string_pretty(state).map_err(|e| e.to_string())?;
    fs::write(&tmp, json).map_err(|e| e.to_string())?;
    // Windows 上 rename 目标已存在会失败，先删除
    if path.exists() {
        fs::remove_file(&path).map_err(|e| e.to_string())?;
    }
    fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    Ok(())
}

/// 导出当前 state.json 的原始 JSON（前端「导出数据」兜底用）
pub fn raw_state(app: &tauri::AppHandle) -> Result<Value, String> {
    let path = state_path(app);
    let raw = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    serde_json::from_str(&raw).map_err(|e| e.to_string())
}

// ============================================
// 种子数据（2026-12-12 债务总账本）
// ============================================

const SEED_JSON: &str = include_str!("../seed/seed-2026-12-12.json");

pub fn seed_state() -> AppState {
    serde_json::from_str(SEED_JSON).expect("内置种子数据解析失败")
}
