import { useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import {
  api,
  errText,
  isApiError,
  type GachaArchiveDto,
  type GachaStatisticsDto,
  type HomeFeed,
  type HcScheduleData,
  type RoleCombatData,
  type SpiralAbyss,
} from "./api";
import { useAccount } from "./session";
import { useAlive } from "./components";
import { abyssSummary, theaterSummary, hardSummary, type CycleSummary } from "./home-model";
import { homePools, poolExpiry } from "./home-pools.mjs";
import { cachedDailyNote, DAILY_NOTE_TTL, loadDailyNote } from "./daily-note-data";
import { isRiskError } from "./verify";
import { useCultivation } from "./cultivation-data";

const feeds = new Map<boolean, { data: HomeFeed; fetched: number }>();
const cycles = new Map<string, { data?: CycleSummary; expires: number }>();
const ttl = 600_000;
export const challenges = [
  { kind: "abyss", page: "spiralabyss", name: "深境螺旋" },
  { kind: "theater", page: "rolecombat", name: "幻想真境剧诗" },
  { kind: "hard", page: "hardchallenge", name: "幽境危战" },
] as const;
type Kind = (typeof challenges)[number]["kind"];
function summarize(kind: Kind, items: unknown[]) {
  if (kind === "abyss") return abyssSummary(items as SpiralAbyss[]);
  if (kind === "theater") return theaterSummary(items as RoleCombatData[]);
  return hardSummary(items as HcScheduleData[]);
}
function problem(label: string, e: unknown) {
  console.warn(`[home] ${label}失败`, errText(e));
  if (isRiskError(e)) return "需要安全验证，请进入详情后验证";
  if (isApiError(e) && e.code === -1) return "暂时无法连接游戏服务，请检查网络后刷新。";
  return errText(e);
}

export function useHomeData() {
  const { user, role } = useAccount();
  const cultivation = useCultivation(user?.id, role?.game_uid, true);
  const oversea = user?.is_oversea ?? false;
  const alive = useAlive();
  const active = () => alive.current;
  const busy = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  const [note, setNote] = useState(() => (user && role ? cachedDailyNote(user.id, role.game_uid) : undefined));
  const [noteError, setNoteError] = useState("");
  const [records, setRecords] = useState<Partial<Record<Kind, { data?: CycleSummary; error?: string }>>>({});
  const [feed, setFeed] = useState(() => feeds.get(oversea)?.data);
  const [feedError, setFeedError] = useState("");
  const [poolError, setPoolError] = useState(false);
  const loadingFeed = useRef(false);
  const [archives, setArchives] = useState<GachaArchiveDto[]>([]);
  const [stats, setStats] = useState<GachaStatisticsDto>();
  const [statsError, setStatsError] = useState("");
  const [statsBusy, setStatsBusy] = useState(isTauri());
  const [archive, setArchive] = useState<GachaArchiveDto>();
  const archiveId = useRef<number>(undefined);
  const version = useRef(0);

  async function loadStats(id = archiveId.current) {
    const request = ++version.current;
    const latest = () => active() && request === version.current;
    setStatsBusy(true);
    if (id !== archiveId.current) {
      setStats(undefined);
      setStatsError("");
      setArchive(archives.find((a) => a.id === id));
      console.info("[home] 切换本地存档");
    }
    archiveId.current = id;
    try {
      const list = await api.gachaArchives();
      if (!latest()) return;
      // 绑定角色时绝不回退到别的存档。
      const next = role ? list.find((a) => a.uid === role.game_uid) : (list.find((a) => a.id === id) ?? list[0]);
      setArchives(list);
      setArchive(next);
      if (next?.id !== id) setStats(undefined);
      archiveId.current = next?.id;
      const data = next ? await api.gachaStatistics(next.id) : undefined;
      if (!latest()) return;
      setStats(data);
      setStatsError("");
      console.info("[home] 祈愿计数读取完成");
      return true;
    } catch (e) {
      if (latest()) setStatsError(problem("读取祈愿统计", e));
      return false;
    } finally {
      if (latest()) setStatsBusy(false);
    }
  }

  async function loadRole(force: boolean) {
    if (!user || !role) return true;
    let ok = true;
    const uid = role.game_uid;
    const cachedNote = cachedDailyNote(user.id, uid);
    if (force || !cachedNote || Date.now() - cachedNote.fetched_at_ms >= DAILY_NOTE_TTL) {
      try {
        const data = await loadDailyNote(user, uid, force, active);
        if (!active()) return;
        setNote(data);
        setNoteError("");
      } catch (e) {
        if (!active()) return;
        ok = false;
        setNoteError(problem("刷新便笺", e));
      }
    } else setNote(cachedNote);
    for (const { kind, name } of challenges) {
      if (!active()) return;
      const key = `${user.id}:${uid}:${kind}`;
      const cached = cycles.get(key);
      const save = (data?: CycleSummary) => setRecords((prev) => ({ ...prev, [kind]: { data } }));
      if (!force && cached && cached.expires > Date.now()) {
        save(cached.data);
        continue;
      }
      try {
        const local = await api.chronicleList(user.id, uid, kind);
        if (!active()) return;
        save(summarize(kind, local));
        const remote = await api.chronicleRefresh(user.id, uid, kind);
        if (!active()) return;
        const data = summarize(kind, remote);
        save(data);
        const start = (data?.start ?? 0) * 1000;
        cycles.set(key, {
          data,
          expires: Math.min(
            Date.now() + ttl,
            start > Date.now() ? start : Infinity,
            data ? data.end * 1000 : Infinity,
          ),
        });
      } catch (e) {
        if (!active()) return;
        ok = false;
        const error = problem("刷新" + name, e);
        setRecords((prev) => ({ ...prev, [kind]: { ...prev[kind], error } }));
      }
    }
    return ok;
  }

  async function loadFeed(force: boolean) {
    if (loadingFeed.current || !isTauri()) return;
    const cached = feeds.get(oversea);
    if (
      !force &&
      cached &&
      !cached.data.announcement_error &&
      Date.now() - cached.fetched < ttl &&
      poolExpiry(cached.data.pools, oversea) > Date.now()
    )
      return true;
    loadingFeed.current = true;
    try {
      const data = await api.homeFeed(oversea);
      if (!active()) return;
      let invalid = false;
      if (!data.announcement_error) {
        try {
          data.pools = homePools(data, oversea);
        } catch (e) {
          invalid = true;
          problem("解析祈愿公告", e);
        }
      }
      if (!data.pools.length && cached?.data.pools.length && poolExpiry(cached.data.pools, oversea) > Date.now()) {
        data.pools = cached.data.pools;
      }
      if (data.announcement_error && cached?.data.announcements.length)
        data.announcements = cached.data.announcements;
      setFeed(data);
      setPoolError(invalid);
      setFeedError(data.announcement_error ? problem("加载公告", data.announcement_error) : "");
      feeds.set(oversea, { data, fetched: Date.now() });
      return !data.announcement_error && !invalid;
    } catch (e) {
      if (active()) setFeedError(problem("刷新资讯", e));
      return false;
    } finally {
      loadingFeed.current = false;
    }
  }
  async function refresh(force = true) {
    if (busy.current || !isTauri()) return;
    busy.current = true;
    setRefreshing(true);
    console.info("[home]", force ? "手动刷新" : "同步首页");
    try {
      const done = await Promise.all([loadStats(), loadRole(force), loadFeed(force), force ? cultivation.refresh() : true]);
      const ok = !done.includes(false);
      if (active()) console.info("[home]", ok ? "同步结束" : "部分数据未同步");
      return ok;
    } finally {
      busy.current = false;
      if (active()) setRefreshing(false);
    }
  }
  useEffect(() => {
    void refresh(false);
    const timer = window.setInterval(() => void refresh(false), DAILY_NOTE_TTL);
    return () => clearInterval(timer);
  }, [user?.id, role?.game_uid]);
  useEffect(() => {
    if (!feed || oversea) return;
    const delay = poolExpiry(feed.pools, false) - Date.now();
    if (delay <= 0 || !Number.isFinite(delay)) return;
    const timer = window.setTimeout(
      () => {
        setFeed((old) => old && { ...old, pools: old.pools.filter((p) => (p.end_time + 1) * 1000 > Date.now()) });
        void loadFeed(false);
      },
      Math.min(delay, 2_147_483_647),
    );
    return () => clearTimeout(timer);
  }, [feed, oversea]);

  return {
    refreshing,
    cultivation,
    refresh,
    note,
    noteError,
    records,
    user,
    role,
    oversea,
    feed,
    feedError,
    poolError,
    loadFeed,
    archives,
    archive,
    stats,
    statsBusy,
    statsError,
    loadStats,
  };
}
