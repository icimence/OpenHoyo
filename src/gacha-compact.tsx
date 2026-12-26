import { useMemo, useState } from "react";
import { FiveStarGrid } from "./five-star-grid";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleIndicator,
  CollapsibleTrigger,
} from "@/components/motion/collapsible";
import { type GachaStatisticsDto, type WishSummary } from "./api";
import { DigitSwap, Meter, Panel, Switch } from "./components";
import { summaries, incomplete } from "./gacha-model";
import { combineLimitedOrange } from "./gacha-combined";
import { pityValue } from "./home-model";
import "./gacha-compact.css";

type Pool = ReturnType<typeof summaries>[number];
const shortName = (p: Pool) => p.name.slice(0, 2);
const rankNames = ["五星", "四星", "三星"];

// 汇总包含新手池，记录与命中结果均使用后端数据，保持未知星级独立。
function totals(stats: GachaStatisticsDto) {
  const values = [0, 0, 0, 0];
  for (const { key } of summaries(stats)) {
    const w = stats[key];
    values[0] += w.total_orange;
    values[1] += w.total_purple;
    values[2] += w.total_blue;
    values[3] += w.total_unknown;
  }
  for (const pool of stats.history) {
    if (pool.query_type !== 100) continue;
    for (const group of pool.groups)
      for (const item of group.items) {
        values[[5, 4, 3].includes(item.rank_type) ? 5 - item.rank_type : 3]++;
      }
  }
  return values;
}

function PityCell({ w, rank }: { w: WishSummary; rank: 4 | 5 }) {
  const value = pityValue(w, rank);
  const max = rank === 5 ? w.guarantee_orange_threshold : w.guarantee_purple_threshold;
  const label = w.name + (rank === 5 ? "五星已垫" : "四星已垫");
  return (
    <span className="gc-pity">
      <span>
        <b>{value ?? "—"}</b>
        <small> / {max}</small>
      </span>
      <Meter label={label} value={value} max={max} color={rank === 5 ? "var(--gold)" : "var(--purple)"} />
    </span>
  );
}

function Quality({ summary: w }: { summary: WishSummary }) {
  const amounts = [w.total_orange, w.total_purple, w.total_blue];
  return (
    <div className="gc-breakdown">
      {amounts.map((n, i) => (
        <div key={i}>
          <b>
            {rankNames[i]} {n}
          </b>
          <small>{((100 * n) / w.total_count).toFixed(1)}%</small>
        </div>
      ))}
      {w.total_unknown > 0 && (
        <div>
          <b>待核对</b>
          <small>{w.total_unknown} 条</small>
        </div>
      )}
    </div>
  );
}

function PoolLine({ pool, summary: w }: { pool: Pool; summary: WishSummary }) {
  const suspect = incomplete(w);
  const average = w.total_orange && !suspect ? w.average_orange_pull.toFixed(1) : "—";
  const up = w.has_up && w.total_up_orange && !suspect ? w.average_up_orange_pull.toFixed(1) : null;
  const state = suspect ? "待核对" : w.has_up ? (w.guaranteed ? "大保底" : "小保底") : "无 UP";
  const spread =
    !suspect && w.total_orange ? (
      <span>
        最少 {w.min_orange_pull} 抽 · 最多 {w.max_orange_pull} 抽
      </span>
    ) : null;
  const period = (
    <time>
      {w.from_time.slice(0, 10)}
      {w.from_time.slice(0, 10) !== w.to_time.slice(0, 10) && " 至 " + w.to_time.slice(0, 10)}
    </time>
  );
  return (
    <Collapsible className="gc-pool" onOpenChange={(v) => console.info("[gacha] 查看卡池明细", pool.type, v)}>
      <CollapsibleTrigger className="gc-line">
        <span className="gc-name">
          <b>
            {shortName(pool)} <span>{w.total_count} 抽</span>
          </b>
          <small>
            {state}
            {w.has_up && !suspect && w.total_orange > 0 && ` · UP ${w.total_up_orange}/${w.total_orange}`}
          </small>
        </span>
        <PityCell w={w} rank={5} />
        <PityCell w={w} rank={4} />
        <span className="gc-mean">
          <b>{average}</b>
          <small>{up ? "UP均 " + up : w.total_orange + " 个五星"}</small>
        </span>
        <CollapsibleIndicator />
      </CollapsibleTrigger>
      {suspect && <small className="gc-warning">记录不完整，保底与平均抽数待核对。</small>}
      <CollapsibleContent contentClassName="gc-extra">
        <div className="gc-dates">
          {period}
          {spread}
        </div>
        <Quality summary={w} />
        <div className="gc-dates">
          {w.has_up && (
            <span>
              命中 UP {w.total_up_orange} 次 · 歪 {w.total_lost_orange} 次
            </span>
          )}
          {!suspect && pityValue(w, 5) !== null && (
            <span>最多再 {w.guarantee_orange_threshold - w.last_orange_pull} 抽出五星</span>
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

export function CompactOverview({ stats }: { stats: GachaStatisticsDto }) {
  const summary = useMemo(() => totals(stats), [stats]);
  const pools = useMemo(() => summaries(stats).filter((p) => stats[p.key].total_count > 0), [stats]);
  return (
    <div className="gc-overview">
      <Panel className="gc-comparison">
        <div className="gc-sums">
          {["总抽数", ...rankNames].map((label, i) => (
            <div key={label}>
              <small>{label}</small>
              <b>
                <DigitSwap value={(i ? summary[i - 1] : stats.total_count).toLocaleString()} />
              </b>
            </div>
          ))}
        </div>
        {summary[3] > 0 && <small className="gc-warning">另有 {summary[3]} 条记录星级未识别</small>}
        {pools.length > 0 && (
          <div className="gc-line gc-labels">
            <span>卡池 / 抽数</span>
            <span>五星已垫</span>
            <span>四星已垫</span>
            <span>五星均抽</span>
          </div>
        )}
        {pools.map((p) => (
          <PoolLine key={p.key} pool={p} summary={stats[p.key]} />
        ))}
        {pools.length === 0 && <p className="fd-caption">当前没有可计算保底的卡池记录。</p>}
      </Panel>
      {pools
        .filter((p) => stats[p.key].orange_list.length > 0)
        .map((p) => (
          <PoolRecords key={p.key} pool={p} summary={stats[p.key]} />
        ))}
      {!pools.some((p) => stats[p.key].orange_list.length > 0) && (
        <Panel>
          <p className="fd-caption">暂无五星记录</p>
        </Panel>
      )}
    </div>
  );
}

function PoolRecords({ pool, summary: w }: { pool: Pool; summary: WishSummary }) {
  const [merge, setMerge] = useState(false);
  const canMerge = pool.type === 301 && !incomplete(w) && w.orange_list.some((o) => !o.is_up);
  const combined = canMerge && merge;
  const records = useMemo(
    () => (combined ? combineLimitedOrange(w.orange_list) : w.orange_list).slice().reverse(),
    [w.orange_list, combined],
  );
  return (
    <Panel className="gc-recent">
      <div className="gc-heading">
        <h2>
          {pool.name} · {combined ? "限定五星" : "五星记录"} <small>{records.length}</small>
        </h2>
        {canMerge && (
          <Switch
            label="合并抽数"
            checked={combined}
            onCheckedChange={(v) => {
              setMerge(v);
              console.info("[gacha] 合并角色限定抽数", v);
            }}
          />
        )}
      </div>
      {combined && <small className="fd-caption">限定五星包含此前歪出的抽数</small>}
      <FiveStarGrid compact records={records} name={w.name} hasUp={w.has_up} combined={combined} />
    </Panel>
  );
}
