// 只读在线复核。node --experimental-strip-types scripts/check-cultivation.mjs
import { readFileSync } from "node:fs";
import { deepStrictEqual } from "node:assert";
import { batches } from "./official-cultivation.mjs";
import { calculate, levelCost, mergeCosts } from "../src/cultivation-model.ts";

const db = JSON.parse(
  readFileSync(new URL("../src-tauri/src/data/cultivation.json", import.meta.url), "utf8"),
);
const avatars = Object.values(db.avatars),
  weapons = Object.values(db.weapons);
const requests = [];
const range = (max, seed) => {
  const from = 1 + ((seed * 17) % (max - 1));
  const to = from + 1 + ((seed * 31) % (max - from));
  return [from, to];
};
for (let i = 0; i < weapons.length + 64; i++) {
  const sample = i >= weapons.length;
  const a = avatars[sample ? i % avatars.length : i];
  const w = weapons[i % weapons.length];
  const [lo, hi] = sample ? range(90, i) : [1, 90];
  const [start, end] = sample ? range(w.max, i + 1) : [1, w.max];
  const item = { weapon: { id: w.id, level_current: start, level_target: end } };
  if (a) {
    Object.assign(item, {
      avatar_id: a.id,
      element_attr_id: a.element,
      avatar_level_current: lo,
      avatar_level_target: hi,
      skill_list: a.skills.map((s, j) => {
        const [from, to] = sample ? range(10, i + j) : [1, 10];
        return { id: s.group, level_current: from, level_target: to };
      }),
    });
  }
  requests.push(item);
}
const raw = (values) => Object.fromEntries(values.map((m) => [m.id, Number(m.num)]));
const level = (n) => ({ level: n, ascended: false });
for await (const { items, data } of batches(requests)) {
  items.forEach((item, i) => {
    const row = data.items[i],
      w = db.weapons[item.weapon.id];
    const cost = levelCost(
      w,
      db.curves[w.rank],
      level(item.weapon.level_current),
      level(item.weapon.level_target),
    );
    deepStrictEqual(cost, raw(row.weapon_consume), w.name + " " + JSON.stringify(item.weapon));
    if (!item.avatar_id) return;
    const state = (v, k) => ({
      ...level(v),
      avatar_id: item.avatar_id,
      element: item.element_attr_id,
      weapon: null,
      talents: item.skill_list.map((s) => s[k]),
    });
    const result = calculate(
      db,
      state(item.avatar_level_current, "level_current"),
      state(item.avatar_level_target, "level_target"),
    );
    deepStrictEqual(result.character, raw(row.avatar_consume), "角色升级 " + JSON.stringify(item));
    deepStrictEqual(
      mergeCosts(...result.talents),
      raw(row.avatar_skill_consume),
      "天赋升级 " + JSON.stringify(item),
    );
  });
}
console.log(
  `[cultivation] 全量与抽样对照通过，${avatars.length} 个角色形态，${weapons.length} 把武器，64 组不同区间`,
);
