import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

// Run the actual SQL literals from Rust in SQLite without a Tauri/GUI dependency.
const rust = readFileSync(new URL('../src-tauri/src/game_record.rs', import.meta.url), 'utf8');
function statement(prefix) {
  const query = [...rust.matchAll(/"([^"]*)"/g)].map(([, s]) => s).find(s => s.startsWith(prefix));
  assert.ok(query, prefix);
  return query;
}
function initialize(db) { db.exec(statement('CREATE TABLE IF NOT EXISTS game_records')); }
function next(db) {
  db.exec(statement('UPDATE game_record_revision'));
  return db.prepare(statement('SELECT value FROM game_record_revision')).get().value;
}
function save(db, user, uid, kind, id, value, revision = next(db)) {
  return db.prepare(statement('INSERT INTO game_records_scoped')).run(user, uid, kind, id, JSON.stringify(value), 1, revision).changes;
}
function list(db, user, uid, kind) {
  return db.prepare(statement('SELECT data, period_id FROM game_records_scoped')).all(user, uid, kind).map(row => JSON.parse(row.data));
}
function cached(db, user, uid) {
  return db.prepare(statement('SELECT data, updated_at FROM game_records_scoped')).get(user, uid, 'avatar_property', 0);
}

test('upgrade preserves legacy records but never attributes them to a current account', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE game_records (uid TEXT, kind TEXT, period_id INTEGER, data TEXT, updated_at INTEGER, PRIMARY KEY(uid,kind,period_id));
           INSERT INTO game_records VALUES ('A','abyss',99,'{"legacy":true}',1), ('A','avatar_property',0,'{}',1);`);
  initialize(db); initialize(db);
  assert.deepEqual(list(db, 1, 'A', 'abyss'), []);
  assert.equal(cached(db, 1, 'A'), undefined);
  assert.equal(cached(db, 2, 'A'), undefined);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM game_records').get().n, 2);
  db.close();
});

test('cache persists by account, UID and kind across restart, with no stale overwrite', () => {
  const dir = mkdtempSync(join(tmpdir(), 'chronicle-db-'));
  const file = join(dir, 'records.db');
  try {
    let db = new DatabaseSync(file);
    initialize(db);
    const old = next(db), fresh = next(db);
    save(db, 1, 'A', 'abyss', 1, 'new', fresh);
    assert.equal(save(db, 1, 'A', 'abyss', 1, 'old', old), 0);
    save(db, 1, 'A', 'abyss', 2, 'unseen period', old);
    save(db, 2, 'A', 'abyss', 1, 'another account');
    save(db, 1, 'B', 'abyss', 1, 'another UID');
    save(db, 1, 'A', 'theater', 1, 'another mode');
    save(db, 1, 'A', 'hard', 1, 'hard mode');
    save(db, 1, 'A', 'avatar_property', 0, 'my avatars');
    save(db, 2, 'A', 'avatar_property', 0, 'their avatars');
    db.close();
    db = new DatabaseSync(file);
    initialize(db);
    assert.deepEqual(list(db, 1, 'A', 'abyss'), ['unseen period', 'new']);
    assert.deepEqual(list(db, 2, 'A', 'abyss'), ['another account']);
    assert.deepEqual(list(db, 1, 'B', 'abyss'), ['another UID']);
    assert.deepEqual(list(db, 1, 'A', 'theater'), ['another mode']);
    assert.deepEqual(list(db, 1, 'A', 'hard'), ['hard mode']);
    assert.equal(JSON.parse(cached(db, 1, 'A').data), 'my avatars');
    assert.equal(JSON.parse(cached(db, 2, 'A').data), 'their avatars');
    assert.ok(next(db) > fresh);
    db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
