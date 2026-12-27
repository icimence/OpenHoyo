import { useEffect, useState } from "react";
import { FolderOpen, Image, X } from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { onBackButtonPress } from "@tauri-apps/api/app";
import { motion } from "motion/react";
import { api, errText, GUIDE_COMPLETED, type StaticStatus, type GroupProgress } from "./api";
import { Button, Busy, Checkbox, IconButton, Meter, Notice, Panel, SectionTitle, Switch } from "./components";
import { DownloadRow } from "./bg-tasks";
import { isMobile, moveTaskToBack } from "./platform";
import { downloadGroups, fmtBytes, migrateDataFolder, pickDataFolder } from "./static-res";
import { dialogOpen, toast } from "./ui";
import { Landscape } from "./landscape";
import "./guide.css";

export function Guide({ onFinish }: { onFinish: () => void }) {
  const [status, setStatus] = useState<StaticStatus>();
  useEffect(() => {
    let active = true;
    void api
      .staticStatus()
      .then((result) => {
        if (!active) return;
        if (result.guide_step >= GUIDE_COMPLETED) onFinish();
        else {
          console.info("[guide] 启动引导", result.guide_step);
          setStatus(result);
        }
      })
      .catch((e) => {
        console.warn("[guide] 无法读取引导进度", errText(e));
        if (active) onFinish();
      });
    return () => {
      active = false;
    };
  }, [onFinish]);
  return status ? <Setup status={status} onFinish={onFinish} /> : <Busy label="正在打开霜舞工具箱" />;
}

function Setup({ status, onFinish }: { status: StaticStatus; onFinish: () => void }) {
  const mobile = isMobile();
  const [step, setStep] = useState(mobile || status.guide_step > 0 ? 1 : 0);
  const [consent, setConsent] = useState(status.guide_step > 0 ? status.enabled : true);
  const [selected, setSelected] = useState(() => {
    const pending = status.groups.filter((g) => !g.fulfilled_at);
    return (pending.length ? pending : status.groups).map((g) => g.key);
  });
  const [pendingDir, setPendingDir] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<Record<string, GroupProgress>>({});
  const [error, setError] = useState("");
  const downloading = consent && selected.length > 0;
  const groups = status.groups.filter((g) => selected.includes(g.key));
  const bytes = Object.values(progress).reduce((total, g) => total + g.bytes, 0);
  const failed = Object.values(progress).reduce((total, g) => total + g.failed, 0);

  useEffect(() => {
    if (!mobile) return;
    const back = onBackButtonPress(() => {
      if (dialogOpen()) document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      else moveTaskToBack();
    });
    return () => {
      void back
        .then((listener) => listener.unregister())
        .catch(() => console.warn("[platform] 返回键监听注销失败"));
    };
  }, [mobile]);

  async function go(next: number) {
    try {
      await api.guideSetStep(next);
    } catch (e) {
      console.warn("[guide] 保存进度失败", errText(e));
    }
    console.info("[guide] 进入步骤", next);
    if (next === GUIDE_COMPLETED) onFinish();
    else setStep(next);
  }
  async function next() {
    setError("");
    setBusy(true);
    try {
      if (step === 0 && pendingDir) {
        await go(0);
        await migrateDataFolder(pendingDir);
      } else if (step === 0) await go(1);
      else if (step === 1) {
        await api.staticSetEnabled(consent);
        console.info("[guide] 已选择本地缓存", consent);
        if (!downloading) {
          await go(GUIDE_COMPLETED);
          return;
        }
        await go(2);
        const result = await downloadGroups(selected, (p) => setProgress((prev) => ({ ...prev, [p.key]: p })));
        setProgress(Object.fromEntries(result.map((p) => [p.key, p])));
      } else await go(GUIDE_COMPLETED);
    } catch (e) {
      console.warn("[guide] 操作失败", errText(e));
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fd-guide">
      {!mobile && (
        <div className="fd-guide-drag" data-tauri-drag-region="">
          <IconButton icon={X} label="关闭窗口" onClick={() => void getCurrentWindow().close()} />
        </div>
      )}
      <Panel className="fd-welcome">
        <div className="fd-landscape fd-welcome-sky">
          <Landscape />
          <div className="relative">
            <div className="flex gap-2 items-center mb-2 text-primary">
              <img src="/app-icon.png" width={36} height={36} alt="" draggable={false} />
              FrostDance
            </div>
            <h1>欢迎使用霜舞工具箱</h1>
          </div>
        </div>
        <div className="fd-welcome-body">
          <Meter
            label="初始化进度"
            value={step + 1 - Number(mobile)}
            max={(downloading ? 3 : 2) - Number(mobile)}
          />
          <motion.div key={step} className="fd-stack" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            {step === 0 ? (
              <>
                <SectionTitle icon={FolderOpen} title="选择数据文件夹" />
                <p>账号凭证、游戏记录和图片都保存在本机。默认目录会在卸载时删除，如需长期保留，可以更改位置。</p>
                <span className="fd-caption">当前位置{status.is_default_dir && "（默认）"}</span>
                <code>{status.data_dir}</code>
                {pendingDir && (
                  <>
                    <span className="fd-caption">待迁移到</span>
                    <code>{pendingDir}</code>
                    <Notice>
                      将复制现有数据并重启，确认新位置可用后会删除旧位置的数据。请先关闭其他实例，迁移期间保持应用运行。
                    </Notice>
                  </>
                )}
              </>
            ) : step === 1 ? (
              <>
                <SectionTitle icon={Image} title="游戏图片">
                  <Switch label="保存到本地" checked={consent} disabled={busy} onCheckedChange={setConsent} />
                </SectionTitle>
                <p>
                  {consent
                    ? "选择要提前下载的官方图片，其他图片会在查看时自动保存。之后可在设置中调整或清理。"
                    : "在线查看时从米哈游官方服务器加载图片，不保存到本地。"}
                </p>
                {consent &&
                  status.groups.map((g) => (
                    <Checkbox
                      key={g.key}
                      checked={selected.includes(g.key)}
                      disabled={busy}
                      label={g.name + (g.fulfilled_at ? " · 已下载" : "")}
                      description={g.description}
                      onCheckedChange={(v) =>
                        setSelected((prev) => (v ? [...prev, g.key] : prev.filter((key) => key !== g.key)))
                      }
                    />
                  ))}
                {consent && !mobile && <code>{status.data_dir}\static</code>}
              </>
            ) : (
              <>
                <SectionTitle icon={Image} title="下载游戏图片" />
                {groups.map((g) => (
                  <DownloadRow key={g.key} name={g.name} progress={progress[g.key]} />
                ))}
                <p className="fd-caption">
                  {busy
                    ? "可以随时跳过，未下载的图片将在查看时加载。"
                    : `已下载 ${fmtBytes(bytes)}。${failed ? failed + " 个文件下载失败。" : ""}未下载的图片将在查看时加载。`}
                </p>
              </>
            )}
            {error && <Notice error>{error}</Notice>}
          </motion.div>
          <div className="fd-actions justify-end">
            {step === 0 && (
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  pendingDir
                    ? setPendingDir(null)
                    : void pickDataFolder()
                        .then(setPendingDir)
                        .catch((e) => toast(errText(e), "error"))
                }
              >
                {pendingDir ? "取消" : "更改位置"}
              </Button>
            )}
            {step === 1 && !mobile && (
              <Button variant="secondary" disabled={busy} onClick={() => void go(0)}>
                上一步
              </Button>
            )}
            {step === 2 && busy ? (
              <Button
                variant="secondary"
                onClick={() => void api.staticCancel().catch((e) => toast(errText(e), "error"))}
              >
                跳过下载
              </Button>
            ) : (
              <Button disabled={busy} onClick={() => void next()}>
                {busy
                  ? "处理中…"
                  : step === 0
                    ? pendingDir
                      ? "迁移并重启"
                      : "使用此位置"
                    : step === 1 && downloading
                      ? "开始下载"
                      : "开始使用"}
              </Button>
            )}
          </div>
        </div>
      </Panel>
    </div>
  );
}
