-- 冻结自 v0.2.9（c89bdb6）的建表语句。用于隔离升级测试，不读取本机应用目录。

CREATE TABLE IF NOT EXISTS users (
            id                       INTEGER PRIMARY KEY AUTOINCREMENT,
            aid                      TEXT    NOT NULL DEFAULT '',
            mid                      TEXT    NOT NULL UNIQUE,
            is_oversea               INTEGER NOT NULL DEFAULT 0,
            stoken                   TEXT    NOT NULL,
            ltoken                   TEXT,
            cookie_token             TEXT,
            fingerprint              TEXT,
            cookie_token_updated_at  INTEGER NOT NULL DEFAULT 0,
            fingerprint_updated_at   INTEGER NOT NULL DEFAULT 0,
            nickname                 TEXT,
            uid                      TEXT,
            avatar                   TEXT,
            game_roles               TEXT    NOT NULL DEFAULT '[]',
            created_at               INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000)
        );
        CREATE TABLE IF NOT EXISTS meta (
            key   TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

CREATE TABLE IF NOT EXISTS reminder_profiles (
        user_id INTEGER NOT NULL, game_uid TEXT NOT NULL, payload TEXT NOT NULL,
        PRIMARY KEY (user_id, game_uid));
        CREATE TABLE IF NOT EXISTS reminder_jobs (
        id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
        game_uid TEXT NOT NULL, payload TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS reminder_jobs_role ON reminder_jobs(user_id, game_uid);

CREATE TABLE IF NOT EXISTS gacha_archives (
            id  INTEGER PRIMARY KEY AUTOINCREMENT,
            uid TEXT NOT NULL UNIQUE
        );
        CREATE TABLE IF NOT EXISTS gacha_items (
            id          INTEGER PRIMARY KEY,
            archive_id  INTEGER NOT NULL,
            gacha_type  INTEGER NOT NULL,
            query_type  INTEGER NOT NULL,
            item_id     TEXT    NOT NULL DEFAULT '',
            name        TEXT    NOT NULL DEFAULT '',
            item_type   TEXT    NOT NULL DEFAULT '',
            rank_type   INTEGER NOT NULL DEFAULT 0,
            time        TEXT    NOT NULL DEFAULT '',
            UNIQUE(archive_id, id)
        );
        CREATE INDEX IF NOT EXISTS idx_gacha_items_archive ON gacha_items(archive_id, query_type, id);

ALTER TABLE gacha_items ADD COLUMN timezone INTEGER NOT NULL DEFAULT 8;
            UPDATE gacha_items SET timezone = 0 WHERE item_id <> '';

CREATE TABLE IF NOT EXISTS game_records (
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
        INSERT OR IGNORE INTO game_record_revision VALUES (1, 0);
