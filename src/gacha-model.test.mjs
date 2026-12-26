import assert from "node:assert/strict";
import test from "node:test";
import { calendarQuarter, monthlyWishes, wishRows, wishTime } from "./gacha-model.ts";

test("祈愿日期与后端统一到 UTC+8，月末、跨年和非整天偏移不会错列", () => {
  assert.equal(wishTime({ timezone: 0, time: "2025-12-31 16:01:00" }), "2026-01-01 00:01:00");
  assert.equal(wishTime({ timezone: 9, time: "2024-03-01 00:03:04" }), "2024-02-29 23:03:04");
  assert.equal(wishTime({ timezone: -5, time: "2024-02-29 12:00:00" }), "2024-03-01 01:00:00");
  assert.equal(wishTime({ timezone: 8, time: "2024-02-29 12:00:00" }), "2024-02-29 12:00:00");
  assert.equal(wishTime({ timezone: 8, time: "" }), "");
});

test("历史明细保留同秒顺序与未识别星级，不依赖超出安全精度的 ID", () => {
  const row = (name, date) => ({
    name,
    time: date + " 12:00:00",
    timezone: 8,
    rank_type: 0,
    id: Number.MAX_SAFE_INTEGER + 1,
  });
  const rows = wishRows([
    {
      query_type: 301,
      name: "角色活动",
      groups: [
        { items: [row("乙", "2026-03-01"), row("丙", "2026-03-01")] },
        { items: [row("甲", "2026-02-28")] },
      ],
    },
    { query_type: 100, name: "新手", groups: [{ items: [row("旧记录", "2026-01-02")] }] },
  ]);
  assert.deepEqual(
    rows.map((r) => r.name),
    ["丙", "乙", "甲", "旧记录"],
  );
  assert.equal(new Set(rows.map((r) => r.key)).size, 4);
  const { series, days } = monthlyWishes(rows);
  assert.equal(days.get("2026-03-01"), 2);
  assert.equal(series[0].values[2], 2);
  assert.equal(
    series.flatMap((s) => s.values).reduce((n, x) => n + x, 0),
    4,
  );
  assert.equal(series[1].name, "新手祈愿");
});

test("日历适配闰年和跨周的季度起点，不吞掉单抽", () => {
  for (const year of [2024, 2025, 2026, 2027]) {
    for (let q = 1; q <= 4; q++) {
      const begin = new Date(Date.UTC(year, (q - 1) * 3, 1));
      const end = new Date(Date.UTC(year, q * 3, 0));
      const first = begin.toISOString().slice(0, 10);
      const last = end.toISOString().slice(0, 10);
      const grid = calendarQuarter(
        year,
        q,
        new Map([
          [first, 1],
          [last, 1000],
        ]),
      );
      const d = (begin.getUTCDay() + 6) % 7;
      assert.equal(grid.dateAt({ w: 0, d }), first);
      assert.equal(grid.values[0][d] * grid.maxCount, 1);
      assert.equal(grid.dateAt({ w: grid.weeks - 1, d: (end.getUTCDay() + 6) % 7 }), last);
      assert.deepEqual(grid.startDate, begin);
      assert.deepEqual(grid.endDate, end);
      assert.equal(Math.round(grid.values.flat().reduce((n, x) => n + x, 0) * grid.maxCount), 1001);
    }
  }
});
