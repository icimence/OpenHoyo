import { useEffect, useState } from "react";
import { CheckCircle2, Download, HardDrive } from "lucide-react";
import { api, errText, type GroupProgress, type ImageEstimate, type StaticGroupStatus } from "./api";
import { DownloadRow } from "./bg-tasks";
import { Button, Meter, Notice } from "./components";
import { fmtBytes } from "./static-res";
import "./image-download.css";

export function useImageEstimate(enabled: boolean, revision: unknown) {
  const [estimates, setEstimates] = useState<ImageEstimate[]>([]);
  const [error, setError] = useState("");
  const [force, setForce] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setError("");
    void api
      .staticEstimate()
      .then((rows) => {
        if (active) setEstimates(rows);
      })
      .catch((e) => {
        if (active) {
          console.warn("[static] 估算下载空间失败", errText(e));
          setError(errText(e));
        }
      });
    return () => {
      active = false;
    };
  }, [enabled, revision, force]);
  return { estimates, error, retry: () => setForce((f) => f + 1) };
}

export function groupSize(estimates: ImageEstimate[], key: string) {
  const g = estimates.find((e) => e.key === key);
  if (!g) return "";
  return (
    `${g.total.toLocaleString("zh-CN")} 张 · 约 ${fmtBytes(g.total_bytes)}` +
    (g.cached === g.total ? " · 已齐全" : g.cached ? ` · 已有 ${g.cached} 张` : "")
  );
}

export function SpaceEstimate({
  estimate,
  selected,
}: {
  estimate: ReturnType<typeof useImageEstimate>;
  selected: string[];
}) {
  const { estimates, error, retry } = estimate;
  if (error)
    return (
      <Notice error>
        暂时无法估算空间 · {error}{" "}
        <Button size="sm" onClick={retry}>
          重试
        </Button>
      </Notice>
    );
  if (!estimates.length)
    return (
      <p className="fd-caption" role="status">
        正在检查本地图片并估算空间…
      </p>
    );
  const rows = estimates.filter((e) => selected.includes(e.key));
  const total = estimates.reduce((n, e) => n + e.total_bytes, 0);
  const added = rows.reduce((n, e) => n + e.remaining_bytes, 0);
  const have = rows.reduce((n, e) => n + e.cached, 0);
  const count = rows.reduce((n, e) => n + e.total, 0);
  return (
    <div className="dl-overview" aria-live="polite">
      <div className="fd-row">
        <b>
          <HardDrive size={16} />
          预计新增占用
        </b>
        <strong>{fmtBytes(added)}</strong>
      </div>
      <Meter label="已保存的所选图片" value={have} max={count || 1} />
      <div className="fd-row fd-caption">
        <span>
          已保存 {have.toLocaleString("zh-CN")} / {count.toLocaleString("zh-CN")} 张
        </span>
        <span>全部约 {fmtBytes(total)}</span>
      </div>
      <p className="fd-caption">
        养成材料图标已内置，不占额外下载空间。头像和个人战绩图片大小以实际下载为准。
      </p>
    </div>
  );
}

export function DownloadProgress({
  groups,
  progress,
  busy,
}: {
  groups: StaticGroupStatus[];
  progress: Record<string, GroupProgress>;
  busy: boolean;
}) {
  const rows = groups.map((g) => progress[g.key]).filter(Boolean);
  const total = rows.reduce((n, p) => n + p.total, 0);
  const done = rows.reduce((n, p) => n + p.done, 0);
  const failed = rows.reduce((n, p) => n + p.failed, 0);
  const bytes = rows.reduce((n, p) => n + p.bytes, 0);
  const complete = !busy && rows.length === groups.length && rows.every((p) => p.state === "done");
  const cancelled = rows.some((p) => p.state === "cancelled");
  const title = busy
    ? total
      ? "正在下载"
      : "正在核对图片"
    : complete
      ? "下载完成"
      : cancelled
        ? "下载已停止"
        : "部分图片未完成";
  return (
    <div className="fd-stack dl-progress">
      <div className="dl-overview">
        <div className="fd-row">
          <b>
            {complete ? <CheckCircle2 size={16} /> : <Download size={16} />}
            {title}
          </b>
          <strong>{complete ? 100 : total ? Math.floor((done * 100) / total) : 0}%</strong>
        </div>
        <Meter label="图片下载总进度" value={complete && !total ? 1 : done} max={total || 1} />
        <div className="fd-row fd-caption">
          <span>
            {done.toLocaleString("zh-CN")} / {total.toLocaleString("zh-CN")} 张
          </span>
          <span>本次下载 {fmtBytes(bytes)}</span>
        </div>
      </div>
      {groups.map((g) => (
        <DownloadRow key={g.key} name={g.name} progress={progress[g.key]} />
      ))}
      {!busy && !complete && (
        <Notice error={failed > 0}>
          {failed ? `${failed} 张下载失败。` : ""}已保存的图片会保留，继续下载时将跳过完整文件。
        </Notice>
      )}
    </div>
  );
}
