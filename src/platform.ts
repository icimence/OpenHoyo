// 运行平台识别：安卓 WebView 使用应用导航、系统边距与触控尺寸
let mobile = false;

/** MainActivity 注入的 JS 接口（仅安卓） */
interface AndroidBridge {
  insets(): string;
  setLightBars?(light: boolean): void;
  moveToBack(): void;
  canInstallPackages(): boolean;
  openInstallSettings(): void;
  installApk(path: string): boolean;
  openNotificationSettings(): void;
}

function bridge(): AndroidBridge | undefined {
  return (window as unknown as { HoyoAndroid?: AndroidBridge }).HoyoAndroid;
}

/** 把原生层给出的系统栏边距写入 --safe-*（旧版 WebView 的 env(safe-area-inset-*) 恒为 0） */
function applyInsets(): void {
  const b = bridge();
  if (!b) {
    return;
  }
  try {
    const v = JSON.parse(b.insets()) as Record<"top" | "right" | "bottom" | "left", number> & { keyboard?: number };
    const root = document.documentElement.style;
    for (const side of ["top", "right", "bottom", "left"] as const) {
      root.setProperty(`--safe-${side}`, `${v[side] ?? 0}px`);
    }
    document.documentElement.dataset.ime = (v.keyboard ?? 0) > 0 ? "open" : "closed";
    root.setProperty("--keyboard-bottom", `${v.keyboard ?? 0}px`);
    if (v.keyboard && document.activeElement instanceof HTMLElement) {
      const field = document.activeElement;
      requestAnimationFrame(() => {
        if (!field.isConnected || document.activeElement !== field) return;
        const group = field.closest<HTMLElement>("[data-input-group]");
        const main = field.closest("main");
        if (group && main && group.offsetHeight + 32 <= main.clientHeight) {
          group.scrollIntoView({ block: "nearest" });
        } else field.scrollIntoView({ block: "nearest" });
      });
    }
  } catch (e) {
    console.warn(`[platform] 读取系统栏边距失败: ${String(e)}`);
  }
}

export function initPlatform(): void {
  mobile = /Android/i.test(navigator.userAgent);
  document.documentElement.dataset.platform = mobile ? "android" : "desktop";
  if (mobile) {
    applyInsets();
    window.addEventListener("hoyo-insets", applyInsets);
  }
}

export function isMobile(): boolean {
  return mobile;
}

export function syncSystemBars(light: boolean) {
  bridge()?.setLightBars?.(light);
}

/** 安卓：应用退到后台（首页按返回键） */
export function moveTaskToBack(): void {
  bridge()?.moveToBack();
}

/** 安卓：是否已允许本应用安装更新包（「安装未知应用」） */
export function canInstallPackages(): boolean {
  return bridge()?.canInstallPackages() ?? false;
}

/** 安卓：打开「安装未知应用」设置页；返回应用时触发 window 的 hoyo-resume 事件 */
export function openInstallSettings(): void {
  bridge()?.openInstallSettings();
}

/** 安卓：拉起系统安装器安装已下载的更新包 */
export function installApk(path: string): boolean {
  return bridge()?.installApk(path) ?? false;
}

export function openNotificationSettings(): void {
  console.info("[reminder] 打开系统通知设置");
  bridge()?.openNotificationSettings();
}
