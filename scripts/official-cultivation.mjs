// 公开的米游社养成计算器。发布时只查询新增条目，完整重建时也按官方上限每批 8 项串行计算。
import { setTimeout as pause } from "node:timers/promises";
import { CALCULATOR } from "./official-items.mjs";

export const CAPS = [20, 40, 50, 60, 70, 80, 90];
const BATCH_SIZE = 8;

export function skillsOf(avatar) {
  return avatar.skill_list.filter((s) => Number(s.max_level) > 1);
}

export function avatarKey(avatar) {
  return `${avatar.id}-${avatar.element_attr_id}`;
}

// 保留每个角色每一阶的真实消耗及各天赋的独立配方，特别是不同元素的旅行者。
export function requestsFor(avatars, weapons, withCurves) {
  const left = [],
    right = [];
  for (const a of avatars) {
    const skills = skillsOf(a);
    for (let i = 0; i < 9; i++) {
      left.push({
        avatar_id: Number(a.id),
        element_attr_id: Number(a.element_attr_id),
        avatar_level_current: CAPS[i] ?? 90,
        avatar_level_target: CAPS[i + 1] ?? 90,
        skill_list: skills.map((s) => ({
          id: Number(s.group_id),
          level_current: i + 1,
          level_target: i + 2,
        })),
      });
    }
  }
  for (const w of weapons) {
    for (const [i, level] of CAPS.entries()) {
      if (level >= w.max_level) break;
      right.push({ id: Number(w.id), level_current: level, level_target: CAPS[i + 1] });
    }
  }
  if (withCurves) {
    const a = avatars[0];
    for (let level = 2; level <= a.max_level; level++) {
      left.push({
        avatar_id: a.id,
        element_attr_id: a.element_attr_id,
        avatar_level_current: 1,
        avatar_level_target: level,
      });
    }
    for (const rank of [1, 2, 3, 4, 5]) {
      const w = weapons.find((x) => Number(x.weapon_level) === rank);
      if (!w) throw new Error(`缺少 ${rank} 星武器，无法校验升级消耗`);
      for (let level = 2; level <= w.max_level; level++) {
        right.push({ id: w.id, level_current: 1, level_target: level });
      }
    }
  }
  return Array.from({ length: Math.max(left.length, right.length) }, (_, i) => ({
    ...left[i],
    ...(right[i] && { weapon: right[i] }),
  }));
}

export async function compute(items, request = fetch) {
  const response = await request(CALCULATOR + "v3/batch_compute", {
    method: "POST",
    headers: { "Content-Type": "application/json", Referer: "https://act.mihoyo.com/" },
    body: JSON.stringify({ items, lang: "zh-cn" }),
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error(`米哈游养成计算 HTTP ${response.status}`);
  const { retcode, message, data } = await response.json();
  if (retcode !== 0) throw new Error(`米哈游养成计算 retcode=${retcode} message=${message}`);
  if (!Array.isArray(data?.items) || data.items.length !== items.length || !data.overall_material_consume) {
    throw new Error("米哈游养成计算返回的消耗数据不完整");
  }
  return data;
}

export async function* batches(requests, calculate = compute) {
  for (let i = 0; i < requests.length; i += BATCH_SIZE) {
    const items = requests.slice(i, i + BATCH_SIZE);
    let data;
    for (let attempt = 1; !data; attempt++) {
      try {
        data = await calculate(items);
      } catch (e) {
        const ids = items.map((x) => [x.avatar_id, x.weapon?.id].filter(Boolean).join("/")).join(", ");
        console.warn(`[cultivation] ${ids} 第 ${attempt} 次计算失败：${e.message}`);
        if (attempt >= 3) throw e;
        await pause(attempt * 2500);
      }
    }
    if (i % 80 === 0) console.info(`[cultivation] 官方消耗 ${i + items.length}/${requests.length}`);
    yield { items, data };
    if (calculate === compute) await pause(420);
  }
}

// 取自官方计算器的三种通用消耗。经验书和矿石由区间经验一次向上取整，不能逐级相加。
const MORA = 202,
  BOOK = 104003,
  ORE = 104013;
const sources = ["MT_MONSTER", "MT_WORLD", "MT_WEEKLY_DUNGEON", "MT_DUNGEON", "MT_SPECIAL"];

function positive(value, context) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1) throw new Error(`${context} 不是正整数：${value}`);
  return n;
}

function icon(url, name) {
  if (!/^https:\/\/[a-z0-9.-]+\.mihoyo\.com\/[^?#]+\.png$/i.test(url)) {
    throw new Error(`${name} 的官方图标缺失或地址异常`);
  }
  return url;
}

function identity(x, kind) {
  const id = positive(x.id, kind);
  const rank = positive(x[kind + "_level"], x.name);
  const type = positive(x.weapon_cat_id, x.name);
  const max = positive(x.max_level, x.name);
  const validId = kind === "avatar" ? id >= 10000000 && id < 20000000 : id >= 10000 && id < 100000;
  if (!validId || !x.name?.trim() || rank > 5 || max !== (rank < 3 ? 70 : 90))
    throw new Error(`${kind} ${id} 目录数据异常`);
  return { id, name: x.name, rank, type, max, icon: icon(x.icon, x.name) };
}

export function calendarOf(calendar, name) {
  if (!calendar?.has_data || !calendar.dungeon_name?.trim() || !Array.isArray(calendar.drop_day)) {
    throw new Error(`${name} 缺少官方秘境开放时间`);
  }
  const days = calendar.drop_day.map((d) => positive(d, name)).sort((a, b) => a - b);
  if (!days.length || new Set(days).size !== days.length || days.at(-1) > 7) {
    throw new Error(`${name} 的开放日无效：${days}`);
  }
  return { name: calendar.dungeon_name, days };
}

function collectMaterials(db, data, requests) {
  for (const [key, groups] of Object.entries(data.overall_material_consume)) {
    for (const group of groups) {
      const source = group.material_source;
      if (!sources.includes(source)) throw new Error(`未知来源 ${source}`);
      for (const raw of group.consume) {
        const id = positive(raw.id, raw.name);
        const name = raw.name?.trim();
        const rank = Number(raw.level); // 部分采集物的官方星级为 0，界面不着色。
        if (!name || !Number.isInteger(rank) || rank < 0 || rank > 5)
          throw new Error(`材料 ${id} 缺少名称或星级`);
        const material = { name, rank, icon: icon(raw.icon, name), source };
        if (group.monster?.monster_name) material.monster = group.monster.monster_name;
        if (source === "MT_DUNGEON" && id !== ORE) {
          let calendar = group.dungeon_calendar;
          // 少数新天赋书只有角色级日历。只允许单一书系的角色作证，旅行者不能这样推断。
          if (!calendar && key === "avatar_skill_consume") {
            const witness = data.items.find(
              (x, i) =>
                x.calendar?.has_data &&
                ![10000005, 10000007].includes(requests[i].avatar_id) &&
                x.avatar_skill_consume.some((m) => Number(m.id) === id) &&
                x.avatar_skill_consume.filter((m) => /的(教导|指引|哲学)$/.test(m.name)).length === 1,
            );
            calendar = witness?.calendar;
          }
          if (calendar) material.domain = calendarOf(calendar, name);
          else if (db.materials[id]?.domain) material.domain = db.materials[id].domain;
        }
        const old = db.materials[id];
        if (
          old &&
          (old.name !== name ||
            rank !== old.rank ||
            old.source !== source ||
            (old.domain && JSON.stringify(old.domain) !== JSON.stringify(material.domain)))
        ) {
          throw new Error(`材料 ${id}「${name}」属性或秘境日历不一致`);
        }
        db.materials[id] = material;
      }
    }
  }
}

function costs(list, context) {
  if (!Array.isArray(list) || !list.length) throw new Error(`${context} 消耗为空`);
  const result = {};
  for (const m of list) {
    const id = positive(m.id, context);
    if (id in result) throw new Error(`${context} 成本重复 ${id}`);
    result[id] = positive(m.num, context + " " + m.name);
  }
  return result;
}

// 用 1→N 的官方累计值分离强化和突破。一本大英雄的经验折合 4000 摩拉，一块魔矿折合 1000。
// 武器经验为 25 的倍数，10 经验折 1 摩拉，接口舍去半摩拉。先还原累计值再相减，避免少算 1 摩拉。
export function splitCost(cost, expId) {
  const unit = expId === BOOK ? 4000 : 1000;
  const mora = positive(cost[MORA], "摩拉");
  const count = positive(cost[expId], "升级经验");
  const exact = expId === ORE ? Math.ceil(mora / 2.5) * 2.5 : mora;
  const promotion = (Math.ceil(exact / unit) - count) * unit;
  if (Math.floor(exact) !== mora || promotion < 0)
    throw new Error(`升级经验与摩拉不匹配：${mora} / ${count}`);
  return { promotion, xp: exact - promotion };
}

function assignLevel(db, record, field, from, to, list, checks) {
  const avatar = field === "avatar";
  const curve = db.curves[avatar ? "avatar" : record.rank];
  const context = `${record.name} ${from}→${to}`;
  const raw = costs(list, context);
  const { promotion, xp } = splitCost(raw, curve.exp);
  if (from === 1) {
    curve.xp[to] = xp;
  } else {
    const index = CAPS.indexOf(from);
    delete raw[curve.exp];
    delete raw[MORA];
    if (Object.keys(raw).length < 3) throw new Error(`${context} 缺少突破材料`);
    if (promotion > 0) raw[MORA] = promotion;
    record.ascensions[index] = raw;
  }
  checks.push(() => {
    const delta = curve.xp[to] - curve.xp[from];
    const fees = record.ascensions.reduce(
      (sum, cost, i) => (CAPS[i] >= from && CAPS[i] < to ? sum + (cost[MORA] ?? 0) : sum),
      0,
    );
    if (xp !== delta || promotion !== fees)
      throw new Error(`${context} 分段校验失败 ${xp}/${delta}, ${promotion}/${fees}`);
  });
}

function curves() {
  const result = { avatar: { exp: BOOK, unit: 4000, xp: [0, 0] } };
  for (let rank = 1; rank <= 5; rank++) result[rank] = { exp: ORE, unit: 1000, xp: [0, 0] };
  return result;
}

export function validateCatalog(db) {
  if (
    db.schema !== 1 ||
    db.materials[MORA]?.name !== "摩拉" ||
    db.materials[BOOK]?.name !== "大英雄的经验" ||
    db.materials[ORE]?.name !== "精锻用魔矿"
  )
    throw new Error("养成目录格式或通用材料不完整");
  for (const [id, material] of Object.entries(db.materials)) {
    if (material.source === "MT_DUNGEON" && Number(id) !== ORE && !material.domain) {
      throw new Error(`${material.name} 缺少官方秘境开放时间`);
    }
  }
  function checkSteps(array, count, name, needsDomain) {
    if (!Array.isArray(array) || array.length !== count) throw new Error(`${name} 材料阶数异常`);
    for (const step of array) {
      if (!step || !Object.keys(step).length) throw new Error(`${name} 有空消耗`);
      for (const [id, num] of Object.entries(step)) {
        if (!db.materials[id]) throw new Error(`${name} 材料 ${id} 不在官方目录中`);
        positive(num, name);
      }
      if (needsDomain && !Object.keys(step).some((id) => db.materials[id].domain)) {
        throw new Error(`${name} 缺少天赋书或武器突破材料日历`);
      }
    }
  }
  for (const [kind, curve] of Object.entries(db.curves)) {
    const max = Number(kind) < 3 ? 70 : 90;
    if (curve.xp.length !== max + 1) throw new Error(`${kind} 升级曲线不完整`);
    for (let i = 2; i <= max; i++) {
      if (!(curve.xp[i] > curve.xp[i - 1])) throw new Error(`${kind} 等级 ${i} 消耗异常`);
    }
  }
  for (const a of Object.values(db.avatars)) {
    checkSteps(a.ascensions, CAPS.indexOf(a.max), a.name, false);
    if (a.skills.length !== 3) throw new Error(`${a.name} 天赋数异常`);
    for (const s of a.skills) {
      const steps = a.skillCosts[s.recipe];
      checkSteps(steps, 9, a.name + " " + s.name, true);
      for (const [i, step] of steps.entries()) {
        const count = 3 + Number(i >= 5) + Number(i === 8);
        if (!step[MORA] || Object.keys(step).length !== count) {
          throw new Error(`${a.name}「${s.name}」升到 ${i + 2} 级缺少摩拉或材料种类异常`);
        }
      }
    }
  }
  for (const w of Object.values(db.weapons)) checkSteps(w.ascensions, CAPS.indexOf(w.max), w.name, true);
}

export async function buildCatalog([allAvatars, allWeapons], previous, calculate = compute) {
  const db = previous
    ? structuredClone(previous)
    : { schema: 1, curves: curves(), materials: {}, avatars: {}, weapons: {} };
  const avatars = [],
    weapons = [];
  const seen = new Set();
  for (const a of allAvatars) {
    const key = avatarKey(a);
    if (seen.has(key)) throw new Error(`重复角色 ${key}`);
    seen.add(key);
    if (!a.skill_list?.length) {
      // 奇偶在目录中有多种形态，但官方没有可计算的战斗天赋。
      if (!["奇偶·男性", "奇偶·女性"].includes(a.name)) throw new Error(`${a.name} 官方天赋列表为空`);
      continue;
    }
    const skills = skillsOf(a);
    if (
      skills.map((s) => s.pos_name).join() !== "普通攻击,元素战技,元素爆发" ||
      skills.some((s) => Number(s.max_level) !== 10)
    )
      throw new Error(`${a.name} 战斗天赋结构变更`);
    const old = db.avatars[key];
    const entry = {
      ...identity(a, "avatar"),
      element: positive(a.element_attr_id, a.name),
      skills: skills.map((s) => ({
        id: positive(s.id, s.name),
        group: positive(s.group_id, s.name),
        name: s.name,
        steps: [],
      })),
      ascensions: [],
    };
    if (
      old &&
      old.name === a.name &&
      old.skills.every((s, i) => s.group === entry.skills[i]?.group && s.id === entry.skills[i]?.id)
    ) {
      old.icon = entry.icon;
      old.skills.forEach((s, i) => {
        s.name = entry.skills[i].name;
      });
      continue;
    }
    avatars.push(a);
    db.avatars[key] = entry;
  }
  for (const w of allWeapons) {
    if (seen.has(w.id)) throw new Error(`重复武器 ${w.id}`);
    seen.add(w.id);
    const entry = identity(w, "weapon");
    const old = db.weapons[w.id];
    if (old && old.name === w.name && old.rank === entry.rank) {
      old.icon = entry.icon;
      continue;
    }
    weapons.push(w);
    db.weapons[w.id] = { ...entry, ascensions: [] };
  }
  const requests = requestsFor(avatars, weapons, !previous);
  const checks = [];
  for await (const { items, data } of batches(requests, calculate)) {
    collectMaterials(db, data, items);
    items.forEach((q, i) => {
      const row = data.items[i];
      if (q.weapon) {
        const { id, level_current, level_target } = q.weapon;
        // 官方列出星锋剑，但 v2、v3 均无任何强化消耗。只对该已核对的特殊条目允许全空。
        if (id !== 11521 || row.weapon_consume?.length) {
          assignLevel(db, db.weapons[id], "weapon", level_current, level_target, row.weapon_consume, checks);
        }
      }
      if (!q.avatar_id) return;
      const a = db.avatars[`${q.avatar_id}-${q.element_attr_id}`];
      if (q.avatar_level_target > q.avatar_level_current) {
        assignLevel(
          db,
          a,
          "avatar",
          q.avatar_level_current,
          q.avatar_level_target,
          row.avatar_consume,
          checks,
        );
      }
      for (const s of q.skill_list ?? []) {
        const skill = a.skills.find((v) => v.group === s.id);
        const result = row.skills_consume.find((v) => Number(v.skill_info.id) === s.id);
        if (
          !result ||
          Number(result.skill_info.level_target) !== s.level_target ||
          Number(result.skill_info.level_current) !== s.level_current
        )
          throw new Error(`${a.name} 天赋 ${s.id} 数据不匹配`);
        skill.steps[s.level_current - 1] = costs(result.consume_list, a.name + " " + skill.name);
      }
    });
  }
  if (db.weapons[11521]?.ascensions.length === 0) {
    console.warn("[cultivation] 星锋剑（11521）官方无强化数据，跳过");
    delete db.weapons[11521];
  }
  for (const check of checks) check();
  // 只有九级消耗逐项相同才复用。岩元素旅行者的普通攻击和战技需要不同的书。
  for (const raw of avatars) {
    const a = db.avatars[avatarKey(raw)];
    a.skillCosts = [];
    for (const s of a.skills) {
      const equal = a.skillCosts.findIndex((steps) => JSON.stringify(steps) === JSON.stringify(s.steps));
      s.recipe = equal < 0 ? a.skillCosts.push(s.steps) - 1 : equal;
      delete s.steps;
    }
  }
  validateCatalog(db);
  return db;
}
