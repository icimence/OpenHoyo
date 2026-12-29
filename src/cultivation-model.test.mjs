import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  calculate,
  evaluate,
  gameDay,
  levelCost,
  mergeCosts,
  requiredStage,
  stage,
  todayDrops,
} from "./cultivation-model.ts";
import { trainingRoster } from "./cultivation-roster.ts";

const db = JSON.parse(readFileSync(new URL("../src-tauri/src/data/cultivation.json", import.meta.url)));
const level = (level, ascended = false) => ({ level, ascended });
const state = (n = 1, talents = [1, 1, 1], weapon = null) => ({
  ...level(n),
  avatar_id: 10000002,
  element: 7,
  talents,
  weapon,
});
const plan = (target) => ({ target, revision: 1, weapon_done: false, completed_at: null });

test("官方神里绫华和雾切之回光 1→90、三冠成本，刀镡按真实 ID 跨用途合并", () => {
  const r = calculate(
    db,
    state(1, [1, 1, 1], { id: 11509, ...level(1) }),
    state(90, [10, 10, 10], { id: 11509, ...level(90) }),
  );
  assert.equal(r.character[202], 2092530);
  assert.equal(r.character[104003], 419);
  assert.equal(r.character[101202], 168);
  assert.equal(r.character[113023], 46);
  assert.equal(r.talents[2][202], 1652500);
  assert.equal(r.weapon[202], 1131445);
  assert.equal(r.weapon[104013], 907);
  assert.deepEqual([r.total[104323], r.total[104324], r.total[104325]], [9, 63, 114]);
  assert.deepEqual([r.total[112044], r.total[112045], r.total[112046]], [51, 119, 156]);
  assert.equal(r.total[104319], 3);
  assert.equal(r.total[202], 8181475);
});

test("等级上限、已突破、单独突破、经验与摩拉取整", () => {
  const a = db.avatars["10000002-7"];
  const c = db.curves.avatar;
  assert.deepEqual(levelCost(a, c, level(80), level(80)), {});
  assert.deepEqual(levelCost(a, c, level(80), level(80, true)), a.ascensions[5]);
  assert.deepEqual(levelCost(a, c, level(80, true), level(90)), { 104003: 172, 202: 684625 });
  assert.equal(levelCost(a, c, level(80), level(90))[202], 804625);
  assert.equal(levelCost(a, c, level(20), level(21))[202], 22975);
  assert.equal(levelCost(db.weapons[11509], db.curves[5], level(80), level(90))[202], 436477);
  assert.equal(levelCost(db.weapons[11509], db.curves[5], level(80, true), level(90))[202], 371477);
  assert.equal(levelCost(db.weapons[15101], db.curves[1], level(1), level(70))[202], 91987);
  assert.throws(() => levelCost(db.weapons[15101], db.curves[1], level(1), level(71)));
  assert.equal(stage(level(40, true)), 2);
  assert.deepEqual(
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => requiredStage([n, 1, 1])),
    [0, 2, 3, 3, 4, 4, 5, 5, 6, 6],
  );
});

test("完成天赋即停止天赋书提醒，武器仍待完成，换装不会误完成或提醒新武器", () => {
  const target = state(90, [6, 7, 10], { id: 11509, ...level(90) });
  const one = plan(target);
  const calc = (t, weaponId = 11509, n = 70) =>
    evaluate(db, [state(90, [6, 7, t], { id: weaponId, ...level(n) })], [one]);
  assert.equal(todayDrops(db, calc(8), 2)[0].materials[104325], 28);
  assert.equal(todayDrops(db, calc(8), 7).length, 2);
  assert.equal(todayDrops(db, calc(8), 3).length, 0);
  assert.equal(todayDrops(db, calc(10), 2).length, 0);
  assert.equal(todayDrops(db, calc(10), 1)[0].domain.name, "砂流之庭");
  assert.equal(calc(10, 11501, 90)[0].done, false);
  assert.match(calc(10, 11501, 90)[0].result.issue, /未装备/);
  assert.equal(todayDrops(db, calc(10, 11501, 90), 7).length, 0);
  assert.equal(calc(8, 11509, 90)[0].change, "weapon_done");
  assert.equal(calc(10, 11509, 90)[0].change, "complete");
  assert.equal(todayDrops(db, calc(10, 11509, 90), 7).length, 0);
  assert.equal(evaluate(db, [], [one])[0].done, false);
  assert.equal(evaluate(db, [], [{ ...one, completed_at: 1 }])[0].done, true);
  assert.equal(evaluate(db, [state(90, [6, 7, 10])], [{ ...one, weapon_done: true }])[0].done, true);
});

test("旅行者按元素、天赋、每级对应的书系逐项计算，周日不会漏掉任何开放秘境", () => {
  const geo = { ...state(90), avatar_id: 10000005, element: 3 };
  const target = { ...geo, talents: [2, 2, 2] };
  const p = evaluate(db, [geo], [plan(target)]);
  assert.deepEqual(
    todayDrops(db, p, 7)
      .map((g) => g.domain.name)
      .sort(),
    ["太山府", "忘却之峡"].sort(),
  );
  assert.equal(p[0].result.total[104301], 3);
  assert.equal(p[0].result.total[104310], 6);
  assert.equal(evaluate(db, [{ ...geo, element: 2 }], [plan(target)])[0].done, false);
  const books = calculate(db, geo, { ...geo, talents: [10, 1, 1] });
  assert.ok(Object.keys(books.total).filter((id) => db.materials[id].domain).length > 3);
});

test("只按对应服务器的 04:00 切换星期，周日记作 7", () => {
  for (const [region, midnight] of [
    ["cn_gf01", "2026-12-27T20:00:00Z"],
    ["os_usa", "2026-12-28T09:00:00Z"],
    ["os_euro", "2026-12-28T03:00:00Z"],
    ["os_asia", "2026-12-27T20:00:00Z"],
  ]) {
    const tick = Date.parse(midnight);
    assert.equal(gameDay(tick - 1, region), 7);
    assert.equal(gameDay(tick, region), 1);
  }
});

test("读取数字字符串、命座加成、冲刺和基础天赋，缺字段不误判，过期的确认不跨等级生效", () => {
  const base = { id: "10000002", level: "80", element: "Cryo" };
  const skills = [
    { skill_id: "10024", level: 6 },
    { skill_id: 10018, level: 10, name: "神里流·冰华" },
    { skill_id: 10013, level: 1, desc: "替代冲刺" },
    { skill_id: 10019, level: 8 },
  ].map((s) => ({ name: "", desc: "", skill_type: "1", ...s }));
  const detail = {
    base,
    skills,
    weapon: { id: "11509", level: "80", promote_level: "6" },
    constellations: [{ is_actived: true, effect: "<color=#aaaaaa>神里流·冰华</color>的技能等级提升3级。" }],
  };
  const dto = { list: { list: [base] }, detail: { list: [detail] } };
  const [r] = trainingRoster(db, dto);
  assert.deepEqual(r.talents, [6, 7, 8]);
  assert.equal(r.weapon.ascended, true);
  assert.equal(r.uncertain, true);
  assert.equal(calculate(db, r, { ...state(90, [6, 7, 8]), confirmed_level: 80 }).total[202], 684625);
  assert.equal(calculate(db, r, { ...state(90, [6, 7, 8]), confirmed_level: 70 }).total[202], 804625);
  const growth = {
    id: 10000002,
    element_attr_id: 7,
    level_current: 80,
    promote_level: 6,
    skill_list: [{ group_id: 232, level_current: 9 }],
  };
  const enhanced = trainingRoster(db, { ...dto, cultivation: [growth] })[0];
  assert.deepEqual(enhanced.talents, [6, 9, 8]);
  assert.equal(enhanced.ascended, true);
  assert.equal(enhanced.uncertain, false);
  const [partial] = trainingRoster(db, { ...dto, detail: { list: [] } });
  assert.equal(calculate(db, partial, state(80)).done, false);
  assert.equal(calculate(db, enhanced, state(80, [6, 9, 8])).done, true);
  assert.deepEqual(mergeCosts({ 202: 45 }, { 202: 67 }), { 202: 112 });
});
