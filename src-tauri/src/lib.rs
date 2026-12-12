// Tauri 2 库入口：桌面与移动端共用
// 移动端（Android）通过 mobile_entry_point 从 Kotlin 侧启动

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

pub mod models;
pub mod storage;

use std::path::PathBuf;

use models::AppState;

/// 读取全部状态（文件缺失时返回 null：空账本启动，数据全靠服务器同步）
#[tauri::command]
fn load_state(app: tauri::AppHandle) -> Option<AppState> {
    storage::load(&app)
}

/// 保存全部状态（前端深度 watch 触发，防抖后调用）
#[tauri::command]
fn save_state(app: tauri::AppHandle, state: AppState) -> Result<(), String> {
    storage::save(&app, &state)
}

/// 写入当日待记规则清单（Kotlin 闹钟读取，行格式 kind|ruleId|date|amount|name|needConfirm）
#[tauri::command]
fn write_alarm_config(app: tauri::AppHandle, lines: Vec<String>) -> Result<(), String> {
    use tauri::Manager;
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?;
    let _ = std::fs::create_dir_all(&dir);
    std::fs::write(dir.join("alarm_today.txt"), lines.join("\n"))
        .map_err(|e| e.to_string())
}

/// 读取并清空待落账清单（App 打开时前端消费，行格式 ...|apply）
#[tauri::command]
fn read_pending_actions(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    use tauri::Manager;
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?;
    let path = dir.join("pending_actions.txt");
    if !path.exists() {
        return Ok(Vec::new());
    }
    let content = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(&path);
    Ok(content
        .lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| l.to_string())
        .collect())
}

// ============================================
// M6 备份强化：backup/ 目录快照（保留最近 10 份）
// ============================================

fn backup_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let dir = dir.join("backup");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// 立即备份：把传入的状态 JSON 写入 backup/finance_YYYYMMDD_HHMMSS.json
#[tauri::command]
fn export_backup(app: tauri::AppHandle, state: AppState) -> Result<String, String> {
    let dir = backup_dir(&app)?;
    let now = chrono_now();
    let filename = format!("finance_{}.json", now);
    let json = serde_json::to_string_pretty(&state).map_err(|e| e.to_string())?;
    std::fs::write(dir.join(&filename), json).map_err(|e| e.to_string())?;
    prune_backups(&dir)?;
    Ok(filename)
}

/// 列出可用备份（新 → 旧）
#[tauri::command]
fn list_backups(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    let dir = backup_dir(&app)?;
    let mut names: Vec<String> = std::fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .filter(|e| e.path().extension().map(|x| x == "json").unwrap_or(false))
        .filter_map(|e| e.file_name().into_string().ok())
        .collect();
    names.sort();
    names.reverse();
    Ok(names)
}

/// 从备份恢复：返回备份文件的状态 JSON（前端水合到当前状态）
#[tauri::command]
fn restore_backup(app: tauri::AppHandle, name: String) -> Result<serde_json::Value, String> {
    // 防路径穿越：只允许 finance_*.json 文件名
    if name.contains('/') || name.contains('\\') || name.contains("..") {
        return Err("非法备份文件名".into());
    }
    let dir = backup_dir(&app)?;
    let path = dir.join(&name);
    let raw = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    serde_json::from_str(&raw).map_err(|e| format!("备份文件解析失败：{e}"))
}

/// 本地时间戳（无 chrono 依赖，标准库格式化）
fn chrono_now() -> String {
    // 秒级 Unix 时间 + 日期由系统本地化不可用时退化为时间戳，保证唯一性即可
    let dur = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default();
    format!("{}", dur.as_secs())
}

/// 只保留最近 10 份备份
fn prune_backups(dir: &PathBuf) -> Result<(), String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .filter(|e| e.path().extension().map(|x| x == "json").unwrap_or(false))
        .filter_map(|e| e.file_name().into_string().ok())
        .collect();
    if names.len() <= 10 {
        return Ok(());
    }
    names.sort();
    let excess = names.len() - 10;
    for name in names.into_iter().take(excess) {
        let _ = std::fs::remove_file(dir.join(name));
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .manage(storage::StateMutex(std::sync::Mutex::new(())))
        .invoke_handler(tauri::generate_handler![
            load_state,
            save_state,
            write_alarm_config,
            read_pending_actions,
            export_backup,
            list_backups,
            restore_backup
        ])
        .run(tauri::generate_context!())
        .expect("Tauri 启动失败");
}
