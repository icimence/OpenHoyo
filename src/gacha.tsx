import { GameIcon } from "./game-icon";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useIsMobile } from "@/components/motion/animated-sidebar/use-is-mobile";
import { FiveStarGrid } from "./five-star-grid";
import { CompactOverview } from "./gacha-compact";
import { openAccounts } from "./account";
import { isTauri } from "@tauri-apps/api/core";
import {
  ChartNoAxesColumn,
  ChevronDown,
  Ellipsis,
  FileDown,
  FileUp,
  Globe,
  History,
  KeyRound,
  Link2,
  RefreshCw,
  Trash2,
  Settings,
  UserRound,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/motion/dropdown-menu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/motion/tabs";
import { DonutChart, DonutChartPlot, DonutChartCenter, DonutChartLegend } from "@/components/charts/donut-chart";
import { api, errText, isApiError, type GachaArchiveDto, type GachaStatisticsDto, type WishSummary } from "./api";
import {
  Busy,
  Button,
  DigitSwap,
  Empty,
  Heading,
  Meter,
  Notice,
  Panel,
  Picker,
  SectionTitle,
  Segments,
  Switch,
  useAlive,
} from "./components";
import { dialogOpen, confirmDialog, openDialog, toast } from "./ui";
import { navigate, route, useAccount, type Route } from "./session";
import { isMobile } from "./platform";
import { combineLimitedOrange } from "./gacha-combined";
import { pityValue } from "./home-model";
import { incomplete, summaries } from "./gacha-model";
import { importUigf, ManualRefresh, runRefresh } from "./gacha-actions";
import "./gacha.css";

const Analysis = lazy(() => import("./gacha-analysis"));
const HistoryTab = lazy(() => import("./gacha-history"));
const Collection = lazy(() => import("./gacha-collection"));
const Countdown = lazy(() => import("./gacha-countdown"));
const tabs = [
  { value: "overview", label: "总览" },
  { value: "analysis", label: "分析", icon: ChartNoAxesColumn },
  { value: "history", label: "历史", icon: History },
  { value: "avatar", label: "角色" },
  { value: "weapon", label: "武器" },
  { value: "countdown", label: "UP 计时" },
];

export default function Gacha({ intent }: { intent: Route }) {
  const { user, role } = useAccount();
  const [archives, setArchives] = useState<GachaArchiveDto[]>([]);
  const [archive, setArchive] = useState<GachaArchiveDto>();
  const selected = useRef<string>(undefined);
  const [stats, setStats] = useState<GachaStatisticsDto>();
  const [tab, setTab] = useState("overview");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [menu, setMenu] = useState(false);
  const version = useRef(0);
  const initialized = useRef(false);
  const alive = useAlive();
  const native = isTauri();
  const compact = useIsMobile();
  const [actionHost, setActionHost] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (compact) setActionHost(document.getElementById("mobile-wish-actions"));
  }, [compact]);

  async function load(uid?: string) {
    if (!native || !alive.current) return;
    const token = ++version.current;
    const active = () => alive.current && token === version.current;
    setLoading(true);
    setError("");
    console.info("[gacha] 读取存档");
    try {
      const list = await api.gachaArchives();
      if (!active()) return;
      const next = uid
        ? list.find((a) => a.uid === uid)
        : (list.find((a) => a.uid === selected.current) ?? list.find((a) => a.uid === role?.game_uid) ?? list[0]);
      selected.current = next?.uid;
      setArchives(list);
      setArchive(next);
      setStats((prev) => (prev?.uid === next?.uid ? prev : undefined));
      const result = next ? await api.gachaStatistics(next.id) : undefined;
      if (!active()) return;
      setStats(result);
      console.info("[gacha] 已载入存档，记录数", result?.total_count ?? 0);
    } catch (e) {
      if (active()) {
        console.warn("[gacha] 存档读取失败", errText(e));
        setError(errText(e));
      }
    } finally {
      if (active()) setLoading(false);
    }
  }
  useEffect(() => {
    const { action, archiveUid } = intent;
    // 从首页传入的导入、刷新是单次操作，之后切换账号不能再次执行。
    if (action || archiveUid) route.set({ page: "gachalog" });
    // Activity 恢复时保留筛选和表格位置，首页明确指定存档或操作时重新读取。
    if (initialized.current && !action && !archiveUid && stats) return;
    initialized.current = true;
    void load(archiveUid ?? selected.current ?? role?.game_uid).then(() => {
      if (!alive.current || dialogOpen() || !native) return;
      if (action === "import") void importUigf(load);
      if (action === "refresh") setMenu(true);
    });
  }, []);

  async function exportArchive(uid: string) {
    console.info("[gacha] 导出 UIGF");
    try {
      const path = await api.uigfExport(uid);
      toast("已导出到 " + path, "success");
      console.info("[gacha] 导出完成");
    } catch (e) {
      if (isApiError(e) && e.code === -100) console.info("[gacha] 取消导出");
      else {
        console.warn("[gacha] 导出失败", errText(e));
        toast(errText(e), "error");
      }
    }
  }
  async function remove(a: GachaArchiveDto) {
    if (!(await confirmDialog("删除存档", `确定删除 UID ${a.uid} 的全部祈愿记录吗？此操作无法恢复。`))) return;
    console.info("[gacha] 删除存档");
    try {
      await api.gachaRemoveArchive(a.id);
      console.info("[gacha] 已删除存档");
      toast("已删除存档", "success");
      selected.current = undefined;
      setArchive(undefined);
      setStats(undefined);
      await load();
    } catch (e) {
      console.warn("[gacha] 删除失败", errText(e));
      toast(errText(e), "error");
    }
  }
  function refreshByUser() {
    if (!user || !role || user.is_oversea) {
      toast(user?.is_oversea ? "国际服不支持此刷新方式" : "请先登录并选择国服角色", "error");
      return;
    }
    console.info("[gacha] 通过当前角色刷新");
    void runRefresh(() => api.gachaRefreshByStoken(user.id, role.game_uid), load);
  }

  const actions = (
    <>
      {compact && archive && archives.length === 1 ? (
        <span className="ga-uid">UID {archive.uid}</span>
      ) : (
        archives.length > 0 && (
          <Picker
            label={archive ? "祈愿存档" : "选择存档"}
            value={archive?.uid ?? ""}
            items={archives.map((a) => ({ value: a.uid, label: "UID " + a.uid }))}
            onChange={(uid) => {
              console.info("[gacha] 切换存档");
              void load(uid);
            }}
          />
        )
      )}
      <DropdownMenu open={menu} onOpenChange={setMenu}>
        <DropdownMenuTrigger disabled={!native || loading}>
          <Button
            aria-label="刷新"
            disabled={!native || loading}
            size={compact ? "icon" : "md"}
            variant={compact ? "ghost" : "primary"}
          >
            <RefreshCw size={compact ? 19 : 15} />
            {!compact && (
              <>
                刷新
                <ChevronDown size={14} />
              </>
            )}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48">
          <DropdownMenuItem onSelect={refreshByUser}>
            <KeyRound />
            SToken 刷新
          </DropdownMenuItem>
          {!isMobile() && (
            <DropdownMenuItem
              onSelect={() => {
                console.info("[gacha] 通过网页缓存刷新");
                void runRefresh(api.gachaRefreshByWebCache, load);
              }}
            >
              <Globe />
              网页缓存刷新
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => openDialog("手动输入 URL", <ManualRefresh reload={load} />)}>
            <Link2 />
            手动输入 URL
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger disabled={!native || loading}>
          <Button
            variant={compact ? "ghost" : "secondary"}
            size="icon"
            className="size-10"
            disabled={!native || loading}
            aria-label="更多存档操作"
          >
            <Ellipsis size={20} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48">
          <DropdownMenuItem onSelect={() => void importUigf(load)}>
            <FileUp />
            导入 UIGF 记录
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!archive}
            onSelect={() => {
              if (archive) void exportArchive(archive.uid);
            }}
          >
            <FileDown />
            导出 UIGF 记录
          </DropdownMenuItem>
          {compact && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={openAccounts}>
                <UserRound />
                {user ? "管理账号与角色" : "登录米游社"}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => navigate("setting")}>
                <Settings />
                设置
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            tone="destructive"
            disabled={!archive}
            onSelect={() => {
              if (archive) void remove(archive);
            }}
          >
            <Trash2 />
            删除存档
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
  return (
    <>
      {compact ? (
        actionHost && createPortal(actions, actionHost)
      ) : (
        <Heading
          title="祈愿记录"
          subtitle={
            stats ? (
              <>
                本地存档 · 共 <DigitSwap value={stats.total_count.toLocaleString()} /> 抽
              </>
            ) : (
              "查看本机存档，或导入 UIGF 记录"
            )
          }
        >
          {actions}
        </Heading>
      )}
      {error && (
        <Notice error>
          读取祈愿记录失败 · {error}{" "}
          <Button size="sm" onClick={() => void load(archive?.uid)}>
            重试
          </Button>
        </Notice>
      )}
      {loading && !stats ? (
        <Busy />
      ) : !stats ? (
        <Panel>
          <Empty
            icon="gachalog"
            title={role && !archive ? "当前角色还没有祈愿记录" : "尚无本地记录"}
            hint={
              native
                ? "可以刷新游戏内记录、导入 UIGF 文件，或选取其他本地存档。"
                : "请在应用内查看和导入本地记录。"
            }
          >
            <Button disabled={!native} onClick={() => void importUigf(load)}>
              <FileUp size={16} />
              导入 UIGF 记录
            </Button>
          </Empty>
        </Panel>
      ) : (
        <Tabs
          className="ga-sections"
          variant="underline"
          value={tab}
          onValueChange={(v) => {
            setTab(v);
            console.info("[gacha] 查看", v);
          }}
        >
          <TabsList aria-label="祈愿记录分类">
            {tabs.map((t) => (
              <TabsTrigger
                key={t.value}
                value={t.value}
                icon={
                  !compact &&
                  (t.value === "overview" ? (
                    <GameIcon name="gachalog" size={19} />
                  ) : (
                    t.icon && <t.icon size={16} />
                  ))
                }
              >
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent key={stats.uid + tab} value={tab}>
            <Suspense fallback={<Busy />}>
              {tab === "overview" && (compact ? <CompactOverview stats={stats} /> : <Overview stats={stats} />)}
              {tab === "analysis" && <Analysis stats={stats} />}
              {tab === "history" && <HistoryTab events={stats.event_history} />}
              {tab === "avatar" && <Collection entries={stats.avatars} kind="角色" />}
              {tab === "weapon" && <Collection entries={stats.weapons} kind="武器" />}
              {tab === "countdown" && <Countdown />}
            </Suspense>
          </TabsContent>
        </Tabs>
      )}
    </>
  );
}

function Overview({ stats }: { stats: GachaStatisticsDto }) {
  const cards = summaries(stats);
  return (
    <div className={"ga-overview count-" + cards.length}>
      {cards.map((p) => (
        <PoolSummary key={p.key} summary={stats[p.key]} avatar={p.type === 301} />
      ))}
    </div>
  );
}

function PoolSummary({ summary: w, avatar }: { summary: WishSummary; avatar: boolean }) {
  const uncertain = incomplete(w);
  const [combine, setCombine] = useState(false);
  const [view, setView] = useState("stats");
  const combined = avatar && combine && !uncertain;
  const records = (combined ? combineLimitedOrange(w.orange_list) : w.orange_list).slice().reverse();
  return (
    <Panel className="ga-summary">
      <SectionTitle title={w.name}>
        {w.has_up && w.total_count > 0 && (
          <small className="ga-tag">{uncertain ? "待核对" : w.guaranteed ? "大保底" : "小保底"}</small>
        )}
      </SectionTitle>
      {!w.total_count ? (
        <Empty title="暂无祈愿记录" hint="刷新或导入后更新该卡池" />
      ) : (
        <>
          {uncertain && (
            <Notice error>
              {w.total_unknown
                ? `${w.total_unknown} 条记录星级待核对，统计可能不完整。`
                : "记录缺失或顺序异常，暂时无法确认保底。"}
            </Notice>
          )}
          <div className="ga-total">
            <strong>
              <DigitSwap value={w.total_count.toLocaleString()} />
            </strong>{" "}
            抽
            <span>
              {uncertain ? "已识别" : ""}五星 <b>{w.total_orange}</b> 个
            </span>
          </div>
          {([5, 4] as const).map((rank) => {
            const value = pityValue(w, rank);
            const max = rank === 5 ? w.guarantee_orange_threshold : w.guarantee_purple_threshold;
            const label = rank === 5 ? "距上个五星" : "距上个四星";
            return (
              <div key={rank}>
                <div className="fd-row mb-2">
                  <span>{label}</span>
                  <b>{value === null ? "待核对" : `${value} / ${max}`}</b>
                </div>
                <Meter
                  label={label}
                  value={value}
                  max={max}
                  color={rank === 5 ? "var(--gold)" : "var(--purple)"}
                />
              </div>
            );
          })}
          <div className="fd-caption">
            {w.from_time.slice(0, 10)} 至 {w.to_time.slice(0, 10)}
          </div>
          <Segments
            label={w.name + "统计方式"}
            value={view}
            onChange={setView}
            items={[
              { value: "stats", label: "抽数统计" },
              { value: "ratio", label: "星级占比" },
            ]}
          />
          {view === "ratio" ? (
            <DonutChart
              label={w.name + "星级占比"}
              segments={[
                { id: "5", name: "五星", color: "var(--gold)", value: w.total_orange },
                { id: "4", name: "四星", color: "var(--purple)", value: w.total_purple },
                { id: "3", name: "三星", color: "var(--blue)", value: w.total_blue },
                { id: "0", name: "未识别", color: "var(--muted-foreground)", value: w.total_unknown },
              ]}
            >
              <DonutChartPlot className="max-w-44">
                <DonutChartCenter totalLabel="总抽数" />
              </DonutChartPlot>
              <DonutChartLegend />
            </DonutChart>
          ) : (
            <div className="ga-means">
              <div>
                五星均抽<b>{w.total_orange ? w.average_orange_pull.toFixed(2) : "—"}</b>
              </div>
              {w.has_up ? (
                <div>
                  UP 均抽<b>{w.total_up_orange ? w.average_up_orange_pull.toFixed(2) : "—"}</b>
                </div>
              ) : (
                <div>
                  五星占比<b>{(w.orange_percent * 100).toFixed(2)}%</b>
                </div>
              )}
              <div>
                最多抽数<b>{w.total_orange ? w.max_orange_pull : "—"}</b>
              </div>
              <div>
                最少抽数<b>{w.total_orange ? w.min_orange_pull : "—"}</b>
              </div>
            </div>
          )}
          {w.has_up ? (
            <div className="fd-row fd-caption">
              命中 UP / 歪
              <b>
                {w.total_up_orange} / {w.total_lost_orange}
              </b>
            </div>
          ) : (
            <div className="fd-row fd-caption">
              五星角色 / 武器
              <b>
                {w.orange_list.filter((o) => o.item_type === "角色").length} /{" "}
                {w.orange_list.filter((o) => o.item_type === "武器").length}
              </b>
            </div>
          )}
          <div className="ga-five-head fd-row">
            <h3>
              {combined ? "限定五星" : "五星记录"} · {records.length}
            </h3>
            {avatar && (
              <Switch
                label="合并抽数"
                checked={combined}
                disabled={uncertain}
                onCheckedChange={(v) => {
                  setCombine(v);
                  console.info("[gacha] 合并限定抽数", v);
                }}
              />
            )}
          </div>
          {combined && <small>限定五星包含此前歪出的抽数，尚未命中的最后一段单独保留。</small>}
          {records.length ? (
            <FiveStarGrid records={records} name={w.name} hasUp={w.has_up} combined={combined} />
          ) : (
            <p className="fd-caption">暂无五星记录</p>
          )}
        </>
      )}
    </Panel>
  );
}
