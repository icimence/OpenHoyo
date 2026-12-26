import assert from "node:assert/strict";
import test from "node:test";
import { buildAvatarViews, visibleViews, templatedText } from "./avatar-model.ts";

test("角色筛选同类取并集、不同类取交集，排序不修改本地顺序", () => {
  const views = [
    { name: "甲", id: 1, element: "Anemo", quality: 4, weapon: { type: 12 }, levelNumber: 40 },
    { name: "乙", id: 2, element: "Pyro", quality: 5, weapon: { type: 12 }, levelNumber: 60 },
    { name: "丙", id: 3, element: "Hydro", quality: 4, weapon: { type: 1 }, levelNumber: 90 },
  ];
  const filters = [
    { kind: "element", value: "风" },
    { kind: "element", value: "火" },
    { kind: "weapon", value: "弓" },
  ];
  assert.deepEqual(
    visibleViews(views, filters, "LevelNumber").map((v) => v.name),
    ["乙", "甲"],
  );
  assert.deepEqual(visibleViews(views, [...filters, { kind: "quality", value: "五星" }], "Default"), [views[1]]);
  assert.deepEqual(visibleViews(views, [{ kind: "none", value: "丙" }], "Default"), [views[2]]);
  assert.deepEqual(
    views.map((v) => v.id),
    [1, 2, 3],
  );
});

test("角色面板展示总值，导出保留基础加成和强化次数", () => {
  const base = { name: "角色甲", id: 1, level: 80, rarity: 5, actived_constellation_num: 0 };
  const detail = {
    base,
    weapon: { name: "测试装备", type: 1, rarity: 4, level: 80, affix_level: 1 },
    selected_properties: [{ property_type: 2000, base: "100", add: "20", final: "120" }],
    relics: [
      {
        pos: 1,
        name: "花",
        rarity: 5,
        level: 20,
        main_property: { property_type: 2000, value: "4780" },
        sub_property_list: [{ property_type: 20, value: "3.5%", times: 1 }],
      },
    ],
  };
  const [avatar] = buildAvatarViews({ list: { list: [base] }, detail: { list: [detail] } });
  assert.equal(avatar.properties[0].final, "120");
  assert.equal(avatar.reliquaries[0].subs[0].enhanced, 2);
  assert.match(templatedText(avatar), /生命值上限: 100 \+ 20/);
  assert.match(templatedText(avatar), /暴击率: 3\.5%/);
});
