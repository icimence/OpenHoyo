//! 复用原版 users.db，不迁移目录、不在自定义路径失联时建立另一份数据库。
//! 任一步失败都在启动账号恢复、资源同步和提醒任务之前返回。

use crate::response::{ApiError, ApiResult};
use crate::{gacha, game_record, reminders, service, state::AppState, static_res, store};
use rusqlite::{Connection, OpenFlags};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

#[derive(Default)]
pub struct Gate(Mutex<()>);

fn storage_error(error: rusqlite::Error) -> ApiError {
    // SQLite 的原始错误可能包含路径或记录字段，只记录数据库错误类别。
    log::warn!(
        "[startup] SQLite 初始化失败 code={:?}",
        error.sqlite_error_code()
    );
    ApiError::retcode(
        -63,
        "原数据库无法打开或未通过检查。请确认目录可读写、磁盘空间充足，并关闭其他实例后重试。",
    )
}

fn open_data(default_dir: &Path) -> ApiResult<(PathBuf, Connection)> {
    std::fs::create_dir_all(default_dir)
        .map_err(|_| ApiError::retcode(-60, "应用数据目录不可用，请检查磁盘与目录权限。"))?;
    let dir = static_res::resolve_data_dir(default_dir)?;
    let path = dir.join("users.db");
    let existing = path
        .try_exists()
        .map_err(|_| ApiError::retcode(-62, "无法读取原来的 users.db，请检查数据目录权限。"))?;
    let flags = if existing {
        // 禁止 SQLite 在检查与打开之间文件刚好消失时重建空库。
        OpenFlags::SQLITE_OPEN_READ_WRITE
    } else {
        let remnants = ["users.db-wal", "users.db-shm", "users.db-journal", "static"];
        if dir != default_dir
            || path.is_symlink()
            || remnants
                .iter()
                .any(|p| dir.join(p).try_exists().unwrap_or(true))
        {
            return Err(ApiError::retcode(
                -62,
                "检测到原数据目录，但找不到 users.db。请恢复原数据库及其配套文件后重试。",
            ));
        }
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE
    };
    let mut db = Connection::open_with_flags(path, flags).map_err(storage_error)?;
    let tx = db.transaction().map_err(storage_error)?;
    if existing {
        let check: String = tx
            .query_row("PRAGMA quick_check(1)", [], |row| row.get(0))
            .map_err(storage_error)?;
        let known: bool = tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='users')",
                [],
                |row| row.get(0),
            )
            .map_err(storage_error)?;
        if check != "ok" || !known {
            return Err(ApiError::retcode(
                -63,
                "原数据库不完整或格式不匹配。请检查 users.db，保留原文件并恢复可用副本后重试。",
            ));
        }
    }
    store::init(&tx).map_err(storage_error)?;
    reminders::init(&tx).map_err(storage_error)?;
    gacha::init_tables(&tx).map_err(storage_error)?;
    game_record::init_tables(&tx).map_err(storage_error)?;
    tx.commit().map_err(storage_error)?;
    static_res::cleanup_after_move(&db, &dir);
    Ok((dir, db))
}

pub(crate) fn prepare(app: &AppHandle) -> ApiResult<()> {
    let gate = app.state::<Gate>();
    let _guard = gate
        .0
        .lock()
        .map_err(|_| ApiError::retcode(-60, "存储初始化异常，请重启应用。"))?;
    if app.try_state::<AppState>().is_some() {
        return Ok(());
    }
    let default_dir = app
        .path()
        .app_data_dir()
        .map_err(|_| ApiError::retcode(-60, "无法获取应用数据目录。"))?;
    let (dir, conn) = open_data(&default_dir)?;
    log::info!("[startup] 数据目录已就绪，默认位置={}", dir == default_dir);
    app.manage(static_res::StaticRes::new(dir, default_dir, &conn));
    app.manage(AppState::new(conn));
    app.manage(reminders::ReminderGate::default());
    reminders::start(app.clone());
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let state = handle.state::<AppState>();
        service::startup_resume(&state, &handle).await;
    });
    tauri::async_runtime::spawn(static_res::auto_sync(app.clone()));
    Ok(())
}

/// 正常启动时仅查询就绪状态，外接磁盘恢复后可原地重试。不会启动重复的后台任务。
#[tauri::command]
pub async fn ensure_storage(app: AppHandle) -> ApiResult<()> {
    log::info!("[startup] 检查数据目录与数据库");
    let result = prepare(&app);
    match &result {
        Ok(()) => log::info!("[startup] 存储检查成功"),
        Err(e) => log::warn!(
            "[startup] 存储检查失败 retcode={} message={}",
            e.code,
            e.message
        ),
    }
    result
}

#[cfg(test)]
mod tests;
