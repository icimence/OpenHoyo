import "./base.css";
import { createRoot } from "react-dom/client";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import { initFrontendLog } from "./log";
import { initPlatform, isMobile } from "./platform";
import { initTheme } from "./theme";
import { installImageFallback } from "./img";
import { errText } from "./api";
import { App } from "./app";
import { reloadUsers } from "./session";
import { toast } from "./ui";
import { initBackgroundTasks } from "./bg-tasks";
import { initChangelog } from "./changelog";
import { checkForUpdates } from "./updater";
import { initReminderLifecycle } from "./reminder-lifecycle";

initFrontendLog();
initPlatform();
initTheme();
installImageFallback();

window.addEventListener("error", (event) => {
  console.error("[ui] 页面异常", event.message);
  toast("页面出现异常，请重试或前往反馈中心", "error");
});

async function ready() {
  if (isTauri()) {
    void initChangelog();
    window.setTimeout(() => void checkForUpdates(true), 5000);
    await listen("users://changed", () => void reloadUsers()).catch((e) =>
      console.warn("[user] 注册账号监听失败", errText(e)),
    );
    await reloadUsers();
  }
}

// Windows 默认隐藏窗口。React 首次提交后显示，保留初始化异常时的兜底。
const win = isTauri() && !isMobile() ? getCurrentWindow() : undefined;
const fallback = win && window.setTimeout(() => void win.show(), 3000);
function mounted() {
  if (win) void win.show().then(() => clearTimeout(fallback));
}
function storageReady() {
  initReminderLifecycle();
  void initBackgroundTasks().catch((e) => console.warn("[bg-tasks] 监听下载进度失败", errText(e)));
}
createRoot(document.getElementById("app")!).render(
  <App onStorageReady={storageReady} onMount={mounted} onReady={ready} />,
);
