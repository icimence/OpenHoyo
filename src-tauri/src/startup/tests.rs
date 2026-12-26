//! 使用冻结的旧版建表语句及合成数据实际打开磁盘数据库。故意不调用联网或通知服务。
use super::*;
use rusqlite::types::Value;
use std::fs;

struct Sandbox(PathBuf);

impl Sandbox {
    fn new() -> Self {
        let path =
            std::env::temp_dir().join(format!("frostdance-upgrade-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&path).unwrap();
        Self(path)
    }
}

impl Drop for Sandbox {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn old_install(path: &Path) -> Connection {
    fs::create_dir_all(path.join("static/wiki")).unwrap();
    fs::write(path.join("static/wiki/icon.png"), b"fixture").unwrap();
    let conn = Connection::open(path.join("users.db")).unwrap();
    conn.execute_batch(include_str!("v0.2.9.sql")).unwrap();
    conn.execute_batch(r#"
        INSERT INTO meta VALUES ('device_id36','fixture-device'), ('fp_bound_id36','fixture-device'),
        ('guide_step','4'), ('static_cache_enabled','1'), ('static_group_wiki','12345'), ('unknown-key','旧值');
        INSERT INTO users(id,aid,mid,is_oversea,stoken,ltoken,cookie_token,fingerprint,cookie_token_updated_at,
          fingerprint_updated_at,nickname,uid,avatar,game_roles) VALUES
        (7,'a','fixture-a',0,'stoken=fixture','ltoken=fixture','cookie_token=fixture','test',123,456,
          '星落','123456789','avatar','[{"game_biz":"hk4e_cn","game_uid":"123456789","nickname":"甲"},{"game_uid":"202"}]'),
        (11,'b','fixture-b',1,'stoken=fixture',NULL,NULL,NULL,789,0,'霜月',NULL,NULL,'[]');
        INSERT INTO gacha_archives VALUES (9,'123456789'),(21,'202');
        INSERT INTO gacha_items VALUES
          (9007199254740993,9,301,301,'10000106','玛薇卡','角色',5,'2025-01-01 10:00:00',8),
          (9007199254740994,21,400,301,'','未收录物品','',0,'2025-01-01 12:00:00',-5);
        INSERT INTO game_records VALUES ('123456789','abyss',1,'{"legacy":true}',3);
        INSERT INTO game_records_scoped VALUES
          (7,'123456789','abyss',12,'{"total_star":36}',23,15),
          (11,'123456789','abyss',12,'{"total_star":27}',45,16),
          (7,'123456789','theater',13,'{"has_data":true}',56,17),
          (7,'123456789','hard',14,'{"single":{"has_data":true}}',67,18),
          (7,'123456789','avatar_property',0,'{"list":{"list":[]}}',78,19);
        UPDATE game_record_revision SET value=19;
        INSERT INTO reminder_profiles VALUES
          (7,'123456789','{"settings":{"resin":{"enabled":true,"thresholds":[{"value":167,"enabled":true}]},"home_coin":{"enabled":false,"thresholds":[]},"expeditions":true},"snapshot":null,"error":null}');
        INSERT INTO reminder_jobs VALUES
          (42,7,'123456789','{"id":42,"kind":"resin","value":167,"due_at_ms":12345,"anchor_at_ms":45678,"delivered":false,"scheduled":true}');
        CREATE TABLE extra_data (untouched BLOB);
        INSERT INTO extra_data VALUES (X'00FFAABB');
    "#).unwrap();
    conn
}

fn snapshot(db: &Connection) -> Vec<(String, Vec<Vec<Value>>)> {
    let tables: Vec<String> = db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    tables
        .into_iter()
        .map(|table| {
            let mut query = db
                .prepare(&format!(
                    "SELECT * FROM \"{}\" ORDER BY rowid",
                    table.replace('"', "\"\"")
                ))
                .unwrap();
            let width = query.column_count();
            let rows = query
                .query_map([], |row| (0..width).map(|i| row.get(i)).collect())
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap();
            (table, rows)
        })
        .collect()
}

fn verify_upgrade(custom: bool) {
    let tmp = Sandbox::new();
    let original = tmp.0.join("原目录");
    let default_dir = tmp.0.join("default");
    let path = if custom {
        tmp.0.join("自定义数据")
    } else {
        default_dir.clone()
    };
    fs::create_dir_all(&default_dir).unwrap();
    if custom {
        fs::write(
            default_dir.join("data_location.json"),
            serde_json::json!({"dir":path}).to_string(),
        )
        .unwrap();
    }
    fs::create_dir_all(original.join("static")).unwrap();
    fs::write(original.join("users.db"), b"old-db").unwrap();
    fs::write(original.join("static/保留"), b"old-image").unwrap();
    let old = old_install(&path);
    store::meta_set(
        &old,
        "data_folder_pending_cleanup",
        &original.to_string_lossy(),
    );
    let before = snapshot(&old);
    drop(old);
    let bytes = fs::read(path.join("users.db")).unwrap();
    let pointer = fs::read(default_dir.join("data_location.json")).ok();
    for _ in 0..2 {
        let (resolved, db) = open_data(&default_dir).unwrap();
        assert_eq!(resolved, path);
        let state = AppState::new(db);
        let data = gacha::load_items(&state, 9).unwrap();
        assert_eq!(data[0].id, 9007199254740993);
        assert_eq!(data[0].timezone, 8);
        let guard = state.db.lock().unwrap();
        assert_eq!(store::list(&guard).unwrap()[0].game_roles.len(), 2);
        let sparse = game_record::list_periods(&guard, 7, "123456789", "abyss").unwrap();
        assert_eq!(sparse[0]["schedule_id"], 12);
        assert_eq!(sparse[0]["total_star"], 36);
        let theater = game_record::list_periods(&guard, 7, "123456789", "theater").unwrap();
        assert_eq!(theater[0]["schedule"]["schedule_id"], 13);
        assert!(snapshot(&guard) == before, "升级后旧库中的字段或行发生变化");
    }
    assert!(
        bytes == fs::read(path.join("users.db")).unwrap(),
        "旧版 SQLite 文件发生变化"
    );
    assert_eq!(
        fs::read(default_dir.join("data_location.json")).ok(),
        pointer
    );
    assert_eq!(
        fs::read(path.join("static/wiki/icon.png")).unwrap(),
        b"fixture"
    );
    assert_eq!(fs::read(original.join("users.db")).unwrap(), b"old-db");
    assert_eq!(
        fs::read(original.join("static/保留")).unwrap(),
        b"old-image"
    );
    if custom {
        assert!(!default_dir.join("users.db").exists());
    }
}

#[test]
fn upgrade_default_v029_twice_preserves_all_rows_and_files() {
    verify_upgrade(false);
}

#[test]
fn upgrade_custom_v029_twice_preserves_all_rows_and_files() {
    verify_upgrade(true);
}

#[test]
fn upgrade_sees_committed_wal_records() {
    let tmp = Sandbox::new();
    let old = old_install(&tmp.0);
    old.execute_batch("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; INSERT INTO meta VALUES ('wal','pending');").unwrap();
    assert!(tmp.0.join("users.db-wal").is_file());
    let (_, db) = open_data(&tmp.0).unwrap();
    assert!(snapshot(&old) == snapshot(&db));
    assert_eq!(store::meta_get(&db, "wal").as_deref(), Some("pending"));
}

#[test]
fn unavailable_custom_storage_never_falls_back_and_recovers() {
    let tmp = Sandbox::new();
    let path = tmp.0.join("external");
    let pointer = tmp.0.join("data_location.json");
    for bad in [
        "{".into(),
        r#"{"dir":""}"#.into(),
        serde_json::json!({"dir":path}).to_string(),
    ] {
        fs::write(&pointer, &bad).unwrap();
        assert!(open_data(&tmp.0).is_err());
        assert_eq!(fs::read_to_string(&pointer).unwrap(), bad);
        assert!(!tmp.0.join("users.db").exists());
        assert!(!path.exists());
    }
    drop(old_install(&path));
    assert_eq!(open_data(&tmp.0).unwrap().0, path);
}

#[test]
fn incomplete_or_foreign_database_is_never_reinitialized() {
    let tmp = Sandbox::new();
    let path = tmp.0.join("users.db");
    fs::write(tmp.0.join("users.db-wal"), b"do-not-touch").unwrap();
    assert!(open_data(&tmp.0).is_err());
    assert!(!path.exists());
    assert_eq!(
        fs::read(tmp.0.join("users.db-wal")).unwrap(),
        b"do-not-touch"
    );

    for bytes in [&b""[..], &b"damaged database"[..]] {
        let tmp = Sandbox::new();
        let path = tmp.0.join("users.db");
        fs::write(&path, bytes).unwrap();
        assert!(open_data(&tmp.0).is_err());
        assert_eq!(fs::read(&path).unwrap(), bytes);
    }
    let tmp = Sandbox::new();
    let path = tmp.0.join("users.db");
    let db = Connection::open(&path).unwrap();
    db.execute_batch("CREATE TABLE unrelated(value);").unwrap();
    drop(db);
    let before = fs::read(&path).unwrap();
    assert!(open_data(&tmp.0).is_err());
    assert_eq!(fs::read(&path).unwrap(), before);
}

#[test]
fn older_schema_upgrade_is_atomic_on_late_failure() {
    let tmp = Sandbox::new();
    let path = tmp.0.join("users.db");
    let old = old_install(&tmp.0);
    old.execute_batch(
        "ALTER TABLE users DROP COLUMN avatar;
        ALTER TABLE gacha_items DROP COLUMN timezone;
        DROP TABLE game_record_revision;
        CREATE TABLE game_record_revision(incompatible BLOB);",
    )
    .unwrap();
    let before = snapshot(&old);
    assert!(open_data(&tmp.0).is_err());
    assert!(snapshot(&old) == before);
    old.execute_batch("DROP TABLE game_record_revision;")
        .unwrap();
    let (_, db) = open_data(&tmp.0).unwrap();
    assert_eq!(store::list(&db).unwrap().len(), 2);
    let zones: Vec<i8> = db
        .prepare("SELECT timezone FROM gacha_items ORDER BY id")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(zones, [0, 8]);
    assert!(path.exists());
}

#[test]
fn first_install_and_reopen_work_without_legacy_files() {
    let tmp = Sandbox::new();
    let (_, db) = open_data(&tmp.0).unwrap();
    assert!(store::list(&db).unwrap().is_empty());
    drop(db);
    assert!(open_data(&tmp.0).is_ok());
}
