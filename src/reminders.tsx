import { invoke } from "@tauri-apps/api/core";
import { isPermissionGranted, requestPermission } from "@tauri-apps/plugin-notification";
import { errText, type DailyNoteData, type UserDto } from "./api";
import { useEffect, useRef, useState } from "react";
import { Bell, ChevronRight, Coins, Compass, Droplets, Plus } from "lucide-react";
import {
  AdaptiveStepper,
  AdaptiveStepperDecrement,
  AdaptiveStepperIncrement,
  AdaptiveStepperValue,
} from "@/components/motion/adaptive-stepper";
import { InlineSlider } from "@/components/motion/range-slider-inline";
import { isMobile, openNotificationSettings } from "./platform";
import { currentRoleOf } from "./role";
import { openAccounts } from "./account";
import { openDialog, toast } from "./ui";
import {
  Button,
  Busy,
  Input,
  LoginRequired,
  Meter,
  Notice,
  Panel,
  Picker,
  Refresh,
  SectionTitle,
  Switch,
  useAlive,
  useNow,
} from "./components";
import { useAccount } from "./session";
import { DAILY_NOTE_TTL, loadDailyNote } from "./daily-note-data";
import "./reminders.css";

interface Threshold {
  value: number;
  enabled: boolean;
}
interface ResourceRule {
  enabled: boolean;
  thresholds: Threshold[];
}
interface ReminderSettings {
  resin: ResourceRule;
  home_coin: ResourceRule;
  expeditions: boolean;
}
interface ReminderJob {
  id: number;
  kind: string;
  value: number;
  due_at_ms: number;
  delivered: boolean;
}
interface ReminderStatus {
  settings: ReminderSettings;
  snapshot: DailyNoteData | null;
  jobs: ReminderJob[];
  error: string | null;
}
type Resource = "resin" | "home_coin";
const names = { resin: "原粹树脂", home_coin: "洞天宝钱" };
function timeText(ms: number): string {
  const d = new Date(ms);
  const day = d.toDateString() === new Date().toDateString() ? "今天" : `${d.getMonth() + 1}月${d.getDate()}日`;
  return `${day} ${d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false })}`;
}
async function permit(): Promise<boolean> {
  let granted = await isPermissionGranted();
  if (!granted) granted = (await requestPermission()) === "granted";
  console.info(`[reminder] 通知权限：${granted ? "已允许" : "未允许"}`);
  if (!granted) toast("未获得通知权限，请在系统设置中允许通知", "error");
  return granted;
}

export default function Reminders() {
  const { user } = useAccount();
  const roles = user?.game_roles.filter((r) => r.game_biz.startsWith("hk4e")) ?? [];
  const [uid, setUid] = useState(currentRoleOf(user)?.game_uid ?? "");
  if (!user || !roles.length)
    return <LoginRequired feature="角色提醒" missingRole={!!user} login={openAccounts} />;
  const current = roles.find((r) => r.game_uid === uid) ?? roles[0];
  return <RoleReminders key={current.game_uid} user={user} uid={current.game_uid} change={setUid} />;
}

function RoleReminders({ user, uid, change }: { user: UserDto; uid: string; change: (uid: string) => void }) {
  const [status, setStatus] = useState<ReminderStatus>();
  const [permission, setPermission] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const alive = useAlive();
  const now = useNow();
  const scope = { userId: user.id, gameUid: uid };

  async function run(label: string, action: () => Promise<boolean>) {
    if (pending.current || !alive.current) return false;
    pending.current = true;
    setBusy(true);
    setError("");
    console.info("[reminder] 开始", label);
    try {
      const ok = await action();
      if (alive.current) console.info("[reminder]", label, ok ? "完成" : "已取消");
      return ok;
    } catch (e) {
      if (alive.current) {
        console.warn("[reminder]", label, "失败", errText(e));
        setError(errText(e));
        toast(label + "失败 · " + errText(e), "error");
      }
      return false;
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  }
  function load() {
    return run("读取提醒", async () => {
      const [data, allowed] = await Promise.all([
        invoke<ReminderStatus>("reminder_status", scope),
        isPermissionGranted(),
      ]);
      if (alive.current) {
        setStatus(data);
        setPermission(allowed);
      }
      return true;
    });
  }
  useEffect(() => {
    const reload = () => {
      void load();
    };
    reload();
    window.addEventListener("reminder-resume", reload);
    return () => window.removeEventListener("reminder-resume", reload);
  }, [user.id, uid]);

  function persist(next: ReminderSettings, enabling = false) {
    return run("保存提醒", async () => {
      if (enabling) {
        const allowed = await permit();
        setPermission(allowed);
        if (!allowed || !alive.current) return false;
        if (!status?.snapshot || Date.now() - status.snapshot.fetched_at_ms > DAILY_NOTE_TTL) {
          await loadDailyNote(user, uid, true, () => alive.current);
        }
      }
      if (!alive.current) return false;
      setStatus(await invoke<ReminderStatus>("reminder_save", { ...scope, settings: next }));
      return true;
    });
  }
  async function sync() {
    const ok = await run("同步提醒", async () => {
      await loadDailyNote(user, uid, true, () => alive.current);
      if (!alive.current) return false;
      setStatus(await invoke<ReminderStatus>("reminder_status", scope));
      toast("数据与提醒时间已更新", "success");
      return true;
    });
    if (!ok) throw new Error("同步未完成");
  }
  function testNotification() {
    return run("测试通知", async () => {
      const allowed = await permit();
      setPermission(allowed);
      if (!allowed) return false;
      await invoke("reminder_resume");
      await invoke("reminder_test");
      toast("已发送测试通知，请查看系统通知栏", "success");
      return true;
    });
  }

  function edit(kind: Resource, max: number, original?: number) {
    if (!status || busy) return;
    const dialog = openDialog(
      (original ? "编辑" : "添加") + names[kind] + "提醒",
      <ThresholdEditor
        kind={kind}
        max={max}
        original={original}
        rule={status.settings[kind]}
        onSave={async (rule, enabling) => {
          if (!dialog.active()) return;
          dialog.update({ cancelable: false });
          if (await persist({ ...status.settings, [kind]: rule }, enabling)) dialog.close();
          else dialog.update({ cancelable: true });
        }}
      />,
    );
  }
  if (!status)
    return error ? (
      <Notice error>
        {error} <Button onClick={() => void load()}>重试</Button>
      </Notice>
    ) : (
      <Busy label="正在读取提醒设置" />
    );
  const { settings, snapshot, jobs } = status;
  const nextJob = jobs
    .filter((j) => !j.delivered && j.due_at_ms > now)
    .sort((a, b) => a.due_at_ms - b.due_at_ms)[0];
  const nextText = nextJob
    ? nextJob.kind === "expeditions"
      ? "派遣全部完成"
      : names[nextJob.kind as Resource] + "达到 " + nextJob.value
    : "";

  function resource(kind: Resource) {
    const rule = settings[kind];
    const current = kind === "resin" ? snapshot?.current_resin : snapshot?.current_home_coin;
    const max = kind === "resin" ? snapshot?.max_resin || 200 : snapshot?.max_home_coin || 2400;
    const unavailable = kind === "home_coin" && snapshot?.max_home_coin === 0;
    return (
      <Panel key={kind} className="rm-group">
        <SectionTitle icon={kind === "resin" ? Droplets : Coins} title={names[kind]}>
          <Switch
            ariaLabel={names[kind] + "提醒"}
            checked={rule.enabled}
            disabled={busy}
            onCheckedChange={(enabled) => void persist({ ...settings, [kind]: { ...rule, enabled } }, enabled)}
          />
        </SectionTitle>
        <span className="fd-caption">
          {unavailable
            ? "尚未解锁尘歌壶"
            : current === undefined
              ? "同步数据后显示当前储量"
              : `当前 ${current} / ${max}`}
        </span>
        <Meter
          value={unavailable ? null : (current ?? null)}
          max={max}
          label={names[kind]}
          color={kind === "resin" ? "var(--blue)" : "var(--gold)"}
        />
        {rule.thresholds.map((t) => {
          const job = jobs.find(
            (j) => j.kind === kind && j.value === t.value && !j.delivered && j.due_at_ms > now,
          );
          const label = !rule.enabled
            ? "开启分类后生效"
            : !t.enabled
              ? "已关闭"
              : unavailable
                ? "解锁尘歌壶后生效"
                : job
                  ? "预计 " + timeText(job.due_at_ms)
                  : current !== undefined && current >= t.value
                    ? "已达到，下次恢复时提醒"
                    : "同步数据后安排提醒";
          return (
            <div className="rm-node" key={t.value}>
              <Button
                className="rm-edit"
                variant="ghost"
                disabled={busy}
                onClick={() => edit(kind, max, t.value)}
                aria-label={`编辑${names[kind]} ${t.value} ${t.value === max ? "满额 " : ""}${label}`}
              >
                <span>
                  <b>{t.value}</b> {t.value === max && "满额"}
                  <small>{label}</small>
                </span>
                <ChevronRight size={15} />
              </Button>
              <Switch
                ariaLabel={`${names[kind]} ${t.value} 提醒`}
                disabled={busy}
                checked={t.enabled}
                onCheckedChange={(enabled) =>
                  void persist(
                    {
                      ...settings,
                      [kind]: {
                        ...rule,
                        thresholds: rule.thresholds.map((n) => (n.value === t.value ? { ...n, enabled } : n)),
                      },
                    },
                    rule.enabled && enabled,
                  )
                }
              />
            </div>
          );
        })}
        {!rule.thresholds.length && <p className="fd-caption">还没有提醒节点。</p>}
        <Button
          variant="secondary"
          size="sm"
          className="rm-add"
          disabled={busy || rule.thresholds.length >= 12}
          onClick={() => edit(kind, max)}
        >
          <Plus size={15} />
          {rule.thresholds.length >= 12 ? "已添加 12 个提醒节点" : "添加提醒节点"}
        </Button>
      </Panel>
    );
  }

  return (
    <div className="fd-stack" aria-busy={busy}>
      <Panel>
        <SectionTitle title="资源提醒" icon={Bell} />
        <div className="set-row">
          <div>
            <h3>{permission ? "系统通知已就绪" : "允许系统通知"}</h3>
            <p className="fd-caption">
              {permission ? "每个角色的提醒独立保存。" : "开启后才能收到资源恢复提醒。"}
            </p>
          </div>
          <Button variant="secondary" disabled={busy} onClick={() => void testNotification()}>
            {permission ? "测试通知" : "开启通知"}
          </Button>
        </div>
        <div className="set-row">
          <Picker
            label="提醒角色"
            disabled={busy}
            value={uid}
            className="rm-roles"
            items={user.game_roles
              .filter((r) => r.game_biz.startsWith("hk4e"))
              .map((r) => ({ value: r.game_uid, label: r.nickname + " · " + r.game_uid }))}
            onChange={(v) => {
              console.info("[reminder] 切换角色");
              change(v);
            }}
          />
          <Refresh disabled={busy} onRefresh={sync} label="同步" />
        </div>
        <div className="rm-next">
          <small>{snapshot ? "更新于 " + timeText(snapshot.fetched_at_ms) : "尚未同步角色数据"}</small>
          <b>{nextJob ? `下次提醒 · ${timeText(nextJob.due_at_ms)}，${nextText}` : "没有待发送的提醒"}</b>
        </div>
      </Panel>
      {(error || status.error) && <Notice error>{error || status.error}</Notice>}
      <div className="rm-columns">
        {resource("resin")}
        {resource("home_coin")}
      </div>
      <Panel>
        <SectionTitle icon={Compass} title="探索派遣">
          <Switch
            ariaLabel="探索派遣全部完成提醒"
            disabled={busy}
            checked={settings.expeditions}
            onCheckedChange={(expeditions) => void persist({ ...settings, expeditions }, expeditions)}
          />
        </SectionTitle>
        <p className="fd-caption">全部派遣完成时提醒一次。</p>
      </Panel>
      <div className="fd-caption">
        {isMobile()
          ? "提醒会提前安排，省电限制可能使通知延迟。"
          : "最小化或切换页面后仍会提醒，关闭应用后停止提醒。"}
        应用运行时每 8 分钟同步一次。消耗资源或重新派遣后，可手动同步以更新预计时间。
        {isMobile() && (
          <Button variant="ghost" size="sm" className="fd-link" onClick={openNotificationSettings}>
            在系统设置中管理通知
          </Button>
        )}
      </div>
    </div>
  );
}

function ThresholdEditor({
  kind,
  max,
  rule,
  original,
  onSave,
}: {
  kind: Resource;
  max: number;
  rule: ResourceRule;
  original?: number;
  onSave: (next: ResourceRule, enabling: boolean) => Promise<void>;
}) {
  const presets = (kind === "resin" ? [80, 100, 160, 180, max] : [1200, 1800, 2000, max]).filter(
    (v, i, a) => v <= max && a.indexOf(v) === i,
  );
  const suggested = presets.find((v) => !rule.thresholds.some((t) => t.value === v)) ?? 1;
  const [raw, setRaw] = useState(String(original ?? suggested));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const value = Number(raw);
  const set = (v: string | number) => {
    setRaw(String(v));
    setError("");
  };
  const bound = Math.max(1, Math.min(max, Number.isFinite(value) ? value : 1));
  async function save(remove = false) {
    if (saving) return;
    const rest = rule.thresholds.filter((t) => t.value !== original);
    const enabled = rule.thresholds.find((t) => t.value === original)?.enabled ?? true;
    if (!remove) {
      const problem =
        !/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < 1 || value > max
          ? `请输入 1～${max} 之间的整数`
          : rest.some((t) => t.value === value)
            ? `已经有 ${value} 的提醒，请换一个数值`
            : "";
      if (problem) {
        setError(problem);
        input.current?.focus();
        return;
      }
      rest.push({ value, enabled });
    }
    setSaving(true);
    await onSave(
      { ...rule, thresholds: rest.sort((a, b) => a.value - b.value) },
      !remove && enabled && rule.enabled,
    );
    setSaving(false);
  }
  return (
    <form
      className="fd-stack"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <p className="fd-caption">
        {names[kind]}预计达到设定数值时，发送一条系统通知。{!rule.enabled && "记得同时打开分类开关。"}
      </p>
      <InlineSlider label={names[kind]} min={1} max={max} value={bound} disabled={saving} onValueChange={set} />
      <div className="rm-value">
        <Input
          className="flex-1 min-w-24"
          aria-label="提醒数值"
          ref={input}
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          value={raw}
          onChange={set}
          disabled={saving}
          error={!!error}
        />
        <AdaptiveStepper
          aria-label="提醒数值微调"
          min={1}
          max={max}
          value={bound}
          disabled={saving}
          onValueChange={set}
          labels={{ summary: "{label}，当前值 {value}", decrease: "减少", increase: "增加" }}
        >
          <AdaptiveStepperDecrement />
          <AdaptiveStepperValue />
          <AdaptiveStepperIncrement />
        </AdaptiveStepper>
      </div>
      {error && (
        <span role="alert" className="text-destructive">
          {error}
        </span>
      )}
      <div className="fd-actions">
        {presets.map((v) => (
          <Button
            variant={v === value ? "primary" : "secondary"}
            key={v}
            size="sm"
            disabled={saving}
            onClick={() => set(v)}
          >
            {v}
            {v === max && " · 满额"}
          </Button>
        ))}
      </div>
      <div className="fd-row">
        {original && (
          <Button
            variant="ghost"
            size="sm"
            className="text-destructive"
            disabled={saving}
            onClick={() => void save(true)}
          >
            删除这个提醒节点
          </Button>
        )}
        <Button className="ml-auto" type="submit" disabled={saving}>
          {saving ? "保存中…" : "保存"}
        </Button>
      </div>
    </form>
  );
}
