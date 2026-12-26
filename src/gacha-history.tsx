import { useState } from "react";
import { Timeline } from "@/components/motion/timeline";
import { type EventHistory } from "./api";
import { Empty, Panel, Picker, Portrait, SectionTitle } from "./components";
import { poolName } from "./gacha-model";

export default function HistoryTab({ events }: { events: EventHistory[] }) {
  const [id, setId] = useState("0");
  const selected = events[Number(id)] ?? events[0];
  if (!selected)
    return (
      <Panel>
        <Empty title="暂无活动期记录" />
      </Panel>
    );
  const options = events.map((event, i) => {
    const label = `${event.version || poolName(event.query_type)} ${event.name}`;
    return { value: String(i), label: `${label} · ${event.total_count} 抽` };
  });
  const items = events.map((event, i) => {
    const featured = event.up_orange.length
      ? event.up_orange
      : event.items.filter((o) => o.rank_type === 5).slice(0, 2);
    const purple = event.up_purple.length
      ? event.up_purple
      : event.items.filter((o) => o.rank_type === 4).slice(0, 3);
    return {
      id: String(i),
      title: event.name,
      date: event.from.slice(0, 10),
      media: (
        <div className="ga-featured">
          <div>
            {featured.map((o) => (
              <span key={o.name} title={o.name}>
                <Portrait item rank={5} name={o.name} size={42} />
                <small>{o.count}</small>
              </span>
            ))}
          </div>
          <div>
            {purple.map((o) => (
              <span key={o.name} title={o.name}>
                <Portrait item rank={4} name={o.name} size={30} />
                <small>{o.count}</small>
              </span>
            ))}
          </div>
        </div>
      ),
      meta: `${event.version || poolName(event.query_type)} · ${event.total_count} 抽`,
    };
  });
  const dated = items.filter((v) => Number.isFinite(Date.parse(v.date)));
  return (
    <div className="fd-stack">
      <Panel>
        <div className="fd-row flex-wrap">
          <SectionTitle title="活动期历史" />
          <Picker className="ga-event-picker" label="选择活动期" items={options} value={id} onChange={setId} />
        </div>
        {dated.length > 1 && dated.some((e) => e.id === id) && (
          <Timeline
            aria-label="祈愿活动时间线"
            events={dated}
            value={id}
            onValueChange={setId}
            height={278}
            itemWidth={214}
            cables={false}
            years={false}
            labels={{ hint: "通过左右方向键切换活动" }}
            formatDate={(date) => date.toISOString().slice(0, 10)}
          />
        )}
        <div className="fd-row">
          <div>
            <h2>{selected.name}</h2>
            <span className="fd-caption">
              {poolName(selected.query_type)} · {selected.from.slice(0, 10)} 至 {selected.to.slice(0, 10)}
            </span>
          </div>
          <strong>{selected.total_count} 抽</strong>
        </div>
        {selected.up_orange.length + selected.up_purple.length > 0 && (
          <div className="fd-caption">
            当期 UP ·{" "}
            {[...selected.up_orange, ...selected.up_purple].map((o) => o.name + " × " + o.count).join("、")}
          </div>
        )}
      </Panel>
      {[5, 4, 3, 0].map((rank) => {
        const list = selected.items.filter((o) =>
          rank ? o.rank_type === rank : ![5, 4, 3].includes(o.rank_type),
        );
        return list.length ? (
          <Panel key={rank}>
            <SectionTitle title={rank ? rank + " 星" : "未识别"}>
              <small>{list.reduce((sum, o) => sum + o.count, 0)} 次</small>
            </SectionTitle>
            <div className="ga-items">
              {list.map((o) => (
                <div key={o.name}>
                  <Portrait name={o.name} item rank={o.rank_type} size={56} />
                  <b>{o.name || "未知物品"}</b>
                  <small>× {o.count}</small>
                </div>
              ))}
            </div>
          </Panel>
        ) : null;
      })}
    </div>
  );
}
