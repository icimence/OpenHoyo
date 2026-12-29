import { listen } from "@tauri-apps/api/event";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/motion/popover";
import { store } from "./store";
import { Button, Loader, Meter } from "./components";
// 标题栏「后台任务」（对应原版 MainView 的 BackgroundActivity 按钮）：
// 只在确实有文件要下载时出现（悬停可看各资源组进度），结束即隐藏，并用 toast 告知结果；
// 本地已是最新的检查全程静默。只有用户选择"保存到本地"时后端才会下载，在线模式下始终不出现。
import { api, type GroupProgress } from "./api";
import { fmtBytes } from "./static-res";
import { toast } from "./ui";
import { navigate } from "./session";

interface Item {
  name: string;
  progress: GroupProgress;
}

const items = new Map<string, Item>();
let names = new Map<string, string>();
let running = false;
/** 本轮是否出现过真正需要下载的文件（一旦出现，整轮结束前保持可见） */
let sawWork = false;

const jobs = store<Item[]>([]);
export function useImageActivity() {
  return jobs.useValue();
}

export function DownloadRow({ name, progress: p }: { name: string; progress?: GroupProgress }) {
  const amount =
    p?.state === "done" ? 100 : p && p.total > 0 ? Math.min(100, Math.round((p.done * 100) / p.total)) : 0;
  return (
    <div className="grid gap-1.5">
      <div className="fd-row">
        <b>{name}</b>
        <small>{amount}%</small>
      </div>
      <Meter value={amount} max={100} label={name} />
      <small className="fd-caption">
        {p
          ? [
              p.total ? p.done + " / " + p.total : "",
              p.bytes ? fmtBytes(p.bytes) : "",
              p.message || (p.state === "done" ? "已完成" : ""),
            ]
              .filter(Boolean)
              .join(" · ") || "准备中…"
          : "等待中"}
      </small>
    </div>
  );
}

export function BackgroundTasks() {
  const data = jobs.useValue();
  return data.length ? (
    <Popover side="bottom" align="end" sideOffset={6}>
      <PopoverTrigger>
        <Button size="sm" variant="secondary">
          <Loader size={15} label="下载中" />
          后台任务
        </Button>
      </PopoverTrigger>
      <PopoverContent className="fd-stack w-80 max-w-[88vw] max-h-[70dvh] overflow-y-auto">
        <h3>图像资源下载</h3>
        {data.map((it) => (
          <DownloadRow key={it.progress.key} {...it} />
        ))}
        <Button variant="secondary" onClick={() => navigate("setting", { tab: "storage" })}>查看下载进度</Button>
      </PopoverContent>
    </Popover>
  ) : null;
}

function render() {
  const list = [...items.values()];
  sawWork ||= list.some((i) => i.progress.state === "running" && i.progress.total > i.progress.done);
  jobs.set(running && sawWork ? list : []);
}

/** 一轮下载结束：隐藏标题栏入口，有新增或失败时 toast 告知（无变化则静默） */
function finish(): void {
  const list = [...items.values()];
  items.clear();
  sawWork = false;
  render();
  const bytes = list.reduce((s, i) => s + i.progress.bytes, 0);
  const failed = list.reduce((s, i) => s + i.progress.failed, 0);
  if (list.some(i => i.progress.state === "cancelled")) {
    toast("下载已停止，已保存的图片可继续使用");
  } else if (failed > 0 || list.some(i => i.progress.state === "failed")) {
    toast(`${failed} 张图片未下载成功，请在设置中重试`, "info");
  } else if (bytes > 0) {
    toast(`图像资源已更新（新增 ${fmtBytes(bytes)}）`, "success");
  }
}

function upsert(p: GroupProgress, name?: string): void {
  items.set(p.key, { name: name ?? names.get(p.key) ?? items.get(p.key)?.name ?? "图像资源", progress: p });
}

export async function initBackgroundTasks(): Promise<void> {
  try {
    const status = await api.staticStatus();
    names = new Map(status.groups.map((g) => [g.key, g.name]));
    // 前端重载时恢复正在进行的任务
    const snap = await api.staticActivity();
    if (snap.downloading) {
      running = true;
      snap.items.forEach((i) => upsert(i, i.name));
      render();
    }
  } catch (e) {
    console.warn(`[bg-tasks] 初始化失败: ${String(e)}`);
  }
  await listen<GroupProgress>("static://progress", (ev) => {
    if (!running) {
      // 新一轮下载开始：清掉上一轮的结果
      running = true;
      sawWork = false;
      items.clear();
    }
    upsert(ev.payload);
    render();
  });
  await listen("static://idle", () => {
    running = false;
    finish();
  });
}
