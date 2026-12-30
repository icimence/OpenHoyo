//! 图像资源本地化（对应原版 GuideViewModel 的静态资源下载 + ImageCache + 数据文件夹设置）。
//!
//! 原版首启时从胡桃服务器下载分类 zip 包；本项目只使用米哈游官方资源，资源组改为：
//! - `wiki`：官方观测枢 wiki（api-static.mihoyo.com）的角色/武器图标，供祈愿记录使用
//! - `records`：官方计算器的全角色、技能、命座、武器、圣遗物，加上已同步的个人战绩配图
//!
//! 图片经自定义协议 `hoyoimg://` 提供：命中本地缓存直接返回，未命中且用户已同意缓存时
//! 从官方地址下载并落盘（对应原版"图片将要展示时自动尝试补全"）。下载只允许米哈游官方域名。
//!
//! 数据文件夹：默认 app_data_dir；用户可改到任意目录（原版 SetDataFolderCommand），
//! 位置写在默认目录下的 `data_location.json`，重启后生效。日志目录不随之移动（反馈中心依赖固定路径）。

mod plan;
use crate::response::{ApiError, ApiResult};
use crate::state::AppState;
use crate::store;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::http::{Request, Response, StatusCode};
use tauri::{AppHandle, Emitter, Manager, State};

const POINTER_FILE: &str = "data_location.json";
const DB_FILE: &str = "users.db";
const STATIC_DIR: &str = "static";

const META_ENABLED: &str = "static_cache_enabled";
const META_GROUPS: &str = "static_preload_groups";
const META_PAUSED: &str = "static_preload_paused";
const META_GUIDE_STEP: &str = "guide_step";
const META_PENDING_CLEANUP: &str = "data_folder_pending_cleanup";
const META_MOVE_VERSION: &str = "data_folder_move_version";
/// 引导完成后的步骤值（欢迎/数据文件夹/图像资源/下载/完成 = 0..4）
pub const GUIDE_COMPLETED: i64 = 4;

/// 只允许从这些米哈游官方域名下载图片
const OFFICIAL_HOST_SUFFIXES: &[&str] = &[
    ".mihoyo.com",
    ".hoyoverse.com",
    ".miyoushe.com",
    ".hoyolab.com",
];

const DOWNLOAD_CONCURRENCY: usize = 8;

// ---------------------------------------------------------------------------
// 数据文件夹
// ---------------------------------------------------------------------------

#[derive(serde::Serialize, serde::Deserialize)]
struct Pointer {
    dir: String,
}

/// 只有从未配置自定义目录时才使用默认位置。不能在磁盘断开时创建一个空库。
pub(crate) fn resolve_data_dir(default_dir: &Path) -> ApiResult<PathBuf> {
    let pointer = default_dir.join(POINTER_FILE);
    let raw = match std::fs::read_to_string(&pointer) {
        Ok(raw) => raw,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound && !pointer.is_symlink() => {
            return Ok(default_dir.to_path_buf());
        }
        Err(_) => {
            return Err(ApiError::retcode(
                -61,
                "无法读取数据位置配置，请检查 data_location.json 的读取权限。",
            ))
        }
    };
    let p: Pointer = serde_json::from_str(&raw).map_err(|_| {
        ApiError::retcode(
            -61,
            "数据位置配置损坏，请恢复原来的 data_location.json 后重试。",
        )
    })?;
    let dir = PathBuf::from(p.dir);
    if !dir.is_absolute() || !dir.join(DB_FILE).is_file() {
        return Err(ApiError::retcode(
            -62,
            "找不到自定义目录中的 users.db。请接回原磁盘或恢复原目录后重试。",
        ));
    }
    Ok(dir)
}

/// 上次迁移后遗留的旧目录数据：新库已就绪，删除旧库与旧缓存（只删本应用写入的文件，不删目录本身）
pub fn cleanup_after_move(conn: &rusqlite::Connection, current: &Path) {
    let Some(old) = store::meta_get(conn, META_PENDING_CLEANUP) else {
        return;
    };
    // 升级不能执行旧版遗留的清理任务。只有在本版本中明确迁移并重启才清理。
    if store::meta_get(conn, META_MOVE_VERSION).as_deref() != Some(env!("CARGO_PKG_VERSION")) {
        log::info!("[datafolder] 保留旧版本迁移前的数据与图片");
        return;
    }
    let old = PathBuf::from(old);
    if !same_path(&old, current) {
        for name in [DB_FILE, "users.db-wal", "users.db-shm"] {
            let _ = std::fs::remove_file(old.join(name));
        }
        let _ = std::fs::remove_dir_all(old.join(STATIC_DIR));
        log::info!("[datafolder] 已清理迁移前的旧数据");
    }
    let _ = conn.execute(
        "DELETE FROM meta WHERE key IN (?1, ?2)",
        [META_PENDING_CLEANUP, META_MOVE_VERSION],
    );
}

fn same_path(a: &Path, b: &Path) -> bool {
    let norm = |p: &Path| {
        std::fs::canonicalize(p)
            .unwrap_or_else(|_| p.to_path_buf())
            .to_string_lossy()
            .trim_end_matches(['\\', '/'])
            .to_lowercase()
    };
    norm(a) == norm(b)
}

fn is_inside(child: &Path, parent: &Path) -> bool {
    let c = std::fs::canonicalize(child).unwrap_or_else(|_| child.to_path_buf());
    let p = std::fs::canonicalize(parent).unwrap_or_else(|_| parent.to_path_buf());
    c.starts_with(&p)
}

// ---------------------------------------------------------------------------
// 运行时状态
// ---------------------------------------------------------------------------

pub struct StaticRes {
    pub data_dir: PathBuf,
    pub default_dir: PathBuf,
    enabled: AtomicBool,
    preload: Mutex<Vec<String>>,
    paused: AtomicBool,
    known_records: Mutex<HashSet<String>>,
    cancel: AtomicBool,
    downloading: AtomicBool,
    /// 下载进行中又有新记录入库：本轮结束后再补一次记录图片
    rerun_records: AtomicBool,
    client: reqwest::Client,
    wiki_index: Mutex<Option<HashMap<String, String>>>,
    /// 当前/最近一次下载各资源组的进度快照（标题栏「后台任务」初始化时读取）
    activity: Mutex<Vec<GroupProgress>>,
}

impl StaticRes {
    pub fn new(data_dir: PathBuf, default_dir: PathBuf, conn: &rusqlite::Connection) -> Self {
        let enabled = store::meta_get(conn, META_ENABLED).as_deref() == Some("1");
        let preload = store::meta_get(conn, META_GROUPS)
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_else(|| GROUPS.iter().map(|g| g.key.to_owned()).collect());
        Self {
            data_dir,
            default_dir,
            enabled: AtomicBool::new(enabled),
            preload: Mutex::new(preload),
            paused: AtomicBool::new(store::meta_get(conn, META_PAUSED).as_deref() == Some("1")),
            known_records: Mutex::new(HashSet::new()),
            cancel: AtomicBool::new(false),
            downloading: AtomicBool::new(false),
            rerun_records: AtomicBool::new(false),
            client: reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(Duration::from_secs(20))
                .build()
                .unwrap_or_default(),
            wiki_index: Mutex::new(None),
            activity: Mutex::new(Vec::new()),
        }
    }

    fn static_dir(&self) -> PathBuf {
        self.data_dir.join(STATIC_DIR)
    }

    fn has_active_download(&self) -> bool {
        // 纯本地检查也持有下载互斥标记，但没有进度事件，不能把设置锁在“下载中”。
        self.downloading.load(Ordering::Relaxed)
            && self
                .activity
                .lock()
                .unwrap()
                .iter()
                .any(|p| matches!(p.state.as_str(), "pending" | "running"))
    }

    fn cache_path(&self, url: &str) -> PathBuf {
        let hash = crate::ds::md5_hex(url);
        self.static_dir()
            .join("cache")
            .join(&hash[..2])
            .join(format!("{hash}.{}", ext_of(url)))
    }

    fn wiki_dir(&self) -> PathBuf {
        self.static_dir().join("wiki")
    }

    fn wiki_file(&self, name: &str) -> Option<PathBuf> {
        let mut guard = self.wiki_index.lock().unwrap();
        if guard.is_none() {
            let raw =
                std::fs::read_to_string(self.wiki_dir().join("index.json")).unwrap_or_default();
            *guard = Some(serde_json::from_str(&raw).unwrap_or_default());
        }
        guard
            .as_ref()
            .and_then(|m| m.get(name))
            .map(|f| self.wiki_dir().join(f))
    }
}

fn ext_of(url: &str) -> &'static str {
    let path = url
        .split(['?', '#'])
        .next()
        .unwrap_or(url)
        .to_ascii_lowercase();
    if path.ends_with(".jpg") || path.ends_with(".jpeg") {
        "jpg"
    } else if path.ends_with(".webp") {
        "webp"
    } else if path.ends_with(".gif") {
        "gif"
    } else {
        "png"
    }
}

fn mime_of(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        _ => "image/png",
    }
}

/// 仅 https + 米哈游官方域名
pub fn is_official(url: &str) -> bool {
    if !url.starts_with("https://") {
        return false;
    }
    let Ok(parsed) = reqwest::Url::parse(url) else {
        return false;
    };
    parsed.scheme() == "https"
        && parsed.username().is_empty()
        && parsed.password().is_none()
        && parsed.port().is_none()
        && parsed
            .host_str()
            .is_some_and(|host| OFFICIAL_HOST_SUFFIXES.iter().any(|s| host.ends_with(s)))
}

/// 日志只记 URL 路径（AGENTS.md 隐私红线）
fn url_path(url: &str) -> &str {
    url.split('?').next().unwrap_or(url)
}

async fn fetch_image(
    client: &reqwest::Client,
    state: &AppState,
    url: &str,
) -> Result<Vec<u8>, String> {
    use crate::http::{request, ImageBytes, Profile, RequestSpec, ResponseFormat};
    if !is_official(url) {
        return Err("非官方域名".into());
    }
    let mut spec = RequestSpec::get(url, Profile::Bbs)
        .with_header("Accept", "image/*")
        .with_header("Accept-Encoding", "identity");
    spec.response_format = ResponseFormat::Image;
    let salts = crate::state::salts(state).await;
    let response = request::<ImageBytes>(client, &salts, &state.devices, spec)
        .await
        .map_err(|e| e.message)?;
    let bytes = crate::response::unwrap_envelope(response.envelope, "image")
        .map_err(|e| e.message)?
        .0;
    if !complete_image(&bytes) {
        return Err("响应内容不是有效图片".into());
    }
    Ok(bytes)
}
/// 按文件头判断是否为 PNG / JPEG / GIF / WebP（拦截空文件、截断文件与错误页）
fn looks_like_image(b: &[u8]) -> bool {
    b.len() > 16
        && (b.starts_with(&[0x89, b'P', b'N', b'G'])
            || b.starts_with(&[0xFF, 0xD8, 0xFF])
            || b.starts_with(b"GIF8")
            || (b.starts_with(b"RIFF") && &b[8..12] == b"WEBP"))
}

// CDN 的传输大小可能与解码后的文件不同。清单中的字节数只用于估算；
// 增量检查和写入都以文件格式的结束标记或 RIFF 长度判定是否截断。
fn complete_parts(head: &[u8], tail: &[u8], len: u64) -> bool {
    if !looks_like_image(head) {
        return false;
    }
    match head[0] {
        0x89 => tail.ends_with(b"\x00\x00\x00\x00IEND\xaeB\x60\x82"),
        0xff => tail.ends_with(b"\xff\xd9"),
        b'G' => tail.ends_with(b";"),
        b'R' => u64::from(u32::from_le_bytes([head[4], head[5], head[6], head[7]])) + 8 == len,
        _ => false,
    }
}

fn complete_image(bytes: &[u8]) -> bool {
    complete_parts(bytes, bytes, bytes.len() as u64)
}

/// 原子写入（临时文件 + rename），避免半截文件被当作缓存命中
fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension(format!("tmp{}", uuid::Uuid::new_v4()));
    let result = std::fs::write(&tmp, bytes).and_then(|_| std::fs::rename(&tmp, path));
    if result.is_err() {
        let _ = std::fs::remove_file(tmp);
    }
    result
}

// ---------------------------------------------------------------------------
// hoyoimg:// 协议
// ---------------------------------------------------------------------------

fn respond(status: StatusCode, mime: &str, body: Vec<u8>) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header("Content-Type", mime)
        .header("Cache-Control", "max-age=31536000, immutable")
        .header("Access-Control-Allow-Origin", "*")
        .body(body)
        .unwrap_or_default()
}

fn not_found() -> Response<Vec<u8>> {
    respond(StatusCode::NOT_FOUND, "text/plain", Vec::new())
}

/// 路径格式（前端 convertFileSrc 整体编码）：`u/<官方图片 URL>` 或 `wiki/<物品名>`
pub async fn handle_protocol(app: AppHandle, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let Some(res) = app.try_state::<StaticRes>() else {
        return not_found();
    };
    let raw = request.uri().path().trim_start_matches('/');
    let decoded = percent_encoding::percent_decode_str(raw)
        .decode_utf8_lossy()
        .to_string();

    if let Some(name) = decoded.strip_prefix("wiki/") {
        return match res.wiki_file(name) {
            Some(path) => match std::fs::read(&path) {
                Ok(bytes) if complete_image(&bytes) => {
                    respond(StatusCode::OK, mime_of(&path), bytes)
                }
                Ok(_) => {
                    // 损坏的图鉴图标：删除，前端回退到安装包内置图标，下次自动补全时重新下载
                    let _ = std::fs::remove_file(&path);
                    not_found()
                }
                Err(_) => not_found(),
            },
            None => not_found(),
        };
    }

    let Some(url) = decoded.strip_prefix("u/") else {
        return not_found();
    };
    if !is_official(url) {
        return respond(StatusCode::FORBIDDEN, "text/plain", Vec::new());
    }
    let url = plan::canonical_url(url);
    let path = res.cache_path(url);
    if let Ok(bytes) = std::fs::read(&path) {
        if complete_image(&bytes) {
            return respond(StatusCode::OK, mime_of(&path), bytes);
        }
        // 缓存文件损坏（截断/非图片）：删掉并重新下载
        log::warn!("[static] 本地缓存损坏，重新下载 {}", url_path(url));
        let _ = std::fs::remove_file(&path);
    }
    let state = app.state::<AppState>();
    match fetch_image(&res.client, &state, url).await {
        Ok(bytes) => {
            if res.enabled.load(Ordering::Relaxed)
                && res
                    .preload
                    .lock()
                    .unwrap()
                    .iter()
                    .any(|key| key == "records")
            {
                if let Err(e) = write_atomic(&path, &bytes) {
                    log::warn!("[static] 缓存写入失败: {e}");
                }
            }
            respond(StatusCode::OK, mime_of(&path), bytes)
        }
        Err(e) => {
            log::warn!("[static] 图片获取失败 {}: {e}", url_path(url));
            respond(StatusCode::BAD_GATEWAY, "text/plain", Vec::new())
        }
    }
}

// ---------------------------------------------------------------------------
// 资源组
// ---------------------------------------------------------------------------

struct GroupDef {
    key: &'static str,
    name: &'static str,
    description: &'static str,
}

const GROUPS: &[GroupDef] = &[
    GroupDef {
        key: "wiki",
        name: "角色与武器图标",
        description: "米哈游观测枢的高清图标，用于祈愿记录与图鉴",
    },
    GroupDef {
        key: "records",
        name: "角色、装备与战绩图片",
        description: "全部角色头像、天赋、命座、武器、圣遗物，以及已同步的战绩配图",
    },
];

fn group_meta_key(key: &str) -> String {
    format!("static_group_{key}")
}

/// 战绩数据里实际会被界面展示的官方图片（角色/武器/技能/命座/圣遗物/敌人/属性等）
fn is_record_display_image(url: &str) -> bool {
    let p = url_path(url);
    p.contains("/hk4e/e20200928calculate/")
        || p.contains("/game_record/genshin/avatar_prop/")
        || [".png", ".jpg", ".jpeg", ".webp", ".gif"]
            .iter()
            .any(|ext| p.to_ascii_lowercase().ends_with(ext))
}

fn collect_strings(v: &serde_json::Value, out: &mut HashSet<String>) {
    match v {
        serde_json::Value::String(s) => {
            if is_official(s) && is_record_display_image(s) {
                out.insert(s.clone());
            }
        }
        serde_json::Value::Array(a) => a.iter().for_each(|x| collect_strings(x, out)),
        serde_json::Value::Object(o) => {
            for (key, value) in o {
                // 应用不展示角色档案附带的世界探索与供奉配图，部分地址会返回 404。
                if key != "world_explorations" {
                    collect_strings(value, out);
                }
            }
        }
        _ => {}
    }
}

fn record_urls(state: &AppState) -> ApiResult<Vec<String>> {
    let mut set = HashSet::new();
    let read_error = |_| ApiError::retcode(-40, "读取本地战绩图片清单失败");
    let records = {
        let db = state.db.lock().unwrap();
        // 只读取与图片有关的列，账号凭证不进入下载清单。
        let mut stmt = db
            .prepare(
                "SELECT data FROM game_records
             UNION ALL SELECT data FROM game_records_scoped WHERE kind != 'cultivation'
             UNION ALL SELECT payload FROM reminder_profiles",
            )
            .map_err(read_error)?;
        let rows = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(read_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(read_error)?;
        let mut users = db
            .prepare("SELECT avatar, game_roles FROM users")
            .map_err(read_error)?;
        let accounts = users
            .query_map([], |row| {
                Ok((row.get::<_, Option<String>>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(read_error)?;
        for account in accounts {
            let (icon, roles) = account.map_err(read_error)?;
            if let Some(a) = icon.filter(|url| is_official(url)) {
                set.insert(a);
            }
            let roles: Vec<crate::models::GameRole> =
                serde_json::from_str(&roles).unwrap_or_default();
            for r in roles {
                if is_official(&r.avatar) {
                    set.insert(r.avatar);
                }
            }
        }
        rows
    };
    // 结果可能包含多期战绩，释放 SQLite 锁后再逐条解析。
    for raw in records {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) {
            collect_strings(&v, &mut set);
        }
    }
    Ok(set.into_iter().collect())
}
#[derive(Serialize, Clone)]
pub struct GroupProgress {
    pub key: String,
    pub done: usize,
    pub total: usize,
    pub failed: usize,
    pub bytes: u64,
    /// pending / running / done / failed / cancelled
    pub state: String,
    pub message: String,
}

#[derive(Serialize)]
pub struct GroupStatus {
    pub key: String,
    pub name: String,
    pub description: String,
    /// 上次完整下载时间（unix 毫秒），0 表示从未完成
    pub fulfilled_at: i64,
}

#[derive(Serialize)]
pub struct StaticStatus {
    pub data_dir: String,
    pub default_dir: String,
    pub is_default_dir: bool,
    pub enabled: bool,
    pub preload: Vec<String>,
    pub paused: bool,
    pub guide_step: i64,
    pub cache_files: u64,
    pub cache_bytes: u64,
    pub downloading: bool,
    pub groups: Vec<GroupStatus>,
}

fn dir_usage(dir: &Path) -> (u64, u64) {
    let mut files = 0;
    let mut bytes = 0;
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&d) else {
            continue;
        };
        for e in rd.flatten() {
            let Ok(md) = e.metadata() else { continue };
            if md.is_dir() {
                stack.push(e.path());
            } else if matches!(
                e.path().extension().and_then(|v| v.to_str()),
                Some("png" | "jpg" | "gif" | "webp")
            ) {
                files += 1;
                bytes += md.len();
            }
        }
    }
    (files, bytes)
}

// ---------------------------------------------------------------------------
// 命令
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn static_res_status(state: State<'_, AppState>, res: State<'_, StaticRes>) -> StaticStatus {
    let db = state.db.lock().unwrap();
    let guide_step = store::meta_get(&db, META_GUIDE_STEP)
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let groups = GROUPS
        .iter()
        .map(|g| GroupStatus {
            key: g.key.into(),
            name: g.name.into(),
            description: g.description.into(),
            fulfilled_at: store::meta_get(&db, &group_meta_key(g.key))
                .and_then(|v| v.parse().ok())
                .unwrap_or(0),
        })
        .collect();
    drop(db);
    let (cache_files, cache_bytes) = dir_usage(&res.static_dir());
    StaticStatus {
        data_dir: res.data_dir.display().to_string(),
        default_dir: res.default_dir.display().to_string(),
        is_default_dir: same_path(&res.data_dir, &res.default_dir),
        enabled: res.enabled.load(Ordering::Relaxed),
        preload: res.preload.lock().unwrap().clone(),
        paused: res.paused.load(Ordering::Relaxed),
        guide_step,
        cache_files,
        cache_bytes,
        downloading: res.has_active_download(),
        groups,
    }
}

/// 只在用户打开下载界面时扫描本地图片，不拖慢首次启动。
#[tauri::command]
pub async fn static_res_estimate(
    state: State<'_, AppState>,
    res: State<'_, StaticRes>,
) -> ApiResult<Vec<plan::Estimate>> {
    log::info!("[static] 估算本地图片空间");
    let result: ApiResult<Vec<_>> = GROUPS
        .iter()
        .map(|g| plan::prepare(&state, &res, g.key, false, false).map(|p| p.estimate))
        .collect();
    match &result {
        Ok(groups) => log::info!(
            "[static] 估算完成，待下载 {} 张，约 {} KB",
            groups.iter().map(|g| g.total - g.cached).sum::<usize>(),
            groups.iter().map(|g| g.remaining_bytes).sum::<u64>() / 1024
        ),
        Err(e) => log::warn!("[static] 估算失败 retcode={} message={}", e.code, e.message),
    }
    result
}

#[tauri::command]
pub fn static_res_set_enabled(
    state: State<'_, AppState>,
    res: State<'_, StaticRes>,
    enabled: bool,
    groups: Option<Vec<String>>,
) {
    log::info!(
        "[static] 本地图像缓存: {}",
        if enabled { "开启" } else { "关闭" }
    );
    res.enabled.store(enabled, Ordering::Relaxed);
    if !enabled {
        res.cancel.store(true, Ordering::Relaxed);
    }
    let selected = GROUPS
        .iter()
        .filter(|g| {
            groups
                .as_ref()
                .is_none_or(|keys| keys.iter().any(|key| key == g.key))
        })
        .map(|g| g.key.to_string())
        .collect::<Vec<_>>();
    *res.preload.lock().unwrap() = selected.clone();
    res.paused.store(false, Ordering::Relaxed);
    let db = state.db.lock().unwrap();
    store::meta_set(
        &db,
        META_GROUPS,
        &serde_json::to_string(&selected).unwrap_or_default(),
    );
    store::meta_set(&db, META_PAUSED, "0");
    store::meta_set(&db, META_ENABLED, if enabled { "1" } else { "0" });
    log::info!("[static] 图片偏好已保存，预下载 {} 组", selected.len());
}

#[tauri::command]
pub fn guide_set_step(state: State<'_, AppState>, step: i64) {
    log::info!("[guide] 首次启动引导进入第 {step} 步");
    let db = state.db.lock().unwrap();
    store::meta_set(
        &db,
        META_GUIDE_STEP,
        &step.clamp(0, GUIDE_COMPLETED).to_string(),
    );
}

#[tauri::command]
pub fn static_res_cancel(res: State<'_, StaticRes>, state: State<'_, AppState>) {
    log::info!("[static] 用户取消下载");
    res.cancel.store(true, Ordering::Relaxed);
    res.paused.store(true, Ordering::Relaxed);
    store::meta_set(&state.db.lock().unwrap(), META_PAUSED, "1");
}

#[tauri::command]
pub fn static_res_clear(res: State<'_, StaticRes>, state: State<'_, AppState>) -> ApiResult<()> {
    if res.downloading.load(Ordering::Relaxed) {
        return Err(ApiError::retcode(-41, "资源下载进行中，请稍后再试"));
    }
    log::info!("[static] 清空本地图像缓存");
    let dir = res.static_dir();
    if dir.exists() {
        std::fs::remove_dir_all(&dir)
            .map_err(|e| ApiError::retcode(-42, format!("清理失败: {e}")))?;
    }
    *res.wiki_index.lock().unwrap() = None;
    res.known_records.lock().unwrap().clear();
    res.activity.lock().unwrap().clear();
    res.enabled.store(false, Ordering::Relaxed);
    res.paused.store(false, Ordering::Relaxed);
    let db = state.db.lock().unwrap();
    store::meta_set(&db, META_ENABLED, "0");
    store::meta_set(&db, META_PAUSED, "0");
    for g in GROUPS {
        let _ = db.execute("DELETE FROM meta WHERE key = ?1", [group_meta_key(g.key)]);
    }
    log::info!("[static] 本地图像已清空，已停止自动保存");
    Ok(())
}

/// 推送进度并记入快照（标题栏「后台任务」据此展示）
fn emit_progress(app: &AppHandle, p: &GroupProgress) {
    {
        let res = app.state::<StaticRes>();
        let mut act = res.activity.lock().unwrap();
        match act.iter_mut().find(|x| x.key == p.key) {
            Some(x) => *x = p.clone(),
            None => act.push(p.clone()),
        }
    }
    let _ = app.emit("static://progress", p);
}

fn group_name(key: &str) -> &'static str {
    GROUPS
        .iter()
        .find(|g| g.key == key)
        .map(|g| g.name)
        .unwrap_or("图像资源")
}

#[derive(Serialize)]
pub struct ActivityItem {
    pub key: String,
    pub name: String,
    #[serde(flatten)]
    pub progress: GroupProgress,
}

#[derive(Serialize)]
pub struct ActivitySnapshot {
    pub downloading: bool,
    pub items: Vec<ActivityItem>,
}

/// 后台任务快照（前端标题栏初始化或重载后读取，之后靠 static://progress 增量更新）
#[tauri::command]
pub fn static_res_activity(res: State<'_, StaticRes>) -> ActivitySnapshot {
    let items = res
        .activity
        .lock()
        .unwrap()
        .iter()
        .map(|p| ActivityItem {
            key: p.key.clone(),
            name: group_name(&p.key).to_string(),
            progress: p.clone(),
        })
        .collect();
    ActivitySnapshot {
        downloading: res.has_active_download(),
        items,
    }
}

/// 下载所选资源组，过程通过 static://progress 推送。重新开始只处理未完成的文件。
#[tauri::command]
pub async fn static_res_download(
    app: AppHandle,
    state: State<'_, AppState>,
    res: State<'_, StaticRes>,
    groups: Vec<String>,
) -> ApiResult<Vec<GroupProgress>> {
    log::info!("[static] 手动下载 {} 组", groups.len());
    let result = run_groups(&app, &state, &res, &groups, Trigger::Manual).await;
    match &result {
        Ok(rows) => log::info!(
            "[static] 手动下载结束，{} 组，失败 {} 张",
            rows.len(),
            rows.iter().map(|g| g.failed).sum::<usize>()
        ),
        Err(e) => log::warn!(
            "[static] 手动下载失败 retcode={} message={}",
            e.code,
            e.message
        ),
    }
    result
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Trigger {
    Manual,
    Startup,
    Records,
}

pub async fn auto_sync(app: AppHandle) {
    tokio::time::sleep(Duration::from_secs(8)).await;
    let res = app.state::<StaticRes>();
    let state = app.state::<AppState>();
    if !res.enabled.load(Ordering::Relaxed) || res.paused.load(Ordering::Relaxed) {
        return;
    }
    let guide_done = {
        let db = state.db.lock().unwrap();
        store::meta_get(&db, META_GUIDE_STEP)
            .and_then(|v| v.parse::<i64>().ok())
            .unwrap_or(0)
            >= GUIDE_COMPLETED
    };
    if !guide_done {
        return;
    }
    let groups = res.preload.lock().unwrap().clone();
    if let Err(e) = run_groups(&app, &state, &res, &groups, Trigger::Startup).await {
        log::info!("[static] 自动检查跳过: {}", e.message);
    }
}

/// 仅考虑新出现的个人头像、战绩图等，不在每次同步后重跑全量清单。
pub fn sync_records_later(app: &AppHandle) {
    let res = app.state::<StaticRes>();
    if !res.enabled.load(Ordering::Relaxed)
        || res.paused.load(Ordering::Relaxed)
        || !res
            .preload
            .lock()
            .unwrap()
            .iter()
            .any(|key| key == "records")
    {
        return;
    }
    if res.downloading.load(Ordering::Relaxed) {
        res.rerun_records.store(true, Ordering::Relaxed);
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let res = app.state::<StaticRes>();
        let state = app.state::<AppState>();
        if let Err(e) = run_groups(&app, &state, &res, &["records".into()], Trigger::Records).await
        {
            log::info!("[static] 个人图片检查跳过: {}", e.message);
        }
    });
}

async fn run_groups(
    app: &AppHandle,
    state: &AppState,
    res: &StaticRes,
    groups: &[String],
    trigger: Trigger,
) -> ApiResult<Vec<GroupProgress>> {
    if !res.enabled.load(Ordering::Relaxed) {
        return Err(ApiError::retcode(-41, "尚未开启本地保存"));
    }
    if res.downloading.swap(true, Ordering::SeqCst) {
        if trigger == Trigger::Records {
            res.rerun_records.store(true, Ordering::Relaxed);
        }
        return Err(ApiError::retcode(-41, "资源下载已在进行中"));
    }
    res.cancel.store(false, Ordering::Relaxed);
    if trigger == Trigger::Manual {
        res.paused.store(false, Ordering::Relaxed);
        store::meta_set(&state.db.lock().unwrap(), META_PAUSED, "0");
    }
    let result = download_selected(app, state, res, groups, trigger).await;
    res.downloading.store(false, Ordering::SeqCst);
    if trigger == Trigger::Manual || result.as_ref().is_ok_and(|r| !r.is_empty()) {
        let _ = app.emit("static://idle", ());
    }
    if res.rerun_records.swap(false, Ordering::Relaxed) && !res.cancel.load(Ordering::Relaxed) {
        sync_records_later(app);
    }
    result
}

async fn download_selected(
    app: &AppHandle,
    state: &AppState,
    res: &StaticRes,
    groups: &[String],
    trigger: Trigger,
) -> ApiResult<Vec<GroupProgress>> {
    let mut work: Vec<(GroupProgress, Vec<plan::Job>)> = vec![];
    for key in groups {
        if work.iter().any(|(p, _)| p.key == *key) {
            continue;
        }
        let mut batch = plan::prepare(state, res, key, trigger == Trigger::Records, true)?;
        if let Some(index) = batch.wiki_index.take() {
            let index_path = res.wiki_dir().join("index.json");
            if !index_path.exists() || res.wiki_index.lock().unwrap().as_ref() != Some(&index) {
                let bytes = serde_json::to_vec(&index)
                    .map_err(|_| ApiError::retcode(-40, "无法创建图鉴索引"))?;
                write_atomic(&index_path, &bytes)
                    .map_err(|e| ApiError::retcode(-40, format!("图鉴索引写入失败: {e}")))?;
                *res.wiki_index.lock().unwrap() = Some(index);
            }
        }
        if trigger != Trigger::Manual && batch.pending.is_empty() {
            continue;
        }
        work.push((
            GroupProgress {
                key: key.clone(),
                done: batch.estimate.cached,
                total: batch.estimate.total,
                failed: 0,
                bytes: 0,
                state: "pending".into(),
                message: "等待下载".into(),
            },
            batch.pending,
        ));
    }
    if work.is_empty() {
        return Ok(vec![]);
    }
    res.activity.lock().unwrap().clear();
    for (p, _) in &work {
        emit_progress(app, p);
    }
    log::info!(
        "[static] 开始下载 {trigger:?}，待下载 {} 张",
        work.iter().map(|(_, jobs)| jobs.len()).sum::<usize>()
    );
    let mut results = vec![];
    for (mut p, jobs) in work {
        if !res.cancel.load(Ordering::Relaxed) {
            p.state = "running".into();
            p.message.clear();
            emit_progress(app, &p);
            download_jobs(app, res, &mut p, jobs).await;
        }
        if res.cancel.load(Ordering::Relaxed) {
            p.state = "cancelled".into();
            p.message = "已停止，保留已下载的图片".into();
        } else if p.done != p.total {
            p.failed = p.total - p.done;
            p.state = "failed".into();
            p.message = format!("{} 张未完成，可重新下载", p.failed);
            log::warn!("[static] {} 组未完成 {} 张", p.key, p.failed);
        } else {
            p.state = "done".into();
            p.message = "已完成".into();
            if trigger != Trigger::Records {
                let db = state.db.lock().unwrap();
                store::meta_set(
                    &db,
                    &group_meta_key(&p.key),
                    &crate::service::now_ms().to_string(),
                );
            }
        }
        log::info!(
            "[static] 资源组 {} 结束: {} {}/{}，新增 {} KB",
            p.key,
            p.state,
            p.done,
            p.total,
            p.bytes / 1024
        );
        emit_progress(app, &p);
        results.push(p);
    }
    Ok(results)
}

async fn download_one(res: &StaticRes, state: &AppState, job: plan::Job) -> Result<u64, String> {
    let mut error = String::new();
    for attempt in 0..3 {
        if attempt != 0 {
            tokio::time::sleep(Duration::from_millis(attempt * 700)).await;
        }
        match fetch_image(&res.client, state, &job.url).await {
            Ok(bytes) => {
                write_atomic(&job.path, &bytes).map_err(|e| format!("无法写入图片: {e}"))?;
                return Ok(bytes.len() as u64);
            }
            Err(e) => error = e,
        }
    }
    Err(format!("{}: {error}", url_path(&job.url)))
}

// 限制并发和在途任务数，避免在手机上同时分配几千个下载任务。
async fn download_jobs(
    app: &AppHandle,
    res: &StaticRes,
    p: &mut GroupProgress,
    jobs: Vec<plan::Job>,
) {
    let mut tasks = tokio::task::JoinSet::new();
    let mut queue = jobs.into_iter();
    let mut last = std::time::Instant::now();
    loop {
        if res.cancel.load(Ordering::Relaxed) {
            tasks.shutdown().await;
            break;
        }
        while tasks.len() < DOWNLOAD_CONCURRENCY {
            let Some(job) = queue.next() else {
                break;
            };
            let handle = app.clone();
            tasks.spawn(async move {
                download_one(
                    &handle.state::<StaticRes>(),
                    &handle.state::<AppState>(),
                    job,
                )
                .await
            });
        }
        match tokio::time::timeout(Duration::from_millis(200), tasks.join_next()).await {
            Err(_) => continue,
            Ok(None) => break,
            Ok(Some(Ok(Ok(size)))) => {
                p.done += 1;
                p.bytes += size;
            }
            Ok(Some(Ok(Err(error)))) => {
                p.failed += 1;
                log::warn!("[static] 下载失败 {error}");
            }
            Ok(Some(Err(_))) => {
                p.failed += 1;
                log::error!("[static] 图片下载任务异常退出");
            }
        }
        if last.elapsed() >= Duration::from_millis(200) {
            last = std::time::Instant::now();
            emit_progress(app, p);
        }
    }
}
// ---------------------------------------------------------------------------
// 数据文件夹迁移（对应 SettingStorageSetDataFolderOperation）
// ---------------------------------------------------------------------------

#[derive(Serialize)]
pub struct FolderCheck {
    /// 目标目录已有本应用数据（会被覆盖）
    pub has_existing_data: bool,
}

fn validate_target(res: &StaticRes, target: &Path) -> ApiResult<()> {
    if target.as_os_str().is_empty() || target.parent().is_none() {
        return Err(ApiError::retcode(
            -43,
            "不能选择磁盘根目录，请选择或新建一个文件夹",
        ));
    }
    if same_path(target, &res.data_dir) {
        return Err(ApiError::retcode(-44, "所选文件夹就是当前数据目录"));
    }
    if is_inside(target, &res.data_dir) || is_inside(&res.data_dir, target) {
        return Err(ApiError::retcode(
            -45,
            "新目录不能位于当前数据目录之内（或包含当前数据目录）",
        ));
    }
    std::fs::create_dir_all(target)
        .map_err(|e| ApiError::retcode(-46, format!("无法创建目录: {e}")))?;
    let probe = target.join(".hoyoauth-write-test");
    std::fs::write(&probe, b"ok")
        .map_err(|e| ApiError::retcode(-47, format!("目录不可写: {e}")))?;
    let _ = std::fs::remove_file(probe);
    Ok(())
}

#[tauri::command]
pub fn data_folder_check(res: State<'_, StaticRes>, path: String) -> ApiResult<FolderCheck> {
    let target = PathBuf::from(&path);
    validate_target(&res, &target)?;
    Ok(FolderCheck {
        has_existing_data: target.join(DB_FILE).exists() || target.join(STATIC_DIR).exists(),
    })
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for e in std::fs::read_dir(from)? {
        let e = e?;
        let dest = to.join(e.file_name());
        if e.file_type()?.is_dir() {
            copy_dir(&e.path(), &dest)?;
        } else {
            std::fs::copy(e.path(), dest)?;
        }
    }
    Ok(())
}

/// 复制数据库与图像缓存到新目录并写入位置指针；调用方随后重启应用使其生效
#[tauri::command]
pub fn data_folder_set(
    state: State<'_, AppState>,
    res: State<'_, StaticRes>,
    path: String,
) -> ApiResult<()> {
    let target = PathBuf::from(&path);
    validate_target(&res, &target)?;
    if res.downloading.load(Ordering::Relaxed) {
        return Err(ApiError::retcode(-41, "资源下载进行中，请稍后再试"));
    }
    log::info!(
        "[datafolder] 迁移数据目录（默认目录={}）",
        same_path(&target, &res.default_dir)
    );

    // 覆盖目标中已有的本应用数据（前端已二次确认）
    for name in [DB_FILE, "users.db-wal", "users.db-shm"] {
        let _ = std::fs::remove_file(target.join(name));
    }
    let _ = std::fs::remove_dir_all(target.join(STATIC_DIR));

    // VACUUM INTO：在打开的连接上生成一致的数据库副本
    let dest_db = target.join(DB_FILE);
    {
        let db = state.db.lock().unwrap();
        db.execute("VACUUM INTO ?1", [dest_db.to_string_lossy().to_string()])
            .map_err(|e| ApiError::retcode(-48, format!("数据库复制失败: {e}")))?;
    }
    // 新库记下待清理的旧目录：重启后确认新库可用再删旧数据
    let new_conn = rusqlite::Connection::open(&dest_db)
        .map_err(|e| ApiError::retcode(-48, format!("新数据库无法打开: {e}")))?;
    store::meta_set(
        &new_conn,
        META_PENDING_CLEANUP,
        &res.data_dir.to_string_lossy(),
    );
    store::meta_set(&new_conn, META_MOVE_VERSION, env!("CARGO_PKG_VERSION"));
    drop(new_conn);

    let src_static = res.static_dir();
    if src_static.exists() {
        if let Err(e) = copy_dir(&src_static, &target.join(STATIC_DIR)) {
            let _ = std::fs::remove_file(&dest_db);
            return Err(ApiError::retcode(-49, format!("图像缓存复制失败: {e}")));
        }
    }

    let pointer = res.default_dir.join(POINTER_FILE);
    if same_path(&target, &res.default_dir) {
        let _ = std::fs::remove_file(&pointer);
    } else {
        let body = serde_json::to_string(&Pointer {
            dir: target.to_string_lossy().to_string(),
        })
        .unwrap_or_default();
        std::fs::write(&pointer, body)
            .map_err(|e| ApiError::retcode(-50, format!("位置信息写入失败: {e}")))?;
    }
    log::info!("[datafolder] 迁移完成，等待重启生效");
    Ok(())
}

#[tauri::command]
pub fn data_folder_open(app: AppHandle, res: State<'_, StaticRes>) -> ApiResult<()> {
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_path(res.data_dir.to_string_lossy(), None::<&str>)
        .map_err(|e| ApiError::retcode(-51, format!("打开文件夹失败: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn official_host_whitelist() {
        assert!(is_official("https://act-webstatic.mihoyo.com/hk4e/x.png"));
        assert!(is_official("https://bbs-static.miyoushe.com/a.png"));
        assert!(is_official("https://upload-os-bbs.hoyolab.com/a.png"));
        assert!(!is_official("http://act-webstatic.mihoyo.com/x.png"));
        assert!(!is_official("https://enka.network/ui/a.png"));
        assert!(!is_official("https://mihoyo.com.evil.net/a.png"));
        assert!(!is_official("https://evilmihoyo.com/a.png"));
    }

    #[test]
    fn image_magic() {
        assert!(looks_like_image(&[
            0x89, b'P', b'N', b'G', 13, 10, 26, 10, 0, 0, 0, 13, b'I', b'H', b'D', b'R', 0
        ]));
        assert!(looks_like_image(b"RIFF\x10\x00\x00\x00WEBPVP8 \x00\x00"));
        assert!(!looks_like_image(b""));
        assert!(!looks_like_image(b"<html><body>error</body></html>"));
    }

    #[test]
    fn ext_detection() {
        assert_eq!(ext_of("https://a.mihoyo.com/x.JPG?y=1"), "jpg");
        assert_eq!(ext_of("https://a.mihoyo.com/x.webp"), "webp");
        assert_eq!(ext_of("https://a.mihoyo.com/x"), "png");
    }
}
