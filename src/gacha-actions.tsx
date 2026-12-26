import { useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, errText, isApiError } from "./api";
import { Button, Checkbox, DigitSwap, Input, Loader, Meter, Portrait } from "./components";
import { poolName } from "./gacha-model";
import { openDialog, toast } from "./ui";
import { store } from "./store";
import { isMobile } from "./platform";

interface Progress {
  gacha_type: number;
  fetched: number;
  authkey_timeout: boolean;
  items: { name: string; rank_type: number }[];
}
interface ImportProgress {
  uid: string;
  processed: number;
  total: number;
}
type Reload = (uid?: string) => Promise<void>;

const progress = store<Progress | null>(null);
const imported = store<ImportProgress | null>(null);

function RefreshProgress() {
  const data = progress.useValue();
  return (
    <div className="fd-stack" role="status">
      <div className="fd-actions">
        <Loader size={20} label="正在获取" />
        {data?.authkey_timeout
          ? "链接已失效，请重新获取"
          : "正在获取" + (data ? poolName(data.gacha_type) : "祈愿记录")}
        {data && (
          <b>
            <DigitSwap value={data.fetched} /> 条
          </b>
        )}
      </div>
      <div className="fd-actions">
        {data?.items?.map((item, i) => (
          <Portrait key={i} name={item.name} rank={item.rank_type} item />
        ))}
      </div>
    </div>
  );
}

function ImportProgressView() {
  const data = imported.useValue();
  return (
    <div role="status" className="fd-stack">
      {data ? (
        <>
          <span>正在导入 UID {data.uid}</span>
          <Meter label="导入进度" value={data.processed} max={data.total} />
          <strong>
            {data.processed.toLocaleString()} / {data.total.toLocaleString()} 条
          </strong>
        </>
      ) : (
        <span>请选择要导入的 UIGF 文件…</span>
      )}
      <small>导入结束后将自动更新统计。重复的记录会跳过。</small>
    </div>
  );
}

let running = false;
export async function runRefresh(task: () => Promise<string>, reload: Reload) {
  if (running) return;
  running = true;
  progress.set(null);
  const dialog = openDialog("刷新祈愿记录", <RefreshProgress />, null, { cancelable: false });
  let unlisten: (() => void) | undefined;
  let uid: string | undefined;
  console.info("[gacha] 开始刷新记录");
  try {
    unlisten = await listen<Progress>("gacha://progress", (e) => progress.set(e.payload));
    uid = await task();
    console.info("[gacha] 刷新记录成功");
    toast("已刷新 UID " + uid + " 的祈愿记录", "success");
  } catch (e) {
    console.warn("[gacha] 刷新失败", isApiError(e) ? e.code : "unknown");
    toast(errText(e), "error");
  } finally {
    unlisten?.();
    dialog.close();
    running = false;
    await reload(uid);
  }
}

export async function importUigf(reload: Reload) {
  if (running) return;
  running = true;
  imported.set(null);
  const dialog = openDialog("导入 UIGF 记录", <ImportProgressView />, null, { cancelable: false });
  let unlisten: (() => void) | undefined;
  console.info("[gacha] 开始导入 UIGF");
  try {
    unlisten = await listen<ImportProgress>("uigf://progress", (e) => imported.set(e.payload));
    const report = await api.uigfImport();
    const sum = (key: "inserted" | "skipped" | "repaired") => report.accounts.reduce((n, a) => n + a[key], 0);
    const text = `导入完成，新增 ${sum("inserted")} 条，修复 ${sum("repaired")} 条，跳过 ${sum("skipped")} 条`;
    console.info("[gacha]", text);
    dialog.update({ body: "正在刷新统计…" });
    await reload(report.accounts.length === 1 ? report.accounts[0].uid : undefined);
    toast(text, "success");
  } catch (e) {
    if (isApiError(e) && e.code === -100) console.info("[gacha] 取消导入");
    else {
      console.warn("[gacha] 导入失败", errText(e));
      toast(errText(e), "error");
    }
  } finally {
    unlisten?.();
    running = false;
    dialog.close();
  }
}

export function ManualRefresh({ reload }: { reload: Reload }) {
  const [url, setUrl] = useState("");
  const [full, setFull] = useState(false);
  return (
    <form
      className="fd-stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (url.trim()) void runRefresh(() => api.gachaRefreshByManual(url.trim(), full), reload);
      }}
    >
      <Input
        label="祈愿记录页面 URL"
        type="password"
        autoComplete="off"
        placeholder="粘贴包含 authkey 的完整链接"
        value={url}
        onChange={setUrl}
      />
      <Checkbox
        label="全量刷新"
        description="忽略本地缓存，重新拉取全部记录"
        checked={full}
        onCheckedChange={setFull}
      />
      <small className="fd-caption">
        {isMobile()
          ? "可粘贴从电脑获取的链接，也可通过已登录的米游社账号刷新。"
          : "在游戏内打开祈愿记录后，可从网页缓存或浏览器历史获取链接。"}
        链接包含登录信息，请勿分享。
      </small>
      <Button type="submit" disabled={!url.trim()}>
        获取记录
      </Button>
    </form>
  );
}
