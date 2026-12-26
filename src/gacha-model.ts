import type { GachaStatisticsDto, PoolHistory, StoredItem, WishSummary } from "./api";

export const pools = [
  { type: 301, name: "角色活动", key: "avatar_wish", color: "#4979da" },
  { type: 302, name: "武器活动", key: "weapon_wish", color: "#cc8534" },
  { type: 200, name: "常驻祈愿", key: "standard_wish", color: "#8e6bd4" },
  { type: 500, name: "集录祈愿", key: "chronicled_wish", color: "#1ba994" },
] as const;
const labels = new Map<number, string>(pools.map((p) => [p.type, p.name]));
labels.set(100, "新手祈愿");
labels.set(400, "角色活动 2");
export function poolName(type: number) {
  return labels.get(type) ?? "其他祈愿";
}
export function summaries(stats: GachaStatisticsDto) {
  return pools.filter((p) => p.type !== 500 || stats.chronicled_wish.total_count > 0);
}
export function incomplete(w: WishSummary) {
  return w.total_unknown > 0 || w.last_orange_pull > w.guarantee_orange_threshold || w.last_orange_pull < 0;
}

// 按后端 event_local_time 的 UTC+8 口径分组，不使用浏览器所在时区，不重新判定 UP。
export function wishTime(item: Pick<StoredItem, "time" | "timezone">) {
  const { time, timezone } = item;
  if (timezone === 8) return time;
  const instant = Date.parse(time.replace(" ", "T") + "Z");
  return Number.isFinite(instant) && Number.isFinite(timezone)
    ? new Date(instant + (8 - timezone) * 3600000).toISOString().slice(0, 19).replace("T", " ")
    : time;
}
export function wishRows(history: PoolHistory[]) {
  // 同秒的真实顺序由后端保证。Rust i64 在 JS 中可能超过安全整数，不用它生成行键或重新排序。
  return history
    .flatMap((pool) =>
      pool.groups.flatMap((group, groupIndex) =>
        [...group.items].reverse().map((item, i) => ({
          key: `${pool.query_type}-${groupIndex}-${i}`,
          time: wishTime(item),
          type: pool.query_type,
          pool: pool.name,
          name: item.name,
          kind: item.item_type,
          rank: item.rank_type,
        })),
      ),
    )
    .sort((a, b) => b.time.localeCompare(a.time));
}
export type WishRow = ReturnType<typeof wishRows>[number];

export function monthlyWishes(rows: WishRow[]) {
  const days = new Map<string, number>();
  const groups = new Map<number, number[]>();
  for (const row of rows) {
    const date = row.time.slice(0, 10);
    const month = Number(date.slice(5, 7)) - 1;
    if (!Number.isInteger(month) || month < 0 || month >= 12) continue;
    days.set(date, (days.get(date) ?? 0) + 1);
    const values = groups.get(row.type) ?? Array<number>(12).fill(0);
    values[month]++;
    groups.set(row.type, values);
  }
  const series = Array.from(groups, ([type, values]) => ({
    id: String(type),
    name: poolName(type),
    color: pools.find((p) => p.type === type)?.color ?? "#b16a86",
    values,
  }));
  return { days, series };
}

const day = 86400000;
export function calendarQuarter(year: number, quarter: number, days: Map<string, number>) {
  const first = new Date(Date.UTC(year, (quarter - 1) * 3, 1));
  const start = first.getTime() - ((first.getUTCDay() + 6) % 7) * day;
  const endDate = new Date(Date.UTC(year, quarter * 3, 0));
  const weeks = Math.ceil((endDate.getTime() - start + day) / (day * 7));
  const dateAt = (cell: { w: number; d: number }) =>
    new Date(start + (cell.w * 7 + cell.d) * day).toISOString().slice(0, 10);
  const maxCount = Math.max(1, ...days.values());
  const values = Array.from({ length: weeks }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => (days.get(dateAt({ w, d })) ?? 0) / maxCount),
  );
  return { values, startDate: first, endDate, weeks, maxCount, dateAt };
}
