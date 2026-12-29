import { useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { Check, Copy, KeyRound, Plus, QrCode, RefreshCw, Smartphone, Trash2 } from "lucide-react";
import { ResendButton } from "@/components/motion/resend-button";
import { api, errText, isApiError, type CaptchaRisk, type UserDto } from "./api";
import { Busy, Button, IconButton, Input, Loader, Notice, Portrait, Segments, useAlive } from "./components";
import { geetestVerify } from "./geetest";
import { reloadUsers, session, switchAccount, updateUser, useAccount } from "./session";
import { closeDialog, confirmDialog, openDialog, toast } from "./ui";
import { checkForUpdates } from "./updater";
import { copyText } from "./clipboard";

type LoginKind = "qr" | "sms" | "cookie";
const methods = [
  { value: "qr", label: "扫码", icon: QrCode },
  { value: "sms", label: "验证码", icon: Smartphone },
  { value: "cookie", label: "Cookie", icon: KeyRound },
] as const;
const attempted = new Set<string>();

export function openAccounts() {
  if (session.get().user) openDialog("账号与角色", <Accounts />);
  else openLogin();
}

function openLogin() {
  console.info("[user] 打开登录窗口");
  openDialog("登录米游社", <Login />);
}

function failure(action: string, error: unknown) {
  // 凭证接口失败时仅记录操作与错误码，避免返回消息包含敏感信息。
  console.warn(`[user] ${action}失败 code=${isApiError(error) ? error.code : "unknown"}`);
  return errText(error);
}

function complete(user: UserDto) {
  console.info("[user] 登录成功");
  closeDialog();
  toast(`已登录 ${user.nickname || "米游社"}`, "success");
  void reloadUsers(user.id);
}

function Login() {
  const [method, setMethod] = useState<LoginKind>("qr");
  const [busy, setBusy] = useState(false);
  return (
    <div className="fd-stack">
      <Segments
        label="登录方式"
        value={method}
        items={methods}
        disabled={busy}
        onChange={(v) => {
          console.info(`[user] 选择登录方式 ${v}`);
          setMethod(v);
        }}
      />
      {!isTauri() ? (
        <Notice>请在霜舞工具箱应用内登录。</Notice>
      ) : method === "qr" ? (
        <QrLogin />
      ) : (
        <CredentialLogin key={method} sms={method === "sms"} busy={busy} setBusy={setBusy} />
      )}
    </div>
  );
}

function QrLogin() {
  const [svg, setSvg] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    async function refresh() {
      setError("");
      setSvg("");
      setStatus("");
      try {
        const created = await api.qrCreate();
        if (!active) return;
        setSvg(created.svg);
        setStatus("使用米游社 App 扫描二维码");
        const poll = async () => {
          if (!active) return;
          try {
            const result = await api.qrPoll(created.ticket);
            if (!active) return;
            if (result.status === "Expired") {
              void refresh();
              return;
            }
            if (result.status === "Confirmed") {
              if (!result.user) throw new Error("未取得账号信息，请重新扫码");
              complete(result.user);
              return;
            }
            if (result.status === "Scanned") setStatus("已扫码，请在手机上确认");
            timer = window.setTimeout(poll, 3000);
          } catch (e) {
            if (active) setError(failure("扫码登录", e));
          }
        };
        timer = window.setTimeout(poll, 3000);
      } catch (e) {
        if (active) setError(failure("获取登录码", e));
      }
    }
    void refresh();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [version]);
  return (
    <div className="fd-stack items-center">
      {error ? (
        <Notice error>{error}</Notice>
      ) : svg ? (
        <>
          <img
            width={196}
            height={196}
            className="bg-white rounded-xl p-2"
            alt="米游社登录二维码"
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`}
          />
          <p role="status">{status}</p>
        </>
      ) : (
        <Busy label="正在生成二维码" />
      )}
      <Button size="sm" variant="ghost" onClick={() => setVersion((v) => v + 1)}>
        <RefreshCw size={14} />
        刷新二维码
      </Button>
    </div>
  );
}

async function solve(risk: CaptchaRisk) {
  const validate = await geetestVerify(risk.gt, risk.challenge);
  return `${risk.session_id};${btoa(JSON.stringify(validate))}`;
}

function CredentialLogin({ sms, busy, setBusy }: { sms: boolean; busy: boolean; setBusy: (v: boolean) => void }) {
  const [mobile, setMobile] = useState("");
  const [code, setCode] = useState("");
  const [secret, setSecret] = useState("");
  const [aigis, setAigis] = useState<string>();
  const [sent, setSent] = useState<{ phone: string; action: string; seconds: number }>();
  const [error, setError] = useState("");
  const [working, setWorking] = useState("");
  const alive = useAlive();
  const canSend = /^\d{11}$/.test(mobile);
  const ready = sms ? sent?.phone === mobile && /^\d{4,6}$/.test(code) : !!secret.trim();

  async function send() {
    setError("");
    setBusy(true);
    setWorking("正在发送验证码");
    console.info("[user] 请求发送验证码");
    try {
      let result = await api.captchaSend(mobile, aigis);
      if (!alive.current) return;
      if (result.status === "risk") {
        setWorking("请完成人机验证");
        const next = await solve(result);
        if (!alive.current) return;
        setAigis(next);
        result = await api.captchaSend(mobile, next);
        if (result.status === "risk") throw new Error("人机验证未通过，请稍后重试");
      }
      if (!alive.current) return;
      setSent({ phone: mobile, action: result.action_type, seconds: result.countdown });
      console.info("[user] 验证码已发送");
    } catch (e) {
      if (alive.current) setError(failure("发送验证码", e));
      throw e; // beUI 发送按钮收到拒绝后回到可重试状态
    } finally {
      if (alive.current) {
        setBusy(false);
        setWorking("");
      }
    }
  }

  async function login() {
    if (busy || !ready) return;
    setError("");
    setBusy(true);
    setWorking("正在登录");
    console.info(`[user] 开始${sms ? "验证码" : "手动"}登录`);
    try {
      if (sms && sent) {
        let result = await api.captchaLogin(mobile, code, sent.action, aigis);
        if (!alive.current) return;
        if (result.status === "risk") {
          setWorking("请完成人机验证");
          const next = await solve(result);
          if (!alive.current) return;
          setAigis(next);
          result = await api.captchaLogin(mobile, code, sent.action, next);
          if (result.status === "risk") throw new Error("人机验证未通过，请稍后重试");
        }
        if (alive.current) complete(result.user);
      } else if (!sms) {
        const user = await api.cookieLogin(secret.trim(), false);
        if (alive.current) complete(user);
      }
    } catch (e) {
      if (alive.current) {
        setError(failure("登录", e));
        setBusy(false);
        setWorking("");
      }
    }
  }

  return (
    <form
      className="fd-stack"
      onSubmit={(e) => {
        e.preventDefault();
        void login();
      }}
    >
      {sms ? (
        <>
          <Input
            label="手机号"
            type="tel"
            autoComplete="tel"
            maxLength={11}
            value={mobile}
            disabled={busy}
            onChange={(v) => {
              setMobile(v.trim());
              setAigis(undefined);
              setCode("");
            }}
            placeholder="11 位手机号"
          />
          <div className="flex items-end gap-2">
            <Input
              className="flex-1 min-w-0"
              label="短信验证码"
              autoComplete="one-time-code"
              inputMode="numeric"
              maxLength={6}
              value={code}
              onChange={setCode}
              disabled={busy}
            />
            <ResendButton
              className="h-11 shrink-0"
              startOnMount={false}
              seconds={sent?.seconds || 60}
              disabled={!canSend || busy}
              onResend={send}
              labels={{
                resend: sent ? "重新发送" : "发送验证码",
                sending: "发送中",
                cooldown: "{time} 后重发",
                sent: "已发送",
                wait: "{time} 后可重发",
                available: "可重新发送验证码",
              }}
            />
          </div>
          {!busy && sent?.phone === mobile && <span className="fd-caption">验证码已发出，请查看手机短信。</span>}
        </>
      ) : (
        <>
          <Input
            type="password"
            label="Cookie 字符串"
            placeholder="粘贴包含 stuid、stoken 和 mid 的 Cookie"
            autoComplete="off"
            spellCheck={false}
            value={secret}
            onChange={setSecret}
            disabled={busy}
          />
          <p className="fd-caption">凭证仅用于本机登录，请勿分享给他人。</p>
        </>
      )}
      {error && <Notice error>{error}</Notice>}
      <Button type="submit" disabled={!ready || busy}>
        {busy && <Loader size={16} label={working} />}
        {working || "登录"}
      </Button>
    </form>
  );
}

function Accounts() {
  const { users, user, role } = useAccount();
  const [progress, setProgress] = useState("");
  useEffect(() => {
    if (!user) return;
    for (const r of user.game_roles) {
      const key = `${user.id}:${r.game_uid}`;
      if (!r.avatar && !attempted.has(key)) {
        attempted.add(key);
        void api
          .refreshRoleAvatar(user.id, r.game_uid)
          .then(updateUser)
          .catch((e) => failure("补齐头像", e));
      }
    }
  }, [user]);

  async function perform(action: string, task: () => Promise<void>) {
    setProgress(action);
    console.info(`[user] 开始${action}`);
    try {
      await task();
      console.info(`[user] ${action}成功`);
      toast(`${action}成功`, "success");
    } catch (e) {
      toast(failure(action, e), "error");
    } finally {
      setProgress("");
    }
  }
  async function remove(u: UserDto) {
    if (
      !(await confirmDialog(
        "移除账号",
        `确定从本机移除「${u.nickname || u.mid}」吗？该账号的养成计划与提醒也会移除，下次使用需要重新登录。`,
        "移除",
      ))
    )
      return;
    await perform("移除账号", async () => {
      await api.removeUser(u.id);
      await reloadUsers();
    });
  }
  return (
    <div className="fd-stack">
      {user && user.game_roles.length > 0 && (
        <>
          <h3>游戏角色</h3>
          {user.game_roles.map((r) => (
            <div className="fd-account-line" key={r.game_uid}>
              <Button
                variant="ghost"
                className="fd-person"
                aria-pressed={r.game_uid === role?.game_uid}
                onClick={() => {
                  if (role?.game_uid !== r.game_uid) switchAccount(user, r.game_uid);
                  closeDialog();
                }}
              >
                <Portrait url={r.avatar} name={r.nickname} />
                <span>
                  <b>{r.nickname}</b>
                  <small>
                    {r.game_uid} · {r.region_name} · Lv.{r.level}
                  </small>
                </span>
                {r.game_uid === role?.game_uid && <Check size={16} />}
              </Button>
              <IconButton
                icon={RefreshCw}
                label="刷新游戏头像"
                disabled={!!progress}
                onClick={() =>
                  void perform("刷新头像", async () =>
                    updateUser(await api.refreshRoleAvatar(user.id, r.game_uid)),
                  )
                }
              />
            </div>
          ))}
        </>
      )}
      <h3>米游社账号</h3>
      {users.map((u) => (
        <div key={u.id} className="fd-account-line">
          <Button
            variant="ghost"
            className="fd-person"
            aria-pressed={u.id === user?.id}
            onClick={() => {
              if (u.id !== user?.id) switchAccount(u);
            }}
          >
            <Portrait name={u.nickname || "我"} url={u.avatar} />
            <span>
              <b>{u.nickname || u.mid}</b>
              <small>
                {u.is_oversea ? "HoYoLAB" : "米游社"}
                {u.id === user?.id && " · 当前账号"}
              </small>
            </span>
          </Button>
          <IconButton
            icon={Copy}
            label="复制 Cookie"
            disabled={!!progress}
            onClick={() => void perform("复制 Cookie", async () => copyText(await api.exportUserCookies(u.id)))}
          />
          <IconButton icon={Trash2} label="移除账号" disabled={!!progress} onClick={() => void remove(u)} />
        </div>
      ))}
      <div className="fd-actions">
        <Button size="sm" onClick={openLogin}>
          <Plus size={15} />
          添加账号
        </Button>
        {user && (
          <Button
            size="sm"
            variant="secondary"
            disabled={!!progress}
            onClick={() => void perform("刷新凭证", async () => updateUser(await api.refreshCookieToken(user.id)))}
          >
            刷新 Cookie
          </Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            closeDialog();
            void checkForUpdates(false);
          }}
        >
          检查更新
        </Button>
      </div>
      {progress && <span role="status">正在{progress}…</span>}
    </div>
  );
}
