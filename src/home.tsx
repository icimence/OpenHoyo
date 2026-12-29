import { GameIcon } from "./game-icon";
import { useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Bell, CalendarDays, ChevronRight, MessageSquare, RefreshCw } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/motion/tabs";
import { api, errText, type HomeFeed, type WishSummary } from "./api";
import { challenges, useHomeData } from "./home-data";
import { DAYS, gameDay, todayDrops } from "./cultivation-model";
import { MaterialIcon } from "./material-icon";
import { pityValue, remaining } from "./home-model";
import { DailyBoard, clock, Refreshable, transformerText } from "./daily-note-view";
import {
  Button,
  Busy,
  DigitSwap,
  Empty,
  LinkButton,
  Meter,
  Notice,
  Panel,
  Picker,
  Portrait,
  Refresh,
  SectionTitle,
  useNow,
} from "./components";
import { Landscape } from "./landscape";
import { navigate, switchAccount } from "./session";
import { openAccounts } from "./account";
import { Notes, openDialog, toast } from "./ui";
import { announcementFragment } from "./announcement";
import changelog from "../CHANGELOG.md?raw";
import "./home.css";

type Data = ReturnType<typeof useHomeData>;
const versions = [...changelog.matchAll(/^## (v[^\r\n]+)\r?\n([\s\S]*?)(?=^## |$(?![\s\S]))/gm)]
  .slice(0, 3)
  .map((match) => ({ name: match[1], text: match[2].trim() }));

export function Home() {
  const data = useHomeData();
  const { role, user, note, noteError, refreshing, refresh } = data;
  const now = useNow();
  const date = new Date(now);
  const dateText = date.toLocaleDateString("zh-CN", { month: "long", day: "numeric", weekday: "long" });
  return (
    <Refreshable refresh={refresh} disabled={refreshing}>
      <header className="fd-landscape hm-hero">
        <Landscape />
        <div className="hm-date">
          <CalendarDays size={14} />
          {dateText}
        </div>
        <h1>欢迎回来，{role?.nickname ?? user?.nickname ?? "旅行者"}</h1>
        {role && user ? (
          <div className="fd-actions">
            <Picker
              label="当前游戏角色"
              value={role.game_uid}
              className="hm-role"
              items={user.game_roles.map((r) => ({
                value: r.game_uid,
                label: [r.nickname || r.game_uid, r.region_name, r.level > 0 && "Lv." + r.level]
                  .filter(Boolean)
                  .join(" · "),
              }))}
              onChange={(uid) => switchAccount(user, uid)}
            />
            <Refresh
              disabled={refreshing}
              onRefresh={async () => {
                if (!(await refresh())) throw new Error("部分数据未更新");
              }}
            />
          </div>
        ) : (
          <>
            <p>
              {user
                ? "当前账号尚未绑定原神角色，可继续使用本地祈愿记录。"
                : "登录后查看树脂、每日委托和本期挑战。"}
            </p>
            <div className="fd-actions">
              <Button onClick={openAccounts}>
                {user ? "切换账号" : "登录米游社"}
                <ChevronRight size={15} />
              </Button>
              <Button variant="secondary" onClick={() => navigate("gachalog", { action: "import" })}>
                <GameIcon name="gachalog" size={20} />
                导入祈愿
              </Button>
            </div>
          </>
        )}
      </header>
      {role && <CultivationToday data={data} now={now} />}
      <div className={role ? "hm-primary" : "hm-guest"}>
        {role && (
          <Panel className="hm-note">
            <SectionTitle icon="dailynote" title="今日便笺">
              <LinkButton onClick={() => navigate("dailynote")}>详情</LinkButton>
            </SectionTitle>
            {noteError && (
              <Notice error>
                {note && "显示上次数据 · "}
                {noteError}
              </Notice>
            )}
            {note ? <DailyBoard note={note} /> : !noteError && <Busy label="正在同步便笺" />}
            <div className="hm-foot fd-caption">
              <span className="inline-flex items-center gap-1">
                {note && <GameIcon name="transformer" size={18} />}
                {note ? "质变仪 · " + transformerText(note, now) : "尚未同步"}
              </span>
              {note && <span>{clock(note.fetched_at_ms)} 更新</span>}
            </div>
          </Panel>
        )}
        <Pity data={data} />
        {!role && <News data={data} />}
      </div>
      {role && (
        <section className="fd-stack">
          <SectionTitle title="本期挑战" />
          <div className="hm-challenges">
            {challenges.map(({ kind, name, page }) => {
              const entry = data.records[kind];
              const summary = entry?.data;
              const caption = entry?.error
                ? summary
                  ? "刷新失败 · 显示本地记录"
                  : "查看详情以刷新或验证"
                : summary?.start && summary.start * 1000 > now
                  ? clock(summary.start * 1000) + " 开启"
                  : summary
                    ? remaining(summary.end, now)
                    : entry
                      ? "暂无本期记录"
                      : "正在同步…";
              return (
                <Button
                  key={kind}
                  className={`hm-cycle ${kind}`}
                  variant="secondary"
                  onClick={() => navigate(page)}
                  title={entry?.error || summary?.caption}
                >
                  <GameIcon name={page} size={44} />
                  <span className="hm-cycle-text">
                    <span>{name}</span>
                    <strong>{summary?.value ?? "—"}</strong>
                    <small>{caption}</small>
                  </span>
                  <ChevronRight size={16} />
                </Button>
              );
            })}
          </div>
        </section>
      )}
      <div className="hm-bottom">
        <Pools data={data} now={now} />
        {role ? (
          <News data={data} />
        ) : (
          <Panel>
            <SectionTitle title="快捷入口" />
            <Shortcuts data={data} />
            {isTauri() && <Refresh disabled={refreshing} onRefresh={refresh} label="刷新首页" />}
          </Panel>
        )}
      </div>
      {role && <Shortcuts data={data} />}
    </Refreshable>
  );
}

function CultivationToday({ data, now }: { data: Data; now: number }) {
  const { db, rows, error, updated } = data.cultivation;
  const [expanded, setExpanded] = useState(false);
  const day = gameDay(now, data.role?.region);
  const drops = db ? todayDrops(db, rows, day) : [];
  if (!drops.length && !error) return null;
  return (
    <Panel className="hm-training">
      <SectionTitle icon="cultivation" title={<>今日可刷 <small>周{DAYS[day]}</small></>}>
        <LinkButton onClick={() => navigate("cultivation")}>养成计划</LinkButton>
      </SectionTitle>
      {error && <Notice error>养成同步失败{updated ? "，显示上次进度" : ""} · {error}</Notice>}
      {db && (expanded ? drops : drops.slice(0, 2)).map(({ domain, materials, avatars }) => (
        <div key={domain.name} className="hm-domain">
          <div>
            <b>{domain.name}</b>
            <small>{[...avatars].join("、")}</small>
          </div>
          <div className="fd-actions">
            {Object.entries(materials).map(([key, n]) => {
              const m = db.materials[Number(key)];
              return (
                <span key={key} className="hm-drop">
                  <MaterialIcon item={m} size={30} />
                  {m.name} <b>×{n}</b>
                </span>
              );
            })}
          </div>
        </div>
      ))}
      {drops.length > 2 && (
        <Button variant="ghost" size="sm" onClick={() => setExpanded(!expanded)}>
          {expanded ? "收起" : `查看其余 ${drops.length - 2} 个秘境`}
        </Button>
      )}
    </Panel>
  );
}

function Shortcuts({ data }: { data: Data }) {
  return (
    <div className="fd-actions hm-quick">
      <Button variant="secondary" onClick={() => navigate("avatarproperty")}>
        <GameIcon name="avatarproperty" size={20} />
        我的角色
      </Button>
      {data.role && (
        <Button
          variant="secondary"
          onClick={() => navigate("gachalog", { action: "import", archiveUid: data.archive?.uid })}
        >
          <GameIcon name="gachalog" size={20} />
          导入祈愿
        </Button>
      )}
      <Button variant="secondary" onClick={() => navigate("setting", { tab: "reminders" })}>
        <Bell size={16} />
        提醒设置
      </Button>
      <Button variant="secondary" onClick={() => navigate("setting", { tab: "feedback" })}>
        <MessageSquare size={16} />
        反馈中心
      </Button>
    </div>
  );
}

function Pity({ data }: { data: Data }) {
  const { stats, statsBusy, statsError, role, archive, archives, loadStats } = data;
  const entries: [string, WishSummary][] = stats
    ? [
        ["角色活动", stats.avatar_wish],
        ["神铸赋形", stats.weapon_wish],
        ["奔行世间", stats.standard_wish],
      ]
    : [];
  if (stats?.chronicled_wish.total_count) entries.push(["集录祈愿", stats.chronicled_wish]);
  const latest = entries
    .map(([, w]) => w.to_time)
    .filter(Boolean)
    .sort()
    .at(-1);
  return (
    <Panel className="hm-pity">
      <SectionTitle title="保底计数" icon="gachalog">
        <LinkButton onClick={() => navigate("gachalog", { archiveUid: archive?.uid })}>祈愿记录</LinkButton>
      </SectionTitle>
      {!role && archive && (
        <Picker
          label="本地存档"
          value={String(archive.id)}
          items={archives.map((a) => ({ value: String(a.id), label: "UID " + a.uid }))}
          onChange={(id) => void loadStats(Number(id))}
        />
      )}
      {statsError && <Notice error>{statsError}</Notice>}
      {stats?.total_count ? (
        <div className="hm-pity-list">
          <div>
            <span>{role && "UID " + role.game_uid}</span>
            <span>五星</span>
            <span>四星</span>
          </div>
          {entries.map(([name, w]) => (
            <div key={name}>
              <b>{name}</b>
              {([5, 4] as const).map((rank) => {
                const value = pityValue(w, rank);
                const max = rank === 5 ? w.guarantee_orange_threshold : w.guarantee_purple_threshold;
                return (
                  <div key={rank} className="hm-meter">
                    <Meter
                      value={value}
                      max={max}
                      label={name + rank + "星保底"}
                      color={rank === 5 ? "var(--gold)" : "var(--purple)"}
                    />
                    <strong>{value === null ? "—" : <DigitSwap value={value} />}</strong>
                  </div>
                );
              })}
            </div>
          ))}
          {entries.some(([, w]) => w.total_unknown > 0) && (
            <small className="fd-caption">部分记录星级待核对，暂不显示对应计数。</small>
          )}
        </div>
      ) : statsBusy ? (
        <Busy label="正在读取祈愿存档" />
      ) : (
        <Empty
          icon="gachalog"
          title={role ? "此角色还没有祈愿记录" : "还没有本地祈愿记录"}
          hint="导入 UIGF 文件或刷新记录，查看各卡池的保底进度。"
        >
          <Button variant="secondary" size="sm" onClick={() => navigate("gachalog", { action: "import" })}>
            导入记录
          </Button>
        </Empty>
      )}
      <div className="hm-foot fd-caption">
        <span>{latest ? "最近记录 " + latest.slice(0, 10) : "本地祈愿存档"}</span>
        <Button
          className="fd-link"
          variant="ghost"
          onClick={() => navigate("gachalog", { action: "refresh", archiveUid: archive?.uid })}
        >
          <RefreshCw size={13} />
          刷新记录
        </Button>
      </div>
    </Panel>
  );
}

function Pools({ data, now }: { data: Data; now: number }) {
  const { feed, oversea, feedError, poolError } = data;
  const pools = feed?.pools.filter((p) => p.end_time * 1000 >= now - 999) ?? [];
  return (
    <Panel>
      <SectionTitle title="当期祈愿">
        {pools.length > 0 && <small className="fd-caption">{remaining(pools[0].end_time, now)}</small>}
      </SectionTitle>
      {pools.length ? (
        <div className="hm-pools">
          {[false, true].map((weapon) => {
            const items = pools.filter((pool) => (pool.gacha_type === 302) === weapon);
            return (
              <div key={String(weapon)} className="fd-stack">
                <h3>{weapon ? "武器活动" : "角色活动"}</h3>
                {items.flatMap((pool) =>
                  pool.names.map((name) => (
                    <div key={name} className="hm-pool-row">
                      <Portrait name={name} item rank={5} />
                      <div>
                        <b>{name}</b>
                        <small>
                          {pool.name} · {pool.version}
                        </small>
                      </div>
                    </div>
                  )),
                )}
                {!items.length && <small>暂无当期信息</small>}
              </div>
            );
          })}
        </div>
      ) : oversea ? (
        <p className="fd-caption">国际服活动请以游戏内公告为准。</p>
      ) : feedError || poolError ? (
        <Retry data={data} />
      ) : feed || !isTauri() ? (
        <p className="fd-caption">暂无当期祈愿信息</p>
      ) : (
        <Busy />
      )}
      <div className="hm-foot">
        <LinkButton onClick={() => navigate("gachalog", { archiveUid: data.archive?.uid })}>
          查看我的祈愿记录
        </LinkButton>
      </div>
    </Panel>
  );
}

function Retry({ data }: { data: Data }) {
  return (
    <Notice error>
      资讯同步失败{" "}
      <Button size="sm" variant="secondary" onClick={() => void data.loadFeed(true)}>
        重试
      </Button>
    </Notice>
  );
}

const batch = 6;
function News({ data }: { data: Data }) {
  const { feed, feedError, oversea } = data;
  const messages = feed?.announcements ?? [];
  const [tab, setTab] = useState(isTauri() ? "game" : "app");
  const [count, setCount] = useState(batch);
  const viewport = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (tab !== "game" || !more.current || count >= messages.length) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setCount((n) => n + batch);
      },
      { root: viewport.current, rootMargin: "0px 0px 50px 0px" },
    );
    observer.observe(more.current);
    return () => observer.disconnect();
  }, [count, messages.length, tab]);

  return (
    <Panel className="hm-news">
      <Tabs variant="underline" value={tab} onValueChange={setTab}>
        <TabsList aria-label="资讯分类">
          <TabsTrigger value="game">游戏公告</TabsTrigger>
          <TabsTrigger value="app">工具箱动态</TabsTrigger>
        </TabsList>
        <TabsContent value="game" className="mt-1">
          <div className="hm-news-scroll" ref={viewport}>
            {feedError && messages.length > 0 && <Notice error>刷新失败，显示上次内容</Notice>}
            {messages.slice(0, count).map((n) => (
              <Button
                key={n.id}
                variant="ghost"
                className="hm-news-row"
                onClick={() => openDialog(n.title, <Article news={n} oversea={oversea} />, null, { wide: true })}
              >
                <small>{n.category}</small>
                <span>{n.title}</span>
                <time>{n.date.slice(5, 10)}</time>
              </Button>
            ))}
            {messages.length > count && (
              <Button variant="ghost" className="fd-link" ref={more} onClick={() => setCount((n) => n + batch)}>
                加载更多
              </Button>
            )}
            {!messages.length &&
              (feedError || feed?.announcement_error ? (
                <Retry data={data} />
              ) : feed || !isTauri() ? (
                <p className="fd-caption py-5">暂无游戏公告</p>
              ) : (
                <Busy />
              ))}
          </div>
        </TabsContent>
        <TabsContent value="app" className="mt-1">
          {versions.map((v) => (
            <Button
              key={v.name}
              variant="ghost"
              className="hm-news-row"
              onClick={() => openDialog(v.name + " 更新说明", <Notes text={v.text} />)}
            >
              <small>更新</small>
              <span>{v.name} 更新说明</span>
              <ChevronRight size={14} />
            </Button>
          ))}
        </TabsContent>
      </Tabs>
    </Panel>
  );
}

function Article({ news, oversea }: { news: HomeFeed["announcements"][number]; oversea: boolean }) {
  const container = useRef<HTMLElement>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    const request = news.content ? Promise.resolve(news.content) : api.homeAnnouncement(oversea, news.id);
    void request
      .then((html) => {
        if (!active || !container.current) return;
        const article = container.current;
        article.replaceChildren(announcementFragment(html));
        if (!article.textContent?.trim() && !article.querySelector("img")) article.textContent = "暂无正文";
        console.info("[home] 展示游戏公告，配图数", article.querySelectorAll("img").length);
      })
      .catch((e) => {
        if (active) setError(problemText(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [news, oversea]);
  function problemText(e: unknown) {
    console.warn("[home] 公告加载失败", errText(e));
    return errText(e);
  }
  return (
    <>
      {loading && <Busy />}
      {error && <Notice error>{error}</Notice>}
      <article
        className="hm-article"
        ref={container}
        aria-label="公告正文"
        onClick={(e) => {
          const link = (e.target as Element).closest<HTMLAnchorElement>("a[href]");
          if (!link) return;
          e.preventDefault();
          console.info("[home] 打开公告外部链接");
          void openUrl(link.href).catch(() => {
            console.warn("[home] 打开链接失败");
            toast("无法打开公告链接", "error");
          });
        }}
      />
    </>
  );
}
