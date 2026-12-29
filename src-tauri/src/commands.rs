//! Tauri IPC 命令层：前端 ↔ 后端的唯一入口。

use crate::cookie::{self, Cookie};
use crate::models::QrLoginResult;
use crate::passport;
use crate::response::{ApiError, ApiResult};
use crate::service::{self, UserDto};
use crate::state::{salts, AppState};
use crate::store::{self, UserRecord};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

#[tauri::command]
pub async fn list_users(state: State<'_, AppState>) -> ApiResult<Vec<UserDto>> {
    let db = state.db.lock().unwrap();
    let records =
        store::list(&db).map_err(|e| ApiError::retcode(-4, format!("数据库错误: {e}")))?;
    drop(db);
    Ok(records.iter().map(UserDto::from).collect())
}

// ---------------------------------------------------------------------------
// 扫码登录
// ---------------------------------------------------------------------------

#[derive(Serialize)]
pub struct QrCreateDto {
    pub ticket: String,
    /// 二维码 SVG，前端直接 innerHTML
    pub svg: String,
}

#[tauri::command]
pub async fn qr_login_create(state: State<'_, AppState>) -> ApiResult<QrCreateDto> {
    let salts = salts(&state).await;
    let qr = passport::create_qr_login(&state.http, &salts, &state.devices).await?;

    // 本地生成二维码 SVG（对应原版 QRCoder）
    let code = qrcode::QrCode::new(qr.url.as_bytes())
        .map_err(|e| ApiError::transport(format!("二维码生成失败: {e}")))?;
    let svg = code
        .render::<qrcode::render::svg::Color>()
        .min_dimensions(220, 220)
        .dark_color(qrcode::render::svg::Color("#000000"))
        .light_color(qrcode::render::svg::Color("#ffffff"))
        .build();

    Ok(QrCreateDto {
        ticket: qr.ticket,
        svg: svg.trim_start_matches(['\u{feff}', '\n']).to_string(),
    })
}

#[derive(Serialize)]
pub struct QrPollDto {
    /// Init=等待扫码 | Scanned=已扫码 | Confirmed=已确认 | Expired=已过期
    pub status: String,
    pub user: Option<UserDto>,
}

#[tauri::command]
pub async fn qr_login_poll(
    state: State<'_, AppState>,
    handle: AppHandle,
    ticket: String,
) -> ApiResult<QrPollDto> {
    let salts = salts(&state).await;
    let result: QrLoginResult =
        passport::query_qr_login_status(&state.http, &salts, &state.devices, &ticket).await?;

    if result.status == "Confirmed" {
        // token_type == 1 即 stoken（对应原版 Tokens.Single(t => t.TokenType is 1)）
        let stoken = result
            .tokens
            .iter()
            .find(|t| t.token_type == 1)
            .map(|t| t.token.clone())
            .ok_or_else(|| ApiError::empty_data("tokens[token_type=1]"))?;
        let user_info = result
            .user_info
            .ok_or_else(|| ApiError::empty_data("user_info"))?;

        let cookie = cookie::build_stoken_cookie(user_info.account_id(), &user_info.mid, &stoken);
        let user = service::login_with_stoken(&state, &handle, cookie, false).await?;
        return Ok(QrPollDto {
            status: "Confirmed".into(),
            user: Some(user),
        });
    }

    Ok(QrPollDto {
        status: result.status,
        user: None,
    })
}

// ---------------------------------------------------------------------------
// 手机验证码登录
// ---------------------------------------------------------------------------

/// 发送验证码结果：已发送 / 触发极验风控（需前端完成人机验证后重发）
#[derive(Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum CaptchaSendDto {
    Sent {
        action_type: String,
        countdown: i64,
    },
    Risk {
        session_id: String,
        gt: String,
        challenge: String,
    },
}

#[tauri::command]
pub async fn mobile_captcha_send(
    state: State<'_, AppState>,
    mobile: String,
    aigis: Option<String>,
) -> ApiResult<CaptchaSendDto> {
    let salts = salts(&state).await;
    match passport::create_login_captcha(
        &state.http,
        &salts,
        &state.devices,
        &mobile,
        aigis.as_deref(),
    )
    .await?
    {
        passport::CaptchaStep::Sent(data) => Ok(CaptchaSendDto::Sent {
            action_type: data.action_type,
            countdown: data.countdown,
        }),
        passport::CaptchaStep::Risk(risk) => Ok(CaptchaSendDto::Risk {
            session_id: risk.session_id,
            gt: risk.gt,
            challenge: risk.challenge,
        }),
    }
}

/// 验证码登录结果：登录成功（含用户）/ 触发极验风控
#[derive(Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum CaptchaLoginDto {
    Ok {
        user: UserDto,
    },
    Risk {
        session_id: String,
        gt: String,
        challenge: String,
    },
}

#[tauri::command]
pub async fn mobile_captcha_login(
    state: State<'_, AppState>,
    handle: AppHandle,
    mobile: String,
    captcha: String,
    action_type: String,
    aigis: Option<String>,
) -> ApiResult<CaptchaLoginDto> {
    let salts = salts(&state).await;
    let result = passport::login_by_mobile_captcha(
        &state.http,
        &salts,
        &state.devices,
        &mobile,
        &captcha,
        &action_type,
        aigis.as_deref(),
    )
    .await?;

    let result = match result {
        passport::CaptchaLoginStep::Ok(r) => r,
        passport::CaptchaLoginStep::Risk(risk) => {
            return Ok(CaptchaLoginDto::Risk {
                session_id: risk.session_id,
                gt: risk.gt,
                challenge: risk.challenge,
            })
        }
    };

    let token = result.token.ok_or_else(|| ApiError::empty_data("token"))?;
    let user_info = result
        .user_info
        .ok_or_else(|| ApiError::empty_data("user_info"))?;

    let cookie = cookie::build_stoken_cookie(user_info.account_id(), &user_info.mid, &token.token);
    let user = service::login_with_stoken(&state, &handle, cookie, false).await?;
    Ok(CaptchaLoginDto::Ok { user })
}

// ---------------------------------------------------------------------------
// Cookie 导入
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn cookie_login(
    state: State<'_, AppState>,
    handle: AppHandle,
    raw: String,
    is_oversea: bool,
) -> ApiResult<UserDto> {
    let cookie = Cookie::parse(&raw);
    let stoken = cookie
        .stoken()
        .ok_or_else(|| ApiError::retcode(-3, "Cookie 无效：需要同时包含 stuid、mid、stoken"))?;

    service::login_with_stoken(&state, &handle, stoken, is_oversea).await
}

// ---------------------------------------------------------------------------
// 用户管理
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn remove_user(state: State<'_, AppState>, handle: AppHandle, id: i64) -> ApiResult<()> {
    log::info!("[user] 移除账号 id={id}");
    crate::reminders::remove_user(&handle, id).await?;
    {
        let mut db = state.db.lock().unwrap();
        let tx = db.transaction().map_err(crate::game_record::db_err)?;
        tx.execute(
            "DELETE FROM game_records_scoped WHERE user_id=?1 AND kind='cultivation'",
            [id],
        )
        .map_err(crate::game_record::db_err)?;
        store::delete(&tx, id).map_err(crate::game_record::db_err)?;
        tx.commit().map_err(crate::game_record::db_err)?;
    }
    log::info!("[user] 已移除账号及其养成计划 id={id}");
    Ok(())
}

/// 手动续期会话凭证（LToken + CookieToken 成对重换，对应原版 RefreshCookieTokenCommand）
#[tauri::command]
pub async fn refresh_cookie_token(state: State<'_, AppState>, id: i64) -> ApiResult<UserDto> {
    log::info!("[user] 手动续期会话凭证 id={id}");
    let mut rec = {
        let db = state.db.lock().unwrap();
        let records =
            store::list(&db).map_err(|e| ApiError::retcode(-4, format!("数据库错误: {e}")))?;
        records
            .into_iter()
            .find(|r: &UserRecord| r.id == id)
            .ok_or_else(|| ApiError::retcode(-5, "用户不存在"))?
    };

    service::refresh_session_tokens(&state, &mut rec, true).await?;
    service::save(&state, &mut rec)?;
    log::info!("[user] 会话凭证续期成功 id={id}");
    Ok(UserDto::from(&rec))
}

/// 刷新角色游戏内头像（对应原版 UserGameRole.RefreshProfilePictureCommand）。
/// 不广播 users://changed（防事件回环），前端拿返回值自行重绘。
#[tauri::command]
pub async fn refresh_role_avatar(
    state: State<'_, AppState>,
    user_id: i64,
    game_uid: String,
) -> ApiResult<UserDto> {
    log::info!("[user] 刷新游戏内头像");
    let mut user = prepare_record_user(&state, user_id, &game_uid, "user").await?;
    let rec = &mut user.rec;
    match service::refresh_role_avatar(&state, rec, &game_uid).await {
        Ok(changed) => {
            if changed {
                service::save(&state, rec)?;
            }
            log::info!("[user] 游戏内头像刷新完成（changed={changed}）");
            Ok(UserDto::from(&*rec))
        }
        Err(e) => {
            log::warn!(
                "[user] 游戏内头像刷新失败: retcode={} {}",
                e.code,
                e.message
            );
            Err(e)
        }
    }
}

/// 导出用户完整 Cookie（对应原版 CopyCookieCommand）
#[tauri::command]
pub async fn export_user_cookies(state: State<'_, AppState>, id: i64) -> ApiResult<String> {
    let db = state.db.lock().unwrap();
    let records =
        store::list(&db).map_err(|e| ApiError::retcode(-4, format!("数据库错误: {e}")))?;
    drop(db);
    let rec = records
        .into_iter()
        .find(|r| r.id == id)
        .ok_or_else(|| ApiError::retcode(-5, "用户不存在"))?;
    Ok(rec.full_cookie_string())
}

// ---------------------------------------------------------------------------
// 祈愿记录
// ---------------------------------------------------------------------------

#[derive(Serialize)]
pub struct GachaArchiveDto {
    pub id: i64,
    pub uid: String,
}

#[tauri::command]
pub async fn gacha_archives(state: State<'_, AppState>) -> ApiResult<Vec<GachaArchiveDto>> {
    Ok(crate::gacha::list_archives(&state)?
        .into_iter()
        .map(|(id, uid)| GachaArchiveDto { id, uid })
        .collect())
}

#[tauri::command]
pub async fn gacha_statistics(
    state: State<'_, AppState>,
    archive_id: i64,
) -> ApiResult<crate::gacha_stats::GachaStatisticsDto> {
    let items = crate::gacha::load_items(&state, archive_id)?;
    let uid = crate::gacha::list_archives(&state)?
        .into_iter()
        .find(|(id, _)| *id == archive_id)
        .map(|(_, uid)| uid)
        .ok_or_else(|| ApiError::retcode(-5, "存档不存在"))?;
    Ok(crate::gacha_stats::build_statistics(&uid, &items))
}

#[tauri::command]
pub async fn gacha_remove_archive(state: State<'_, AppState>, archive_id: i64) -> ApiResult<()> {
    crate::gacha::remove_archive(&state, archive_id)
}

/// SToken 刷新：需要当前用户与其游戏角色（对应原版 GachaLogQuerySTokenProvider）
#[tauri::command]
pub async fn gacha_refresh_by_stoken(
    state: State<'_, AppState>,
    handle: AppHandle,
    user_id: i64,
    game_uid: String,
) -> ApiResult<String> {
    let rec = {
        let db = state.db.lock().unwrap();
        let records =
            store::list(&db).map_err(|e| ApiError::retcode(-4, format!("数据库错误: {e}")))?;
        records
            .into_iter()
            .find(|r| r.id == user_id)
            .ok_or_else(|| ApiError::retcode(-5, "用户不存在"))?
    };
    let role = rec
        .game_roles
        .iter()
        .find(|r| r.game_uid == game_uid)
        .cloned()
        .ok_or_else(|| ApiError::retcode(-6, "用户没有该游戏角色"))?;

    let salts = salts(&state).await;
    log::info!("[gacha] SToken 刷新开始（uid={game_uid}）");
    let query = match crate::gacha::build_query_from_stoken(&state, &salts, &rec, &role).await {
        Ok(q) => q,
        Err(e) => {
            log::warn!("[gacha] SToken genAuthKey 失败({}): {}", e.code, e.message);
            return Err(e);
        }
    };
    let result =
        crate::gacha::refresh_gacha_log(&state, &handle, &query, rec.is_oversea, false).await;
    match &result {
        Ok(msg) => log::info!("[gacha] SToken 刷新完成: {msg}"),
        Err(e) => log::warn!("[gacha] SToken 刷新失败({}): {}", e.code, e.message),
    }
    result
}

/// 网页缓存刷新（对应原版 GachaLogQueryWebCacheProvider）
#[tauri::command]
pub async fn gacha_refresh_by_web_cache(
    state: State<'_, AppState>,
    handle: AppHandle,
) -> ApiResult<String> {
    log::info!("[gacha] 网页缓存刷新开始");
    let query = crate::gacha::build_query_from_web_cache()?;
    let is_oversea = query.contains("region=os_");
    let result = crate::gacha::refresh_gacha_log(&state, &handle, &query, is_oversea, false).await;
    match &result {
        Ok(msg) => log::info!("[gacha] 网页缓存刷新完成: {msg}"),
        Err(e) => log::warn!("[gacha] 网页缓存刷新失败({}): {}", e.code, e.message),
    }
    result
}

/// 手动输入刷新（对应原版 GachaLogQueryManualInputProvider）
#[tauri::command]
pub async fn gacha_refresh_by_manual(
    state: State<'_, AppState>,
    handle: AppHandle,
    input: String,
    aggressive: bool,
) -> ApiResult<String> {
    log::info!("[gacha] 手动输入刷新开始");
    let query = crate::gacha::build_query_from_manual(&input)?;
    let is_oversea = query.contains("region=os_");
    let result =
        crate::gacha::refresh_gacha_log(&state, &handle, &query, is_oversea, aggressive).await;
    match &result {
        Ok(msg) => log::info!("[gacha] 手动输入刷新完成: {msg}"),
        Err(e) => log::warn!("[gacha] 手动输入刷新失败({}): {}", e.code, e.message),
    }
    result
}

// ---------------------------------------------------------------------------
// 实时便签
// ---------------------------------------------------------------------------

fn find_user(state: &AppState, user_id: i64) -> ApiResult<UserRecord> {
    let db = state.db.lock().unwrap();
    find_user_in_db(&db, user_id)
}

fn find_user_in_db(db: &rusqlite::Connection, user_id: i64) -> ApiResult<UserRecord> {
    let records = store::list(db).map_err(|e| ApiError::retcode(-4, format!("数据库错误: {e}")))?;
    records
        .into_iter()
        .find(|r| r.id == user_id)
        .ok_or_else(|| ApiError::retcode(-5, "用户不存在"))
}

/// 页面请求前的凭证懒刷新（对应原版各页面进入时的 ResumeUser）。
///
/// 绝不广播 users://changed —— 那会触发前端整页重载→再次请求→事件回环。
/// 返回凭证是否可信（无需刷新或刷新成功）：刷新失败时本地可能仍有有效凭证，调用方继续请求，
/// 但接口再报登录失效也不为其重换。
async fn refresh_credentials(state: &AppState, rec: &mut UserRecord, tag: &'static str) -> bool {
    let updated_at = rec.cookie_token_updated_at;
    match service::initialize_user(state, rec, false).await {
        Ok(()) => {
            let _ = service::save(state, rec);
            true
        }
        Err(e) => {
            // 凭证刷新失败不必然致命；但凭证若已换新（只是后面的资料/角色步骤失败），
            // 先落库，避免下次请求重复兑换
            if rec.cookie_token_updated_at != updated_at {
                let _ = service::save(state, rec);
            }
            log::warn!("[{tag}] 凭证刷新失败: {e}");
            false
        }
    }
}

/// 拉取实时便签（持有一份用户记录，便于凭证重换后原样重发）
async fn fetch_daily_note(
    rec: UserRecord,
    http: &reqwest::Client,
    salts: &crate::constants::Salts,
    devices: &crate::http::Devices,
    uid: &str,
    region: &str,
    challenge: Option<&str>,
) -> ApiResult<crate::daily_note::DailyNoteData> {
    crate::daily_note::fetch(http, salts, devices, &rec, uid, region, challenge).await
}

/// 拉取实时便签（对应原版 DailyNoteService.RefreshDailyNoteAsync：先懒刷新凭证再请求）
#[tauri::command]
pub async fn daily_note(
    state: State<'_, AppState>,
    handle: AppHandle,
    user_id: i64,
    game_uid: String,
    challenge: Option<String>,
) -> ApiResult<crate::daily_note::DailyNoteData> {
    log::info!(
        "[dailynote] 拉取实时便签（uid={game_uid}，携带验证挑战={}）",
        challenge.is_some()
    );
    let mut rec = find_user(&state, user_id)?;
    let role = rec
        .game_roles
        .iter()
        .find(|r| r.game_uid == game_uid)
        .cloned()
        .ok_or_else(|| ApiError::retcode(-6, "用户没有该游戏角色"))?;

    // 懒刷新会话凭证（超过 1 天自动用 SToken 重换）
    let credentials_ok = refresh_credentials(&state, &mut rec, "dailynote").await;

    let salts = salts(&state).await;
    let result =
        service::request_with_renew(&state, &mut rec, credentials_ok, "[dailynote]", |rec| {
            fetch_daily_note(
                rec,
                &state.http,
                &salts,
                &state.devices,
                &role.game_uid,
                &role.region,
                challenge.as_deref(),
            )
        })
        .await;
    match &result {
        Ok(note) => {
            log::info!("[dailynote] 拉取成功（uid={game_uid}）");
            crate::reminders::observe(&handle, user_id, &game_uid, note.clone()).await;
        }
        Err(e) => log::warn!(
            "[dailynote] 拉取失败（uid={game_uid}）: ({}) {}",
            e.code,
            e.message
        ),
    }
    result
}

/// 安全验证第一步：申请极验会话（对应 CardClient.CreateVerificationAsync）
#[tauri::command]
pub async fn card_create_verification(
    state: State<'_, AppState>,
    user_id: i64,
) -> ApiResult<crate::daily_note::GeetestVerificationDto> {
    log::info!("[verify] 申请极验验证会话");
    let rec = find_user(&state, user_id)?;
    let salts = salts(&state).await;
    crate::daily_note::create_verification(&state.http, &salts, &state.devices, &rec).await
}

/// 安全验证第三步：提交滑块结果换 xrpc-challenge（对应 CardClient.VerifyVerificationAsync）
#[tauri::command]
pub async fn card_verify_verification(
    state: State<'_, AppState>,
    user_id: i64,
    challenge: String,
    validate: String,
) -> ApiResult<String> {
    log::info!("[verify] 提交极验验证结果");
    let rec = find_user(&state, user_id)?;
    let salts = salts(&state).await;
    let result = crate::daily_note::verify_verification(
        &state.http,
        &salts,
        &state.devices,
        &rec,
        &challenge,
        &validate,
    )
    .await;
    match &result {
        Ok(_) => log::info!("[verify] 验证通过"),
        Err(e) => log::warn!("[verify] 验证失败: ({}) {}", e.code, e.message),
    }
    result
}

// ---------------------------------------------------------------------------
// 周期挑战记录（深境螺旋/幻想真境剧诗/幽境危战）
// 官方 API 只返回近期期数；刷新后按期落库，历史由本地保存
// ---------------------------------------------------------------------------

/// 周期/角色记录请求的用户上下文：用户记录、游戏角色，以及请求前的凭证懒刷新是否可信
struct RecordUser {
    rec: UserRecord,
    role: crate::models::GameRole,
    credentials_ok: bool,
}

async fn prepare_record_user(
    state: &AppState,
    user_id: i64,
    game_uid: &str,
    tag: &'static str,
) -> ApiResult<RecordUser> {
    let mut rec = find_user(state, user_id)?;
    let role = rec
        .game_roles
        .iter()
        .find(|r| r.game_uid == game_uid)
        .cloned()
        .ok_or_else(|| ApiError::retcode(-6, "用户没有该游戏角色"))?;
    let credentials_ok = refresh_credentials(state, &mut rec, tag).await;
    Ok(RecordUser {
        rec,
        role,
        credentials_ok,
    })
}

pub(crate) fn record_owner(
    db: &rusqlite::Connection,
    user_id: i64,
    game_uid: &str,
) -> ApiResult<UserRecord> {
    let rec = find_user_in_db(db, user_id)?;
    if rec.game_roles.iter().any(|role| role.game_uid == game_uid) {
        Ok(rec)
    } else {
        Err(ApiError::retcode(-6, "用户没有该游戏角色"))
    }
}

fn validate_chronicle_kind(kind: &str) -> ApiResult<()> {
    if matches!(kind, "abyss" | "theater" | "hard") {
        Ok(())
    } else {
        Err(ApiError::retcode(-7, "未知的记录类型"))
    }
}

/// 本地历史（秒回，不触网）：kind = abyss | theater | hard
#[tauri::command]
pub async fn chronicle_list(
    state: State<'_, AppState>,
    user_id: i64,
    game_uid: String,
    kind: String,
) -> ApiResult<Vec<serde_json::Value>> {
    validate_chronicle_kind(&kind)?;
    let db = state.db.lock().unwrap();
    record_owner(&db, user_id, &game_uid)?;
    crate::game_record::list_periods(&db, user_id, &game_uid, &kind)
}

/// 拉取一类周期记录的官方数据（深境螺旋为本期与上期各一次）。
/// 持有一份用户记录：凭证重换后用新记录原样重发。
async fn fetch_periods(
    rec: UserRecord,
    state: &AppState,
    salts: &crate::constants::Salts,
    uid: &str,
    region: &str,
    kind: &str,
    challenge: Option<&str>,
) -> ApiResult<Vec<serde_json::Value>> {
    let rec = &rec;
    let (http, devices) = (&state.http, &state.devices);
    match kind {
        // 深境螺旋：本期(schedule 1)与上期(2)各拉一次
        "abyss" => {
            let mut out = Vec::new();
            for schedule_type in [1u8, 2u8] {
                let data = crate::game_record::fetch_spiral_abyss(
                    http,
                    salts,
                    devices,
                    rec,
                    uid,
                    region,
                    schedule_type,
                    challenge,
                )
                .await?;
                out.push(serde_json::to_value(&data).unwrap_or(serde_json::Value::Null));
            }
            Ok(out.into_iter().filter(|v| !v.is_null()).collect())
        }
        "theater" => {
            let data = crate::game_record::fetch_role_combat(
                http, salts, devices, rec, uid, region, challenge,
            )
            .await?;
            Ok(serde_json::to_value(&data)
                .ok()
                .and_then(|v| v.get("data").cloned())
                .and_then(|d| d.as_array().cloned())
                .unwrap_or_default())
        }
        "hard" => {
            let data = crate::game_record::fetch_hard_challenge(
                http, salts, devices, rec, uid, region, challenge,
            )
            .await?;
            Ok(serde_json::to_value(&data)
                .ok()
                .and_then(|v| v.get("data").cloned())
                .and_then(|d| d.as_array().cloned())
                .unwrap_or_default())
        }
        _ => Err(ApiError::retcode(-7, "未知的记录类型")),
    }
}

/// 拉取官方数据并合并入库，返回合并后的全部历史期
#[tauri::command]
pub async fn chronicle_refresh(
    app: AppHandle,
    state: State<'_, AppState>,
    user_id: i64,
    game_uid: String,
    kind: String,
    challenge: Option<String>,
) -> ApiResult<Vec<serde_json::Value>> {
    validate_chronicle_kind(&kind)?;
    let revision = {
        let db = state.db.lock().unwrap();
        crate::game_record::next_revision(&db)?
    };
    let mut user = prepare_record_user(&state, user_id, &game_uid, "chronicle").await?;
    let salts = salts(&state).await;
    let uid = user.role.game_uid.clone();
    let region = user.role.region.clone();
    log::info!("[chronicle] 刷新周期记录（kind={kind}，uid={uid}）");

    let fetched = service::request_with_renew(
        &state,
        &mut user.rec,
        user.credentials_ok,
        "[chronicle]",
        |rec| {
            fetch_periods(
                rec,
                &state,
                &salts,
                &uid,
                &region,
                &kind,
                challenge.as_deref(),
            )
        },
    )
    .await?;

    // 按期号原子合并；中途失败时仍保留上次的完整缓存。
    let records = {
        let mut db = state.db.lock().unwrap();
        // 不把已移除账号或角色的请求结果重新写入缓存。
        record_owner(&db, user_id, &uid)?;
        let tx = db.transaction().map_err(crate::game_record::db_err)?;
        for period in &fetched {
            let period_id = period
                .get("schedule_id")
                .and_then(|v| v.as_i64())
                .or_else(|| {
                    period
                        .get("schedule")
                        .and_then(|s| s.get("schedule_id"))
                        .and_then(|v| v.as_i64())
                })
                .unwrap_or(0);
            if period_id > 0 {
                crate::game_record::save_period(
                    &tx, user_id, &uid, &kind, period_id, period, revision,
                )?;
            }
        }
        let records = crate::game_record::list_periods(&tx, user_id, &uid, &kind)?;
        tx.commit().map_err(crate::game_record::db_err)?;
        records
    };
    log::info!(
        "[chronicle] kind={kind} 拉取 {} 期并合并入库",
        fetched.len()
    );

    // 新记录里可能出现新角色/敌人的图片：同意本地保存时后台补下
    crate::static_res::sync_records_later(&app);

    Ok(records)
}

// ---------------------------------------------------------------------------
// 我的角色（AvatarProperty）
// ---------------------------------------------------------------------------

#[derive(Serialize, Deserialize)]
pub struct AvatarPropertyDto {
    /// index：stats（活跃统计）+ avatars（角色摘要，含 image/card_image URL）
    pub index: serde_json::Value,
    /// character/list：角色基础（等级/命座/武器摘要）
    pub list: serde_json::Value,
    /// character/detail：角色详情数组（属性/技能/命座/圣遗物）
    pub detail: serde_json::Value,
    /// 米游社计算器的基础天赋和突破阶数。老缓存和未能补充的数据仍可使用战绩。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cultivation: Option<Vec<crate::cultivation::Growth>>,
}

/// 一次拉齐我的角色数据：index + list + detail 三接口。
/// 持有一份用户记录：凭证重换后用新记录原样重发。
async fn fetch_avatar_property(
    rec: UserRecord,
    http: &reqwest::Client,
    salts: &crate::constants::Salts,
    devices: &crate::http::Devices,
    uid: &str,
    region: &str,
    challenge: Option<&str>,
) -> ApiResult<AvatarPropertyDto> {
    let rec = &rec;
    let index =
        crate::game_record::fetch_player_info(http, salts, devices, rec, uid, region, challenge)
            .await?;
    let list =
        crate::game_record::fetch_character_list(http, salts, devices, rec, uid, region, challenge)
            .await?;

    // 角色列表为 detail 提供 ids（与原版 GetCharacterDetailAsync 一致）
    let ids: Vec<i64> = list
        .get("list")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|c| {
                    let id = c.get("id")?;
                    id.as_i64().or_else(|| id.as_str()?.parse().ok())
                })
                .collect()
        })
        .unwrap_or_default();
    let detail = crate::game_record::fetch_character_detail(
        http, salts, devices, rec, uid, region, &ids, challenge,
    )
    .await?;
    Ok(AvatarPropertyDto {
        index,
        list,
        detail,
        cultivation: None,
    })
}

/// 一次拉齐我的角色数据（index + list + detail 三接口）
#[tauri::command]
pub async fn avatar_property_refresh(
    app: AppHandle,
    state: State<'_, AppState>,
    user_id: i64,
    game_uid: String,
    challenge: Option<String>,
    cultivation: Option<bool>,
) -> ApiResult<AvatarPropertyDto> {
    let revision = {
        let db = state.db.lock().unwrap();
        crate::game_record::next_revision(&db)?
    };
    let mut user = prepare_record_user(&state, user_id, &game_uid, "avatar_property").await?;
    let salts = salts(&state).await;
    let uid = user.role.game_uid.clone();
    let region = user.role.region.clone();
    log::info!("[avatar_property] 刷新我的角色（uid={uid}）");

    let mut dto = service::request_with_renew(
        &state,
        &mut user.rec,
        user.credentials_ok,
        "[avatar_property]",
        |rec| {
            fetch_avatar_property(
                rec,
                &state.http,
                &salts,
                &state.devices,
                &uid,
                &region,
                challenge.as_deref(),
            )
        },
    )
    .await?;
    if cultivation == Some(true) && !user.rec.is_oversea {
        match crate::cultivation::growth(&state, &salts, &user.rec, &user.role).await {
            Ok(rows) => {
                log::info!("[cultivation] 已补充 {} 条角色突破与天赋记录", rows.len());
                dto.cultivation = Some(rows);
            }
            Err(e) => log::warn!(
                "[cultivation] 补充养成数据失败，使用角色战绩 retcode={} message={}",
                e.code,
                e.message
            ),
        }
    }
    let AvatarPropertyDto {
        ref index,
        ref list,
        ..
    } = dto;

    log::info!(
        "[avatar_property] 刷新完成（{} 个角色）",
        list.get("list")
            .and_then(|v| v.as_array())
            .map(|a| a.len())
            .unwrap_or_default()
    );
    {
        let db = state.db.lock().unwrap();
        let mut owner = record_owner(&db, user_id, &uid)?;
        if let Ok(value) = serde_json::to_value(&dto) {
            match crate::game_record::save_period(
                &db,
                user_id,
                &uid,
                "avatar_property",
                0,
                &value,
                revision,
            ) {
                Ok(true) => {
                    // 仅使用最新账号记录更新头像，较早返回的数据不覆盖较新的头像。
                    if let Some(head) = crate::game_record::head_icon_of(index) {
                        if let Some(role) = owner
                            .game_roles
                            .iter_mut()
                            .find(|role| role.game_uid == uid)
                        {
                            if role.avatar != head {
                                role.avatar = head.to_string();
                                if let Err(e) = store::upsert(&db, &owner) {
                                    log::warn!("[avatar_property] 游戏头像回填保存失败: {e}");
                                }
                            }
                        }
                    }
                }
                Ok(false) => {
                    if let Some((raw, _)) =
                        crate::game_record::cached_period(&db, user_id, &uid, "avatar_property", 0)?
                    {
                        return serde_json::from_str(&raw)
                            .map_err(|e| ApiError::transport(format!("缓存解析失败: {e}")));
                    }
                }
                Err(e) => log::warn!("[avatar_property] 缓存写入失败: {e}"),
            }
        }
    }
    crate::static_res::sync_records_later(&app);
    Ok(dto)
}

/// 我的角色本地缓存（秒回，不触网；对应原版进入页面先显示缓存的行为）
#[derive(Serialize)]
pub struct AvatarPropertyCacheDto {
    pub data: AvatarPropertyDto,
    /// unix 毫秒
    pub updated_at: i64,
}

#[tauri::command]
pub async fn avatar_property_cache(
    state: State<'_, AppState>,
    user_id: i64,
    game_uid: String,
) -> ApiResult<Option<AvatarPropertyCacheDto>> {
    // 归属校验：该 uid 必须属于指定用户，避免越权读取
    let db = state.db.lock().unwrap();
    let rec = find_user_in_db(&db, user_id)?;
    if !rec.game_roles.iter().any(|r| r.game_uid == game_uid) {
        return Ok(None);
    }
    let row = crate::game_record::cached_period(&db, user_id, &game_uid, "avatar_property", 0)?;
    let Some((raw, updated_at)) = row else {
        return Ok(None);
    };
    let data: AvatarPropertyDto = serde_json::from_str(&raw)
        .map_err(|e| ApiError::transport(format!("缓存解析失败: {e}")))?;
    Ok(Some(AvatarPropertyCacheDto { data, updated_at }))
}
