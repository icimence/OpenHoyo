import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import { listen } from "@tauri-apps/api/event";
import {
  ArrowUpRight,
  Bell,
  Download,
  FolderOpen,
  HardDrive,
  Image,
  Laptop,
  MessageSquare,
  Moon,
  Palette,
  Paperclip,
  Sun,
  X,
} from "lucide-react";
import { motion } from "motion/react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/motion/tabs";
import { api, errText, type GroupProgress, type StaticStatus } from "./api";
import {
  Busy,
  Button,
  Checkbox,
  Heading,
  IconButton,
  Loader,
  Notice,
  Panel,
  SectionTitle,
  Segments,
  Switch,
} from "./components";
import { type SettingTab } from "./session";
import { isMobile } from "./platform";
import beuiLicense from "./beui/LICENSE?raw";
import { confirmDialog, openDialog, toast } from "./ui";
import { checkForUpdates } from "./updater";
import { changeDataFolder, downloadGroups, fmtBytes } from "./static-res";
import { useImageActivity } from "./bg-tasks";
import { DownloadProgress, groupSize, SpaceEstimate, useImageEstimate } from "./image-download";
import { setReducedMotion, setTheme, useMotionPreference, useSystemReducedMotion, useTheme } from "./theme";
import "./settings.css";

const Reminders = lazy(() => import("./reminders"));
const tabs = [
  ["general", "常规", Palette],
  ["reminders", "提醒", Bell],
  ["storage", "存储与图像资源", HardDrive],
  ["feedback", "反馈中心", MessageSquare],
] as const;
const key = "hoyo-settings-tab";
function savedTab(): SettingTab {
  return tabs.find(([id]) => id === localStorage.getItem(key))?.[0] ?? "general";
}

export default function SettingsPage({ initial }: { initial?: SettingTab }) {
  const [tab, setTab] = useState(initial ?? savedTab);
  const [visited, setVisited] = useState<Set<SettingTab>>(() => new Set([tab]));
  function select(id: SettingTab) {
    setVisited((prev) => new Set([...prev, id]));
    setTab(id);
  }
  useEffect(() => {
    if (initial) select(initial);
  }, [initial]);
  useEffect(() => {
    localStorage.setItem(key, tab);
    console.info("[settings] 进入设置", tab);
  }, [tab]);
  return (
    <>
      <Heading title="设置" />
      <Tabs<SettingTab> variant="underline" value={tab} onValueChange={select} className="set-tabs">
        <TabsList aria-label="设置分类">
          {tabs.map(([id, name, Icon]) => (
            <TabsTrigger key={id} value={id} icon={<Icon size={16} />}>
              {name}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="general">
          <General />
        </TabsContent>
        <TabsContent value="reminders">
          <Suspense fallback={<Busy />}>{visited.has("reminders") && <Reminders />}</Suspense>
        </TabsContent>
        <TabsContent value="storage">{visited.has("storage") && <Storage />}</TabsContent>
        <TabsContent value="feedback">
          <Feedback />
        </TabsContent>
      </Tabs>
    </>
  );
}

function Row({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="set-row">
      <div>
        <h3>{label}</h3>
        {hint && <div className="fd-caption">{hint}</div>}
      </div>
      {children}
    </div>
  );
}
function General() {
  const theme = useTheme();
  const reduced = useMotionPreference();
  const system = useSystemReducedMotion();
  const [version, setVersion] = useState("");
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    if (isTauri())
      void getVersion()
        .then(setVersion)
        .catch(() => console.warn("[settings] 无法读取版本号"));
  }, []);
  return (
    <div className="fd-stack">
      <Panel>
        <SectionTitle title="外观与动效" icon={Palette} />
        <Row label="主题" hint="可跟随系统自动切换深浅色。">
          <Segments
            label="主题"
            value={theme}
            items={[
              { value: "auto", label: "跟随系统", icon: Laptop },
              { value: "light", label: "浅色", icon: Sun },
              { value: "dark", label: "深色", icon: Moon },
            ]}
            onChange={setTheme}
          />
        </Row>
        <Row
          label="减少动态效果"
          hint={system ? "系统已开启此选项，应用会遵循系统偏好。" : "减少页面切换、数字滚动和图表动画。"}
        >
          <Switch
            ariaLabel="减少动态效果"
            checked={reduced || system}
            disabled={system}
            onCheckedChange={setReducedMotion}
          />
        </Row>
      </Panel>
      <Panel>
        <SectionTitle title="版本与更新" icon={Download} />
        <Row label={version ? "霜舞工具箱 v" + version : "霜舞工具箱"} hint="更新应用会保留账号和游戏记录。">
          <Button
            disabled={checking || !isTauri()}
            onClick={() => {
              setChecking(true);
              void checkForUpdates(false).finally(() => setChecking(false));
            }}
          >
            {checking ? (
              <>
                <Loader size={16} label="正在检查" />
                检查中
              </>
            ) : (
              "检查更新"
            )}
          </Button>
        </Row>
        <Row label="开源许可" hint="界面组件与图表使用 beUI">
          <Button
            variant="secondary"
            onClick={() => openDialog("beUI · 开源许可", <p className="whitespace-pre-wrap">{beuiLicense}</p>)}
          >
            查看许可
          </Button>
        </Row>
      </Panel>
    </div>
  );
}

function Storage() {
  const [data, setData] = useState<StaticStatus>();
  const [selected, setSelected] = useState<string[]>();
  const [progress, setProgress] = useState<Record<string, GroupProgress>>({});
  const [running, setRunning] = useState(false);
  const live = useImageActivity();
  const estimate = useImageEstimate(!!data, data);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const refresh = async () => {
    try {
      setData(await api.staticStatus());
      setError("");
    } catch (e) {
      setError(errText(e));
      console.warn("[static] 读取设置失败", errText(e));
    }
  };
  useEffect(() => {
    if (!isTauri()) return;
    void refresh();
    const sub = listen("static://idle", () => void refresh());
    return () => {
      void sub.then((stop) => stop()).catch(() => console.warn("[static] 取消下载监听失败"));
    };
  }, []);
  async function act(label: string, task: () => Promise<unknown>) {
    setBusy(true);
    console.info("[static] 开始", label);
    try {
      await task();
      console.info("[static] 完成", label);
    } catch (e) {
      console.warn("[static]", label, "失败", errText(e));
      toast(errText(e), "error");
    } finally {
      await refresh();
      setBusy(false);
    }
  }
  async function download(keys: string[]) {
    setRunning(true);
    setProgress({});
    try {
      await api.staticSetEnabled(true, keys);
      setData(old => old && { ...old, enabled: true, preload: keys });
      const result = await downloadGroups(keys, (p) => setProgress((v) => ({ ...v, [p.key]: p })));
      setProgress(Object.fromEntries(result.map(p => [p.key, p])));
      if (result.every(p => p.bytes === 0 && p.failed === 0 && p.state === "done"))
        toast("图像资源已是最新", "success");
    } finally {
      setRunning(false);
    }
  }
  async function clear() {
    if (
      !(await confirmDialog(
        "清空本地图片",
        "将清空已下载的图片并关闭本地保存。内置图标、账号、养成计划和游戏记录会保留。",
        "清空",
      ))
    )
      return;
    await act("清空缓存", async () => {
      await api.staticClear();
      setProgress({});
      setSelected(undefined);
      toast("已清空本地图片", "success");
    });
  }
  if (!isTauri()) return <Notice>请在应用内管理本机数据。</Notice>;
  if (!data && !error) return <Busy />;
  const downloading = running || live.length > 0 || !!data?.downloading;
  const locked = busy || downloading;
  const keys = selected ?? (data?.preload.length ? data.preload : data?.groups.map(g => g.key) ?? []);
  const current = live.length ? Object.fromEntries(live.map(it => [it.progress.key, it.progress])) : progress;
  const last = data?.groups.filter(g => current[g.key] || (running && keys.includes(g.key))) ?? [];
  const retry = !!data?.paused || Object.values(current).some(p => p.state === "failed" || p.state === "cancelled");
  const canStart = keys.length > 0 && (!!estimate.estimates.length || !!estimate.error);
  return (
    <div className="fd-stack">
      {error && (
        <Notice error>
          {error}{" "}
          <Button size="sm" onClick={() => void refresh()}>
            重试
          </Button>
        </Notice>
      )}
      {data && (
        <div className="dl-layout">
          <Panel className="dl-folder">
            <SectionTitle icon={FolderOpen} title="数据文件夹" />
            <Row label={data.is_default_dir ? "默认位置" : "自定义位置"} hint={<code>{data.data_dir}</code>}>
              {!isMobile() && (
                <div className="fd-actions">
                  <Button
                    variant="secondary"
                    onClick={() => void api.dataFolderOpen().catch((e) => toast(errText(e), "error"))}
                  >
                    打开目录
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={locked}
                    onClick={() => void act("选择数据目录", changeDataFolder)}
                  >
                    更改位置
                  </Button>
                </div>
              )}
            </Row>
            <small className="fd-caption">
              {isMobile()
                ? "应用私有存储会在卸载时删除。"
                : "更改位置会复制账号、记录和本地图片，完成后重启应用。"}
            </small>
          </Panel>
          <Panel className="dl-storage">
            <SectionTitle icon={Image} title="图像资源" />
            <Row label="保存到本地" hint="开启后立即下载勾选的图片，今后自动补齐版本更新。关闭后保留已下载的图片。">
              <Switch
                ariaLabel="保存到本地"
                checked={data.enabled}
                disabled={locked || (!data.enabled && !canStart)}
                onCheckedChange={(v) =>
                  void act(v ? "启用图像缓存" : "停用图像缓存", () => v ? download(keys) : api.staticSetEnabled(false, keys))
                }
              />
            </Row>
            <Row label="已保存的图片" hint={`${data.cache_files} 个文件 · ${fmtBytes(data.cache_bytes)}`}>
              <Button variant="secondary" disabled={locked || data.cache_files === 0} onClick={() => void clear()}>
                清空本地图片
              </Button>
            </Row>
          </Panel>
          <Panel className="dl-control" aria-label="图片下载管理">
            <SectionTitle icon={Download} title={downloading ? "下载进度" : "图片下载管理"} />
            {last.length > 0 && (
              <DownloadProgress groups={last} progress={current} busy={downloading} />
            )}
            {!downloading && <div className="fd-stack">
              {data.groups.map(g => (
                <Checkbox key={g.key} label={g.name} disabled={locked} checked={keys.includes(g.key)}
                  description={[groupSize(estimate.estimates, g.key), g.description].filter(Boolean).join(" · ")}
                  onCheckedChange={v => {
                    const next = v ? [...keys, g.key] : keys.filter(k => k !== g.key);
                    setSelected(next);
                    setProgress({});
                  }} />
              ))}
              <SpaceEstimate estimate={estimate} selected={keys} />
            </div>}
            <div className="dl-footer">
              {downloading ? (
                <Button variant="secondary" onClick={() => void api.staticCancel().catch(e => toast(errText(e), "error"))}>
                  停止下载
                </Button>
              ) : (
                <>
                  <Button variant="secondary" disabled={locked} onClick={() => {
                    setSelected(data.groups.map(g => g.key));
                    setProgress({});
                  }}>全选</Button>
                  <Button disabled={locked || !canStart} onClick={() => void act("下载图片", () => download(keys))}>
                    <Download size={15} />
                    {retry ? "继续下载" : !data.enabled ? "保存并下载" : keys.length > 1 ? "下载所选图片" : "下载"}
                  </Button>
                </>
              )}
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}

function Feedback() {
  const [message, setMessage] = useState("");
  const [files, setFiles] = useState<string[]>([]);
  const [logs, setLogs] = useState(true);
  const [dumps, setDumps] = useState(!isMobile());
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function addImages() {
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const selected = await open({
        multiple: true,
        filters: [{ name: "图片", extensions: ["png", "jpg", "jpeg", "webp", "gif", "bmp"] }],
      });
      if (selected) setFiles((prev) => [...new Set([...prev, ...selected])]);
    } catch (e) {
      toast(errText(e), "error");
    }
  }
  async function submit() {
    if (busy || !isTauri()) return;
    if (Array.from(message.trim()).length < 5) {
      setError("请至少输入 5 个字");
      return;
    }
    const guide =
      "即将在浏览器中打开 GitHub Issue 页面。请核对预填内容，避免公开账号凭证等隐私信息。\n\n" +
      (isMobile()
        ? "可长按粘贴完整正文，并在页面中上传截图。"
        : "请将资源管理器中定位到的反馈压缩包和需要的图片拖进正文。也可以粘贴剪贴板中的完整正文。") +
      "\n\n最后点击 Submit new issue 完成提交。";
    if (!(await confirmDialog("反馈提交指引", guide, "继续提交", false))) return;
    setBusy(true);
    setResult("");
    setError("");
    console.info("[feedback] 准备反馈包", { logs, dumps, images: files.length });
    try {
      const r = await api.feedbackSubmit(message.trim(), files, logs, dumps);
      const parts = [
        r.zipPath.split(/[\\/]/).pop(),
        r.dumpCount && r.dumpCount + " 个崩溃转储",
        r.imageCount && r.imageCount + " 张图片",
      ].filter(Boolean);
      setResult(
        "GitHub 页面已打开。" +
          (isMobile() ? "" : "请拖入 " + parts.join("、") + "。") +
          (r.clipboardOk ? "完整正文已复制到剪贴板。" : "") +
          "核对后点击 Submit new issue 提交。",
      );
      console.info("[feedback] 已打开反馈页面");
      toast("反馈已准备好", "success");
    } catch (e) {
      console.warn("[feedback] 准备反馈失败");
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Panel>
      <SectionTitle title="反馈中心" icon={MessageSquare} />
      <p className="fd-caption">请描述遇到的问题、操作步骤和预期结果。不要在描述或截图中包含登录凭证。</p>
      <div className="fd-stack" data-input-group="">
        <motion.textarea
          className="set-input"
          rows={6}
          aria-label="问题描述"
          placeholder="请至少输入 5 个字"
          value={message}
          disabled={busy}
          onChange={(e) => {
            setMessage(e.target.value);
            setError("");
          }}
          whileFocus={{ borderColor: "var(--ring)" }}
        />
        {!isMobile() && (
          <div className="fd-actions">
            <Button variant="secondary" disabled={busy || !isTauri()} onClick={() => void addImages()}>
              <Paperclip size={15} />
              添加图片
            </Button>
            {files.map((path) => (
              <span className="set-chip" key={path}>
                {path.split(/[\\/]/).pop()}
                <IconButton
                  icon={X}
                  label="移除图片"
                  onClick={() => setFiles((prev) => prev.filter((p) => p !== path))}
                />
              </span>
            ))}
          </div>
        )}
        <Checkbox checked={logs} disabled={busy} onCheckedChange={setLogs} label="附带最近 10 分钟运行日志" />
        {!isMobile() && (
          <Checkbox
            checked={dumps}
            disabled={busy}
            onCheckedChange={setDumps}
            label="附带崩溃转储（未发现时自动跳过）"
          />
        )}
        {error && <Notice error>{error}</Notice>}
        {result && <Notice>{result}</Notice>}
        <Button className="self-start" disabled={busy || !isTauri()} onClick={() => void submit()}>
          {busy ? "正在准备反馈包…" : "提交反馈到 GitHub"}
          <ArrowUpRight size={16} />
        </Button>
      </div>
    </Panel>
  );
}
