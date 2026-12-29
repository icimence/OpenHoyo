//! 每个账号、UID、角色形态一条养成计划。复用带修订号的本地记录表，不改旧库结构。
//! 材料和日历由 scripts/sync-cultivation.mjs 生成，随客户端发布，不存入用户记录。
use crate::commands::record_owner;
use crate::game_record::{db_err, next_revision, save_period};
use crate::models::de_i32_flexible;
use crate::response::{ApiError, ApiResult};
use crate::state::AppState;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::State;

const KIND: &str = "cultivation";

#[derive(Clone, Deserialize, Serialize)]
pub struct WeaponGoal {
    id: i64,
    level: u8,
    ascended: bool,
}

#[derive(Clone, Deserialize, Serialize)]
pub struct Target {
    avatar_id: i64,
    element: u8,
    level: u8,
    ascended: bool,
    talents: [u8; 3],
    weapon: Option<WeaponGoal>,
    // 仅在接口缺少突破阶数、且角色仍停留在该等级时使用用户确认值。
    #[serde(default)]
    confirmed_level: Option<u8>,
}

impl Target {
    fn key(&self) -> ApiResult<i64> {
        let valid_level = |level: u8, ascended: bool| {
            (1..=90).contains(&level) && (!ascended || matches!(level, 20 | 40 | 50 | 60 | 70 | 80))
        };
        if !(10_000_000..20_000_000).contains(&self.avatar_id)
            || !(1..=7).contains(&self.element)
            || !valid_level(self.level, self.ascended)
            || self
                .confirmed_level
                .is_some_and(|level| !valid_level(level, true))
            || self.talents.iter().any(|v| !(1..=10).contains(v))
            || self.weapon.as_ref().is_some_and(|w| {
                !(10_000..100_000).contains(&w.id) || !valid_level(w.level, w.ascended)
            })
        {
            return Err(ApiError::retcode(-7, "角色、武器或目标等级不正确"));
        }
        Ok(self.avatar_id * 10 + i64::from(self.element))
    }
}

#[derive(Deserialize, Serialize)]
pub struct Plan {
    target: Target,
    revision: i64,
    completed_at: Option<i64>,
    weapon_done: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Action {
    Save,
    Remove,
    WeaponDone,
    Complete,
}

fn list(db: &Connection, user: i64, uid: &str) -> ApiResult<Vec<Plan>> {
    record_owner(db, user, uid)?;
    let mut stmt = db.prepare(
        "SELECT data FROM game_records_scoped WHERE user_id=?1 AND uid=?2 AND kind=?3 ORDER BY revision DESC",
    ).map_err(db_err)?;
    let rows = stmt
        .query_map(params![user, uid, KIND], |r| r.get::<_, String>(0))
        .map_err(db_err)?;
    rows.map(|raw| {
        serde_json::from_str(&raw.map_err(db_err)?)
            .map_err(|_| ApiError::retcode(-4, "养成计划读取失败，请保留本地数据"))
    })
    .collect()
}

fn change(
    db: &mut Connection,
    user: i64,
    uid: &str,
    action: Action,
    target: Target,
    expected: i64,
) -> ApiResult<Vec<Plan>> {
    let key = target.key()?;
    let tx = db.transaction().map_err(db_err)?;
    let current = list(&tx, user, uid)?
        .into_iter()
        .find(|p| p.target.key().ok() == Some(key));
    // 后到的同步结果不能复活已删除的计划，也不能把编辑后的新目标标为完成。
    if current.as_ref().map_or(0, |p| p.revision) != expected
        || (current.is_none() && !matches!(action, Action::Save))
    {
        return Err(ApiError::retcode(-8, "养成计划已变化，请刷新后重试"));
    }
    if matches!(action, Action::Remove) {
        tx.execute("DELETE FROM game_records_scoped WHERE user_id=?1 AND uid=?2 AND kind=?3 AND period_id=?4",
            params![user, uid, KIND, key]).map_err(db_err)?;
    } else {
        let revision = next_revision(&tx)?;
        let plan = match action {
            Action::Save => Plan {
                target,
                revision,
                completed_at: None,
                weapon_done: false,
            },
            _ => {
                let mut p = current.ok_or_else(|| ApiError::retcode(-8, "养成计划不存在"))?;
                if matches!(action, Action::Complete) {
                    p.completed_at = Some(crate::service::now_ms());
                }
                p.weapon_done = p.target.weapon.is_some();
                p.revision = revision;
                p
            }
        };
        let value =
            serde_json::to_value(plan).map_err(|_| ApiError::retcode(-4, "养成计划保存失败"))?;
        save_period(&tx, user, uid, KIND, key, &value, revision)?;
    }
    let plans = list(&tx, user, uid)?;
    tx.commit().map_err(db_err)?;
    Ok(plans)
}

fn report(result: ApiResult<Vec<Plan>>) -> ApiResult<Vec<Plan>> {
    match &result {
        Ok(rows) => log::info!("[cultivation] 操作成功，共 {} 条计划", rows.len()),
        Err(e) => log::warn!(
            "[cultivation] 操作失败 retcode={} message={}",
            e.code,
            e.message
        ),
    }
    result
}

#[tauri::command]
pub fn cultivation_list(
    state: State<'_, AppState>,
    user_id: i64,
    game_uid: String,
) -> ApiResult<Vec<Plan>> {
    log::info!("[cultivation] 读取计划 user={user_id} uid={game_uid}");
    report(list(&state.db.lock().unwrap(), user_id, &game_uid))
}

#[tauri::command]
pub fn cultivation_change(
    state: State<'_, AppState>,
    user_id: i64,
    game_uid: String,
    action: Action,
    target: Target,
    expected: i64,
) -> ApiResult<Vec<Plan>> {
    log::info!("[cultivation] {action:?} user={user_id} uid={game_uid} avatar={} element={} level={} talents={:?}",
        target.avatar_id, target.element, target.level, target.talents);
    report(change(
        &mut state.db.lock().unwrap(),
        user_id,
        &game_uid,
        action,
        target,
        expected,
    ))
}

// 战绩可能没有角色的突破阶数，天赋还可能含命座加成。仅补充计算器返回的练度字段。
#[derive(Deserialize, Serialize)]
pub struct Growth {
    #[serde(deserialize_with = "de_i32_flexible")]
    id: i32,
    #[serde(deserialize_with = "de_i32_flexible")]
    element_attr_id: i32,
    #[serde(deserialize_with = "de_i32_flexible")]
    level_current: i32,
    #[serde(deserialize_with = "de_i32_flexible")]
    promote_level: i32,
    #[serde(default)]
    skill_list: Vec<Skill>,
}

#[derive(Deserialize, Serialize)]
struct Skill {
    #[serde(deserialize_with = "de_i32_flexible")]
    group_id: i32,
    #[serde(default, deserialize_with = "de_i32_flexible")]
    level_current: i32,
}

#[derive(Deserialize)]
struct GrowthList {
    list: Vec<Growth>,
    #[serde(deserialize_with = "de_i32_flexible")]
    total: i32,
}

pub async fn growth(
    state: &AppState,
    salts: &crate::constants::Salts,
    user: &crate::store::UserRecord,
    role: &crate::models::GameRole,
) -> ApiResult<Vec<Growth>> {
    use crate::http::{request, Profile, RequestSpec};
    const URL: &str = "https://api-takumi.mihoyo.com/event/e20200928calculate/v1/sync/avatar/list";
    let mut rows = vec![];
    for page in 1..=10 {
        let body = serde_json::json!({
            "uid": role.game_uid, "region": role.region, "page": page, "size": 200,
            "lang": "zh-cn", "element_attr_ids": [], "weapon_cat_ids": []
        });
        let spec = RequestSpec::post(URL, Profile::XRpc, body)
            .with_cookie_raw(crate::daily_note::combined_cookie(user)?)
            .with_referer("https://webstatic.mihoyo.com/");
        let response = request::<GrowthList>(&state.http, salts, &state.devices, spec).await?;
        let data = crate::response::unwrap_envelope(response.envelope, "cultivation")?;
        if data.list.is_empty() {
            break;
        }
        rows.extend(data.list);
        if rows.len() == data.total as usize {
            return Ok(rows);
        }
        if rows.len() > data.total as usize {
            break;
        }
    }
    Err(ApiError::retcode(-2, "计算器返回的角色列表不完整"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scoped_db() -> Connection {
        let db = Connection::open_in_memory().unwrap();
        crate::store::init(&db).unwrap();
        crate::game_record::init_tables(&db).unwrap();
        db.execute_batch(
            r#"
            INSERT INTO users (id, mid, stoken, game_roles) VALUES
            (1, 'fixture-1', '', '[{"game_uid":"A"},{"game_uid":"B"}]'),
            (2, 'fixture-2', '', '[{"game_uid":"A"}]');
        "#,
        )
        .unwrap();
        db
    }

    fn target() -> Target {
        Target {
            avatar_id: 10000005,
            element: 2,
            level: 90,
            ascended: false,
            talents: [6, 8, 10],
            weapon: Some(WeaponGoal {
                id: 11509,
                level: 80,
                ascended: true,
            }),
            confirmed_level: Some(70),
        }
    }

    #[test]
    fn scoped_goals_survive_edits_and_completion() {
        let mut db = scoped_db();
        let v = change(&mut db, 1, "A", Action::Save, target(), 0).unwrap()[0].revision;
        assert!(list(&db, 1, "B").unwrap().is_empty());
        assert!(list(&db, 2, "A").unwrap().is_empty());
        assert!(list(&db, 2, "B").is_err());
        assert!(change(&mut db, 2, "B", Action::Save, target(), 0).is_err());
        let mut other = target();
        other.element = 3;
        assert_eq!(
            change(&mut db, 1, "A", Action::Save, other, 0)
                .unwrap()
                .len(),
            2
        );

        let partial = change(&mut db, 1, "A", Action::WeaponDone, target(), v).unwrap();
        assert!(partial[0].weapon_done);
        assert!(partial[0].completed_at.is_none());
        let mut edit = target();
        edit.talents = [10; 3];
        let current = change(&mut db, 1, "A", Action::Save, edit, partial[0].revision).unwrap();
        assert!(change(&mut db, 1, "A", Action::Complete, target(), v).is_err());
        let complete = change(
            &mut db,
            1,
            "A",
            Action::Complete,
            target(),
            current[0].revision,
        )
        .unwrap();
        assert!(complete[0].completed_at.is_some());
        assert_eq!(complete[0].target.talents, [10; 3]);
        assert!(complete[1].completed_at.is_none());
        let left = change(
            &mut db,
            1,
            "A",
            Action::Remove,
            target(),
            complete[0].revision,
        )
        .unwrap();
        assert_eq!(left.len(), 1);
        assert_eq!(left[0].target.element, 3);
        assert!(change(
            &mut db,
            1,
            "A",
            Action::Complete,
            target(),
            complete[0].revision
        )
        .is_err());
        assert_eq!(list(&db, 1, "A").unwrap().len(), 1);
    }

    #[test]
    fn rejects_invalid_targets_and_preserves_other_kinds() {
        let mut db = scoped_db();
        let mut bad = target();
        bad.level = 0;
        assert!(bad.key().is_err());
        bad.level = 90;
        bad.ascended = true;
        assert!(bad.key().is_err());
        bad.ascended = false;
        bad.talents[1] = 13;
        assert!(change(&mut db, 1, "A", Action::Save, bad, 0).is_err());
        assert!(list(&db, 1, "A").unwrap().is_empty());
        let mut bad = target();
        bad.weapon.as_mut().unwrap().level = 100;
        assert!(bad.key().is_err());
        let v = next_revision(&db).unwrap();
        let value = serde_json::json!({"stars":36});
        save_period(&db, 1, "A", "abyss", target().key().unwrap(), &value, v).unwrap();
        let plans = change(&mut db, 1, "A", Action::Save, target(), 0).unwrap();
        change(&mut db, 1, "A", Action::Remove, target(), plans[0].revision).unwrap();
        let abyss =
            crate::game_record::cached_period(&db, 1, "A", "abyss", target().key().unwrap())
                .unwrap()
                .unwrap();
        assert_eq!(abyss.0, value.to_string());
    }

    #[test]
    fn calculator_uses_numeric_strings_and_only_keeps_progress() {
        let data: GrowthList = serde_json::from_value(serde_json::json!({
            "list": [{"id":"10000002", "element_attr_id":"7", "level_current":"80",
                "promote_level":"6", "unused":"extra", "skill_list":[{"group_id":"231","level_current":"9"}]}],
            "total":"1"
        })).unwrap();
        let row = &data.list[0];
        assert_eq!(row.promote_level, 6);
        assert_eq!(row.skill_list[0].level_current, 9);
        assert!(!serde_json::to_string(row).unwrap().contains("unused"));
    }
}
