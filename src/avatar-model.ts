import type { AvatarPropertyDto, CharacterListItem, DetailedCharacter, PanelProperty, Reliquary } from "./api";

/** property_map 缺失时的兜底名称 */
const FIGHT_PROP_NAMES: Record<number, string> = {
  1: "基础生命值",
  2: "生命值",
  3: "生命值",
  4: "基础攻击力",
  5: "攻击力",
  6: "攻击力",
  7: "基础防御力",
  8: "防御力",
  9: "防御力",
  20: "暴击率",
  22: "暴击伤害",
  23: "元素充能效率",
  26: "治疗加成",
  27: "受治疗加成",
  28: "元素精通",
  29: "物理抗性",
  30: "物理伤害加成",
  40: "火元素伤害加成",
  41: "雷元素伤害加成",
  42: "水元素伤害加成",
  43: "草元素伤害加成",
  44: "风元素伤害加成",
  45: "岩元素伤害加成",
  46: "冰元素伤害加成",
  50: "火元素抗性",
  51: "雷元素抗性",
  52: "水元素抗性",
  53: "草元素抗性",
  54: "风元素抗性",
  55: "岩元素抗性",
  56: "冰元素抗性",
  80: "冷却缩减",
  81: "护盾强效",
  2000: "生命值上限",
  2001: "攻击力",
  2002: "防御力",
};

/** 游戏内面板顺序（对应 InGameFightPropertyComparer），未列出的按数值排在后面 */
const IN_GAME_ORDER: Record<number, number> = {
  2000: 1,
  2001: 2,
  2002: 3,
  28: 4,
  20: 6,
  22: 7,
  26: 8,
  27: 9,
  23: 10,
  80: 11,
  81: 12,
  40: 13,
  50: 14,
  42: 15,
  52: 16,
  43: 17,
  53: 18,
  41: 19,
  51: 20,
  44: 21,
  54: 22,
  46: 23,
  56: 24,
  45: 25,
  55: 26,
  30: 27,
  29: 28,
};

/** 接口元素 → 中文名 / ElementType 数值（排序用） / 筛选点颜色 */
export const ELEMENTS: Record<string, { label: string; order: number; color: string }> = {
  Pyro: { label: "火", order: 1, color: "#ef7938" },
  Hydro: { label: "水", order: 2, color: "#4cc2f1" },
  Dendro: { label: "草", order: 3, color: "#a5c83b" },
  Electro: { label: "雷", order: 4, color: "#af8ec1" },
  Cryo: { label: "冰", order: 5, color: "#9fd6e3" },
  Anemo: { label: "风", order: 7, color: "#73daca" },
  Geo: { label: "岩", order: 8, color: "#ffb628" },
};

const WEAPON_TYPES: Record<number, string> = { 1: "单手剑", 10: "法器", 11: "双手剑", 12: "弓", 13: "长柄武器" };

const QUALITY_NAMES: Record<number, string> = { 5: "五星", 4: "四星" };

/** 珊瑚宫心海：双爆不强制视为有效（对应 AvatarIds.IsCritEffective） */
const KOKOMI_ID = 10000054;
const TARTAGLIA_ID = 10000033;

/** 圣遗物部位 emoji（对应 AvatarViewTextTemplating.ReliquaryEmoji） */
const RELIC_EMOJI: Record<number, string> = { 1: "🌷", 2: "🪶", 3: "⏳", 4: "🍷", 5: "👑" };

// ---------------------------------------------------------------------------
// 视图模型（对应原版 AvatarView / WeaponView / SkillView / ReliquaryView）
// ---------------------------------------------------------------------------

interface NameValue {
  name: string;
  value: string;
}

interface SkillView {
  name: string;
  icon: string;
  description: string;
  /** "Lv. 13 (10 +3)" 形式（对应 LevelFormat.Format(value, extra)） */
  level: string;
  levelNumber: number;
  parameters: NameValue[];
}

interface ConstellationView {
  name: string;
  icon: string;
  description: string;
  activated: boolean;
}

interface PropertyView {
  type: number;
  name: string;
  icon: string;
  value: string;
  add: string;
  final: string;
}

interface ReliquaryView {
  name: string;
  icon: string;
  quality: number;
  pos: number;
  setName: string;
  level: string;
  main: NameValue;
  subs: { name: string; value: string; enhanced: number }[];
  score: number;
}

interface WeaponView {
  name: string;
  icon: string;
  quality: number;
  levelNumber: number;
  affix: number;
  promote: boolean[];
  main: NameValue | null;
  sub: NameValue | null;
  description: string;
  type: number;
}

export interface AvatarView {
  id: number;
  name: string;
  element: string;
  quality: number;
  levelNumber: number;
  fetter: number;
  constellationCount: number;
  promote: boolean[];
  icon: string;
  sideIcon: string;
  /** 名片位背景：接口无名片图，使用官方立绘 */
  background: string;
  weapon: WeaponView;
  skills: SkillView[];
  constellations: ConstellationView[];
  properties: PropertyView[];
  reliquaries: ReliquaryView[];
  score: number;
  recommended: { sand: string[]; goblet: string[]; circlet: string[]; sub: string[] };
  maxHp: number;
  curAttack: number;
  curDefense: number;
  elementMastery: number;
}

// 保留原地址，构建图片元素时统一交给 img() 校验和转发。
const officialUrl = (url?: string) => url ?? "";

function num(s: string | number | undefined): number {
  if (typeof s === "number") {
    return s;
  }
  return Number.parseFloat(String(s ?? "").replace(/[%,]/g, "")) || 0;
}

/** 等级 → 突破阶段（接口不返回角色突破等级，按等级上限推断） */
function promoteOfLevel(level: number): number {
  if (level > 80) return 6;
  if (level > 70) return 5;
  if (level > 60) return 4;
  if (level > 50) return 3;
  if (level > 40) return 2;
  if (level > 20) return 1;
  return 0;
}

function plainText(raw: string): string {
  return raw.replace(/\\n/g, "\n").replace(/<[^>]+>|\{LINK#[^}]*\}|\{\/LINK\}/g, "");
}

// ---- 圣遗物评分（对应 ReliquaryScoreCalculator；接口无特殊能量类型，按常规角色处理）----

function scoreStat(type: number, value: number, weight: number): number {
  switch (type) {
    case 20:
      return value * 2.0 * weight;
    case 22:
      return value * 1.0 * weight;
    case 28:
      return value * 0.33 * weight;
    case 23:
      return value * 1.1979 * weight;
    case 3:
      return value * 1.33 * weight;
    case 6:
      return value * 1.33 * weight;
    case 9:
      return value * 1.06 * weight;
    case 5:
      return value * 0.398 * 0.5 * weight;
    case 2:
      return value * 0.026 * 0.66 * weight;
    case 8:
      return value * 0.335 * 0.66 * weight;
    default:
      return 0;
  }
}

function relicScore(
  subs: { property_type: number; value: string }[],
  recommended: number[],
  isCritEffective: boolean,
): number {
  const hasCritHurt = isCritEffective || recommended.includes(22);
  let total = 0;
  for (const s of subs) {
    const type = s.property_type;
    let weight: number;
    if (isCritEffective && (type === 20 || type === 22)) {
      weight = 1;
    } else if (type === 23 && !recommended.includes(23)) {
      weight = hasCritHurt ? 0.2 : 1;
    } else if (!recommended.includes(type)) {
      weight = 0;
    } else {
      weight = type === 2 || type === 5 || type === 8 ? 0.5 : 1;
    }
    if (weight > 0) {
      total += scoreStat(type, num(s.value), weight);
    }
  }
  return total;
}

export const fmtScore = (s: number): string => `${s.toFixed(1)} 分`;

/** 命座/固有天赋带来的技能等级提升（对应 ProcessConstellations 的 ExtraLevel） */
function extraLevels(detail: DetailedCharacter, combatSkills: { name: string }[]): Map<number, number> {
  const extras = new Map<number, number>();
  for (const c of detail.constellations ?? []) {
    if (!c.is_actived) {
      continue;
    }
    const m = /(.+?)的技能等级提升(\d+)级/.exec(plainText(c.effect ?? ""));
    if (m) {
      const idx = combatSkills.findIndex((s) => !!s.name && m[1].endsWith(s.name));
      if (idx >= 0) {
        extras.set(idx, (extras.get(idx) ?? 0) + Number(m[2]));
      }
    }
  }
  // 达达利亚固有天赋「诸武精通」：普通攻击等级 +1（原版按固有天赋 GroupId 3323 判定）
  if (Number(detail.base.id) === TARTAGLIA_ID) {
    extras.set(0, (extras.get(0) ?? 0) + 1);
  }
  return extras;
}

/** 战绩显示的是加成后的天赋，面板和养成计划都需要还原基础等级。 */
export function combatTalents(detail: DetailedCharacter) {
  const combat = (detail.skills ?? []).filter(
    (s) => Number(s.skill_type) === 1 && !plainText(s.desc ?? "").startsWith("替代冲刺"),
  );
  const extras = extraLevels(detail, combat);
  return combat.map((skill, i) => {
    const extra = extras.get(i) ?? 0;
    return { skill, extra, base: Number(skill.level) - extra };
  });
}

export function buildAvatarViews(dto: AvatarPropertyDto): AvatarView[] {
  const propMap = dto.detail?.property_map ?? {};
  const propName = (t: number): string => propMap[t]?.name ?? FIGHT_PROP_NAMES[t] ?? `属性${t}`;
  const filterName = (t: number): string =>
    (propMap[t] as { filter_name?: string } | undefined)?.filter_name ?? propName(t);
  const propIcon = (t: number): string => officialUrl(propMap[t]?.icon);

  const detailById = new Map<number, DetailedCharacter>();
  for (const d of dto.detail?.list ?? []) {
    detailById.set(d.base.id, d);
  }

  const views: AvatarView[] = [];
  for (const c of dto.list?.list ?? []) {
    const detail = detailById.get(c.id);
    if (!detail) {
      continue;
    }
    views.push(buildOne(c, detail));
  }
  return views;

  function buildOne(c: CharacterListItem, detail: DetailedCharacter): AvatarView {
    const level = num(c.level);
    const isCritEffective = c.id !== KOKOMI_ID;
    const rec = detail.recommend_relic_property?.recommend_properties ?? {};
    const recommendedSubs = rec.sub_property_list ?? [];

    const skills: SkillView[] = combatTalents(detail).map(({ skill: s, extra, base }) => {
      return {
        name: s.name,
        icon: officialUrl(s.icon),
        description: s.desc,
        level: extra > 0 ? `Lv. ${s.level} (${base} +${extra})` : `Lv. ${s.level}`,
        levelNumber: base,
        parameters: (s.skill_affix_list ?? []).map((a) => ({ name: a.name, value: a.value })),
      };
    });

    const properties: PropertyView[] = [...(detail.selected_properties ?? [])]
      .sort(
        (a, b) =>
          (IN_GAME_ORDER[a.property_type] ?? 100 + a.property_type) -
          (IN_GAME_ORDER[b.property_type] ?? 100 + b.property_type),
      )
      .map((p) => ({
        type: p.property_type,
        name: propName(p.property_type),
        icon: propIcon(p.property_type),
        value: p.base,
        add: p.add ?? "",
        final: p.final,
      }));
    const finalOf = (t: number): number =>
      num(detail.selected_properties?.find((p) => p.property_type === t)?.final);

    const reliquaries: ReliquaryView[] = [...(detail.relics ?? [])]
      .sort((a, b) => a.pos - b.pos)
      .map((r: Reliquary) => ({
        name: r.name,
        icon: officialUrl(r.icon),
        quality: r.rarity,
        pos: r.pos,
        setName: r.set?.name ?? "",
        level: `+${r.level}`,
        main: { name: propName(r.main_property.property_type), value: r.main_property.value },
        subs: r.sub_property_list.map((s) => ({
          name: propName(s.property_type),
          value: s.value,
          enhanced: (s.times ?? 0) + 1,
        })),
        score: relicScore(r.sub_property_list, recommendedSubs, isCritEffective),
      }));

    const w = detail.weapon;
    const weaponPromoteMax = w.rarity >= 3 ? 6 : 4;
    const toNv = (p: PanelProperty | null | undefined): NameValue | null =>
      p && p.final ? { name: propName(p.property_type), value: p.final } : null;
    const weapon: WeaponView = {
      name: w.name ?? c.weapon?.name ?? "",
      icon: officialUrl(w.icon || c.weapon?.icon),
      quality: w.rarity,
      levelNumber: num(w.level),
      affix: w.affix_level,
      promote: Array.from(
        { length: weaponPromoteMax },
        (_, i) => i < (w.promote_level ?? promoteOfLevel(num(w.level))),
      ),
      main: toNv(w.main_property),
      sub: toNv(w.sub_property),
      description: w.desc ?? "",
      type: w.type ?? c.weapon?.type ?? 0,
    };

    return {
      id: c.id,
      name: c.name,
      element: c.element,
      quality: c.rarity,
      levelNumber: level,
      fetter: c.fetter,
      constellationCount: c.actived_constellation_num,
      promote: Array.from({ length: 6 }, (_, i) => i < promoteOfLevel(level)),
      icon: officialUrl(c.icon || detail.base?.icon),
      sideIcon: officialUrl(c.side_icon || detail.base?.side_icon),
      background: officialUrl(c.image || detail.base?.image),
      weapon,
      skills,
      constellations: (detail.constellations ?? [])
        .slice()
        .sort((a, b) => a.pos - b.pos)
        .map((k) => ({ name: k.name, icon: officialUrl(k.icon), description: k.effect, activated: k.is_actived })),
      properties,
      reliquaries,
      score: reliquaries.reduce((s, r) => s + r.score, 0),
      recommended: {
        sand: (rec.sand_main_property_list ?? []).map(filterName),
        goblet: (rec.goblet_main_property_list ?? []).map(filterName),
        circlet: (rec.circlet_main_property_list ?? []).map(filterName),
        sub: recommendedSubs.map(filterName),
      },
      maxHp: finalOf(2000),
      curAttack: finalOf(2001),
      curDefense: finalOf(2002),
      elementMastery: finalOf(28),
    };
  }
}

// ---------------------------------------------------------------------------
// 排序 / 筛选（对应 AvatarPropertySortDescriptions / AvatarViewFilter）
// ---------------------------------------------------------------------------

export type SortKind =
  | "Default"
  | "LevelNumber"
  | "Quality"
  | "ActivatedConstellationCount"
  | "FetterLevel"
  | "MaxHp"
  | "CurAttack"
  | "CurDefense"
  | "ElementMastery";

const SORTS: { key: SortKind; label: string }[] = [
  { key: "Default", label: "默认顺序" },
  { key: "LevelNumber", label: "等级顺序" },
  { key: "Quality", label: "品质顺序" },
  { key: "ActivatedConstellationCount", label: "命之座解锁层数顺序" },
  { key: "FetterLevel", label: "好感度顺序" },
  { key: "MaxHp", label: "生命值上限顺序" },
  { key: "CurAttack", label: "攻击力顺序" },
  { key: "CurDefense", label: "防御力顺序" },
  { key: "ElementMastery", label: "元素精通顺序" },
];

export const SORT_OPTIONS = SORTS.map((s) => ({ value: s.key, label: s.label }));

type SortField = (v: AvatarView) => number;
const F = {
  level: (v: AvatarView) => v.levelNumber,
  quality: (v: AvatarView) => v.quality,
  element: (v: AvatarView) => ELEMENTS[v.element]?.order ?? 0,
  id: (v: AvatarView) => v.id,
} satisfies Record<string, SortField>;

const SORT_FIELDS: Record<SortKind, SortField[]> = {
  Default: [],
  LevelNumber: [F.level, F.quality, F.element, F.id],
  Quality: [F.quality, F.level, F.element, F.id],
  ActivatedConstellationCount: [(v) => v.constellationCount, F.level, F.quality, F.element, F.id],
  FetterLevel: [(v) => v.fetter, F.level, F.quality, F.element, F.id],
  MaxHp: [(v) => v.maxHp, F.level, F.quality, F.element, F.id],
  CurAttack: [(v) => v.curAttack, F.level, F.quality, F.element, F.id],
  CurDefense: [(v) => v.curDefense, F.level, F.quality, F.element, F.id],
  ElementMastery: [(v) => v.elementMastery, F.level, F.quality, F.element, F.id],
};

type TokenKind = "element" | "quality" | "weapon" | "none";

export interface SearchToken {
  kind: TokenKind;
  value: string;
  color?: string;
}

export const AVAILABLE_TOKENS: SearchToken[] = [
  ...Object.values(ELEMENTS).map((e) => ({ kind: "element" as const, value: e.label, color: e.color })),
  { kind: "quality", value: "五星", color: "#bc6932" },
  { kind: "quality", value: "四星", color: "#a256e1" },
  ...Object.values(WEAPON_TYPES).map((w) => ({ kind: "weapon" as const, value: w })),
];

function matchesTokens(v: AvatarView, tokens: SearchToken[]): boolean {
  if (tokens.length === 0) {
    return true;
  }
  const groups = new Map<TokenKind, string[]>();
  for (const t of tokens) {
    groups.set(t.kind, [...(groups.get(t.kind) ?? []), t.value]);
  }
  for (const [kind, values] of groups) {
    const ok =
      kind === "element"
        ? values.includes(ELEMENTS[v.element]?.label ?? "")
        : kind === "quality"
          ? values.includes(QUALITY_NAMES[v.quality] ?? "")
          : kind === "weapon"
            ? values.includes(WEAPON_TYPES[v.weapon.type] ?? "")
            : values.some((s) => v.name.toLowerCase().includes(s.toLowerCase()));
    if (!ok) {
      return false;
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// 页面状态
// ---------------------------------------------------------------------------

export const SORT_KEY = "hoyo-avatar-property-sort";
export const LAYOUT_KEY = "hoyo-avatar-property-layout";

export function visibleViews(views: AvatarView[], tokens: SearchToken[], sortKind: SortKind): AvatarView[] {
  const out = views.filter((v) => matchesTokens(v, tokens));
  const fields = SORT_FIELDS[sortKind];
  if (fields.length > 0) {
    out.sort((a, b) => {
      for (const f of fields) {
        const d = f(b) - f(a);
        if (d !== 0) {
          return d;
        }
      }
      return 0;
    });
  }
  return out;
}

export function templatedText(v: AvatarView): string {
  const lines: string[] = [
    "// =====================",
    `// ${v.name} [Lv. ${v.levelNumber}, ☆${v.quality}, C${v.constellationCount}] [${v.skills.map((s) => s.level).join(", ")}]`,
  ];
  const w = v.weapon;
  lines.push(
    "// ---------------------",
    `// ${w.name} [Lv. ${w.levelNumber}, ☆${w.quality}, ❖${w.affix}]`,
    `// ${w.main ? `[${w.main.name}: ${w.main.value}]` : ""} ${w.sub ? `[${w.sub.name}: ${w.sub.value}]` : ""}`,
  );
  if (v.properties.length > 0) {
    lines.push("// ---------------------");
    for (const p of v.properties) {
      lines.push(`// [${p.name}: ${p.value}${p.add ? ` + ${p.add}` : ""}]`);
    }
  }
  if (v.reliquaries.length > 0) {
    lines.push("// ---------------------");
    for (const r of v.reliquaries) {
      lines.push(
        `// ${RELIC_EMOJI[r.pos] ?? ""} ${r.main.name}: ${r.main.value} [☆${r.quality} ${r.level} ${r.setName}] 评分: ${fmtScore(r.score)}`,
      );
      lines.push(
        `// ${r.subs.map((s) => `[${s.name}: ${s.value} ${String.fromCharCode(0x2775 + s.enhanced)}]`).join("")}`,
      );
    }
  }
  lines.push("// =====================");
  return lines.join("\n");
}
