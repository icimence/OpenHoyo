import { useEffect, useRef, useState } from "react";
import { Bell, BookOpen, MapPin, Timer } from "lucide-react";
import { type DailyNoteData, errText, type GameRoleDto, type UserDto } from "./api";
import {
  Button,
  Busy,
  Heading,
  LoginRequired,
  Notice,
  Panel,
  Portrait,
  Refresh,
  SectionTitle,
  useAlive,
  useNow,
} from "./components";
import { cachedDailyNote, DAILY_NOTE_TTL, loadDailyNote } from "./daily-note-data";
import { DailyBoard, clock, duration, Refreshable, transformerText } from "./daily-note-view";
import { navigate, useAccount } from "./session";
import { openAccounts } from "./account";
import { isRiskError } from "./verify";

export default function DailyNote() {
  const { user, role } = useAccount();
  return user && role ? (
    <AllNotes user={user} selected={role.game_uid} />
  ) : (
    <>
      <Heading title="实时便笺" />
      <LoginRequired feature="实时便笺" missingRole={!!user} login={openAccounts} />
    </>
  );
}

interface Entry {
  data?: DailyNoteData;
  error?: string;
  risk?: boolean;
}

function AllNotes({ user, selected }: { user: UserDto; selected: string }) {
  const roles = [...user.game_roles].sort(
    (a, b) => Number(b.game_uid === selected) - Number(a.game_uid === selected),
  );
  const [notes, setNotes] = useState<Record<string, Entry>>(() =>
    Object.fromEntries(roles.map((r) => [r.game_uid, { data: cachedDailyNote(user.id, r.game_uid) }])),
  );
  const [refreshing, setRefreshing] = useState(false);
  const running = useRef(false);
  const lastRefresh = useRef(0);
  const alive = useAlive();

  async function refresh(interactive: boolean, only?: string) {
    if (running.current) return;
    running.current = true;
    setRefreshing(true);
    let failed = 0;
    console.info(`[dailynote] ${interactive ? "交互" : "自动"}刷新便笺`);
    try {
      for (const { game_uid: uid } of roles) {
        if (only && uid !== only) continue;
        try {
          const data = await loadDailyNote(user, uid, interactive, () => alive.current);
          if (!alive.current) return;
          setNotes((prev) => ({ ...prev, [uid]: { data } }));
        } catch (e) {
          if (!alive.current) return;
          failed++;
          console.warn("[dailynote] 刷新失败", errText(e));
          setNotes((prev) => ({ ...prev, [uid]: { ...prev[uid], error: errText(e), risk: isRiskError(e) } }));
        }
      }
      if (failed === 0) lastRefresh.current = Date.now();
      console.info("[dailynote] 刷新结束，失败数", failed);
      return failed === 0;
    } finally {
      running.current = false;
      if (alive.current) setRefreshing(false);
    }
  }
  useEffect(() => {
    if (Date.now() - lastRefresh.current >= DAILY_NOTE_TTL) void refresh(true);
    const timer = window.setInterval(() => void refresh(false), DAILY_NOTE_TTL);
    return () => clearInterval(timer);
  }, [user.id]);

  return (
    <Refreshable disabled={refreshing} refresh={() => refresh(true)}>
      <Heading title="实时便笺" subtitle="每 8 分钟同步所有角色的游戏状态">
        <Button variant="secondary" onClick={() => navigate("setting", { tab: "reminders" })}>
          <Bell size={16} />
          提醒设置
        </Button>
        <Refresh
          disabled={refreshing}
          onRefresh={async () => {
            if (!(await refresh(true))) throw new Error("同步失败");
          }}
        />
      </Heading>
      {roles.map((role) => {
        const { data, error, risk } = notes[role.game_uid] ?? {};
        return (
          <Panel key={role.game_uid} className="dn-panel">
            <div className="fd-row">
              <RoleInfo role={role} />
              {data && <small className="fd-caption">{clock(data.fetched_at_ms)} 更新</small>}
            </div>
            {error && (
              <Notice error>
                {data && "显示上次数据 · "}
                {error}{" "}
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={refreshing}
                  onClick={() => void refresh(true, role.game_uid)}
                >
                  {risk ? "安全验证" : "重试"}
                </Button>
              </Notice>
            )}
            {data ? (
              <>
                <DailyBoard note={data} />
                <DailyDetails note={data} />
              </>
            ) : (
              !error && <Busy label="正在同步便笺" />
            )}
          </Panel>
        );
      })}
    </Refreshable>
  );
}

function RoleInfo({ role }: { role: GameRoleDto }) {
  return (
    <div className="fd-actions">
      <Portrait name={role.nickname} url={role.avatar} />
      <div>
        <h2>{role.nickname}</h2>
        <small className="fd-caption">
          {role.region_name} · UID {role.game_uid}
        </small>
      </div>
    </div>
  );
}

function DailyDetails({ note }: { note: DailyNoteData }) {
  const now = useNow(15_000);
  const quest = note.archon_quest_progress;
  return (
    <div className="dn-more">
      <div className="fd-stack">
        <div>
          <SectionTitle title="魔神任务" icon={BookOpen} />
          <p>
            {quest?.list.length
              ? quest.list.map((q) => `${q.chapter_num} ${q.chapter_title}`).join(" · ")
              : quest?.is_finish_all_mainline
                ? "已全部完成"
                : "暂无任务进度"}
          </p>
        </div>
        <div>
          <SectionTitle title="参量质变仪" icon={Timer} />
          <p>{transformerText(note, now)}</p>
        </div>
      </div>
      <div>
        <SectionTitle title="探索派遣" icon={MapPin}>
          <small className="fd-caption">
            已派遣 {note.current_expedition_num} / {note.max_expedition_num}
          </small>
        </SectionTitle>
        <div className="dn-expeditions">
          {note.expeditions.map((entry, i) => {
            const left = entry.remained_time - (now - note.fetched_at_ms) / 1000;
            const done = entry.status === "Finished" || left <= 0;
            return (
              <div key={i} className={done ? "text-success" : undefined}>
                <Portrait name={`${i + 1}`} url={entry.avatar_side_icon} size={46} />
                <small>{done ? "已完成" : duration(left)}</small>
              </div>
            );
          })}
          {!note.expeditions.length && <p>尚未派遣角色</p>}
        </div>
      </div>
    </div>
  );
}
