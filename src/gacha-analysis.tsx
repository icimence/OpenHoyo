import { useMemo, useState } from "react";
import { BarChart3, CalendarDays, ChartScatter, ListFilter, Search } from "lucide-react";
import { BarChart, BarChartLegend, BarChartPlot, BarChartTooltip } from "@/components/charts/bar-chart";
import { CompositionChart } from "@/components/charts/composition-chart";
import { HeatCalendar, type HeatCalendarSelection } from "@/components/charts/heat-calendar";
import { DotHistogram } from "@/components/charts/dot-histogram";
import { StatusBar } from "@/components/charts/status-bar";
import { Table, type TableColumn } from "@/components/motion/table";
import { type GachaStatisticsDto } from "./api";
import { Button, Empty, Input, Notice, Panel, Picker, SectionTitle, Segments } from "./components";
import { calendarQuarter, incomplete, monthlyWishes, summaries, wishRows, type WishRow } from "./gacha-model";

const months = Array.from({ length: 12 }, (_, i) => i + 1 + "月");
const quarters = [1, 2, 3, 4].map((q) => ({ value: String(q), label: `${q * 3 - 2}–${q * 3}月` }));
const count = (n: number) => n.toLocaleString() + " 抽";
const columns: TableColumn<WishRow>[] = [
  { key: "time", header: "时间（UTC+8）", sortable: true, width: "184px" },
  { key: "name", header: "物品", sortable: true, width: "160px" },
  {
    key: "rank",
    header: "星级",
    sortable: true,
    width: "90px",
    cell: (r) => (r.rank ? r.rank + " 星" : "待核对"),
  },
  { key: "kind", header: "类别", sortable: true, width: "100px" },
  { key: "pool", header: "卡池", sortable: true, width: "160px" },
];

export default function Analysis({ stats }: { stats: GachaStatisticsDto }) {
  const rows = useMemo(() => wishRows(stats.history), [stats.history]);
  const years = [...new Set(rows.map((r) => r.time.slice(0, 4)).filter((v) => /^\d{4}$/.test(v)))];
  const [year, setYear] = useState(years[0]);
  const filtered = useMemo(() => rows.filter((r) => r.time.startsWith(year + "-")), [rows, year]);
  return (
    <div className="fd-stack">
      {filtered.length ? (
        <YearData key={year} year={year} years={years} onYear={setYear} rows={filtered} />
      ) : (
        <Panel>
          <Empty title="暂无可分析的逐抽记录" />
        </Panel>
      )}
      <FiveStarAnalysis stats={stats} />
    </div>
  );
}

function YearData({
  year,
  years,
  onYear,
  rows,
}: {
  year: string;
  years: string[];
  onYear: (year: string) => void;
  rows: WishRow[];
}) {
  const [mode, setMode] = useState("count");
  const [quarter, setQuarter] = useState(() => String(Math.ceil(Number(rows[0].time.slice(5, 7)) / 3)));
  const [selection, select] = useState<HeatCalendarSelection | null>(null);
  const [query, setQuery] = useState("");
  const { days, series } = useMemo(() => monthlyWishes(rows), [rows]);
  const grid = useMemo(() => calendarQuarter(Number(year), Number(quarter), days), [year, quarter, days]);
  const bounds = useMemo(
    () =>
      selection ? [grid.dateAt(selection.start), grid.dateAt(selection.end ?? selection.start)].sort() : null,
    [selection, grid],
  );
  const visible = useMemo(
    () =>
      rows.filter((row) => {
        const date = row.time.slice(0, 10);
        return (
          (!bounds || (date >= bounds[0] && date <= bounds[1])) &&
          (!query.trim() || [row.name, row.pool, row.time].some((v) => v.includes(query.trim())))
        );
      }),
    [rows, bounds, query],
  );
  return (
    <>
      <div className="fd-row flex-wrap">
        <Picker
          label="祈愿年份"
          className="ga-year"
          items={years.map((v) => ({ value: v, label: v + " 年" }))}
          value={year}
          onChange={(v) => {
            console.info("[gacha] 切换分析年份", v);
            onYear(v);
          }}
        />
        <span className="fd-caption">
          记录覆盖 {days.size} 天 · 共 {count(rows.length)}，按 UTC+8 汇总
        </span>
      </div>
      <div className="ga-charts">
        <Panel>
          <SectionTitle icon={BarChart3} title="每月祈愿">
            <Segments
              label="每月祈愿显示方式"
              value={mode}
              items={[
                { value: "count", label: "抽数" },
                { value: "share", label: "占比" },
              ]}
              onChange={setMode}
            />
          </SectionTitle>
          {mode === "count" ? (
            <BarChart
              label="各卡池每月抽数"
              series={series}
              categories={months}
              layout="stacked"
              formatValue={count}
            >
              <BarChartPlot height={204} />
              <BarChartTooltip />
              <BarChartLegend />
            </BarChart>
          ) : (
            <CompositionChart label="各卡池每月占比" series={series} periods={months} formatValue={count} />
          )}
        </Panel>
        <Panel>
          <SectionTitle icon={CalendarDays} title="祈愿日历" />
          <Segments
            label="日历季度"
            value={quarter}
            items={quarters}
            onChange={(v) => {
              select(null);
              setQuarter(v);
            }}
          />
          <HeatCalendar
            key={quarter}
            className="mx-auto"
            color="var(--primary)"
            unit="抽"
            maxCount={grid.maxCount}
            values={grid.values}
            weeks={grid.weeks}
            startDate={grid.startDate}
            endDate={grid.endDate}
            selection={selection}
            onSelectionChange={select}
          />
          <small className="fd-caption">选择一天或两个日期，筛选下方明细。</small>
        </Panel>
      </div>
      <Panel>
        <div className="fd-row flex-wrap">
          <SectionTitle title={`祈愿明细 · ${visible.length} 条`} icon={ListFilter} />
          {bounds && (
            <Button size="sm" variant="secondary" onClick={() => select(null)}>
              {bounds[0]}
              {bounds[1] !== bounds[0] && " 至 " + bounds[1]} ×
            </Button>
          )}
          <Input
            leftIcon={<Search />}
            value={query}
            onChange={setQuery}
            placeholder="物品、卡池或日期"
            aria-label="搜索祈愿明细"
          />
        </div>
        <Table
          key={query + (bounds?.join("") ?? "")}
          data={visible}
          columns={columns}
          getRowId={(row) => row.key}
          resizable
          height={Math.max(125, Math.min(360, visible.length * 44 + 64))}
          rowHeight={44}
          emptyState="没有匹配的记录"
        />
      </Panel>
    </>
  );
}

function FiveStarAnalysis({ stats }: { stats: GachaStatisticsDto }) {
  const available = summaries(stats).filter((p) => stats[p.key].orange_list.length);
  const [key, setKey] = useState(available[0]?.key);
  if (!available.length || !key) return null;
  const w = stats[key];
  const records = w.orange_list;
  return (
    <Panel>
      <div className="fd-row flex-wrap">
        <SectionTitle icon={ChartScatter} title="历年五星获取分布" />
        <Segments
          label="五星分布卡池"
          items={available.map((p) => ({ value: p.key, label: p.name }))}
          value={key}
          onChange={setKey}
        />
      </div>
      {incomplete(w) ? (
        <Notice error>存在缺失或星级未识别的记录，暂不计算五星抽数分布。</Notice>
      ) : (
        <>
          {w.has_up && (
            <>
              <p className="fd-caption">最近 {Math.min(60, records.length)} 次五星结果 · 从左往右按获取时间排列</p>
              <StatusBar
                label="五星 UP 记录"
                statuses={[
                  { id: "up", label: "命中 UP", color: "var(--teal)" },
                  { id: "lost", label: "歪", color: "var(--gold)" },
                ]}
                data={records
                  .slice(-60)
                  .map((o, i) => ({
                    id: String(i),
                    label: o.name,
                    status: o.is_up ? "up" : "lost",
                    description: o.time.slice(0, 10) + " · " + count(o.pull),
                  }))}
              />
            </>
          )}
          {records.length >= 2 ? (
            <DotHistogram
              key={key}
              label="五星抽数分布"
              title="每个点代表一次五星获取"
              unit="次"
              autoRelease={false}
              color="#4f7fd6"
              bins={30}
              domain={[0, Math.max(w.guarantee_orange_threshold, w.max_orange_pull)]}
              plotClassName="h-48"
              formatValue={count}
              data={records.map((o, i) => ({ id: String(i), date: o.time.slice(0, 10), value: o.pull }))}
            />
          ) : (
            <small className="fd-caption">获取至少两次五星后可查看抽数分布。</small>
          )}
        </>
      )}
    </Panel>
  );
}
