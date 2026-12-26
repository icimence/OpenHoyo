import { getVersion } from "@tauri-apps/api/app";
import { listen } from "@tauri-apps/api/event";
// 应用更新检查（CNB 主源、GitHub 备用，minisign 签名校验）
import type { Update } from "@tauri-apps/plugin-updater";
import { api, isApiError } from "./api";
import { Download } from "lucide-react";
import { Button, Meter } from "./components";
import { store } from "./store";
import { closeDialog, dialogOpen, Notes, openDialog, toast } from "./ui";
import { canInstallPackages, installApk, isMobile, openInstallSettings } from "./platform";

/** 待安装的更新：静默检查发现新版本时先挂起，由标题栏徽标触发安装 */
let pendingUpdate: Update | null = null;

/**
 * 徽标状态机：notify（有新版本）→ downloading（后台下载，徽标显示进度）
 * → ready（下载完成，徽标变「安装更新」按钮）。失败回 notify 可重试。
 */
type BadgePhase = "notify" | "downloading" | "ready";
let badgePhase: BadgePhase = "notify";
let downloadPct = 0;

/**
 * 下载展示位置：dialog（默认前台，弹窗内进度条）或 background（徽标）。
 * 前台下载中点「后台下载」只切换展示位置，下载本身不中断。
 */
type DownloadPhase = "dialog" | "background";
let downloadPhase: DownloadPhase = "dialog";

// ---------------------------------------------------------------------------
// 版本比较与灰度门控
// ---------------------------------------------------------------------------

/** a 是否比 b 新（按点分段数值比较，忽略预发布后缀） */
export function isNewerVersion(a: string, b: string): boolean {
  const pa = a
    .split(/[-+]/)[0]
    .split(".")
    .map((n) => Number.parseInt(n, 10) || 0);
  const pb = b
    .split(/[-+]/)[0]
    .split(".")
    .map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) {
      return diff > 0;
    }
  }
  return false;
}

/** 稳定设备 ID（灰度哈希用，localStorage 持久化） */
function deviceId(): string {
  const KEY = "hoyo-device-id";
  let id = localStorage.getItem(KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(KEY, id);
  }
  return id;
}

/** 灰度命中：deviceId 哈希 %10 < gray（gray=10 全量，0 熔断） */
export function grayEligible(gray: number): boolean {
  let hash = 0;
  for (const ch of deviceId()) {
    hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  }
  return hash % 10 < gray;
}

/** 带超时的 Promise 包装 */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error("超时")), ms))]);
}

/**
 * 检查更新。后端按 CNB → GitHub 读取 notice.json（含灰度）：
 *   - 通告无新版本 → 已是最新
 *   - 自动检查未命中灰度 → 静默跳过；手动检查为逃生门，不受灰度限制
 *   - 所有通告源不可达 → 尝试 Tauri updater 的清单源
 * 发现新版本一律弹窗明确告知；用户取消（或更新失败）后点亮标题栏徽标作为持续提醒。
 */
export async function checkForUpdates(silent: boolean): Promise<void> {
  if (badgePhase === "downloading" || badgePhase === "ready") {
    if (!silent) activateBadge();
    return;
  }
  console.info("[updater] 检查更新…");
  if (isMobile()) {
    await checkForAndroidUpdate(silent);
    return;
  }
  try {
    const notice = await withTimeout(api.updateNotice(), 16000);
    const current = await getVersion();
    if (!isNewerVersion(notice.version, current)) {
      console.info("[updater] 已是最新版本");
      if (!silent) {
        toast("当前已是最新版本", "success");
      }
      return;
    }
    if (silent && !grayEligible(notice.gray)) {
      console.info(`[updater] 新版本 v${notice.version} 灰度未命中（gray=${notice.gray}），本轮跳过`);
      return;
    }
  } catch (e) {
    console.warn(`[updater] 更新通告源不可达，尝试更新清单: ${e instanceof Error ? e.message : String(e)}`);
  }
  try {
    const { check } = await import("@tauri-apps/plugin-updater");
    const update = await check();
    if (!update) {
      console.info("[updater] 已是最新版本");
      if (!silent) {
        toast("当前已是最新版本", "success");
      }
      return;
    }
    console.info(`[updater] 发现新版本 v${update.version}`);
    pendingUpdate = update;
    await showUpdateDialog(update);
  } catch (e) {
    console.warn(`[updater] 检查更新失败: ${e instanceof Error ? e.message : String(e)}`);
    if (!silent) {
      toast(`检查更新失败: ${e instanceof Error ? e.message : String(e)}`, "error");
    }
  }
}

/**
 * 安卓更新：Tauri updater 不支持安卓，改为读同一份版本通告（同样受灰度门控），
 * 应用内下载 APK（弹窗进度条）后拉起系统安装器覆盖安装（签名一致才能安装，原有数据保留）。
 * 所有通告源不可达时回退 GitHub Release 查找安卓资产。
 */
interface AndroidUpdate {
  version: string;
  url: string;
}

let pendingAndroid: AndroidUpdate | null = null;
/** 已下载完成、等待安装的 APK（本地路径） */
let downloadedApk: { version: string; path: string } | null = null;
let androidDownloading = false;

async function findAndroidUpdate(silent: boolean): Promise<AndroidUpdate | null> {
  const current = await getVersion();
  try {
    const notice = await withTimeout(api.updateNotice(), 16000);
    if (!isNewerVersion(notice.version, current) || !notice.androidUrl) {
      return null;
    }
    if (silent && !grayEligible(notice.gray)) {
      console.info(`[updater] 新版本 v${notice.version} 灰度未命中（gray=${notice.gray}），本轮跳过`);
      return null;
    }
    return { version: notice.version, url: notice.androidUrl };
  } catch (e) {
    console.warn(
      `[updater] 更新通告源不可达，回退 GitHub 查找安卓包: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  const resp = await withTimeout(
    fetch("https://api.github.com/repos/icimence/OpenHoyo/releases/latest", {
      headers: { Accept: "application/vnd.github+json" },
    }),
    10000,
  );
  if (!resp.ok) {
    throw new Error(`GitHub 响应 ${resp.status}`);
  }
  const rel = (await resp.json()) as {
    tag_name: string;
    assets: { name: string; browser_download_url: string }[];
  };
  const version = rel.tag_name.replace(/^v/, "");
  const asset = rel.assets.find((a) => a.name.endsWith("_android-arm64.apk"));
  if (!isNewerVersion(version, current) || !asset) {
    return null;
  }
  return { version, url: asset.browser_download_url };
}

async function checkForAndroidUpdate(silent: boolean): Promise<void> {
  try {
    const update = await findAndroidUpdate(silent);
    if (!update) {
      console.info("[updater] 已是最新版本");
      if (!silent) {
        toast("当前已是最新版本", "success");
      }
      return;
    }
    console.info(`[updater] 发现新版本 v${update.version}（安卓）`);
    pendingAndroid = update;
    await showAndroidUpdateDialog(update);
  } catch (e) {
    console.warn(`[updater] 检查更新失败: ${e instanceof Error ? e.message : String(e)}`);
    if (!silent) {
      toast(`检查更新失败: ${e instanceof Error ? e.message : String(e)}`, "error");
    }
  }
}

async function showAndroidUpdateDialog(update: AndroidUpdate): Promise<void> {
  if (downloadedApk?.version === update.version) {
    showAndroidInstallDialog(downloadedApk.path, update.version);
    return;
  }
  let notes = "";
  try {
    notes = await withTimeout(api.updateNotes(update.version), 20000);
  } catch {
    notes = "";
  }
  offerUpdate(update.version, notes, () => void startAndroidDownload(update));
}

function offerUpdate(version: string, notes: string, download: () => void) {
  // 后台完成的检查不能覆盖用户正在输入的表单或导入进度。
  if (dialogOpen()) {
    showUpdateBadge(version);
    return;
  }
  openDialog(
    "发现新版本",
    <>
      <p>
        可以更新到 <b>v{version}</b>，原有数据将保留。
      </p>
      {notes && <Notes text={notes} />}
    </>,
    "立即更新",
    {
      cancelText: "稍后提醒",
      onCancel: () => {
        closeDialog();
        showUpdateBadge(version);
      },
      onOk: download,
    },
  );
}

const progress = store({ pct: 0, size: "", installing: false });
function DownloadProgress({ version }: { version: string }) {
  const { pct, size, installing } = progress.useValue();
  return (
    <div className="fd-stack">
      <p>
        正在下载 v{version}，完成后{isMobile() ? "会打开系统安装界面" : "将自动安装并重启应用"}。
      </p>
      <Meter label="更新下载进度" value={pct} max={100} />
      <div className="fd-row fd-caption">
        <span>{installing ? "下载完成，正在安装…" : pct + "%"}</span>
        <span>{size}</span>
      </div>
    </div>
  );
}

function openDownloadProgressDialog(version: string) {
  downloadPhase = "dialog";
  badgePhase = "downloading";
  downloadPct = 0;
  progress.set({ pct: 0, size: "准备中…", installing: false });
  openDialog("正在下载更新", <DownloadProgress version={version} />, "后台下载", {
    cancelable: false,
    onOk: () => {
      if (progress.get().installing) return;
      downloadPhase = "background";
      setBadge(downloadPct > 0 ? downloadPct + "%" : "下载中…", "正在后台下载 v" + version, "downloading");
      closeDialog();
      toast("已转为后台下载，完成后可从顶栏安装");
    },
  });
}

async function startAndroidDownload(update: AndroidUpdate): Promise<void> {
  if (androidDownloading) return;
  androidDownloading = true;
  openDownloadProgressDialog(update.version);
  let unlisten: (() => void) | undefined;
  try {
    let lastTick = performance.now();
    let lastReceived = 0;
    let speed = 0;
    unlisten = await listen<{ received: number; total: number }>("update://android-progress", (ev) => {
      const { received, total } = ev.payload;
      const now = performance.now();
      if (now - lastTick > 600) {
        speed = ((received - lastReceived) / (now - lastTick)) * 1000;
        lastTick = now;
        lastReceived = received;
      }
      const pct = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : 0;
      downloadPct = pct;
      if (downloadPhase === "dialog") {
        setDialogProgress(pct, received, total, speed);
      } else {
        setBadge(`${pct}%`, `正在后台下载 v${update.version}（${pct}%）…`, "downloading");
      }
    });
    const path = await api.androidUpdateDownload(update.url, update.version);
    downloadedApk = { version: update.version, path };
    badgePhase = "ready";
    setBadge("安装更新", `v${update.version} 已下载完成，点击安装`, "ready");
    if (downloadPhase === "dialog" || !dialogOpen()) showAndroidInstallDialog(path, update.version);
    else toast("更新已下载，点击顶栏安装", "success");
  } catch (e) {
    const msg = isApiError(e) ? e.message : e instanceof Error ? e.message : String(e);
    console.warn(`[updater] 安卓更新包下载失败: ${msg}`);
    toast(`更新下载失败: ${msg}`, "error");
    if (downloadPhase === "dialog") {
      closeDialog();
    }
    showUpdateBadge(update.version);
  } finally {
    unlisten?.();
    androidDownloading = false;
  }
}

/**
 * 安装：需要「安装未知应用」权限（每个应用单独授权一次）。
 * 未授权时先引导去系统设置，返回应用（hoyo-resume）后自动继续。
 */
function showAndroidInstallDialog(path: string, version: string): void {
  const install = (): void => {
    closeDialog();
    if (!installApk(path)) {
      toast("安装包已失效，请重新检查更新", "error");
      downloadedApk = null;
      showUpdateBadge(version);
      return;
    }
    console.info(`[updater] 已拉起系统安装器（v${version}）`);
  };
  if (canInstallPackages()) {
    openDialog("下载完成", <p>v{version} 已下载完成，点击「安装」后在系统界面确认即可。</p>, "安装", {
      onOk: install,
    });
    return;
  }
  openDialog("需要安装权限", <p>请在系统设置中打开「安装未知应用」，返回后继续安装 v{version}。</p>, "去设置", {
    onOk: () => {
      const onResume = () => {
        if (canInstallPackages()) install();
        else toast("未开启安装权限，可稍后从顶栏重试");
      };
      window.addEventListener("hoyo-resume", onResume, { once: true });
      openInstallSettings();
    },
  });
}

const badge = store<{ text: string; title: string; phase: BadgePhase } | null>(null);
function setBadge(text: string, title: string, phase: BadgePhase) {
  badge.set({ text, title, phase });
}

export function UpdateBadge() {
  const state = badge.useValue();
  return (
    state && (
      <Button variant="secondary" size="sm" className="fd-link" title={state.title} onClick={activateBadge}>
        <Download size={15} />
        {state.text}
      </Button>
    )
  );
}

export function showUpdateBadge(version: string): void {
  badgePhase = "notify";
  downloadPct = 0;
  setBadge(`v${version}`, `发现新版本 v${version}，点击下载更新`, "notify");
}

function activateBadge() {
  if (isMobile()) {
    if (badgePhase === "downloading") {
      toast(`正在后台下载更新（${downloadPct > 0 ? `${downloadPct}%` : "进行中"}）`);
    } else if (downloadedApk) {
      showAndroidInstallDialog(downloadedApk.path, downloadedApk.version);
    } else if (pendingAndroid) {
      void showAndroidUpdateDialog(pendingAndroid);
    } else {
      void checkForUpdates(false);
    }
    return;
  }
  if (badgePhase === "ready" && pendingUpdate) {
    void installPendingUpdate();
  } else if (badgePhase === "downloading") {
    toast(`正在后台下载更新（${downloadPct > 0 ? `${downloadPct}%` : "进行中"}），完成后点击此处安装`);
  } else if (pendingUpdate) {
    void showUpdateDialog(pendingUpdate);
  } else {
    void checkForUpdates(false);
  }
}

async function showUpdateDialog(update: Update) {
  offerUpdate(update.version, update.body ?? "", () => {
    openDownloadProgressDialog(update.version);
    void startDownload(update);
  });
}

function setDialogProgress(pct: number, received: number, total: number, speedBps: number) {
  const speed = speedBps > 0 ? " · " + (speedBps / 1024 / 1024).toFixed(2) + " MB/s" : "";
  const size = fmtMB(received) + (total ? " / " + fmtMB(total) : "") + speed;
  progress.set({ pct, size, installing: false });
}

/** MB/s 字节格式化（徽标 tooltip 用） */
function fmtMB(b: number): string {
  return `${(b / 1024 / 1024).toFixed(1)}MB`;
}

/**
 * 下载更新（只启动一次）。前台（dialog）：弹窗进度条，完成即自动安装重启；
 * 后台（background）：徽标显示进度，完成后徽标变「安装更新」由用户触发。
 * 前台进行中点「后台下载」仅切换 downloadPhase，本函数的回调据此切换 UI。
 */
async function startDownload(update: Update): Promise<void> {
  badgePhase = "downloading";
  downloadPct = 0;
  let received = 0;
  let total = 0;
  let speed = 0;
  let lastTick = performance.now();
  let lastReceived = 0;
  let lastBadgePct = -1;
  try {
    await update.download((event) => {
      if (event.event === "Started" && event.data.contentLength) {
        total = event.data.contentLength;
      } else if (event.event === "Progress" && event.data.chunkLength) {
        received += event.data.chunkLength;
        // 每 600ms 平滑一次速度，避免数字跳动
        const now = performance.now();
        if (now - lastTick > 600) {
          speed = ((received - lastReceived) / (now - lastTick)) * 1000;
          lastTick = now;
          lastReceived = received;
        }
        if (total > 0) {
          const pct = Math.min(100, Math.round((received / total) * 100));
          downloadPct = pct;
          if (downloadPhase === "dialog") {
            setDialogProgress(pct, received, total, speed);
          } else if (pct !== lastBadgePct) {
            lastBadgePct = pct;
            setBadge(`${pct}%`, `正在后台下载 v${update.version}（${pct}%）…`, "downloading");
          }
        }
      }
    });
    console.info(`[updater] v${update.version} 下载完成（${fmtMB(received)}）`);
    if (downloadPhase === "dialog") {
      // 前台完成：直接安装并重启（Windows 下 install 自动退出重启）
      progress.set({ ...progress.get(), pct: 100, installing: true });
      await update.install();
    } else {
      badgePhase = "ready";
      setBadge("安装更新", `v${update.version} 已下载完成，点击安装并重启应用`, "ready");
      toast(`v${update.version} 下载完成，点击右上角「安装更新」完成升级`, "success");
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn("[updater] 更新失败", msg);
    if (downloadPhase === "dialog") {
      // 前台失败：回到确认弹窗可重试
      toast(`更新下载失败: ${msg}`, "error");
      showUpdateBadge(update.version);
      closeDialog();
      void showUpdateDialog(update);
    } else {
      badgePhase = "notify";
      setBadge(`v${update.version}`, "下载失败，点击重试", "notify");
      toast(`更新下载失败: ${msg}`, "error");
    }
  }
}

/** 安装已下载的更新。Windows 下 install() 启动安装器后会自动退出并重启应用 */
async function installPendingUpdate(): Promise<void> {
  const update = pendingUpdate;
  if (!update) {
    return;
  }
  setBadge("安装中…", "正在安装更新，应用即将重启", "ready");
  try {
    await update.install();
  } catch (e) {
    badgePhase = "notify";
    setBadge(`v${update.version}`, "安装失败，点击重试", "notify");
    toast(`安装更新失败: ${e instanceof Error ? e.message : String(e)}`, "error");
  }
}
