// 前端日志桥：console.* → 后端日志文件（%LOCALAPPDATA%/com.learnrepo.hoyoauth/logs/）
//
// 方向说明：@tauri-apps/plugin-log 的 attachConsole 是「后端→前端」方向（把 Rust 日志
// 打到 webview 控制台），把前端日志写进文件必须调用它的 info/warn/error 函数。
// 这里挂接 console.info/warn/error 统一转发，业务代码只需照常 console.info(...)。
//
// 注意：不要同时调用 attachConsole——那会把后端日志回显到 console。万一被回显，
// 回显内容以本桥加的 [js] 前缀开头，会被直接丢弃，不会形成回环。

type Level = "info" | "warn" | "error";

const LEVELS: readonly Level[] = ["info", "warn", "error"];

type Sink = (level: Level, line: string) => Promise<void>;

const pluginSink: Sink = async (level, line) => {
  const plug = await import("@tauri-apps/plugin-log");
  await plug[level](line);
};

// 转发串行排队：写一条日志要等一次 IPC 往返，期间到达的日志排队等待。
// 不能用「正在转发就丢弃」的开关——同一步内的连续日志会只剩第一条，报错往往正是这样丢的。
let queue: Promise<void> = Promise.resolve();

function forward(sink: Sink, level: Level, text: string): void {
  queue = queue
    .then(() => sink(level, `[js] ${text}`))
    .catch(() => {
      // 插件不可用（如单元测试环境）时静默
    });
}

function fmt(args: unknown[]): string {
  return args
    .map((a) => {
      if (typeof a === "string") return a;
      if (a instanceof Error) return `${a.message}`;
      try {
        return JSON.stringify(a);
      } catch {
        return String(a);
      }
    })
    .join(" ");
}

// 错误对象有时会把完整 URL 或请求头带回前端。输出前在桥的两端统一兜底。
function safeLine(input: string) {
  return input
    .replace(/((?:[a-z][a-z\d+.-]*:\/\/|\/)[^\s?#"'<>]+)\?[^\s"'<>]*/gi, "$1")
    .replace(/(["']?\b(?:cookie|set-cookie|stoken|ltoken|cookie_token|authkey|device_fp|fingerprint|x-rpc-device_fp)\b["']?\s*[:=]\s*).*/gi, "$1[已隐藏]");
}

/**
 * 把 target 的 info/warn/error 挂接到日志文件。
 * 返回的函数等待已排队的日志全部写出（测试用）。
 */
export function bridgeConsole(
  target: Pick<Console, "info" | "warn" | "error">,
  sink: Sink = pluginSink,
): () => Promise<void> {
  for (const level of LEVELS) {
    const orig = target[level].bind(target);
    target[level] = (...args: unknown[]) => {
      const raw = fmt(args);
      const text = safeLine(raw);
      if (text === raw) orig(...args);
      else orig(text);
      if (!text.startsWith("[js] ")) forward(sink, level, text);
    };
  }
  return () => queue;
}

/** 在 main() 最早期调用：此后所有 console.info/warn/error 都会进入日志文件 */
export function initFrontendLog(): void {
  bridgeConsole(console);
  console.info("前端日志桥已挂接");
}
