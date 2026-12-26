import { useState } from "react";
import type { OrangeEntry } from "./api";
import { Button, Portrait, Tooltip } from "./components";

interface Props {
  name: string;
  records: OrangeEntry[];
  hasUp: boolean;
  combined: boolean;
  compact?: boolean;
}

/** 与旧版 PC 祈愿记录一致。方形头像、右上角 UP 结果、下方抽数，其他信息按需查看。 */
export function FiveStarGrid({ name, records, hasUp, combined, compact }: Props) {
  const [limit, setLimit] = useState(compact ? 30 : 60);
  return (
    <div className="orange-scroll">
      <ol className="orange-flat" aria-label={name + "五星记录，最新在前"}>
        {records.slice(0, limit).map((entry, i) => {
          const result = hasUp ? (entry.is_up ? " · UP" : " · 歪") : "";
          const amount = entry.pull + " 抽" + (combined && entry.is_up ? "（含此前歪出的抽数）" : "");
          const description = `${entry.name} · ${amount}${result} · ${entry.time.slice(0, 10)}`;
          return (
            <li className="flat-tile" key={`${entry.name}-${entry.time}-${i}`}>
              <Tooltip content={description} side="top">
                <Button variant="ghost" className="ga-five-tile" pressScale={0.96}>
                  <span className="tile-face">
                    <Portrait name={entry.name} size="100%" item rank={5} />
                    {hasUp && (
                      <span className={entry.is_up ? "up-badge hit" : "up-badge lost"}>
                        {entry.is_up ? "UP" : "歪"}
                      </span>
                    )}
                  </span>
                  <span className="flat-count">{entry.pull}</span>
                  <span className="sr-only">
                    抽 · {entry.name} · {entry.time.slice(0, 10)}
                  </span>
                </Button>
              </Tooltip>
            </li>
          );
        })}
      </ol>
      {records.length > limit && (
        <Button variant="ghost" className="w-full mt-2" onClick={() => setLimit((n) => n + 60)}>
          显示更多（剩余 {records.length - limit}）
        </Button>
      )}
    </div>
  );
}
