import { GameIcon } from "./game-icon";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { History } from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleIndicator,
  CollapsibleTrigger,
} from "@/components/motion/collapsible";
import { LineChart, LineChartPlot, LineChartTooltip } from "@/components/charts/line-chart";
import { Sparkline } from "@/components/charts/sparkline";
import {
  type HcScheduleData,
  type RankAvatar,
  type RoleCombatData,
  type SpiralAbyss,
  type StatAvatar,
  type TheaterAvatar,
  type UserDto,
} from "./api";
import {
  Busy,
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
} from "./components";
import { openAccounts } from "./account";
import { useAccount } from "./session";
import { currentHardChallenge, hardChallengeStatus } from "./home-model";
import { createHistory, type Kind, type Period, titles } from "./chronicle";
import {
  fmtDuration,
  fmtTime,
  fmtValue,
  hcTotalSeconds,
  HC_BEST_TYPE,
  HC_DIFFICULTY,
  THEATER_DIFFICULTY,
} from "./chronicle-format";
import "./chronicle.css";

const challengeIcons = { abyss: "spiralabyss", theater: "rolecombat", hard: "hardchallenge" } as const;

function schedule(d: Period) {
  return "schedule" in d ? d.schedule : d;
}
function periodId(d: Period) {
  return String(schedule(d).schedule_id);
}
function title(d: Period) {
  const name = "single" in d && d.schedule.name;
  return name || `第 ${periodId(d)} 期`;
}
function metric(d: Period, mode: "single" | "mp") {
  if (!("schedule" in d)) return d.is_unlock === false ? null : (d.total_star ?? null);
  if ("has_data" in d) return d.has_data ? (d.stat?.max_round_id ?? null) : null;
  const entry = d[mode];
  return entry?.has_data ? (entry.best?.difficulty ?? null) : null;
}
function caption(d: Period) {
  if (!("schedule" in d)) return d.max_floor || (d.total_star != null ? d.total_star + " 星" : "未挑战");
  if ("has_data" in d)
    return d.has_data ? (d.stat?.max_round_id != null ? d.stat.max_round_id + " 幕" : "有记录") : "未挑战";
  return hardChallengeStatus(d.schedule, d.single?.has_data || d.mp?.has_data);
}
function defaultPeriod(records: Period[], kind: Kind) {
  if (kind === "hard") {
    const data = records as HcScheduleData[];
    return currentHardChallenge(data) ?? data.find((d) => d.single?.has_data || d.mp?.has_data) ?? data[0];
  }
  if (kind === "theater") return (records as RoleCombatData[]).find((d) => d.has_data) ?? records[0];
  return records[0];
}

export default function Chronicle({ kind }: { kind: Kind }) {
  const { user, role } = useAccount();
  if (!user || !role)
    return (
      <>
        <Heading title={titles[kind]} />
        <LoginRequired
          icon={challengeIcons[kind]}
          missingRole={!!user}
          feature={titles[kind]}
          login={openAccounts}
        />
      </>
    );
  return <HistoryPage user={user} kind={kind} nickname={role.nickname} />;
}

function HistoryPage({ user, kind, nickname }: { user: UserDto; kind: Kind; nickname: string }) {
  const [records, setRecords] = useState<Period[]>([]);
  const [selected, setSelected] = useState("");
  const [mode, setMode] = useState<"single" | "mp">("single");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const loader = useRef<ReturnType<typeof createHistory>>(undefined);
  useEffect(() => {
    let active = true;
    loader.current = createHistory(user, kind, {
      active: () => active,
      publish: (data) =>
        setRecords(data.filter((d) => d && typeof d === "object" && schedule(d)?.schedule_id != null)),
      busy: setBusy,
      error: setError,
    });
    void loader.current?.start();
    return () => {
      active = false;
    };
  }, [kind, user.id]);
  const period = records.find((d) => periodId(d) === selected) ?? defaultPeriod(records, kind);
  return (
    <>
      <Heading title={titles[kind]} subtitle={`${nickname} · 已保存 ${records.length} 期挑战记录`}>
        <Refresh
          disabled={busy}
          onRefresh={async () => {
            if (!(await loader.current?.refresh())) throw new Error("刷新失败");
          }}
        />
      </Heading>
      {error && <Notice error>{error}</Notice>}
      {period ? (
        <>
          <Panel className="ch-period">
            <div className="fd-row flex-wrap">
              <div className="fd-actions">
                <GameIcon name={challengeIcons[kind]} size={22} />
                <Picker
                  label="挑战期数"
                  className="ch-picker"
                  value={periodId(period)}
                  items={records.map((d, i) => ({
                    value: periodId(d),
                    label: `${title(d)} · ${caption(d)}${i === 0 ? "（最新）" : ""}`,
                  }))}
                  onChange={(id) => {
                    setSelected(id);
                    console.info("[chronicle] 切换挑战期数", kind, id);
                  }}
                />
              </div>
              {schedule(period).start_time > 0 && (
                <span className="fd-caption">
                  {fmtTime(schedule(period).start_time)} 至 {fmtTime(schedule(period).end_time)}
                </span>
              )}
              {kind === "hard" && (
                <Segments
                  label="挑战模式"
                  value={mode}
                  items={[
                    { value: "single", label: "单人" },
                    { value: "mp", label: "多人" },
                  ]}
                  onChange={(next) => {
                    setMode(next);
                    console.info("[chronicle] 切换挑战模式", next);
                  }}
                />
              )}
            </div>
            <Trend records={records} kind={kind} mode={mode} />
          </Panel>
          {kind === "abyss" ? (
            <Abyss key={periodId(period)} data={period as SpiralAbyss} />
          ) : kind === "theater" ? (
            <Theater key={periodId(period)} data={period as RoleCombatData} />
          ) : (
            <Hard data={period as HcScheduleData} mode={mode} />
          )}
        </>
      ) : busy ? (
        <Busy label="正在读取挑战记录" />
      ) : (
        <Panel>
          <Empty icon={challengeIcons[kind]} title="暂无挑战记录" hint="完成挑战后可在这里刷新，查看往期战绩。" />
        </Panel>
      )}
    </>
  );
}

function Trend({ records, kind, mode }: { records: Period[]; kind: Kind; mode: "single" | "mp" }) {
  const history = records.slice(0, 12).reverse();
  const values = history.map((d) => metric(d, mode));
  if (values.filter((v) => v !== null).length < 2) return null;
  const name = kind === "abyss" ? "总星数" : kind === "theater" ? "通关幕数" : "最高难度";
  const categories = history.map((d) => "第" + periodId(d) + "期");
  return (
    <Collapsible>
      <CollapsibleTrigger className="ch-trend">
        <History size={16} />近 {values.length} 期{name}
        <Sparkline
          data={values}
          labels={categories}
          label={name + "趋势"}
          color="var(--primary)"
          variant="area"
          height={26}
          className="ml-auto w-28"
        />
        <CollapsibleIndicator />
      </CollapsibleTrigger>
      <CollapsibleContent contentClassName="pt-3">
        <LineChart
          label={name + "趋势"}
          series={[{ id: kind, name, color: "var(--primary)", values }]}
          categories={categories}
          variant="area"
          curve="linear"
          formatValue={(v) =>
            kind === "hard" ? (HC_DIFFICULTY[v] ?? String(v)) : v + (kind === "abyss" ? " 星" : " 幕")
          }
        >
          <LineChartPlot height={180} />
          <LineChartTooltip />
        </LineChart>
      </CollapsibleContent>
    </Collapsible>
  );
}

function Stat({
  label,
  value,
  top,
}: {
  label: string;
  value?: string | number;
  top?: RankAvatar | StatAvatar | null;
}) {
  return (
    <div className="ch-stat">
      <div>
        <small>{label}</small>
        <strong>{top ? fmtValue(top.value) : (value ?? "—")}</strong>
      </div>
      {top && <Portrait name="角色" rank={top.rarity} url={top.avatar_icon} size={36} />}
    </div>
  );
}
function Tile({
  url,
  rank,
  name = "",
  badge,
  dim,
}: {
  url?: string;
  rank: number;
  name?: string;
  badge?: string;
  dim?: boolean;
}) {
  return (
    <div title={name} className={dim ? "ch-tile opacity-55" : "ch-tile"}>
      <Portrait name={name} url={url} rank={rank} size={45} />
      {badge && <small>{badge}</small>}
    </div>
  );
}
function Group({ title: heading, children }: { title: string; children: ReactNode }) {
  return (
    <div className="ch-group">
      <h3>{heading}</h3>
      <div className="fd-actions">{children}</div>
    </div>
  );
}
function Stars({ value, max }: { value: number; max: number }) {
  return (
    <span className="ch-stars" role="img" aria-label={`${value} / ${max} 星`}>
      {Array.from({ length: max }, (_, i) => (
        <GameIcon key={i} name="towerStar" size={max > 3 ? 17 : 13} className={i < value ? "on" : ""} />
      ))}
    </span>
  );
}
function Abyss({ data: d }: { data: SpiralAbyss }) {
  const floors = (d.floors ?? []).filter((f) => f.index >= 9).sort((a, b) => b.index - a.index);
  const [selected, setSelected] = useState("12");
  const floor = floors.find((f) => String(f.index) === selected) ?? floors[0];
  if (!d.floors?.length && d.total_star != null && d.is_unlock !== false) {
    return (
      <Panel>
        <Stat label="总星数" value={d.total_star + " / 36"} />
        <p className="fd-caption">本期仅有成绩摘要，未保存楼层明细。</p>
      </Panel>
    );
  }
  if (d.is_unlock === false || !d.floors?.length)
    return (
      <Panel>
        <Empty icon="spiralabyss" title="本期尚未挑战深境螺旋" />
      </Panel>
    );
  return (
    <>
      <Panel>
        <div className="ch-stats">
          <Stat label="最多到达" value={d.max_floor} />
          <Stat label="战斗次数" value={d.total_battle_times} />
          <Stat label="总星数" value={d.total_star + " / 36"} />
          <Stat label="最多击破" top={d.defeat_rank?.[0]} />
          <Stat label="最高伤害" top={d.damage_rank?.[0]} />
          <Stat label="最高承伤" top={d.take_damage_rank?.[0]} />
          <Stat label="元素战技" top={d.energy_skill_rank?.[0]} />
          <Stat label="普通攻击" top={d.normal_skill_rank?.[0]} />
        </div>
        {!!d.reveal_rank?.length && (
          <Group title="出场角色">
            {d.reveal_rank.map((r, i) => (
              <Tile key={i} url={r.avatar_icon} rank={r.rarity} badge={fmtValue(r.value) + "次"} />
            ))}
          </Group>
        )}
      </Panel>
      {floor && (
        <Panel>
          <Segments
            label="深境螺旋楼层"
            value={String(floor.index)}
            onChange={setSelected}
            items={floors.map((f) => ({ value: String(f.index), label: `第 ${f.index} 层` }))}
          />
          <div className="fd-row flex-wrap">
            <Stars value={floor.star} max={floor.max_star} />
            <small>{floor.settle_time ? "通关于 " + fmtTime(floor.settle_time) : "未挑战"}</small>
          </div>
          {floor.ley_line_disorder?.map((text, i) => (
            <p className="fd-caption" key={i}>
              {text}
            </p>
          ))}
          {floor.levels?.map((l) => (
            <div key={l.index} className="ch-level fd-stack">
              <SectionTitle title={`第 ${l.index} 间`}>
                <Stars value={l.star} max={l.max_star} />
              </SectionTitle>
              <div className="ch-columns">
                {l.battles?.map((b) => (
                  <Group key={b.index} title={`${b.index === 1 ? "上半" : "下半"} · ${fmtTime(b.timestamp)}`}>
                    {b.avatars?.map((a, i) => (
                      <Tile key={i} url={a.icon} rank={a.rarity} badge={"Lv." + a.level} />
                    ))}
                  </Group>
                ))}
              </div>
            </div>
          ))}
        </Panel>
      )}
    </>
  );
}

function Cast({ list }: { list: TheaterAvatar[] }) {
  return list.map((a) => (
    <Tile
      key={a.name}
      url={a.image}
      name={a.name}
      rank={a.rarity}
      badge={a.avatar_type === 2 ? "试用" : a.avatar_type === 3 ? "支援" : "Lv." + a.level}
    />
  ));
}
function Theater({ data: d }: { data: RoleCombatData }) {
  if (!d.has_data)
    return (
      <Panel>
        <Empty icon="rolecombat" title="本期尚未参加幻想真境剧诗" />
      </Panel>
    );
  const { stat, detail } = d;
  if (!stat)
    return (
      <Panel>
        <Empty icon="rolecombat" title="本期有挑战记录" hint="旧记录中未保存详细成绩。" />
      </Panel>
    );
  const fight = detail?.fight_statistics;
  return (
    <>
      <Panel>
        <div className="ch-stats">
          <Stat label="挑战难度" value={THEATER_DIFFICULTY[stat.difficulty_id] ?? "难度 " + stat.difficulty_id} />
          <Stat label="通关幕数" value={stat.max_round_id + " 幕"} />
          <Stat label="获得勋章" value={stat.medal_num} />
          <Stat label="幻剧币" value={stat.coin_num} />
          <Stat label="助演次数" value={stat.rent_cnt} />
          <Stat label="总用时" value={fmtDuration(fight?.total_use_time ?? 0)} />
          <Stat label="最多击破" top={fight?.max_defeat_avatar} />
          <Stat label="最高伤害" top={fight?.max_damage_avatar} />
          <Stat label="最高承伤" top={fight?.max_take_damage_avatar} />
        </div>
        {!!detail?.backup_avatars?.length && (
          <Group title="候补角色">
            <Cast list={detail.backup_avatars} />
          </Group>
        )}
      </Panel>
      {[...(detail?.rounds_data ?? [])]
        .sort((a, b) => a.round_id - b.round_id)
        .map((r) => (
          <Panel key={r.round_id}>
            <SectionTitle
              title={
                <>
                  <span
                    className={r.is_get_medal ? "ch-medal on" : "ch-medal"}
                    role="img"
                    aria-label={r.is_get_medal ? "已获星章" : "未获星章"}
                  >
                    ★
                  </span>
                  第 {r.round_id} 幕
                </>
              }
            >
              <small>{fmtTime(r.finish_time)}</small>
            </SectionTitle>
            <div className="ch-columns">
              <Group title="敌人">
                {r.enemies.map((e, i) => (
                  <Tile key={i} name={e.name} rank={3} url={e.icon} badge={"Lv." + e.level} />
                ))}
              </Group>
              <Group title="出战角色">
                <Cast list={r.avatars} />
              </Group>
              {r.splendour_buff && (
                <Group title={"辉彩祝福 " + (r.splendour_buff.summary?.name ?? "")}>
                  {r.splendour_buff.buffs.map((b, i) => (
                    <Tile key={i} name={b.name} rank={4} url={b.icon} badge={"Lv." + b.level} />
                  ))}
                </Group>
              )}
              {!!r.choice_cards.length && (
                <Group title="神秘收获">
                  {r.choice_cards.map((b, i) => (
                    <Tile key={i} name={b.name} rank={4} url={b.icon} />
                  ))}
                </Group>
              )}
            </div>
          </Panel>
        ))}
    </>
  );
}

function Hard({ data, mode }: { data: HcScheduleData; mode: "single" | "mp" }) {
  const { best, challenge = [], has_data = false } = data[mode] ?? {};
  const status = hardChallengeStatus(data.schedule, has_data);
  return (
    <>
      {!!data.blings?.length && (
        <Panel>
          <Group title="闪耀榜角色 · 星标为上榜">
            {data.blings.map((a) => (
              <Tile
                key={a.name}
                url={a.image}
                rank={a.rarity}
                name={a.name}
                dim={!a.is_plus}
                badge={a.is_plus ? "✦" : undefined}
              />
            ))}
          </Group>
        </Panel>
      )}
      {status !== "有记录" ? (
        <Panel>
          <Empty
            icon="hardchallenge"
            title={status}
            hint={status === "未开启" && fmtTime(data.schedule.start_time) + " 开启"}
          />
        </Panel>
      ) : (
        <>
          {!best && !challenge.length && (
            <Panel>
              <p className="fd-caption">本期有挑战记录，旧记录中未保存单场明细。</p>
            </Panel>
          )}
          {best && (
            <Panel>
              <div className="ch-columns">
                <Stat label="最高难度" value={HC_DIFFICULTY[best.difficulty] ?? "难度 " + best.difficulty} />
                <Stat label="最短用时" value={hcTotalSeconds(best.seconds, challenge) + " 秒"} />
              </div>
            </Panel>
          )}
          <div className="ch-stages">
            {challenge.map((c, i) => (
              <Panel key={i}>
                <div className="fd-row" title={c.monster.desc.join("\n")}>
                  <Portrait name={c.monster.name} url={c.monster.icon} size={40} />
                  <div className="flex-1">
                    <h3>{c.monster.name}</h3>
                    <small>Lv.{c.monster.level}</small>
                  </div>
                  <b>{fmtDuration(c.second)}</b>
                </div>
                {c.monster.tags.length > 0 && (
                  <p className="fd-caption">{c.monster.tags.map((t) => t.description).join(" · ")}</p>
                )}
                <div className="fd-actions">
                  {c.teams.map((a) => (
                    <Tile
                      key={a.name}
                      name={a.name}
                      url={a.image}
                      rank={a.rarity}
                      badge={a.rank > 0 ? a.rank + "命" : "Lv." + a.level}
                    />
                  ))}
                </div>
                {c.best_avatar.map((b, i) => (
                  <div key={i} className="fd-row">
                    <Portrait name="角色" size={30} url={b.side_icon} />
                    <span>{HC_BEST_TYPE[b.kind]}</span>
                    <b>{fmtValue(b.dps)}</b>
                  </div>
                ))}
              </Panel>
            ))}
          </div>
        </>
      )}
    </>
  );
}
