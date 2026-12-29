import type { AvatarPropertyDto } from "./api";
import { combatTalents } from "./avatar-model.ts";
import { canAscend, CAPS, requiredStage, type Catalog, type Progress } from "./cultivation-model.ts";

// 计算器的 element_attr_id 与战绩中的元素英文名对照，不能使用面板的元素排序号。
const elements = ["", "Pyro", "Anemo", "Geo", "Dendro", "Electro", "Hydro", "Cryo"];

export function trainingRoster(db: Catalog, dto: AvatarPropertyDto): Progress[] {
  const roster: Progress[] = [];
  const details = new Map((dto.detail?.list ?? []).map((d) => [Number(d.base.id), d]));
  for (const item of dto.list?.list ?? []) {
    const id = Number(item.id);
    const detail = details.get(id);
    const element = elements.indexOf(item.element || detail?.base.element || "");
    const avatar = db.avatars[`${id}-${element}`];
    const level = Number(item.level);
    if (!avatar || !Number.isInteger(level) || level < 1) continue;
    // 两个接口提供的等级或元素不一致时，绝不拿另一形态的天赋或突破进度补齐。
    const growth = dto.cultivation?.find(
      (g) =>
        Number(g.id) === id && Number(g.element_attr_id) === element && Number(g.level_current) === level,
    );
    const combat = detail ? combatTalents(detail) : [];
    const talents = avatar.skills.map((s, i) => {
      const own = Number(growth?.skill_list.find((x) => Number(x.group_id) === s.group)?.level_current);
      if (Number.isInteger(own) && own >= 1 && own <= 10) return own;
      const match =
        combat.find((c) => Number(c.skill.skill_id) === s.id) ??
        combat.find((c) => c.skill.name === s.name) ??
        (combat.length === 3 && !combat[i].skill.skill_id ? combat[i] : undefined);
      const base = match?.base ?? 0;
      return Number.isInteger(base) && base >= 1 && base <= 10 ? base : 0;
    });
    const phase = growth?.promote_level ?? detail?.base.promote_level ?? item.promote_level;
    const inferred = requiredStage(talents) > CAPS.indexOf(level);
    const ascended = canAscend(level) && (inferred || Number(phase) > CAPS.indexOf(level));
    const weapon = detail?.weapon ?? item.weapon;
    const weaponId = Number(weapon?.id);
    const weaponLevel = Number(weapon?.level);
    const weaponMax = db.weapons[weaponId]?.max;
    roster.push({
      avatar_id: id,
      element,
      level,
      ascended,
      talents,
      uncertain: canAscend(level) && phase == null && !inferred,
      weapon:
        weaponId && Number.isInteger(weaponLevel) && weaponLevel > 0
          ? {
              id: weaponId,
              level: weaponLevel,
              ascended:
                canAscend(weaponLevel, weaponMax) &&
                Number(detail?.weapon?.promote_level) > CAPS.indexOf(weaponLevel),
            }
          : null,
    });
  }
  return roster;
}
