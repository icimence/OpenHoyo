import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { homePools, poolExpiry } from "./home-pools.mjs";

function notices(name) {
  const { list, contents } = JSON.parse(readFileSync(new URL(`../scripts/fixtures/${name}.json`, import.meta.url)));
  return list.map((a) => ({
    id: String(a.ann_id), category: a.tag_label, title: a.title, end_time: a.end_time,
    content: contents.find((c) => c.ann_id === a.ann_id).content,
  }));
}

const first = notices("gacha-announcements-7.2");
const second = notices("gacha-announcements-7.2-second");
const feed = { pools: [], announcements: [...second, ...first] };
const start = Date.parse("2026-11-04T06:00:00+08:00");
const change = Date.parse("2026-11-24T18:00:00+08:00");
const end = Date.parse("2026-12-15T15:00:00+08:00");

test("内置数据缺失时按国服开池时间显示公告中的双角色、双武器，切池立即失效", () => {
  const current = homePools(feed, false, change - 1);
  assert.deepEqual(current.map((p) => p.names), [["米提亚"], ["秘星典谕", "静水流涌之辉"], ["芙宁娜"]]);
  assert.ok(current.every((p) => p.version === "7.2" && p.end_time === change / 1000 - 1));
  assert.equal(poolExpiry(current, false, change - 1), change);
  const next = homePools(feed, false, change);
  assert.deepEqual(next.map((p) => p.names), [["兹白"], ["朏魄含光", "霜结的誓金枝"], ["莉奈娅"]]);
  assert.equal(poolExpiry(next, false, change), end);
  assert.deepEqual(homePools(feed, false, end), []);
  assert.deepEqual(homePools(feed, false, start - 1), []);
  assert.equal(poolExpiry([], false, start - 1), start);
  assert.equal(poolExpiry([], false, start), 0);
  assert.equal(poolExpiry([], false, end), Date.parse("2026-12-16T06:00:00+08:00"));
  assert.equal(poolExpiry([], true, start), Infinity);
});

test("不覆盖有效内置数据，国际服不套国服时间，公告缺失或过期不猜名单", () => {
  const pools = homePools(feed, false, start);
  assert.deepEqual(homePools({ pools, announcements: [] }, false, start), pools);
  assert.deepEqual(homePools(feed, true, start), []);
  assert.throws(() => homePools({ pools: [], announcements: second }, false, start), /结束日期/);
  assert.throws(() => homePools({ pools: [], announcements: first.map((a) => ({ ...a, content: undefined })) }, false, start), /缺少正文/);
  assert.throws(() => homePools(feed, false, Date.parse("2026-12-16T06:00:00+08:00")), /结束日期/);
});
