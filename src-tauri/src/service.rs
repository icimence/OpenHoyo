//! 登录与凭证编排（对应原版 UserService.ProcessInputCookieAsync +
//! UserInitializationService.InitializeUserAsync 的完整凭证链）。
//!
//! SToken 是根凭证；LToken/CookieToken（会话凭证）与设备指纹按需兑换并按时间戳懒刷新：
//! 国服会话凭证超过 1 天即成对重换（换票接口签发 v2 票据），fingerprint 超过 7 天即重换。

use crate::constants::{self, region_name};
use crate::cookie::{self, Cookie};
use crate::models::GameRole;
use crate::passport;
use crate::response::{ApiError, ApiResult};
use crate::state::{salts, AppState};
use crate::store::{self, UserRecord};
use crate::{device_fp, user_api};
use serde::Serialize;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Emitter;

const COOKIE_TOKEN_TTL_MS: i64 = 24 * 60 * 60 * 1000; // 1 天
/// 接口报登录失效时强制重换会话凭证的最小间隔：接口持续拒签时不会每次请求都去兑换
const FORCED_RENEW_MIN_INTERVAL_MS: i64 = 5 * 60 * 1000;
const FINGERPRINT_TTL_MS: i64 = 7 * 24 * 60 * 60 * 1000; // 7 天

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

// ---------------------------------------------------------------------------
// 前端 DTO
// ---------------------------------------------------------------------------

#[derive(Serialize, Clone)]
pub struct GameRoleDto {
    pub game_uid: String,
    pub nickname: String,
    pub level: i32,
    pub region: String,
    pub region_name: String,
    pub game_biz: String,
    pub avatar: String,
}

#[derive(Serialize, Clone)]
pub struct UserDto {
    pub id: i64,
    pub aid: String,
    pub mid: String,
    pub is_oversea: bool,
    pub nickname: Option<String>,
    pub uid: Option<String>,
    pub avatar: Option<String>,
    pub region_name: Option<String>,
    pub game_roles: Vec<GameRoleDto>,
    pub cookie_token_updated_at: i64,
    pub fingerprint_updated_at: i64,
}

impl From<&UserRecord> for UserDto {
    fn from(rec: &UserRecord) -> Self {
        let roles = rec
            .game_roles
            .iter()
            .map(|r: &GameRole| GameRoleDto {
                game_uid: r.game_uid.clone(),
                nickname: r.nickname.clone(),
                level: r.level,
                region: r.region.clone(),
                region_name: region_name(&r.region),
                game_biz: r.game_biz.clone(),
                avatar: r.avatar.clone(),
            })
            .collect();
        Self {
            id: rec.id,
            aid: rec.aid.clone(),
            mid: rec.mid.clone(),
            is_oversea: rec.is_oversea,
            nickname: rec.nickname.clone(),
            uid: rec.uid.clone(),
            avatar: rec.avatar.clone(),
            region_name: rec.game_roles.first().map(|r| region_name(&r.region)),
            game_roles: roles,
            cookie_token_updated_at: rec.cookie_token_updated_at,
            fingerprint_updated_at: rec.fingerprint_updated_at,
        }
    }
}

fn emit_users_changed(handle: &tauri::AppHandle) {
    let _ = handle.emit("users://changed", ());
}

// ---------------------------------------------------------------------------
// 登录入口
// ---------------------------------------------------------------------------

/// 由 SToken Cookie（登录产物或用户粘贴）创建/更新用户并初始化凭证链
pub async fn login_with_stoken(
    state: &AppState,
    handle: &tauri::AppHandle,
    stoken_cookie: Cookie,
    is_oversea: bool,
) -> ApiResult<UserDto> {
    log::info!(
        "[user] 登录流程开始（{}）",
        if is_oversea { "HoYoLAB" } else { "米游社" }
    );
    let stuid = stoken_cookie
        .get(cookie::STUID)
        .ok_or_else(|| ApiError::retcode(-3, "Cookie 缺少 stuid"))?
        .clone();
    let mid = stoken_cookie
        .get(cookie::MID)
        .ok_or_else(|| ApiError::retcode(-3, "Cookie 缺少 mid"))?
        .clone();
    if stoken_cookie.get(cookie::STOKEN).is_none() {
        return Err(ApiError::retcode(-3, "Cookie 缺少 stoken"));
    }

    let mut rec = {
        let db = state.db.lock().unwrap();
        match store::find_by_mid(&db, &mid).map_err(db_err)? {
            // 已存在：覆盖根凭证（对应原版 CookieUpdated 分支）
            Some(existing) => UserRecord {
                stoken: stoken_cookie.clone(),
                ..existing
            },
            None => UserRecord {
                id: 0,
                aid: stuid,
                mid: mid.clone(),
                is_oversea,
                stoken: stoken_cookie,
                ltoken: None,
                cookie_token: None,
                fingerprint: None,
                cookie_token_updated_at: 0,
                fingerprint_updated_at: 0,
                nickname: None,
                uid: None,
                avatar: None,
                game_roles: vec![],
            },
        }
    };

    initialize_user(state, &mut rec, true).await?;
    // 新登录时角色还没有游戏内头像：立即补拉，不必等下次启动或手动刷新
    fill_missing_role_avatars(state, &mut rec).await;
    save(state, &mut rec)?;
    emit_users_changed(handle);
    Ok(UserDto::from(&rec))
}

// ---------------------------------------------------------------------------
// 凭证初始化链（对应 InitializeUserAsync 的五步）
// ---------------------------------------------------------------------------

/// `fresh = true` 表示刚登录（会话凭证必须立即兑换）；
/// `false` 为启动恢复（按时间戳懒刷新）。
pub async fn initialize_user(state: &AppState, rec: &mut UserRecord, fresh: bool) -> ApiResult<()> {
    // ①② 会话凭证（LToken + CookieToken）
    refresh_session_tokens(state, rec, fresh).await?;

    let salts = salts(state).await;

    // ③ 用户信息
    let info = user_api::get_user_full_info(
        &state.http,
        &salts,
        &state.devices,
        &rec.aid,
        rec.is_oversea,
        rec.ltoken.as_ref(),
    )
    .await?;
    if !info.nickname.is_empty() {
        rec.nickname = Some(info.nickname);
    }
    if !info.uid.is_empty() {
        rec.uid = Some(info.uid);
    }
    // 头像：接口的 avatar 是纯数字 ID（不可直接当图片地址），完整 URL 在 avatar_url；
    // 只接受 http 开头的值，避免把 ID 写进记录（存量记录里的 ID 会被这里覆盖）
    let avatar_url = if info.avatar_url.is_empty() {
        info.avatar.clone()
    } else {
        info.avatar_url.clone()
    };
    if avatar_url.starts_with("http") {
        rec.avatar = Some(avatar_url);
    }

    // ④ 游戏角色：接口不返回游戏内头像，沿用旧记录里已回填的 game_head_icon，
    //   否则每次刷新凭证都会把头像清空，侧边栏退化为首字母
    let mut roles = user_api::get_game_roles(&state.http, &salts, &state.devices, rec).await?;
    for role in &mut roles {
        if role.avatar.is_empty() {
            if let Some(old) = rec.game_roles.iter().find(|o| o.game_uid == role.game_uid) {
                role.avatar = old.avatar.clone();
            }
        }
    }
    rec.game_roles = roles;

    // ⑤ 设备指纹（仅国服；超过 7 天重换）
    if !rec.is_oversea {
        let need_fp = fresh
            || rec.fingerprint.as_deref().unwrap_or("").is_empty()
            || now_ms() - rec.fingerprint_updated_at > FINGERPRINT_TTL_MS;
        if need_fp {
            if let Ok(fp) = device_fp::get_device_fp(&state.http, &salts, &state.devices).await {
                if !fp.is_empty() {
                    rec.fingerprint = Some(fp);
                    rec.fingerprint_updated_at = now_ms();
                }
            }
            // 指纹失败不阻塞登录（与原版 TryInitializeAsync 的尽力而为语义一致）
        }
    }

    Ok(())
}

// ---------------------------------------------------------------------------
// 会话凭证（LToken + CookieToken）
// ---------------------------------------------------------------------------

/// 会话凭证是否需要用 SToken 重换：调用方强制、缺失，或距上次换取超过 1 天
fn session_tokens_due(rec: &UserRecord, force: bool) -> bool {
    session_tokens_due_at(rec, force, now_ms())
}

fn session_tokens_due_at(rec: &UserRecord, force: bool, now: i64) -> bool {
    force
        || rec.ltoken.is_none()
        || rec.cookie_token.is_none()
        || now - rec.cookie_token_updated_at > COOKIE_TOKEN_TTL_MS
}

/// 用 SToken 重换会话凭证。
///
/// 国服：LToken 与 CookieToken 成对兑换、成对生效 —— 换票接口签发的是 v2 票据，存量账号里
/// 旧格式的凭证在下一次续期时随之换新；两张都换到才写回，只换到一半时沿用原来的一对。
/// 国际服：沿用原有节奏（LToken 只在缺失时兑换，接口未变）。
/// 返回是否真的换了。
pub async fn refresh_session_tokens(
    state: &AppState,
    rec: &mut UserRecord,
    force: bool,
) -> ApiResult<bool> {
    if !session_tokens_due(rec, force) {
        return Ok(false);
    }
    let salts = salts(state).await;
    let ltoken = if rec.is_oversea && rec.ltoken.is_some() {
        None
    } else {
        Some(passport::get_ltoken_by_stoken(&state.http, &salts, &state.devices, rec).await?)
    };
    let cookie_token =
        passport::get_cookie_token_by_stoken(&state.http, &salts, &state.devices, rec).await?;
    if let Some(ltoken) = ltoken {
        rec.ltoken = Some(cookie::build_ltoken_cookie(&rec.aid, &rec.mid, &ltoken.ltoken));
    }
    rec.cookie_token = Some(cookie::build_cookie_token_cookie(
        &rec.aid,
        &rec.mid,
        &cookie_token.cookie_token,
    ));
    rec.cookie_token_updated_at = now_ms();
    Ok(true)
}

/// 接口是否在报「登录失效」：会话凭证缺失、过期，或被服务端提前作废
fn is_login_invalid(e: &ApiError) -> bool {
    matches!(e.code, 10001 | -100 | -111)
}

/// 带凭证自愈执行一次需要登录态的请求：接口报登录失效时重换会话凭证并重试一次。
///
/// 会话凭证按 1 天的节奏续期，期间可能提前失效（升级前换的旧格式凭证、在别处重新登录等），
/// 只靠定时续期会一直拿着失效凭证请求，表现为「登录过期」。`renew_allowed` 为 false 表示
/// 刚续期过、且没有成功（例如 SToken 已失效），此时不重换，直接返回接口的报错。
pub async fn request_with_renew<T, F, Fut>(
    state: &AppState,
    rec: &mut UserRecord,
    renew_allowed: bool,
    tag: &'static str,
    send: F,
) -> ApiResult<T>
where
    F: Fn(UserRecord) -> Fut,
    Fut: std::future::Future<Output = ApiResult<T>> + Send,
    T: Send,
{
    let first = send(rec.clone()).await;
    let Err(e) = &first else {
        return first;
    };
    if !is_login_invalid(e) || !renew_allowed {
        return first;
    }
    if now_ms() - rec.cookie_token_updated_at < FORCED_RENEW_MIN_INTERVAL_MS {
        log::warn!(
            "[{tag}] 接口报登录失效（retcode={}），但会话凭证刚换过，不再重换",
            e.code
        );
        return first;
    }
    log::info!(
        "[{tag}] 接口报登录失效（retcode={}），重换会话凭证后重试",
        e.code
    );
    // 重换失败时返回重换的报错：能说明为什么需要重新登录（如 SToken 已失效）
    refresh_session_tokens(state, rec, true).await?;
    if let Err(e) = save(state, rec) {
        log::warn!("[{tag}] 重换的会话凭证落库失败: {e}");
    }
    let retried = send(rec.clone()).await;
    if retried.is_ok() {
        log::info!("[{tag}] 重换会话凭证后重试成功");
    }
    retried
}

/// 启动时恢复所有用户：懒刷新过期凭证后落库（对应 GetUsersAsync → ResumeUserAsync）
pub async fn startup_resume(state: &AppState, handle: &tauri::AppHandle) {
    // 尽力刷新 salt（失败用内置默认值）
    refresh_salts_best_effort(state).await;

    let records = {
        let db = state.db.lock().unwrap();
        store::list(&db).unwrap_or_default()
    };
    log::info!("[startup] 恢复用户：{} 个账号", records.len());

    let mut any_changed = false;
    for mut rec in records {
        match initialize_user(state, &mut rec, false).await {
            Ok(()) => {
                fill_missing_role_avatars(state, &mut rec).await;
                if save(state, &mut rec).is_ok() {
                    any_changed = true;
                }
            }
            Err(e) => {
                log::warn!("[startup] 用户 {} 初始化失败: {e}", rec.mid);
            }
        }
    }
    if any_changed {
        emit_users_changed(handle);
    }
}

/// 游戏内头像（米哈游官方 index 接口 role.game_head_icon）：返回是否拉到新头像。
/// 失败（含风控 1034）只记 warn，不影响调用方流程。
pub async fn refresh_role_avatar(state: &AppState, rec: &mut UserRecord, game_uid: &str) -> ApiResult<bool> {
    let Some(region) = rec
        .game_roles
        .iter()
        .find(|r| r.game_uid == game_uid)
        .map(|r| r.region.clone())
    else {
        return Err(ApiError::retcode(-6, "用户没有该游戏角色"));
    };
    let salts = salts(state).await;
    let index = crate::game_record::fetch_player_info(
        &state.http,
        &salts,
        &state.devices,
        rec,
        game_uid,
        &region,
        None,
    )
    .await?;
    let Some(head) = crate::game_record::head_icon_of(&index) else {
        return Ok(false);
    };
    let role = rec
        .game_roles
        .iter_mut()
        .find(|r| r.game_uid == game_uid)
        .expect("角色已在上方确认存在");
    if role.avatar == head {
        return Ok(false);
    }
    role.avatar = head.to_string();
    Ok(true)
}

/// 为尚无头像的角色补拉一次游戏内头像（启动恢复与新登录时调用；已有的不重复请求）
async fn fill_missing_role_avatars(state: &AppState, rec: &mut UserRecord) {
    let missing: Vec<String> = rec
        .game_roles
        .iter()
        .filter(|r| r.avatar.is_empty())
        .map(|r| r.game_uid.clone())
        .collect();
    for uid in missing {
        match refresh_role_avatar(state, rec, &uid).await {
            Ok(true) => log::info!("[user] 已补拉游戏内头像"),
            Ok(false) => {}
            Err(e) => log::warn!("[user] 游戏内头像补拉失败: retcode={} {}", e.code, e.message),
        }
    }
}

/// 从 salt 分发端点刷新（原版在编译期做，这里改为运行时）
async fn refresh_salts_best_effort(state: &AppState) {
    const TIMEOUT: std::time::Duration = std::time::Duration::from_secs(8);
    let Ok(resp) = state
        .http
        .get(constants::SALT_LATEST_URL)
        .timeout(TIMEOUT)
        .send()
        .await
    else {
        return;
    };
    let Ok(envelope) = resp.json::<constants::SaltLatestEnvelope>().await else {
        return;
    };
    let Some(data) = envelope.data else { return };
    if data.cn_k2.is_empty() || data.cn_version.is_empty() {
        return;
    }
    let mut salts = state.salts.write().await;
    salts.cn_version = data.cn_version;
    salts.os_version = data.os_version;
    salts.cn_k2 = data.cn_k2;
    salts.cn_lk2 = data.cn_lk2;
    salts.os_k2 = data.os_k2;
    salts.os_lk2 = data.os_lk2;
}

// ---------------------------------------------------------------------------
// 持久化
// ---------------------------------------------------------------------------

fn db_err(e: rusqlite::Error) -> ApiError {
    ApiError::retcode(-4, format!("数据库错误: {e}"))
}

pub fn save(state: &AppState, rec: &mut UserRecord) -> ApiResult<()> {
    let db = state.db.lock().unwrap();
    let id = store::upsert(&db, rec).map_err(db_err)?;
    rec.id = id;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record(ltoken: bool, cookie_token: bool, updated_at: i64) -> UserRecord {
        UserRecord {
            id: 1,
            aid: "100".into(),
            mid: "mid_x".into(),
            is_oversea: false,
            stoken: cookie::build_stoken_cookie("100", "mid_x", "v2_s"),
            ltoken: ltoken.then(|| cookie::build_ltoken_cookie("100", "mid_x", "v2_l")),
            cookie_token: cookie_token.then(|| {
                cookie::build_cookie_token_cookie("100", "mid_x", "v2_c")
            }),
            fingerprint: None,
            cookie_token_updated_at: updated_at,
            fingerprint_updated_at: 0,
            nickname: None,
            uid: None,
            avatar: None,
            game_roles: vec![],
        }
    }

    /// 启动按 store::list 读回账号，未过期的会话要能直接用于便笺请求。
    #[test]
    fn saved_session_can_be_reused_after_reload() {
        let db = rusqlite::Connection::open_in_memory().unwrap();
        store::init(&db).unwrap();
        let saved = record(true, true, now_ms());
        store::upsert(&db, &saved).unwrap();

        let mut restored = store::list(&db).unwrap().pop().unwrap();
        assert!(!session_tokens_due(&restored, false));
        assert_eq!(restored.stoken, saved.stoken);
        assert_eq!(
            crate::daily_note::combined_cookie(&restored).unwrap(),
            crate::daily_note::combined_cookie(&saved).unwrap()
        );

        restored.cookie_token_updated_at = now_ms() - COOKIE_TOKEN_TTL_MS - 1;
        store::upsert(&db, &restored).unwrap();
        let expired = store::list(&db).unwrap().pop().unwrap();
        assert!(session_tokens_due(&expired, false));
    }

    /// 刚登录强制换；凭证齐全且未超过 1 天则不换；缺任意一张或超过 1 天则成对重换
    #[test]
    fn session_tokens_refresh_by_force_absence_or_age() {
        let now = now_ms();
        assert!(session_tokens_due_at(&record(true, true, now), true, now));
        let cutoff = now - COOKIE_TOKEN_TTL_MS;
        assert!(!session_tokens_due_at(&record(true, true, cutoff), false, now));
        assert!(session_tokens_due_at(&record(true, true, cutoff - 1), false, now));
        assert!(session_tokens_due_at(&record(false, true, now), false, now));
        assert!(session_tokens_due_at(&record(true, false, now), false, now));
    }

    /// 「登录失效」类返回码才触发重换，参数错误、风控等不触发
    #[test]
    fn only_login_invalid_codes_trigger_a_renewal() {
        for code in [10001, -100, -111] {
            assert!(is_login_invalid(&ApiError::retcode(code, "")));
        }
        for code in [1034, -1, -101, 1008, -464, 1002] {
            assert!(!is_login_invalid(&ApiError::retcode(code, "")));
        }
    }
}
