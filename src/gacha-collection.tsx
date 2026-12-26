import { useState } from "react";
import { Search } from "lucide-react";
import { Treemap, TreemapPlot, TreemapTooltip } from "@/components/charts/treemap";
import type { NameCountEntry } from "./api";
import { Empty, Input, Panel, Portrait, SectionTitle, Segments } from "./components";

export default function Collection({ entries, kind }: { entries: NameCountEntry[]; kind: string }) {
  const [query, setQuery] = useState("");
  const [view, setView] = useState("items");
  const filtered = entries.filter((e) => e.name.includes(query.trim()));
  return (
    <div className="fd-stack">
      <div className="fd-row flex-wrap">
        <Segments
          label="统计展示"
          value={view}
          items={[
            { value: "items", label: "图鉴" },
            { value: "shares", label: "数量占比" },
          ]}
          onChange={setView}
        />
        <Input
          aria-label={"搜索" + kind}
          leftIcon={<Search />}
          placeholder={"搜索" + kind}
          value={query}
          onChange={setQuery}
        />
      </div>
      {!filtered.length && (
        <Panel>
          <Empty title={query ? "没有匹配的记录" : "暂无" + kind + "记录"} />
        </Panel>
      )}
      {[5, 4, 3, 0].map((rank) => {
        const list = filtered.filter((e) => (rank ? e.rank_type === rank : ![3, 4, 5].includes(e.rank_type)));
        if (!list.length) return null;
        const title = (rank ? rank + " 星" : "待核对") + kind;
        return (
          <Panel key={rank}>
            <SectionTitle title={title}>
              <small className="fd-caption">
                {list.length} 种 · 共 {list.reduce((n, item) => n + item.count, 0)} 次
              </small>
            </SectionTitle>
            {view === "items" ? (
              <div className="ga-items">
                {list.map((e, i) => (
                  <div key={i} title={e.name + " × " + e.count}>
                    <Portrait name={e.name} rank={rank} item size={58} />
                    <b>{e.name}</b>
                    <small>× {e.count}</small>
                  </div>
                ))}
              </div>
            ) : (
              <Treemap
                label={title + "获取数量占比"}
                data={list.map((e, i) => ({ id: String(i), label: e.name, value: e.count }))}
                colors={["#4166be", "#5669c8", "#705fba", "#257e96", "#267969", "#976033"]}
                formatValue={(v) => v + " 次"}
              >
                <TreemapPlot className="h-72" />
                <TreemapTooltip />
              </Treemap>
            )}
          </Panel>
        );
      })}
    </div>
  );
}
