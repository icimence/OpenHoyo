import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { Table, type TableColumn } from "@/components/motion/table";
import { api, errText, type GachaCountdown } from "./api";
import { Button, Input, Notice, Panel, Portrait, SectionTitle, Segments } from "./components";

const columns: TableColumn<GachaCountdown>[] = [
  {
    key: "name",
    header: "名称",
    sortable: true,
    width: "175px",
    cell: (row) => (
      <span className="flex items-center gap-2">
        <Portrait item name={row.name} rank={row.rank_type} size={32} />
        {row.name}
      </span>
    ),
  },
  {
    key: "days",
    header: "距上次 UP",
    sortable: true,
    width: "124px",
    cell: (row) => <strong>{row.days} 天</strong>,
  },
  { key: "rank_type", header: "星级", sortable: true, width: "84px", cell: (row) => row.rank_type + " 星" },
  { key: "last_up", header: "上次 UP", sortable: true, width: "136px" },
  { key: "version", header: "版本", width: "95px" },
];
export default function Countdown() {
  const [data, setData] = useState<GachaCountdown[]>();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("角色");
  const [rank, setRank] = useState("0");
  const [error, setError] = useState("");
  const [version, retry] = useState(0);
  useEffect(() => {
    let active = true;
    setError("");
    void api
      .gachaCountdown()
      .then((rows) => {
        if (active) setData(rows);
      })
      .catch((e) => {
        console.warn("[gacha] 加载 UP 计时失败", errText(e));
        if (active) setError(errText(e));
      });
    return () => {
      active = false;
    };
  }, [version]);
  const rows = (data ?? []).filter(
    (r) => r.item_type === kind && (rank === "0" || String(r.rank_type) === rank) && r.name.includes(query.trim()),
  );
  return (
    <Panel>
      <SectionTitle title="距离上次 UP">
        <small className="fd-caption">{rows.length} 条</small>
      </SectionTitle>
      <div className="fd-actions">
        <Segments
          label="物品类型"
          value={kind}
          onChange={setKind}
          items={["角色", "武器"].map((label) => ({ label, value: label }))}
        />
        <Segments
          label="星级"
          value={rank}
          onChange={setRank}
          items={[
            { value: "0", label: "全部" },
            { value: "5", label: "五星" },
            { value: "4", label: "四星" },
          ]}
        />
        <Input
          leftIcon={<Search />}
          aria-label="搜索名称"
          placeholder="搜索名称"
          value={query}
          onChange={setQuery}
        />
      </div>
      {error ? (
        <Notice error>
          {error}{" "}
          <Button size="sm" onClick={() => retry((v) => v + 1)}>
            重试
          </Button>
        </Notice>
      ) : (
        <Table
          key={kind + rank + query}
          columns={columns}
          data={rows}
          rowHeight={52}
          getRowId={(r) => r.name}
          height={470}
          loading={!data}
          defaultSort={{ key: "days", direction: "desc" }}
          resizable
          emptyState="暂无匹配记录"
        />
      )}
    </Panel>
  );
}
