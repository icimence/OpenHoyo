//! 周期挑战记录（对应原版 GameRecordClient 的 SpiralAbyss / RoleCombat / HardChallenge）。
//!
//! 请求规格与实时便签一致（XRpc + 组合 Cookie + 指纹 + webstatic Referer
//! + x-rpc-tool_verison + DS Gen2(X4)），复用 daily_note::record_spec。
//!
//! 同样支持 1034/5003 风控验证后带 x-rpc-challenge 重试。

use crate::constants::{self, Salts};
use crate::daily_note::record_spec;
use crate::http::{self, Devices};
use crate::models::{de_i32_flexible, de_i64_flexible};
use crate::response::{unwrap_envelope, ApiError, ApiResult};
use crate::store::UserRecord;
use serde::{Deserialize, Serialize};

// ---------------------------------------------------------------------------
// 持久化：官方 API 只返回近期期数，历史期由客户端按 (uid, kind, 期号) 落库保存
// （对应原版 SpiralAbyssEntry / RoleCombatEntry / HardChallengeEntry 实体）
// ---------------------------------------------------------------------------

pub fn init_tables(conn: &rusqlite::Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS game_records (
            uid        TEXT    NOT NULL,
            kind       TEXT    NOT NULL,
            period_id  INTEGER NOT NULL,
            data       TEXT    NOT NULL,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY (uid, kind, period_id)
        );
        CREATE TABLE IF NOT EXISTS game_records_scoped (
            user_id    INTEGER NOT NULL,
            uid        TEXT    NOT NULL,
            kind       TEXT    NOT NULL,
            period_id  INTEGER NOT NULL,
            data       TEXT    NOT NULL,
            updated_at INTEGER NOT NULL,
            revision   INTEGER NOT NULL,
            PRIMARY KEY (user_id, uid, kind, period_id)
        );
        CREATE TABLE IF NOT EXISTS game_record_revision (
            singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
            value INTEGER NOT NULL
        );
        INSERT OR IGNORE INTO game_record_revision VALUES (1, 0);",
    )
}

/// Reserve a revision while the caller holds the database mutex, before awaiting HTTP.
pub fn next_revision(conn: &rusqlite::Connection) -> ApiResult<i64> {
    conn.execute("UPDATE game_record_revision SET value = value + 1 WHERE singleton = 1", [])
        .map_err(db_err)?;
    conn.query_row("SELECT value FROM game_record_revision WHERE singleton = 1", [], |row| row.get(0))
        .map_err(db_err)
}

pub(crate) fn db_err(e: rusqlite::Error) -> ApiError {
    ApiError::retcode(-4, format!("数据库错误: {e}"))
}

/// upsert 一期记录；返回是否落库，旧请求完成时不会覆盖较新的同一期数据。
pub fn save_period(
    conn: &rusqlite::Connection,
    user_id: i64,
    uid: &str,
    kind: &str,
    period_id: i64,
    data: &serde_json::Value,
    revision: i64,
) -> ApiResult<bool> {
    let json =
        serde_json::to_string(data).map_err(|e| ApiError::transport(format!("序列化失败: {e}")))?;
    let changed = conn.execute(
        "INSERT INTO game_records_scoped (user_id, uid, kind, period_id, data, updated_at, revision) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(user_id, uid, kind, period_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, revision = excluded.revision
         WHERE excluded.revision >= game_records_scoped.revision",
        rusqlite::params![user_id, uid, kind, period_id, json, crate::service::now_ms(), revision],
    )
    .map_err(db_err)?;
    Ok(changed > 0)
}

/// 读取指定账号的单条缓存和更新时间，不读取无账号归属的旧表。
pub fn cached_period(
    conn: &rusqlite::Connection,
    user_id: i64,
    uid: &str,
    kind: &str,
    period_id: i64,
) -> ApiResult<Option<(String, i64)>> {
    use rusqlite::OptionalExtension;
    conn.query_row(
        "SELECT data, updated_at FROM game_records_scoped
         WHERE user_id = ?1 AND uid = ?2 AND kind = ?3 AND period_id = ?4",
        rusqlite::params![user_id, uid, kind, period_id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )
    .optional()
    .map_err(db_err)
}

/// 读取指定账号、UID、玩法的全部历史期；不回退到无归属的旧表。
pub fn list_periods(
    conn: &rusqlite::Connection,
    user_id: i64,
    uid: &str,
    kind: &str,
) -> ApiResult<Vec<serde_json::Value>> {
    let mut stmt = conn
        .prepare(
            "SELECT data, period_id FROM game_records_scoped WHERE user_id = ?1 AND uid = ?2 AND kind = ?3 ORDER BY period_id DESC",
        )
        .map_err(db_err)?;
    let rows = stmt
        .query_map(rusqlite::params![user_id, uid, kind], |row| {
            let raw: String = row.get(0)?;
            let mut view: serde_json::Value = serde_json::from_str(&raw).unwrap_or_default();
            // 早期快照可能只有成绩。用数据库原有的期号补齐返回视图，不改写历史 JSON。
            if let Some(record) = view.as_object_mut() {
                let id: i64 = row.get(1)?;
                if kind == "abyss" {
                    record.entry("schedule_id").or_insert(id.into());
                } else if matches!(kind, "theater" | "hard") {
                    if let Some(schedule) = record
                        .entry("schedule")
                        .or_insert_with(|| serde_json::json!({}))
                        .as_object_mut()
                    {
                        schedule.entry("schedule_id").or_insert(id.into());
                    }
                }
            }
            Ok(view)
        })
        .map_err(db_err)?;
    Ok(rows
        .filter_map(|r| r.ok())
        .filter(|v| !v.is_null())
        .collect())
}

#[cfg(test)]
mod scoped_record_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn history_isolated_by_account_uid_and_kind() {
        let db = rusqlite::Connection::open_in_memory().unwrap();
        init_tables(&db).unwrap();
        db.execute("INSERT INTO game_records VALUES ('A', 'abyss', 99, '{}', 0)", []).unwrap();
        assert!(list_periods(&db, 1, "A", "abyss").unwrap().is_empty());
        for (user, uid, kind, value) in [(1, "A", "abyss", 1), (2, "A", "abyss", 2),
            (1, "B", "abyss", 3), (1, "A", "hard", 4), (1, "A", "theater", 5)] {
            save_period(&db, user, uid, kind, 1, &json!(value), next_revision(&db).unwrap()).unwrap();
            assert_eq!(list_periods(&db, user, uid, kind).unwrap(), vec![json!(value)]);
        }
        save_period(&db, 1, "A", "abyss", 2, &json!(10), next_revision(&db).unwrap()).unwrap();
        save_period(&db, 1, "A", "abyss", 1, &json!(11), next_revision(&db).unwrap()).unwrap();
        assert_eq!(list_periods(&db, 1, "A", "abyss").unwrap(), vec![json!(10), json!(11)]);
        assert_eq!(list_periods(&db, 2, "A", "abyss").unwrap(), vec![json!(2)]);
        assert_eq!(list_periods(&db, 1, "B", "abyss").unwrap(), vec![json!(3)]);
        assert_eq!(list_periods(&db, 1, "A", "hard").unwrap(), vec![json!(4)]);
        assert_eq!(list_periods(&db, 1, "A", "theater").unwrap(), vec![json!(5)]);
        assert!(list_periods(&db, 3, "A", "abyss").unwrap().is_empty());
    }

    #[test]
    fn delayed_refresh_cannot_overwrite_newer_same_scope() {
        let db = rusqlite::Connection::open_in_memory().unwrap();
        init_tables(&db).unwrap();
        let old = next_revision(&db).unwrap();
        let new = next_revision(&db).unwrap();
        save_period(&db, 1, "A", "abyss", 1, &json!("new"), new).unwrap();
        save_period(&db, 1, "A", "abyss", 1, &json!("old"), old).unwrap();
        // The older result may still contribute a previously unseen historical period.
        save_period(&db, 1, "A", "abyss", 2, &json!("history"), old).unwrap();
        assert_eq!(list_periods(&db, 1, "A", "abyss").unwrap(), vec![json!("history"), json!("new")]);
    }
}

/// 通用拉取：GameRecord 系 GET 接口，返回整个 data JSON
async fn fetch_record(
    client: &reqwest::Client,
    salts: &Salts,
    devices: &Devices,
    user: &UserRecord,
    url: String,
    xrpc_challenge: Option<&str>,
) -> ApiResult<serde_json::Value> {
    let mut spec = record_spec(user, url, reqwest::Method::GET, None)?;
    if let Some(challenge) = xrpc_challenge {
        spec = spec.with_header("x-rpc-challenge", challenge);
    }
    let resp = match http::request::<serde_json::Value>(client, salts, devices, spec).await {
        Ok(r) => r,
        Err(e) if e.code == 1034 || e.code == 5003 => {
            return Err(ApiError::retcode(
                e.code,
                "当前账号被标记风险，需要完成安全验证后重试",
            ));
        }
        Err(e) => return Err(e),
    };
    unwrap_envelope(resp.envelope, "game_record")
}

/// 通用拉取：GameRecord 系 POST 接口（character/list、character/detail）
async fn fetch_record_post(
    client: &reqwest::Client,
    salts: &Salts,
    devices: &Devices,
    user: &UserRecord,
    url: String,
    body: serde_json::Value,
    xrpc_challenge: Option<&str>,
) -> ApiResult<serde_json::Value> {
    let mut spec = record_spec(user, url, reqwest::Method::POST, Some(body))?;
    if let Some(challenge) = xrpc_challenge {
        spec = spec.with_header("x-rpc-challenge", challenge);
    }
    let resp = match http::request::<serde_json::Value>(client, salts, devices, spec).await {
        Ok(r) => r,
        Err(e) if e.code == 1034 || e.code == 5003 => {
            return Err(ApiError::retcode(
                e.code,
                "当前账号被标记风险，需要完成安全验证后重试",
            ));
        }
        Err(e) => return Err(e),
    };
    unwrap_envelope(resp.envelope, "game_record")
}

// ---------------------------------------------------------------------------
// 深境螺旋（SpiralAbyss）
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct SpiralAbyss {
    #[serde(deserialize_with = "de_i64_flexible")]
    pub schedule_id: i64,
    #[serde(deserialize_with = "de_i64_flexible")]
    pub start_time: i64,
    #[serde(deserialize_with = "de_i64_flexible")]
    pub end_time: i64,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub total_battle_times: i32,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub total_win_times: i32,
    pub max_floor: String,
    pub reveal_rank: Vec<AbyssRank>,
    pub defeat_rank: Vec<AbyssRank>,
    pub damage_rank: Vec<AbyssRank>,
    pub take_damage_rank: Vec<AbyssRank>,
    pub normal_skill_rank: Vec<AbyssRank>,
    pub energy_skill_rank: Vec<AbyssRank>,
    pub floors: Vec<AbyssFloor>,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub total_star: i32,
    pub is_unlock: bool,
    pub is_just_skipped_floor: bool,
    pub skipped_floor: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct AbyssRank {
    pub avatar_icon: String,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub value: i32,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub rarity: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct AbyssFloor {
    #[serde(deserialize_with = "de_i32_flexible")]
    pub index: i32,
    pub icon: String,
    pub is_unlock: bool,
    #[serde(deserialize_with = "de_i64_flexible")]
    pub settle_time: i64,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub star: i32,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub max_star: i32,
    pub levels: Vec<AbyssLevel>,
    pub ley_line_disorder: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct AbyssLevel {
    #[serde(deserialize_with = "de_i32_flexible")]
    pub index: i32,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub star: i32,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub max_star: i32,
    pub battles: Vec<AbyssBattle>,
    pub top_half_floor_monster: Option<Vec<AbyssMonster>>,
    pub bottom_half_floor_monster: Option<Vec<AbyssMonster>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct AbyssBattle {
    #[serde(deserialize_with = "de_i32_flexible")]
    pub index: i32,
    #[serde(deserialize_with = "de_i64_flexible")]
    pub timestamp: i64,
    pub avatars: Vec<AbyssAvatar>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct AbyssAvatar {
    pub icon: String,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub level: i32,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub rarity: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct AbyssMonster {
    pub name: String,
    pub icon: String,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub level: i32,
}

/// schedule_type: 1=本期, 2=上期
#[allow(clippy::too_many_arguments)] // 与现有调用处的请求参数一一对应，避免只为阈值引入一次性参数结构体
pub async fn fetch_spiral_abyss(
    client: &reqwest::Client,
    salts: &Salts,
    devices: &Devices,
    user: &UserRecord,
    uid: &str,
    region: &str,
    schedule_type: u8,
    xrpc_challenge: Option<&str>,
) -> ApiResult<SpiralAbyss> {
    let url = constants::url_spiral_abyss(uid, region, user.is_oversea, schedule_type);
    let value = fetch_record(client, salts, devices, user, url, xrpc_challenge).await?;
    serde_json::from_value(value)
        .map_err(|e| ApiError::transport(format!("spiralAbyss 解析失败: {e}")))
}

// ---------------------------------------------------------------------------
// 幻想真境剧诗（RoleCombat / Imaginarium Theater）
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct RoleCombat {
    pub data: Vec<RoleCombatData>,
    pub is_unlock: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct RoleCombatData {
    pub detail: RoleCombatDetail,
    pub stat: RoleCombatStat,
    pub schedule: RoleCombatSchedule,
    pub has_data: bool,
    pub has_detail_data: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct RoleCombatDetail {
    pub rounds_data: Vec<RoleCombatRoundData>,
    pub detail_stat: Option<RoleCombatStat>,
    pub backup_avatars: Vec<TheaterAvatar>,
    /// 注意：米哈游原始字段拼写就是 fight_statisic（sic），对外序列化恢复规范拼写
    #[serde(rename(serialize = "fight_statistics", deserialize = "fight_statisic"))]
    pub fight_statistics: RoleCombatFightStatistics,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct RoleCombatStat {
    #[serde(deserialize_with = "de_i32_flexible")]
    pub difficulty_id: i32,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub max_round_id: i32,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub heraldry: i32,
    pub get_medal_round_list: Vec<i32>,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub medal_num: i32,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub coin_num: i32,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub avatar_bonus_num: i32,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub rent_cnt: i32,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub tarot_finished_cnt: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct RoleCombatSchedule {
    #[serde(deserialize_with = "de_i64_flexible")]
    pub start_time: i64,
    #[serde(deserialize_with = "de_i64_flexible")]
    pub end_time: i64,
    #[serde(rename = "schedule_type", deserialize_with = "de_i32_flexible")]
    pub schedule_type: i32,
    #[serde(deserialize_with = "de_i64_flexible")]
    pub schedule_id: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct RoleCombatRoundData {
    pub avatars: Vec<TheaterAvatar>,
    pub choice_cards: Vec<TheaterBuff>,
    pub buffs: Vec<TheaterBuff>,
    pub is_get_medal: bool,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub round_id: i32,
    #[serde(deserialize_with = "de_i64_flexible")]
    pub finish_time: i64,
    pub enemies: Vec<TheaterEnemy>,
    pub splendour_buff: Option<TheaterSplendourBuff>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct TheaterAvatar {
    pub name: String,
    /// 1=正常 2=试用 3=支援（对应 RoleCombatAvatarType）
    #[serde(deserialize_with = "de_i32_flexible")]
    pub avatar_type: i32,
    pub element: String,
    pub image: String,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub level: i32,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub rarity: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct TheaterBuff {
    pub icon: String,
    pub name: String,
    pub desc: String,
    pub is_enhanced: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct TheaterEnemy {
    pub name: String,
    pub icon: String,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub level: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct TheaterSplendourBuff {
    pub summary: Option<TheaterSplendourSummary>,
    pub buffs: Vec<TheaterSplendourBuffItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct TheaterSplendourSummary {
    pub icon: String,
    pub name: String,
    pub desc: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct TheaterSplendourBuffItem {
    pub icon: String,
    pub name: String,
    pub desc: String,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub level: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct RoleCombatFightStatistics {
    pub max_defeat_avatar: Option<TheaterStatAvatar>,
    pub max_damage_avatar: Option<TheaterStatAvatar>,
    pub max_take_damage_avatar: Option<TheaterStatAvatar>,
    pub total_coin_consumed: Option<TheaterStatAvatar>,
    pub shortest_avatar_list: Vec<TheaterStatAvatar>,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub total_use_time: i32,
    pub is_show_battle_stats: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct TheaterStatAvatar {
    pub avatar_icon: String,
    /// 可能为空字符串
    pub value: String,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub rarity: i32,
}

pub async fn fetch_role_combat(
    client: &reqwest::Client,
    salts: &Salts,
    devices: &Devices,
    user: &UserRecord,
    uid: &str,
    region: &str,
    xrpc_challenge: Option<&str>,
) -> ApiResult<RoleCombat> {
    let url = constants::url_role_combat(uid, region, user.is_oversea);
    let value = fetch_record(client, salts, devices, user, url, xrpc_challenge).await?;
    serde_json::from_value(value)
        .map_err(|e| ApiError::transport(format!("role_combat 解析失败: {e}")))
}

// ---------------------------------------------------------------------------
// 幽境危战（HardChallenge）
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct HardChallenge {
    pub data: Vec<HardChallengeData>,
    pub is_unlock: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct HardChallengeData {
    pub schedule: HardChallengeSchedule,
    pub single: HardChallengeEntry,
    pub mp: HardChallengeEntry,
    pub blings: Vec<BlingAvatar>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct HardChallengeSchedule {
    #[serde(deserialize_with = "de_i64_flexible")]
    pub schedule_id: i64,
    #[serde(deserialize_with = "de_i64_flexible")]
    pub start_time: i64,
    #[serde(deserialize_with = "de_i64_flexible")]
    pub end_time: i64,
    pub is_valid: bool,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct HardChallengeEntry {
    pub best: Option<HardChallengeBest>,
    pub challenge: Vec<HardChallengeChallenge>,
    pub has_data: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct HardChallengeBest {
    #[serde(deserialize_with = "de_i32_flexible")]
    pub difficulty: i32,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub seconds: i32,
    pub icon: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct HardChallengeChallenge {
    pub name: String,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub second: i32,
    pub teams: Vec<HcAvatar>,
    pub best_avatar: Vec<HcBestAvatar>,
    pub monster: HcMonster,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct HcAvatar {
    pub name: String,
    pub image: String,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub level: i32,
    /// 实际为命座数
    #[serde(deserialize_with = "de_i32_flexible")]
    pub rank: i32,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub rarity: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct HcBestAvatar {
    pub side_icon: String,
    #[serde(deserialize_with = "de_i64_flexible")]
    pub dps: i64,
    /// 1=最强一击 2=最高总伤害
    #[serde(
        rename(serialize = "kind", deserialize = "type"),
        deserialize_with = "de_i32_flexible"
    )]
    pub kind: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct HcMonster {
    pub name: String,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub level: i32,
    pub icon: String,
    pub desc: Vec<String>,
    pub tags: Vec<HcMonsterTag>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct HcMonsterTag {
    #[serde(rename(serialize = "description", deserialize = "desc"))]
    pub description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct BlingAvatar {
    pub name: String,
    pub image: String,
    /// 最终是否上榜
    pub is_plus: bool,
    #[serde(deserialize_with = "de_i32_flexible")]
    pub rarity: i32,
}

pub async fn fetch_hard_challenge(
    client: &reqwest::Client,
    salts: &Salts,
    devices: &Devices,
    user: &UserRecord,
    uid: &str,
    region: &str,
    xrpc_challenge: Option<&str>,
) -> ApiResult<HardChallenge> {
    let url = constants::url_hard_challenge(uid, region, user.is_oversea);
    let value = fetch_record(client, salts, devices, user, url, xrpc_challenge).await?;
    serde_json::from_value(value)
        .map_err(|e| ApiError::transport(format!("hard_challenge 解析失败: {e}")))
}

// ---------------------------------------------------------------------------
// 我的角色（AvatarProperty）：index + character/list + character/detail
// 数据结构与原版 PlayerInfo/Character/DetailedCharacter 一致，前端负责组装视图
// ---------------------------------------------------------------------------

/// GET index：玩家统计 + 角色摘要列表（含 image/card_image 原生 URL）
pub async fn fetch_player_info(
    client: &reqwest::Client,
    salts: &Salts,
    devices: &Devices,
    user: &UserRecord,
    uid: &str,
    region: &str,
    xrpc_challenge: Option<&str>,
) -> ApiResult<serde_json::Value> {
    let url = constants::url_player_info(uid, region, user.is_oversea);
    fetch_record(client, salts, devices, user, url, xrpc_challenge).await
}

/// index.role.game_head_icon：玩家在游戏内设置的头像（米哈游官方 act-webstatic 图片）
pub fn head_icon_of(index: &serde_json::Value) -> Option<&str> {
    index
        .get("role")
        .and_then(|r| r.get("game_head_icon"))
        .and_then(|v| v.as_str())
        .filter(|s| s.starts_with("http"))
}

/// POST character/list：角色基础（等级/命座/武器摘要）
pub async fn fetch_character_list(
    client: &reqwest::Client,
    salts: &Salts,
    devices: &Devices,
    user: &UserRecord,
    uid: &str,
    region: &str,
    xrpc_challenge: Option<&str>,
) -> ApiResult<serde_json::Value> {
    let url = constants::url_character_list(user.is_oversea);
    let body = serde_json::json!({ "sort_type": 1, "role_id": uid, "server": region });
    fetch_record_post(client, salts, devices, user, url, body, xrpc_challenge).await
}

/// POST character/detail：角色详情（属性/技能/命座/圣遗物），ids 为空则拉全部
#[allow(clippy::too_many_arguments)] // 与 character/list 的请求签名保持一致
pub async fn fetch_character_detail(
    client: &reqwest::Client,
    salts: &Salts,
    devices: &Devices,
    user: &UserRecord,
    uid: &str,
    region: &str,
    character_ids: &[i64],
    xrpc_challenge: Option<&str>,
) -> ApiResult<serde_json::Value> {
    let url = constants::url_character_detail(user.is_oversea);
    let ids: Vec<serde_json::Value> = character_ids.iter().map(|v| serde_json::json!(v)).collect();
    let body = serde_json::json!({ "character_ids": ids, "role_id": uid, "server": region });
    fetch_record_post(client, salts, devices, user, url, body, xrpc_challenge).await
}
