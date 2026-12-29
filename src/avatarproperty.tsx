import { GameIcon } from "./game-icon";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BarChart3, ChevronDown, Clipboard, LayoutGrid, List } from "lucide-react";
import { motion } from "motion/react";
import {
  MultiSelect,
  MultiSelectTrigger,
  MultiSelectValue,
  MultiSelectInput,
  MultiSelectContent,
  MultiSelectList,
  MultiSelectGroup,
  MultiSelectLabel,
  MultiSelectItem,
  MultiSelectEmpty,
} from "@/components/motion/multi-select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/motion/dropdown-menu";
import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
  CollapsibleIndicator,
} from "@/components/motion/collapsible";
import { BarChart, BarChartPlot, BarChartTooltip } from "@/components/charts/bar-chart";
import {
  buildAvatarViews,
  visibleViews,
  templatedText,
  fmtScore,
  type AvatarView,
  type SortKind,
  type SearchToken,
  SORT_KEY,
  LAYOUT_KEY,
  SORT_OPTIONS,
  ELEMENTS,
  AVAILABLE_TOKENS,
} from "./avatar-model";
import { api, errText } from "./api";
import { img } from "./img";
import { fetchWithVerification } from "./verify";
import { openAccounts } from "./account";
import { navigate, useAccount } from "./session";
import { recordProgress } from "./cultivation-data";
import { copyText } from "./clipboard";
import { openDialog, toast } from "./ui";
import {
  Busy,
  Button,
  Empty,
  Heading,
  LoginRequired,
  Notice,
  Panel,
  Picker,
  Portrait,
  Refresh,
  SectionTitle,
  Segments,
  useAlive,
} from "./components";
import { useReducedMotion } from "./theme";
import "./avatarproperty.css";

export default function Characters() {
  const { user, role } = useAccount();
  if (!user || !role)
    return (
      <>
        <Heading title="我的角色" />
        <LoginRequired icon="avatarproperty" login={openAccounts} missingRole={!!user} feature="角色练度" />
      </>
    );
  return <Roster id={user.id} uid={role.game_uid} />;
}

function Roster({ id, uid }: { id: number; uid: string }) {
  const [views, setViews] = useState<AvatarView[]>([]);
  const [updated, setUpdated] = useState(0);
  const [selected, setSelected] = useState<number>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [layout, setLayout] = useState(localStorage.getItem(LAYOUT_KEY) === "Grid" ? "Grid" : "List");
  const [sort, setSort] = useState<SortKind>(
    () => SORT_OPTIONS.find((o) => o.value === localStorage.getItem(SORT_KEY))?.value ?? "Default",
  );
  const [filters, setFilters] = useState<string[]>([]);
  const refreshed = useRef(false);
  const alive = useAlive();
  const options = useMemo<SearchToken[]>(
    () => [...AVAILABLE_TOKENS, ...views.map((v) => ({ kind: "none" as const, value: v.name }))],
    [views],
  );
  const list = useMemo(
    () =>
      visibleViews(
        views,
        options.filter((t) => filters.includes(t.value)),
        sort,
      ),
    [views, options, filters, sort],
  );
  const current = list.find((v) => v.id === selected) ?? list[0];

  useEffect(() => {
    let active = true;
    refreshed.current = false;
    void api
      .avatarPropertyCache(id, uid)
      .then((cached) => {
        if (!active || refreshed.current || !cached) return;
        const data = buildAvatarViews(cached.data);
        setViews(data);
        setUpdated(cached.updated_at);
        console.info("[avatar_property] 已读本地缓存，角色数", data.length);
      })
      .catch((e) => {
        if (active && !refreshed.current) {
          console.warn("[avatar_property] 缓存读取失败", errText(e));
          setError("本地缓存读取失败，请重新同步。");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id, uid]);

  async function sync() {
    if (busy) return;
    setBusy(true);
    setError("");
    console.info("[avatar_property] 同步角色信息");
    try {
      const dto = await fetchWithVerification(
        id,
        (ch) => api.avatarPropertyRefresh(id, uid, ch, true),
        () => alive.current,
      );
      if (!alive.current) return;
      const data = buildAvatarViews(dto);
      void recordProgress(id, uid, dto).catch(e => console.warn("[cultivation] 更新计划进度失败", errText(e)));
      refreshed.current = true;
      setLoading(false);
      setViews(data);
      setUpdated(Date.now());
      console.info("[avatar_property] 同步完成，角色数", data.length);
      toast(`已同步 ${data.length} 个角色`, "success");
    } catch (e) {
      if (alive.current) {
        console.warn("[avatar_property] 同步失败", errText(e));
        setError(errText(e));
      }
      throw e;
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  async function copy(all: boolean) {
    const target = all ? list : [current];
    try {
      await copyText(target.map(templatedText).join("\n"));
      console.info("[avatar_property] 已复制角色详情，角色数", target.length);
      toast("已复制角色详情", "success");
    } catch {
      console.warn("[avatar_property] 复制失败");
      toast("无法写入剪贴板", "error");
    }
  }
  function choose(avatar: AvatarView, fromGrid = false) {
    setSelected(avatar.id);
    if (fromGrid) {
      setLayout("List");
      localStorage.setItem(LAYOUT_KEY, "List");
    }
    console.info("[avatar_property] 查看角色", avatar.id);
  }
  return (
    <>
      <Heading
        title="我的角色"
        subtitle={`UID ${uid}${updated ? " · 同步于 " + new Date(updated).toLocaleString("zh-CN", { hour12: false }) : ""}`}
      >
        {current && (
          <DropdownMenu>
            <DropdownMenuTrigger>
              <Button variant="secondary">
                <Clipboard size={16} />
                导出文本
                <ChevronDown size={14} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => void copy(false)}>复制当前角色</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void copy(true)}>
                复制{filters.length ? "筛选结果" : "全部角色"}（{list.length}）
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <Refresh label="同步角色" disabled={busy} onRefresh={sync} />
      </Heading>
      {error && <Notice error>{error}</Notice>}
      {loading || (busy && !views.length) ? (
        <Busy label="正在读取角色信息" />
      ) : !views.length ? (
        <Panel className="fd-login-required">
          <Empty
            icon="avatarproperty"
            title="还没有角色信息"
            hint="点击同步角色，从米游社获取等级、天赋、装备和角色属性。"
          >
            <Button onClick={() => void sync().catch(() => {})}>同步角色信息</Button>
          </Empty>
        </Panel>
      ) : (
        <>
          <div className="ap-tools">
            <Segments
              label="角色布局"
              value={layout}
              items={[
                { value: "List", label: "列表", icon: List },
                { value: "Grid", label: "网格", icon: LayoutGrid },
              ]}
              onChange={(v) => {
                setLayout(v);
                localStorage.setItem(LAYOUT_KEY, v);
                console.info("[avatar_property] 角色布局", v);
              }}
            />
            <Picker
              label="排序方式"
              value={sort}
              items={SORT_OPTIONS}
              onChange={(v) => {
                setSort(v);
                setSelected(undefined);
                localStorage.setItem(SORT_KEY, v);
                console.info("[avatar_property] 角色排序", v);
              }}
            />
            <MultiSelect
              className="ap-filter"
              value={filters}
              onValueChange={(v) => {
                if (v.length <= 5) setFilters(v);
                else toast("最多可同时选择 5 个条件");
              }}
            >
              <MultiSelectTrigger>
                <MultiSelectValue placeholder="" />
                <MultiSelectInput placeholder="按名称、元素、星级或武器筛选" aria-label="筛选角色" />
              </MultiSelectTrigger>
              <MultiSelectContent>
                <MultiSelectList ariaLabel="筛选条件">
                  {(
                    [
                      ["element", "元素"],
                      ["quality", "星级"],
                      ["weapon", "武器"],
                      ["none", "角色"],
                    ] as const
                  ).map(([kind, label]) => (
                    <MultiSelectGroup key={kind}>
                      <MultiSelectLabel>{label}</MultiSelectLabel>
                      {options
                        .filter((o) => o.kind === kind)
                        .map((o) => (
                          <MultiSelectItem key={o.value} value={o.value} textValue={o.value}>
                            {o.color && (
                              <span
                                className="inline-block rounded-full size-2 mr-2"
                                style={{ background: o.color }}
                              />
                            )}
                            {o.value}
                          </MultiSelectItem>
                        ))}
                    </MultiSelectGroup>
                  ))}
                  <MultiSelectEmpty>未找到匹配的条件</MultiSelectEmpty>
                </MultiSelectList>
              </MultiSelectContent>
            </MultiSelect>
            {filters.length > 0 && (
              <Button size="sm" variant="ghost" onClick={() => setFilters([])}>
                清除筛选
              </Button>
            )}
          </div>
          {!current ? (
            <Panel>
              <Empty title="没有符合条件的角色">
                <Button onClick={() => setFilters([])}>清除筛选</Button>
              </Empty>
            </Panel>
          ) : layout === "Grid" ? (
            <div className="ap-grid">
              {list.map((v) => (
                <Button key={v.id} className="ap-unit" variant="secondary" onClick={() => choose(v, true)}>
                  <div className="fd-row">
                    <Portrait
                      name={v.name}
                      url={v.icon}
                      fallbackUrl={v.sideIcon}
                      item
                      rank={v.quality}
                      size={56}
                    />
                    <div className="flex-1">
                      <h2>{v.name}</h2>
                      <small>
                        Lv.{v.levelNumber} · {v.constellationCount} 命 · 好感 {v.fetter}
                      </small>
                    </div>
                    <Portrait name={v.weapon.name} url={v.weapon.icon} item size={35} rank={v.weapon.quality} />
                  </div>
                  <div className="fd-row">
                    <small>
                      {v.weapon.name} · Lv.{v.weapon.levelNumber} · 精{v.weapon.affix}
                    </small>
                    <b>{fmtScore(v.score)}</b>
                  </div>
                  <div className="fd-actions">
                    {v.skills.map((s) => (
                      <span className="flex items-center gap-1" key={s.name}>
                        <Portrait name={s.name} url={s.icon} size={24} className="ap-skill" />
                        {s.levelNumber}
                      </span>
                    ))}
                  </div>
                </Button>
              ))}
            </div>
          ) : (
            <div className="ap-split">
              <Panel className="ap-list">
                <SectionTitle title={`共 ${list.length} 位角色`} />
                <div className="ap-scroll">
                  {list.map((v) => (
                    <Button
                      key={v.id}
                      variant="ghost"
                      aria-pressed={v.id === current.id}
                      className="ap-option"
                      onClick={() => choose(v)}
                    >
                      <Portrait
                        name={v.name}
                        url={v.sideIcon}
                        fallbackUrl={v.icon}
                        item
                        rank={v.quality}
                        size={36}
                      />
                      <span className="truncate">{v.name}</span>
                      <small>Lv.{v.levelNumber}</small>
                    </Button>
                  ))}
                </div>
              </Panel>
              <div className="ap-mobile-select">
                <Picker
                  label={`选择角色，共 ${list.length} 位`}
                  value={String(current.id)}
                  items={list.map((v) => ({
                    value: String(v.id),
                    label: `${v.name} · Lv.${v.levelNumber}`,
                    leading: (
                      <Portrait
                        name={v.name}
                        url={v.sideIcon}
                        fallbackUrl={v.icon}
                        item
                        rank={v.quality}
                        size={28}
                      />
                    ),
                  }))}
                  onChange={(v) => choose(list.find((a) => String(a.id) === v)!)}
                />
                <small className="fd-caption">共 {list.length} 位</small>
              </div>
              <Details key={current.id} avatar={current} />
            </div>
          )}
        </>
      )}
    </>
  );
}

function RichText({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  const raw = text.replace(/\\n/g, "\n").replace(/\{LINK#[^}]*\}|\{\/LINK\}/g, "");
  let start = 0;
  for (const match of raw.matchAll(/<color=(#[0-9a-fA-F]{6,8})>([\s\S]*?)<\/color>/g)) {
    parts.push(
      raw.slice(start, match.index),
      <b key={match.index} style={{ color: match[1] }}>
        {match[2]}
      </b>,
    );
    start = match.index + match[0].length;
  }
  return (
    <div className="ap-description">
      {parts}
      {raw.slice(start)}
    </div>
  );
}

function info(title: string, text: string, rows: { name: string; value: string }[] = []) {
  openDialog(
    title,
    <div className="fd-stack">
      {text && <RichText text={text} />}
      {rows.map((p, i) => (
        <div key={i} className="fd-row">
          <span>{p.name}</span>
          <b>{p.value}</b>
        </div>
      ))}
    </div>,
  );
}
function Promotion({ levels }: { levels: boolean[] }) {
  return (
    <span className="ap-promote" role="img" aria-label={"突破 " + levels.filter(Boolean).length}>
      {levels.map((on, i) => (
        <svg key={i} className={on ? "on" : ""} viewBox="0 0 12 12" aria-hidden="true">
          <path d="M6 .5 7.2 4.8 11.5 6 7.2 7.2 6 11.5 4.8 7.2.5 6 4.8 4.8z" />
        </svg>
      ))}
    </span>
  );
}

const slots = ["", "生之花", "死之羽", "时之沙", "空之杯", "理之冠"];
function Details({ avatar: v }: { avatar: AvatarView }) {
  const w = v.weapon;
  const reduce = useReducedMotion();
  const element = ELEMENTS[v.element];
  const background = img(v.background);
  return (
    <motion.div
      className="fd-stack"
      initial={reduce ? false : { opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18 }}
    >
      <Panel className="ap-hero">
        {background && (
          <img
            className="ap-bg"
            alt=""
            src={background}
            onError={(e) => {
              e.currentTarget.hidden = true;
            }}
          />
        )}
        <div className="ap-info">
          <Portrait name={v.name} url={v.icon} fallbackUrl={v.sideIcon} item rank={v.quality} size={74} />
          <div>
            <h2>
              {v.name}{" "}
              <small>
                {element?.label} · {v.quality} 星
              </small>
            </h2>
            <p>
              Lv.{v.levelNumber} <Promotion levels={v.promote} /> {v.constellationCount} 命
            </p>
            <span className="flex gap-2 items-center">
              <svg className="ap-fetter" viewBox="0 0 16 16" role="img" aria-label="好感度">
                <path d="M8 14.2 2.6 8.8A3.3 3.3 0 0 1 8 4.4a3.3 3.3 0 0 1 5.4 4.4z" />
              </svg>
              {v.fetter} · 评分 {fmtScore(v.score)}
            </span>
          </div>
        </div>
        <Button
          className="ap-weapon"
          variant="secondary"
          onClick={() =>
            info(
              w.name,
              w.description,
              [w.main, w.sub].filter((p) => p !== null),
            )
          }
        >
          <Portrait name={w.name} rank={w.quality} url={w.icon} item size={44} />
          <span>
            <b>{w.name}</b>
            <small>
              Lv.{w.levelNumber} · 精炼 {w.affix} <Promotion levels={w.promote} />
            </small>
          </span>
        </Button>
        <div className="fd-actions">
          <Button variant="secondary" onClick={() => navigate("cultivation", { avatarId: v.id })}>
            <GameIcon name="cultivation" size={20} />
            制定养成目标
          </Button>
          {v.skills.map((s) => (
            <Button
              key={s.name}
              className="ap-talent"
              variant="secondary"
              title={s.name}
              onClick={() => info(s.name, s.description, s.parameters)}
            >
              <Portrait name={s.name} url={s.icon} size={28} className="ap-skill" />
              <span className="sr-only">{s.name}</span>
              {s.level}
            </Button>
          ))}
        </div>
        <div className="fd-actions">
          {v.constellations.map((c, i) => (
            <Button
              key={c.name}
              className="ap-con"
              variant="secondary"
              title={c.name}
              aria-label={`第 ${i + 1} 命 ${c.name} · ${c.activated ? "已解锁" : "未解锁"}`}
              onClick={() => info(c.name, c.description)}
            >
              <Portrait name={String(i + 1)} url={c.icon} size={34} className="ap-skill" />
              {!c.activated && (
                <svg className="ap-lock" viewBox="0 0 16 16" aria-hidden="true">
                  <rect x="3.5" y="7" width="9" height="7" rx="1.2" />
                  <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
                </svg>
              )}
            </Button>
          ))}
        </div>
      </Panel>
      <Panel className="ap-properties">
        <Collapsible defaultOpen>
          <CollapsibleTrigger>
            <GameIcon name="avatarproperty" size={20} />
            角色属性
            <CollapsibleIndicator className="ml-auto" />
          </CollapsibleTrigger>
          <CollapsibleContent contentClassName="ap-props">
            {v.properties.map((p) => (
              <div key={p.type} className="ap-prop">
                {img(p.icon) && (
                  <img
                    alt=""
                    src={img(p.icon)}
                    width={18}
                    height={18}
                    onError={(e) => {
                      e.currentTarget.hidden = true;
                    }}
                  />
                )}
                <span>{p.name}</span>
                <div>
                  <b>{p.final || p.value}</b>
                  {p.add && (
                    <small>
                      {p.value} <span className="text-success">+ {p.add}</span>
                    </small>
                  )}
                </div>
              </div>
            ))}
          </CollapsibleContent>
        </Collapsible>
      </Panel>
      <Panel>
        <SectionTitle title="圣遗物推荐属性" />
        <div className="ap-recs">
          {(
            [
              ["sand", 3],
              ["goblet", 4],
              ["circlet", 5],
              ["sub", 0],
            ] as const
          ).map(([key, pos]) => {
            const relic = v.reliquaries.find((r) => r.pos === pos);
            return (
              <div key={key}>
                <b>{slots[pos] || "追加属性"}</b>
                {relic && <Portrait name={relic.name} url={relic.icon} size={28} />}
                <p>{v.recommended[key].join("、") || "暂无推荐"}</p>
              </div>
            );
          })}
        </div>
      </Panel>
      {!!v.reliquaries.length && (
        <Panel>
          <SectionTitle title="圣遗物评分" icon={BarChart3}>
            <strong>{fmtScore(v.score)}</strong>
          </SectionTitle>
          <BarChart
            label="各部位圣遗物评分"
            orientation="horizontal"
            categories={v.reliquaries.map((r) => slots[r.pos] || r.name)}
            series={[
              { id: "score", name: "评分", values: v.reliquaries.map((r) => r.score), color: "var(--primary)" },
            ]}
            formatValue={fmtScore}
          >
            <BarChartPlot labelWidth={62} />
            <BarChartTooltip />
          </BarChart>
          <div className="ap-relics">
            {v.reliquaries.map((r) => (
              <div key={r.pos} className="ap-relic">
                <div className="fd-row">
                  <Portrait name={r.name} url={r.icon} rank={r.quality} />
                  <div className="flex-1">
                    <h3>
                      {r.name} {r.level}
                    </h3>
                    <small>{r.setName}</small>
                  </div>
                  <b className="text-warning">{fmtScore(r.score)}</b>
                </div>
                <div className="fd-row">
                  <b>{r.main.name}</b>
                  <b>{r.main.value}</b>
                </div>
                {r.subs.map((s) => (
                  <div className="fd-row" key={s.name}>
                    <span>{s.name}</span>
                    <span>
                      {s.value} <small title="强化命中次数（含初始）">× {s.enhanced}</small>
                    </span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </Panel>
      )}
    </motion.div>
  );
}
