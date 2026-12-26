import { type ReactNode } from "react";
import { DonutChart, DonutChartCenter, DonutChartPlot } from "@/components/charts/donut-chart";
import { PullToRefresh } from "@/components/motion/pull-to-refresh";
import { type DailyNoteData } from "./api";
import { dailyProgress } from "./home-model";
import { DigitSwap, Meter, useNow } from "./components";
import { isMobile } from "./platform";
import "./dailynote.css";

export function Refreshable({
  children,
  refresh,
  disabled,
}: {
  children: ReactNode;
  refresh: () => Promise<unknown>;
  disabled: boolean;
}) {
  if (!isMobile()) return children;
  return (
    <PullToRefresh
      className="fd-pull"
      contentClassName="fd-stack"
      disabled={disabled}
      onRefresh={async () => {
        await refresh();
      }}
    >
      {children}
    </PullToRefresh>
  );
}

export function clock(ms: number) {
  const date = new Date(ms);
  const prefix =
    new Date().toDateString() === date.toDateString() ? "" : `${date.getMonth() + 1}月${date.getDate()}日 `;
  return prefix + date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
}

export function duration(seconds: number) {
  const minutes = Math.ceil(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} 小时 ${minutes % 60} 分钟` : `${Math.max(0, minutes)} 分钟`;
}

export function transformerText(note: DailyNoteData, now: number) {
  const tr = note.transformer;
  if (!tr?.obtained) return "未获得";
  const t = tr.recovery_time;
  if (!t) return "状态未知";
  const left = t.second + 60 * t.minute + 3600 * t.hour + 86400 * t.day - (now - note.fetched_at_ms) / 1000;
  if (t.reached || left <= 0) return "已就绪";
  const days = Math.floor(left / 86400);
  return `${days ? days + " 天 " : ""}${duration(left % 86400)}后可用`;
}

function Resource({
  name,
  icon,
  value,
  max,
  caption,
  color,
}: {
  name: string;
  icon: string;
  value: number;
  max: number;
  caption: string;
  color: string;
}) {
  return (
    <div className="dn-resource">
      <div className="fd-row">
        <span>
          <img src={icon} alt="" />
          {name}
        </span>
        <b>
          {max > 0 ? (
            <>
              <DigitSwap value={value.toLocaleString()} />
              <small> / {max.toLocaleString()}</small>
            </>
          ) : (
            "—"
          )}
        </b>
      </div>
      <Meter label={name} value={max ? value : null} max={max} color={color} />
      <small>{caption}</small>
    </div>
  );
}

export function DailyBoard({ note }: { note: DailyNoteData }) {
  const now = useNow(30_000);
  const data = dailyProgress(note, now);
  const full = (seconds: number) => {
    const target = note.fetched_at_ms + seconds * 1000;
    if (target <= now) return "已达上限";
    return clock(target).replace("月", "/").replace("日", "") + " 回满";
  };
  return (
    <div className="dn-board">
      <div className="dn-resin">
        <DonutChart
          className="dn-gauge"
          label={`原粹树脂 ${note.current_resin} / ${note.max_resin}`}
          gap={2}
          thickness={15}
          segments={[
            { id: "resin", name: "已有树脂", value: note.current_resin, color: "var(--blue)" },
            { id: "rest", name: "待恢复", value: note.max_resin - note.current_resin, color: "var(--border)" },
          ]}
        >
          <DonutChartPlot>
            <DonutChartCenter>
              {(segment) => (
                <>
                  <img src="/icons/ui/UI_ItemIcon_106.png" alt="" />
                  <strong>
                    <DigitSwap value={segment?.value ?? note.current_resin} />
                  </strong>
                  <small>{segment?.name ?? `/ ${note.max_resin}`}</small>
                </>
              )}
            </DonutChartCenter>
          </DonutChartPlot>
        </DonutChart>
        <b>原粹树脂</b>
        <small>{full(note.resin_recovery_time)}</small>
      </div>
      <div className="dn-grid">
        <Resource
          name="洞天宝钱"
          icon="/icons/ui/UI_ItemIcon_204.png"
          color="var(--gold)"
          value={note.current_home_coin}
          max={note.max_home_coin}
          caption={note.max_home_coin ? full(note.home_coin_recovery_time) : "尘歌壶尚未解锁"}
        />
        <Resource
          name="每日委托"
          icon="/icons/ui/UI_MarkQuest_Events_Proce.png"
          color="var(--purple)"
          value={data.done}
          max={data.total}
          caption={data.taskCaption}
        />
        <Resource
          name="周本减免"
          icon="/icons/ui/UI_MarkTower.png"
          color="var(--blue)"
          value={note.remain_resin_discount_num}
          max={note.resin_discount_num_limit}
          caption={`本周已用 ${note.resin_discount_num_limit - note.remain_resin_discount_num} 次`}
        />
        <Resource
          name="探索派遣"
          icon="/icons/nav/DailyNote.png"
          color="var(--teal)"
          value={data.finished}
          max={note.current_expedition_num}
          caption={
            !note.current_expedition_num
              ? "尚未派遣"
              : data.finished === note.current_expedition_num
                ? "派遣已全部完成"
                : `已完成 ${data.finished} 人`
          }
        />
      </div>
    </div>
  );
}
