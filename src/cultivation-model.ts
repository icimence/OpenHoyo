/** 米游社计算器的本地快照。所有成本按真实材料 ID 合并，不能混用同系列不同品质。 */
export type Cost = Record<number, number>;
export interface Domain {
  name: string;
  days: number[];
}
export interface Material {
  tile: number;
  name: string;
  icon: string;
  rank: number;
  source: string;
  monster?: string;
  domain?: Domain;
}
export interface Equipment {
  id: number;
  name: string;
  rank: number;
  icon: string;
  type: number;
  max: number;
  ascensions: Cost[];
}
export interface Avatar extends Equipment {
  element: number;
  skills: { id: number; group: number; name: string; recipe: number }[];
  skillCosts: Cost[][];
}
interface Curve {
  exp: number;
  unit: number;
  xp: number[];
}
export interface Catalog {
  avatars: Record<string, Avatar>;
  weapons: Record<number, Equipment>;
  materials: Record<number, Material>;
  curves: Record<string, Curve>;
}
export type Level = { level: number; ascended: boolean };
export type WeaponGoal = Level & { id: number };
export type Target = Level & {
  avatar_id: number;
  element: number;
  talents: number[];
  weapon: WeaponGoal | null;
  confirmed_level?: number | null;
};
export interface Progress extends Target {
  uncertain?: boolean;
}
export interface Plan {
  target: Target;
  revision: number;
  completed_at: number | null;
  weapon_done: boolean;
}
export type Change = "save" | "remove" | "weapon_done" | "complete";
export const MORA = 202;
export const CAPS = [20, 40, 50, 60, 70, 80];
export const TALENTS = ["普通攻击", "元素战技", "元素爆发"];
export const ELEMENT_NAMES = ["", "火", "风", "岩", "草", "雷", "水", "冰"];
export const DAYS = ["", "一", "二", "三", "四", "五", "六", "日"];

export function planKey(t: Target) {
  return `${t.avatar_id}-${t.element}`;
}
export function avatarName(a: Avatar) {
  return a.name === "旅行者"
    ? `旅行者 · ${ELEMENT_NAMES[a.element]} · ${a.id === 10000005 ? "空" : "荧"}`
    : a.name;
}
export function dayLabel(days: number[]) {
  return "周" + days.map((d) => DAYS[d]).join("、");
}
export function gameDay(timestamp: number, region: string = "") {
  const offset = region === "os_usa" ? -5 : region === "os_euro" ? 1 : 8;
  // 按服务器当地 04:00 换日，与电脑/手机时区及夏令时无关。
  return new Date(timestamp + (offset - 4) * 3600_000).getUTCDay() || 7;
}
export function mergeCosts(...parts: Cost[]): Cost {
  const total: Cost = {};
  for (const part of parts) {
    for (const [key, n] of Object.entries(part)) {
      const id = Number(key);
      if (n > 0) total[id] = (total[id] ?? 0) + n;
    }
  }
  return total;
}
export function canAscend(level: number, max = 90) {
  return level < max && CAPS.includes(level);
}
export function meetsLevel(from: Level, to: Level) {
  return from.level > to.level || (from.level === to.level && (!to.ascended || from.ascended));
}
export function stage(value: Level) {
  return CAPS.filter((cap) => cap < value.level || (cap === value.level && value.ascended)).length;
}
/** 天赋 2/4/6/8/10 级分别需要二至六阶突破。 */
export function requiredStage(talents: number[]) {
  const goal = Math.max(...talents);
  return goal > 1 ? Math.ceil(goal / 2) + 1 : 0;
}

export function levelCost(item: Equipment, curve: Curve, from: Level, to: Level): Cost {
  if (meetsLevel(from, to)) return {};
  if (
    ![from, to].every(
      (v) =>
        Number.isInteger(v.level) &&
        v.level >= 1 &&
        v.level <= item.max &&
        (!v.ascended || canAscend(v.level, item.max)),
    )
  )
    throw new RangeError("等级或突破阶段超出范围");
  const xp = curve.xp[to.level] - curve.xp[from.level];
  return mergeCosts(
    { [curve.exp]: Math.ceil(xp / curve.unit), [MORA]: Math.floor(xp) },
    ...item.ascensions.slice(stage(from), stage(to)),
  );
}

export function calculate(db: Catalog, current: Progress | undefined, goal: Target, weaponDone = false) {
  const avatar = db.avatars[planKey(goal)];
  let issue = "";
  let character: Cost = {},
    weapon: Cost = {};
  const talents: Cost[] = [];
  if (!avatar) issue = "本地还没有这个角色的养成数据";
  else if (!current || planKey(current) !== planKey(goal)) issue = "未同步到这个角色或对应元素形态";
  else {
    const from =
      current.uncertain && current.level === goal.confirmed_level ? { ...current, ascended: true } : current;
    character = levelCost(avatar, db.curves.avatar, from, goal);
    avatar.skills.forEach((skill, i) => {
      const base = current.talents[i];
      if (!base) {
        issue = "部分天赋等级缺失，请重新同步角色";
        return;
      }
      talents.push(mergeCosts(...avatar.skillCosts[skill.recipe].slice(base - 1, goal.talents[i] - 1)));
    });
    if (goal.weapon && !weaponDone) {
      const w = db.weapons[goal.weapon.id];
      if (!w) issue = "这把武器暂无官方养成数据";
      else if (!current.weapon || current.weapon.id !== goal.weapon.id) {
        issue = `未装备${w.name}，已暂停这把武器的计算和提醒`;
      } else {
        weapon = levelCost(w, db.curves[w.rank], current.weapon, goal.weapon);
        weaponDone = meetsLevel(current.weapon, goal.weapon);
      }
    }
  }
  const total = mergeCosts(character, ...talents, weapon);
  const done = !issue && Object.keys(total).length === 0;
  return { character, talents, weapon, total, issue, done, weaponDone };
}

export function evaluate(db: Catalog, roster: Progress[], plans: Plan[]) {
  const index = new Map(roster.map((p) => [planKey(p), p]));
  return plans.map((plan) => {
    const key = planKey(plan.target);
    const avatar = db.avatars[key];
    const current = index.get(key);
    const result = calculate(db, current, plan.target, plan.weapon_done);
    const done = !!plan.completed_at || result.done;
    const change: Change | undefined = plan.completed_at
      ? undefined
      : result.done
        ? "complete"
        : result.weaponDone && !plan.weapon_done
          ? "weapon_done"
          : undefined;
    return { plan, key, avatar, current, result, done, change };
  });
}
export type EvaluatedPlan = ReturnType<typeof evaluate>[number];

export function todayDrops(db: Catalog, plans: EvaluatedPlan[], day: number) {
  const drops = new Map<string, { domain: Domain; materials: Cost; avatars: Set<string> }>();
  for (const p of plans) {
    if (p.done || !p.avatar) continue;
    for (const [key, count] of Object.entries(p.result.total)) {
      const id = Number(key);
      const domain = db.materials[id]?.domain;
      if (!domain?.days.includes(day) || count <= 0) continue;
      const group = drops.get(domain.name) ?? { domain, materials: {} as Cost, avatars: new Set<string>() };
      group.materials[id] = (group.materials[id] ?? 0) + count;
      group.avatars.add(avatarName(p.avatar));
      drops.set(domain.name, group);
    }
  }
  return [...drops.values()];
}
