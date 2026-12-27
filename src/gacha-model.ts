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

// 只累计每年、每月和每天的抽数。同秒的每一抽都计入，无需复制或排序逐抽记录。
export function annualWishes(history: PoolHistory[]) {
  const years = new Map<
    string,
    {
      days: Map<string, number>;
      pools: Map<number, { values: number[]; latest: string }>;
      total: number;
      latestMonth: number;
    }
  >();
  for (const { query_type: type, groups } of history) {
    for (const { items } of groups) {
      for (const item of items) {
        const time = wishTime(item);
        const date = time.slice(0, 10);
        const year = date.slice(0, 4);
        const month = Number(date.slice(5, 7));
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || month < 1 || month > 12) continue;
        let summary = years.get(year);
        if (!summary) {
          summary = { days: new Map(), pools: new Map(), total: 0, latestMonth: month };
          years.set(year, summary);
        }
        summary.latestMonth = Math.max(summary.latestMonth, month);
        summary.total++;
        summary.days.set(date, (summary.days.get(date) ?? 0) + 1);
        let pool = summary.pools.get(type);
        if (!pool) {
          pool = { values: Array<number>(12).fill(0), latest: time };
          summary.pools.set(type, pool);
        }
        pool.values[month - 1]++;
        if (time > pool.latest) pool.latest = time;
      }
    }
  }
  return Array.from(years, ([year, summary]) => ({
    year,
    days: summary.days,
    total: summary.total,
    latestMonth: summary.latestMonth,
    series: Array.from(summary.pools)
      .sort(([, a], [, b]) => b.latest.localeCompare(a.latest))
      .map(([type, { values }]) => ({
        id: String(type),
        name: poolName(type),
        color: pools.find((p) => p.type === type)?.color ?? "#b16a86",
        values,
      })),
  })).sort((a, b) => b.year.localeCompare(a.year));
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
