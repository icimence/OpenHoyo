import { useState } from "react";
import { CalendarDays, PackageOpen } from "lucide-react";
import { Button, Empty, Panel, SectionTitle, Segments } from "./components";
import { MaterialIcon } from "./material-icon";
import { DAYS, dayLabel, mergeCosts, MORA, type Catalog, type Cost } from "./cultivation-model";

type Parts = { character: Cost; talents: Cost[]; weapon: Cost };
const groups = ["秘境材料", "首领与怪物", "每周首领", "采集与其他"];
const fmt = (n: number) => n.toLocaleString("zh-CN");

export function Materials({
  db,
  costs,
  day,
  summary = false,
}: {
  db: Catalog;
  costs: Parts[];
  day: number;
  summary?: boolean;
}) {
  const [view, setView] = useState("all");
  const [onlyToday, setOnlyToday] = useState(false);
  const total = mergeCosts(
    ...costs.flatMap((c) => [
      ...(view === "all" || view === "character" ? [c.character] : []),
      ...(view === "all" || view === "talent" ? c.talents : []),
      ...(view === "all" || view === "weapon" ? [c.weapon] : []),
    ]),
  );
  const entries = Object.keys(total)
    .map(Number)
    .filter((id) => id !== MORA)
    .map((id) => ({ id, ...db.materials[id] }));
  const today = entries.filter((m) => m.domain?.days.includes(day));
  const common = [MORA, db.curves.avatar.exp, db.curves[5].exp].filter((id) => total[id]);
  const lists = groups.map(() => [] as typeof entries);
  for (const m of onlyToday ? today : entries) {
    if (common.includes(m.id)) continue;
    const group = m.domain ? 0 : m.source === "MT_MONSTER" ? 1 : m.source === "MT_WEEKLY_DUNGEON" ? 2 : 3;
    lists[group].push(m);
  }
  return (
    <Panel className="cu-materials">
      <SectionTitle title={summary ? "计划材料汇总" : "所需材料"} icon={PackageOpen}>
        <Button
          variant="ghost"
          size="sm"
          className="cu-today"
          aria-pressed={onlyToday}
          onClick={() => setOnlyToday(!onlyToday)}
        >
          <CalendarDays size={15} />
          今日可刷 · {today.length}
        </Button>
      </SectionTitle>
      <Segments
        label="消耗分类"
        value={view}
        onChange={(v) => {
          setView(v);
          setOnlyToday(false);
        }}
        items={[
          { value: "all", label: "合计" },
          { value: "character", label: "角色" },
          { value: "talent", label: "天赋" },
          { value: "weapon", label: "武器" },
        ]}
      />
      {!onlyToday && common.length > 0 && (
        <div className="cu-common" aria-live="polite">
          {common.map((id) => {
            const m = db.materials[id];
            return (
              <div key={id}>
                <MaterialIcon item={m} size={34} />
                <div>
                  <small>{m.name}</small>
                  <strong>{fmt(total[id])}</strong>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {(onlyToday ? !today.length : !Object.keys(total).length) && (
        <Empty
          title={onlyToday ? "今天没有需要刷的秘境材料" : "这一项无需额外材料"}
          hint={onlyToday ? "关闭今日筛选可查看其他开放日。" : "调整目标等级后，这里会重新计算。"}
        />
      )}
      {lists.map(
        (list, group) =>
          list.length > 0 && (
            <section key={group} className="cu-group">
              <h3>{groups[group]}</h3>
              <div className="cu-items">
                {list.map((m) => (
                  <div key={m.id} className="cu-material" data-today={m.domain?.days.includes(day)}>
                    <MaterialIcon item={m} size={38} />
                    <div>
                      <b>{m.name}</b>
                      {m.domain ? (
                        <small>
                          {m.domain.name} · <span>{dayLabel(m.domain.days)}</span>
                        </small>
                      ) : (
                        m.monster && <small>{m.monster}</small>
                      )}
                    </div>
                    <strong>
                      ×{fmt(total[m.id])}
                      {m.domain?.days.includes(day) && <em>今天</em>}
                    </strong>
                  </div>
                ))}
              </div>
            </section>
          ),
      )}
      <p className="fd-caption">
        按米游社养成计算器统计，未扣除背包库存。常规开放日按服务器时间凌晨 4 点切换，今天是周{DAYS[day]}。
      </p>
    </Panel>
  );
}
