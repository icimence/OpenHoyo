import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import sharp from "sharp";
import {
  batches,
  calendarOf,
  compute,
  requestsFor,
  splitCost,
  validateCatalog,
} from "./official-cultivation.mjs";

const db = JSON.parse(readFileSync(new URL("../src-tauri/src/data/cultivation.json", import.meta.url)));
test("已保存的官方目录覆盖材料、角色形态、武器和每级天赋，缺项终止", () => {
  validateCatalog(db);
  assert.ok(Object.keys(db.avatars).length >= 138);
  assert.ok(Object.keys(db.weapons).length >= 255);
  assert.ok(Object.keys(db.materials).length >= 519);
  assert.equal(db.weapons[11521], undefined);
  assert.ok(Object.values(db.avatars).every((a) => !a.name.startsWith("奇偶")));
  const bad = structuredClone(db);
  delete bad.materials[104369].domain;
  assert.throws(() => validateCatalog(bad), /坚忍.*开放时间/);
  const missing = structuredClone(db);
  delete missing.materials[112044];
  assert.throws(() => validateCatalog(missing), /112044/);
});

test("日历转换数字字符串、拒绝缺失或重复值，经验不按每级独立向上取整", () => {
  const cal = (drop_day) => ({ has_data: true, dungeon_name: "菫色之庭", drop_day });
  assert.deepEqual(calendarOf(cal(["7", "2", "5"]), "天赋书").days, [2, 5, 7]);
  assert.throws(() => calendarOf(cal(["2", 2]), "天赋书"), /无效/);
  assert.throws(() => calendarOf(cal([8]), "天赋书"), /无效/);
  assert.throws(() => calendarOf(null, "天赋书"), /缺少/);
  assert.deepEqual(splitCost({ 202: 436477, 104013: 372 }, 104013), { promotion: 65000, xp: 371477.5 });
  assert.deepEqual(splitCost({ 202: 804625, 104003: 172 }, 104003), { promotion: 120000, xp: 684625 });
});

test("养成请求只访问米哈游公开计算器、按官方技能组发出、无登录信息，批量结果缺失报错", async () => {
  const inputs = requestsFor(
    [
      {
        id: 10000002,
        element_attr_id: 7,
        skill_list: [
          { id: 10024, group_id: 231, max_level: 10 },
          { id: 10013, group_id: 233, max_level: 1 },
        ],
      },
    ],
    [{ id: 11509, max_level: 90 }],
    false,
  );
  assert.equal(inputs.length, 9);
  assert.deepEqual(inputs[8].skill_list, [{ id: 231, level_current: 9, level_target: 10 }]);
  assert.equal(inputs[0].weapon.id, 11509);
  const sizes = [];
  for await (const part of batches(inputs, async (items) =>
    compute(items, async (url, spec) => {
      assert.equal(new URL(url).origin, "https://api-takumi.mihoyo.com");
      assert.equal(
        Object.keys(spec.headers).some((k) => k.toLowerCase() === "cookie"),
        false,
      );
      assert.deepEqual(Object.keys(JSON.parse(spec.body)), ["items", "lang"]);
      return { ok: true, json: async () => ({ retcode: 0, data: { items, overall_material_consume: {} } }) };
    }),
  ))
    sizes.push(part.items.length);
  assert.deepEqual(sizes, [8, 1]);
  await assert.rejects(
    compute(inputs, async () => ({
      ok: true,
      json: async () => ({ retcode: 0, data: { items: [], overall_material_consume: {} } }),
    })),
    /不完整/,
  );
});

test("每种养成材料有独立、非透明的内置官方图标", async () => {
  const { data, info } = await sharp(readFileSync(new URL("../public/cultivation.webp", import.meta.url)))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const tiles = Object.values(db.materials).map((m) => m.tile);
  assert.equal(info.width, 64 * 24);
  assert.equal(info.height, Math.ceil(tiles.length / 24) * 64);
  assert.equal(new Set(tiles).size, tiles.length);
  for (const m of Object.values(db.materials)) {
    assert.match(m.icon, /^https:\/\/[\w.-]+\.mihoyo\.com\//);
    const start = (Math.floor(m.tile / 24) * info.width + (m.tile % 24)) * 64;
    let visible = 0;
    for (let y = 0; y < 64; y++)
      for (let x = 0; x < 64; x++) {
        if (data[(start + y * info.width + x) * 4 + 3] > 25) visible++;
      }
    assert.ok(visible > 48, m.name + " 图标无有效像素");
  }
});

test("首次下载清单覆盖养成目录所有角色和武器，地址唯一且不含用户信息", () => {
  const manifest = JSON.parse(
    readFileSync(new URL("../src-tauri/src/data/static_images.json", import.meta.url)),
  );
  const images = new Map(manifest.images);
  assert.equal(images.size, manifest.images.length);
  assert.deepEqual([...images.keys()], [...images.keys()].sort());
  for (const item of [...Object.values(db.avatars), ...Object.values(db.weapons)]) {
    assert.ok(images.has(item.icon), item.name + " 不在预下载清单中");
  }
  for (const [url, size] of [...manifest.images, ...Object.values(manifest.wiki)]) {
    assert.match(url, /^https:\/\/[\w.-]+\.mihoyo\.com\/[^?#]+$/);
    assert.ok(Number.isSafeInteger(size) && size > 16 && size <= 15 * 1024 * 1024);
  }
});
