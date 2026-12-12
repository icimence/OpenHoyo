import "./style.css";
import "./common.css";
import "./shadcn.css";
import "./guide.css";
import "./gacha.css";
import "./settings.css";
import "./dailynote.css";
import "./chronicle.css";
import "./home.css";
import "./mobile.css";
import "./reminders.css";
import { initReminderLifecycle } from "./reminders";
import { api, errText, type CaptchaRisk, type UserDto } from "./api";
import { renderGachaPage } from "./gacha";
import { geetestVerify } from "./geetest";
import { currentRoleOf, selectRole } from "./role";
import {
  closeDialog,
  onDialogCancel,
  onDialogOk,
  openDialog,
  runWithOkGuard,
  setOkEnabled,
  setStatus,
  toast,
} from "./ui";
import { checkForUpdates, initUpdateBadge } from "./updater";
import { initChangelog } from "./changelog";
import { initTheme, renderSettingsPage } from "./settings";
import { renderAvatarPropertyPage } from "./avatarproperty";
import { renderDailyNotePage } from "./dailynote";
import { renderAbyssPage, renderHardChallengePage, renderTheaterPage } from "./chronicle";
import { abandonActiveGeetest } from "./verify";
import { closeFlyout } from "./flyout";
import { runGuideIfNeeded } from "./guide";
import { initPlatform, isMobile, moveTaskToBack } from "./platform";
import { initBackgroundTasks } from "./bg-tasks";
import { img, installImageFallback } from "./img";
import { renderHomePage, type HomeNavigation } from "./home";

// ---------------------------------------------------------------------------
// 导航定义（对应原版 MainView.xaml 的 NavigationView 项与分组）
// ---------------------------------------------------------------------------

interface NavItem {
  id: string;
  label: string;
  /** 内联 SVG symbol id（设置项等无原版资源时使用） */
  icon: string;
  /** 米哈游原版导航图标（public/icons/nav，源自胡桃 Resource/Navigation） */
  iconImg?: string;
  group?: string;
}

const NAV_ITEMS: NavItem[] = [
  { id: "announcement", label: "主页", icon: "i-home", iconImg: "/icons/nav/Announcement.png" },
  { id: "gachalog", label: "祈愿记录", icon: "i-gacha", iconImg: "/icons/nav/GachaLog.png", group: "工具" },
  { id: "dailynote", label: "实时便笺", icon: "i-dailynote", iconImg: "/icons/nav/DailyNote.png", group: "工具" },
  { id: "avatarproperty", label: "我的角色", icon: "i-avatarprop", iconImg: "/icons/nav/AvatarProperty.png", group: "工具" },
  { id: "cultivation", label: "养成计划", icon: "i-cultivation", iconImg: "/icons/nav/Cultivation.png", group: "工具" },
  { id: "spiralabyss", label: "深境螺旋", icon: "i-abyss", iconImg: "/icons/nav/SpiralAbyss.png", group: "周期" },
  { id: "rolecombat", label: "幻想真境剧诗", icon: "i-rolecombat", iconImg: "/icons/nav/RoleCombat.png", group: "周期" },
  { id: "hardchallenge", label: "幽境危战", icon: "i-hardchallenge", iconImg: "/icons/nav/HardChallenge.png", group: "周期" },
];

/** 设置项不在菜单列表里：对应 NavigationView.SettingsItem，固定在 PaneFooter（用户区）下方 */
const SETTINGS_ITEM: NavItem = { id: "setting", label: "设置", icon: "i-setting" };

let currentPage = "announcement";
let disposePage: (() => void) | undefined;
let gachaIntent: HomeNavigation | undefined;
let users: UserDto[] = [];
let currentUserId: number | null = null;
/** 本次启动已自动补拉过游戏内头像的角色（避免每次打开用户菜单都重复请求） */
const avatarAutoTried = new Set<string>();
/** 刚刷新完头像的角色：鼠标移出前不再显示悬停刷新层，免得新头像仍被遮住 */
const avatarJustRefreshed = new Set<string>();

// ---------------------------------------------------------------------------
// 工具函数
// ---------------------------------------------------------------------------

function esc(s: string): string {
  const d = document.createElement("div");
  d.textContent = s;
  return d.innerHTML;
}


function currentUser(): UserDto | undefined {
  return users.find((u) => u.id === currentUserId) ?? users[0];
}

function avatarHtml(u: UserDto, mini = false): string {
  const cls = mini ? "mini-avatar" : "avatar";
  const initial = esc((u.nickname ?? u.mid).slice(0, 1).toUpperCase());
  if (u.avatar) {
    // 米游社头像是透明底 PNG：加载成功后去掉占位底色与首字母（has-img）。
    // 容器重渲染（登录成功后会连续刷新）会摘下尚未加载完的图片，此时 parentElement 为 null，必须可选链
    return `<div class="${cls}"><span class="initial">${initial}</span><img src="${esc(img(u.avatar))}" loading="lazy" onload="this.parentElement?.classList.add('has-img')" onerror="this.remove()"/></div>`;
  }
  return `<div class="${cls}"><span class="initial">${initial}</span></div>`;
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
}

// ---------------------------------------------------------------------------
// 侧边栏渲染与路由
// ---------------------------------------------------------------------------

function navItemHtml(item: NavItem, implemented: Set<string>): string {
  return (
    `<button class="nav-item ${item.id === currentPage ? "active" : ""} ${implemented.has(item.id) ? "" : "disabled"}" data-page="${item.id}">` +
    (item.iconImg
      ? `<img class="nav-icon" src="${item.iconImg}" alt="" onerror="this.outerHTML='<svg><use href=\\'#${item.icon}\\'</svg>'"/>`
      : `<svg><use href="#${item.icon}"/></svg>`) +
    `<span>${esc(item.label)}</span></button>`
  );
}

function renderNav(): void {
  const holder = document.getElementById("nav-items")!;
  const html: string[] = [];
  let lastGroup: string | undefined;
  const implemented = new Set(["announcement", "gachalog", "setting", "dailynote", "avatarproperty", "spiralabyss", "rolecombat", "hardchallenge"]);
  for (const item of NAV_ITEMS) {
    if (item.group && item.group !== lastGroup) {
      html.push(`<div class="nav-group-header">${esc(item.group)}</div>`);
    }
    lastGroup = item.group;
    html.push(navItemHtml(item, implemented));
  }
  holder.innerHTML = html.join("");
  document.getElementById("nav-settings")!.innerHTML = navItemHtml(SETTINGS_ITEM, implemented);

  document.querySelectorAll<HTMLButtonElement>("#nav-items .nav-item, #nav-settings .nav-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      currentPage = btn.dataset.page!;
      renderNav();
      renderPage();
      closeDrawer();
    });
  });
  updateAppbarTitle();
}

// ---------------------------------------------------------------------------
// 安卓：抽屉导航（侧边栏变为左侧滑出抽屉，顶栏显示当前页标题）
// ---------------------------------------------------------------------------

function updateAppbarTitle(): void {
  const el = document.getElementById("appbar-title");
  if (el) {
    el.textContent = (NAV_ITEMS.find((n) => n.id === currentPage) ?? SETTINGS_ITEM).label;
  }
}

function openDrawer(): void {
  document.body.classList.add("drawer-open");
}

function closeDrawer(): void {
  document.body.classList.remove("drawer-open");
}

/**
 * 安卓返回键（系统手势 / 导航键）：依次关闭弹层 → 对话框 → 用户菜单 → 抽屉 → 回到首页，
 * 已在首页时退到后台。注册监听后 Tauri 不再自行 goBack/退出，完全由这里决定。
 */
async function initMobileBack(): Promise<void> {
  const { onBackButtonPress } = await import("@tauri-apps/api/app");
  await onBackButtonPress(() => {
    const dialog = document.getElementById("dialog-layer");
    const flyout = document.getElementById("user-flyout");
    if (document.querySelector(".flyout")) {
      closeFlyout();
    } else if (dialog && !dialog.classList.contains("hidden")) {
      // 有取消按钮才允许返回键关闭（不可取消的进度对话框保持）
      document.getElementById("dialog-cancel")?.click();
    } else if (document.querySelector(".guide-layer")) {
      // 首次启动引导期间不切页
      moveTaskToBack();
    } else if (flyout && !flyout.classList.contains("hidden")) {
      hideFlyout();
    } else if (document.body.classList.contains("drawer-open")) {
      closeDrawer();
    } else if (currentPage !== "announcement") {
      currentPage = "announcement";
      renderNav();
      renderPage();
    } else {
      moveTaskToBack();
    }
  });
}

function renderPage(): void {
  abandonActiveGeetest();
  disposePage?.();
  disposePage = undefined;
  const content = document.getElementById("content")!;
  console.info(`[nav] 进入页面: ${currentPage}`);
  // 页面级布局修饰（如我的角色的全幅布局）只对所属页面生效
  content.className = "content";
  content.dataset.page = currentPage;
  content.scrollTop = 0;
  closeFlyout();
  if (currentPage === "announcement") {
    disposePage = renderHomePage(content, {
      user: currentUser(),
      navigate: target => {
        currentPage = target.page;
        gachaIntent = target.page === "gachalog" ? target : undefined;
        renderNav(); renderPage(); closeDrawer();
      },
      login: () => { hideFlyout(); openQrDialog(); },
      roleChanged: () => { renderFooterUser(); renderPage(); },
    });
  } else if (currentPage === "gachalog") {
    const cur = currentUser();
    renderGachaPage(content, {
      currentUser: cur
        ? {
            id: cur.id,
            isOversea: cur.is_oversea,
            gameUid: currentRoleOf(cur)?.game_uid ?? null,
          }
        : null,
      initialAction: gachaIntent?.action,
      archiveUid: gachaIntent?.archiveUid,
    });
    gachaIntent = undefined;
  } else if (currentPage === "setting") {
    void renderSettingsPage(content, currentUser());
  } else if (currentPage === "dailynote") {
    disposePage = renderDailyNotePage(content, currentUser(), () => {
      localStorage.setItem("hoyo-settings-tab", "reminders");
      currentPage = "setting"; renderNav(); renderPage();
    });
  } else if (currentPage === "avatarproperty") {
    renderAvatarPropertyPage(content, currentUser());
  } else if (currentPage === "spiralabyss") {
    renderAbyssPage(content, currentUser());
  } else if (currentPage === "rolecombat") {
    renderTheaterPage(content, currentUser());
  } else if (currentPage === "hardchallenge") {
    renderHardChallengePage(content, currentUser());
  } else {
    const item = NAV_ITEMS.find((n) => n.id === currentPage) ?? SETTINGS_ITEM;
    content.innerHTML = `
      <div class="placeholder-page">
        <div class="placeholder-card">
          <svg><use href="#i-unimplemented"/></svg>
          <div class="title">${esc(item.label)} · 未实现</div>
          <div class="desc">本复刻版已实现：用户登录 · 祈愿记录</div>
        </div>
      </div>`;
  }
}

// ---------------------------------------------------------------------------
// 用户账号卡片操作（用户页与左下角浮窗共用）
// ---------------------------------------------------------------------------

async function handleCardAction(act: string, id: number, btn?: HTMLButtonElement): Promise<void> {
  const u = users.find((x) => x.id === id);
  if (!u) {
    return;
  }
  try {
    if (act === "copy") {
      const cookie = await api.exportUserCookies(id);
      await copyText(cookie);
      toast(`已复制 ${u.nickname ?? u.mid} 的 Cookie`, "success");
    } else if (act === "refresh") {
      if (btn) {
        btn.disabled = true;
      }
      await api.refreshCookieToken(id);
      toast("刷新 CookieToken 成功", "success");
      await reload();
    } else if (act === "remove") {
      await api.removeUser(id);
      if (currentUserId === id) {
        currentUserId = null;
      }
      toast("已移除用户", "success");
      await reload();
    }
  } catch (e) {
    toast(errText(e), "error");
    if (btn) {
      btn.disabled = false;
    }
  }
}

// ---------------------------------------------------------------------------
// 左下角用户菜单（对应原版 UserView 的 Flyout 结构与文案）
// ---------------------------------------------------------------------------

function renderFooterUser(): void {
  const cur = currentUser();
  const nickEl = document.getElementById("footer-nickname")!;
  const avatarEl = document.getElementById("footer-avatar")!;

  if (cur) {
    nickEl.textContent = cur.nickname ?? "未知昵称";
    const initial = esc((cur.nickname ?? cur.mid).slice(0, 1).toUpperCase());
    // 与原版 UserView 一致：侧边栏按钮展示米游社账号头像（PersonPicture），游戏内头像只在角色列表中展示
    avatarEl.innerHTML = cur.avatar
      ? `<span class="initial">${initial}</span><img src="${esc(img(cur.avatar))}" loading="lazy" onload="this.parentElement?.classList.add('has-img')" onerror="this.remove()"/>`
      : `<span class="initial">${initial}</span>`;
  } else {
    nickEl.textContent = "尚未登录";
    avatarEl.textContent = "-";
  }
}

function renderUserFlyout(): void {
  const flyout = document.getElementById("user-flyout")!;
  const cur = currentUser();

  // ---- 左栏：品牌登录入口（二级展开）+ 当前用户操作 ----
  const left = `
    <div class="flyout-left">
      <button class="flyout-item flyout-brand" data-expand="sub-cn">
        <span class="brand-logo brand-cn">米</span>米游社<svg class="chevron sub-chev"><use href="#i-chevron"/></svg>
      </button>
      <div class="flyout-sub hidden" id="sub-cn">
        <button class="flyout-item" data-login="qr"><svg><use href="#i-qr"/></svg>扫码登录</button>
        <button class="flyout-item" data-login="captcha"><svg><use href="#i-phone"/></svg>手机验证码</button>
        <button class="flyout-item" data-login="cookie-cn"><svg><use href="#i-keyboard"/></svg>手动输入</button>
      </div>
      <div class="flyout-sep"></div>
      <div class="flyout-section center">当前用户</div>
      <button class="flyout-item" data-unimpl="旅行工具"><svg><use href="#i-launch"/></svg>旅行工具</button>
      <button class="flyout-item" data-check-update><svg><use href="#i-refresh"/></svg>检查更新</button>
      <button class="flyout-item" data-act="refresh" ${cur ? "" : "disabled"}><svg><use href="#i-refresh"/></svg>刷新 Cookie</button>
    </div>`;

  // ---- 右栏：未登录显示提示，已登录显示角色 + 用户列表 ----
  let right: string;
  if (!cur) {
    right = `<div class="flyout-right"><div class="flyout-empty">请先登录</div></div>`;
  } else {
    const roleRows = cur.game_roles
      .map(
        (r) => `
        <div class="role-row${r.game_uid === currentRoleOf(cur)?.game_uid ? " selected" : ""}" data-role="${esc(r.game_uid)}">
          <div class="role-avatar${avatarJustRefreshed.has(r.game_uid) ? " rested" : ""}">
            ${r.avatar ? `<img src="${esc(img(r.avatar))}" loading="lazy" onerror="this.remove()"/>` : ""}
            <button class="role-avatar-refresh" data-refresh-role="${esc(r.game_uid)}" title="刷新游戏内头像"><svg><use href="#i-refresh"/></svg></button>
          </div>
          <div class="role-text">
            <div class="role-name">${esc(r.nickname)}</div>
            <div class="role-desc">${esc(r.game_uid)} · ${esc(r.region_name)} · Lv.${r.level}</div>
          </div>
        </div>`,
      )
      .join("");

    const userRows = users
      .map(
        (u) => `
        <div class="flyout-user-row ${u.id === currentUserId ? "current" : ""}" data-id="${u.id}">
          ${avatarHtml(u, true)}
          <span class="name">${esc(u.nickname ?? u.mid)}</span>
          ${u.is_oversea ? '<span class="badge">HoYoLAB</span>' : ""}
          <span class="row-btns">
            <button data-act="copy" data-id="${u.id}" title="复制 Cookie"><svg><use href="#i-copy"/></svg></button>
            <button data-act="remove" data-id="${u.id}" title="移除用户"><svg><use href="#i-delete"/></svg></button>
          </span>
        </div>`,
      )
      .join("");

    right = `
      <div class="flyout-right">
        ${cur.game_roles.length > 0 ? `<div class="flyout-section">角色</div>${roleRows}<div class="flyout-sep"></div>` : ""}
        <div class="flyout-section">用户</div>
        ${userRows}
      </div>`;
  }

  flyout.innerHTML = `<div class="flyout-cols">${left}${right}</div>`;

  // 品牌入口：展开/收起二级菜单
  flyout.querySelectorAll<HTMLButtonElement>("[data-expand]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const sub = flyout.querySelector<HTMLDivElement>(`#${btn.dataset.expand!}`)!;
      sub.classList.toggle("hidden");
      btn.querySelector(".sub-chev")!.classList.toggle("open");
    });
  });

  // 登录入口
  flyout.querySelectorAll<HTMLButtonElement>("[data-login]").forEach((btn) => {
    btn.addEventListener("click", () => {
      hideFlyout();
      const kind = btn.dataset.login!;
      if (kind === "qr") {
        openQrDialog();
      } else if (kind === "captcha") {
        openCaptchaDialog();
      } else {
        openCookieDialog(false);
      }
    });
  });

  // 未实现入口（旅行工具）
  flyout.querySelectorAll<HTMLButtonElement>("[data-unimpl]").forEach((btn) => {
    btn.addEventListener("click", () => {
      hideFlyout();
      toast(`${btn.dataset.unimpl!} · 未实现`, "info");
    });
  });

  // 检查更新
  flyout.querySelector<HTMLButtonElement>("[data-check-update]")?.addEventListener("click", () => {
    hideFlyout();
    void checkForUpdates(false);
  });

  // 刷新 Cookie（当前用户）
  flyout.querySelector<HTMLButtonElement>('[data-act="refresh"]')?.addEventListener("click", () => {
    if (!cur) {
      return;
    }
    hideFlyout();
    void handleCardAction("refresh", cur.id);
  });

  // 用户行悬停按钮：复制/移除
  flyout.querySelectorAll<HTMLButtonElement>(".row-btns button").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      void handleCardAction(btn.dataset.act!, Number(btn.dataset.id!), btn);
    });
  });

  // 用户行点击：切换当前用户
  flyout.querySelectorAll<HTMLElement>(".flyout-user-row").forEach((row) => {
    row.addEventListener("click", () => {
      currentUserId = Number(row.dataset.id);
      renderUserFlyout();
      renderFooterUser();
      renderPage();
    });
  });

  // 角色头像悬停刷新（对应 UserGameRole.RefreshProfilePictureCommand）
  const refreshAvatar = (btn: HTMLButtonElement, silent: boolean): void => {
    if (!cur) {
      return;
    }
    btn.disabled = true;
    btn.classList.add("spinning");
    void api
      .refreshRoleAvatar(cur.id, btn.dataset.refreshRole!)
      .then((updated) => {
        users = users.map((u) => (u.id === updated.id ? updated : u));
        avatarJustRefreshed.add(btn.dataset.refreshRole!);
        renderUserFlyout();
      })
      .catch((e: unknown) => {
        if (!silent) {
          toast(`头像刷新失败: ${errText(e)}`, "error");
        }
        btn.disabled = false;
        btn.classList.remove("spinning");
      });
  };
  flyout.querySelectorAll<HTMLButtonElement>("[data-refresh-role]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      refreshAvatar(btn, false);
    });
  });
  flyout.querySelectorAll<HTMLElement>(".role-avatar.rested").forEach((el) => {
    el.addEventListener("mouseleave", () => {
      el.classList.remove("rested");
      avatarJustRefreshed.delete(el.querySelector<HTMLElement>("[data-refresh-role]")?.dataset.refreshRole ?? "");
    });
  });
  // 还没有游戏内头像的角色：打开菜单时自动补拉一次（每个角色每次启动只试一次，失败静默）
  if (cur) {
    for (const r of cur.game_roles) {
      if (!r.avatar && !avatarAutoTried.has(r.game_uid)) {
        avatarAutoTried.add(r.game_uid);
        const btn = flyout.querySelector<HTMLButtonElement>(`[data-refresh-role="${CSS.escape(r.game_uid)}"]`);
        if (btn) {
          refreshAvatar(btn, true);
        }
      }
    }
  }

  // 角色行点击：切换选中角色（视觉态）
  flyout.querySelectorAll<HTMLElement>(".role-row").forEach((row) => {
    row.addEventListener("click", () => {
      const uid = row.dataset.role ?? "";
      if (cur && currentRoleOf(cur)?.game_uid !== uid && selectRole(cur, uid)) {
        hideFlyout();
        // 选中角色是本地状态，立即重建页面；不要等待 listUsers 网络/IPC。
        renderFooterUser();
        renderPage();
        toast("已切换当前角色", "success");
      } else {
        hideFlyout();
      }
    });
  });
}

function showFlyout(): void {
  renderUserFlyout();
  document.getElementById("user-flyout")!.classList.remove("hidden");
}

function hideFlyout(): void {
  document.getElementById("user-flyout")!.classList.add("hidden");
}

// ---------------------------------------------------------------------------
// 扫码登录（对应原版 UserQRCodeDialog）
// ---------------------------------------------------------------------------

let qrTimer: number | undefined;

function stopQrPolling(): void {
  window.clearInterval(qrTimer);
  qrTimer = undefined;
}

async function refreshQr(): Promise<void> {
  setStatus("正在生成二维码…");
  const created = await api.qrCreate();
  const holder = document.getElementById("qr-holder");
  if (holder) {
    holder.innerHTML = created.svg;
  }
  setStatus("请使用米游社 App 扫码");

  stopQrPolling();
  qrTimer = window.setInterval(() => {
    void pollQr(created.ticket);
  }, 3000);
}

async function pollQr(ticket: string): Promise<void> {
  let poll;
  try {
    poll = await api.qrPoll(ticket);
  } catch (e) {
    stopQrPolling();
    toast(errText(e), "error");
    return;
  }

  switch (poll.status) {
    case "Init":
      setStatus("等待扫码…");
      return;
    case "Scanned":
      setStatus("已扫码，请在手机上确认");
      return;
    case "Expired":
      stopQrPolling();
      void refreshQr().catch((e: unknown) => toast(errText(e), "error"));
      return;
    case "Confirmed":
      stopQrPolling();
      closeDialog();
      if (poll.user) {
        currentUserId = poll.user.id;
      }
      toast(`已添加用户 ${poll.user?.nickname ?? ""}`, "success");
      await reload();
      return;
  }
}

function openQrDialog(): void {
  openDialog("扫码登录", '<div id="qr-holder" class="qr-holder"></div>', null);
  onDialogCancel(() => {
    stopQrPolling();
    closeDialog();
  });
  refreshQr().catch((e: unknown) => {
    toast(errText(e), "error");
    closeDialog();
  });
}

// ---------------------------------------------------------------------------
// 手机验证码登录（对应原版 UserMobileCaptchaDialog）
// ---------------------------------------------------------------------------

/** 触发极验风控时的处理：弹滑块 → 组 aigis 头（sessionId;base64(三件套)） */
async function solveGeetestRisk(risk: CaptchaRisk): Promise<string> {
  const validate = await geetestVerify(risk.gt, risk.challenge);
  // 内容为 ASCII，btoa 即可；回传格式与原版 TryVerifyAigisSessionAsync 一致
  return `${risk.session_id};${btoa(JSON.stringify(validate))}`;
}

function openCaptchaDialog(): void {
  openDialog(
    "手机验证码",
    `
    <label>手机号
      <input id="cap-mobile" type="tel" placeholder="11 位手机号" maxlength="11"/>
    </label>
    <div class="captcha-row">
      <label>验证码
        <input id="cap-code" type="text" placeholder="短信验证码" maxlength="6"/>
      </label>
      <button id="cap-send">发送验证码</button>
    </div>
    <p class="hint">首次使用建议扫码登录；短信发送可能要求人机验证</p>`,
    "登录",
  );

  let actionType = "";
  // 通过人机验证后获得，重发/登录时带上（米哈游 X-Rpc-Aigis 头）
  let aigis: string | null = null;

  document.getElementById("cap-send")!.addEventListener("click", () => {
    void (async () => {
      const mobile = (document.getElementById("cap-mobile") as HTMLInputElement).value.trim();
      if (!/^\d{11}$/.test(mobile)) {
        toast("请输入 11 位手机号", "error");
        return;
      }
      setStatus("正在发送验证码…");
      try {
        let r = await api.captchaSend(mobile, aigis ?? undefined);
        if (r.status === "risk") {
          setStatus("需要人机验证，请完成滑块验证…");
          aigis = await solveGeetestRisk(r);
          setStatus("验证通过，正在发送验证码…");
          r = await api.captchaSend(mobile, aigis);
          if (r.status === "risk") {
            throw new Error("人机验证未通过，请稍后重试");
          }
        }
        actionType = r.action_type;
        setStatus(`验证码已发送（${r.countdown}s 内有效）`);
      } catch (e) {
        setStatus("");
        toast(errText(e), "error");
      }
    })();
  });

  onDialogOk(() =>
    runWithOkGuard(async () => {
      const mobile = (document.getElementById("cap-mobile") as HTMLInputElement).value.trim();
      const code = (document.getElementById("cap-code") as HTMLInputElement).value.trim();
      if (!actionType) {
        throw new Error("请先发送验证码");
      }
      setStatus("正在登录…");
      let r = await api.captchaLogin(mobile, code, actionType, aigis ?? undefined);
      if (r.status === "risk") {
        setStatus("需要人机验证，请完成滑块验证…");
        aigis = await solveGeetestRisk(r);
        setStatus("验证通过，正在登录…");
        r = await api.captchaLogin(mobile, code, actionType, aigis);
        if (r.status === "risk") {
          throw new Error("人机验证未通过，请稍后重试");
        }
      }
      closeDialog();
      currentUserId = r.user.id;
      toast(`已添加用户 ${r.user.nickname ?? ""}`, "success");
      await reload();
    }),
  );
  onDialogCancel(closeDialog);
}

// ---------------------------------------------------------------------------
// 手动输入 Cookie（对应原版 UserDialog）
// ---------------------------------------------------------------------------

function openCookieDialog(isOversea: boolean): void {
  openDialog(
    isOversea ? "手动输入 · HoYoLAB" : "手动输入 · 米游社",
    `
    <label>Cookie 字符串
      <textarea id="ck-raw" rows="6" placeholder="粘贴包含 stuid/stoken/mid 的 Cookie，例如：stuid=xxx;stoken=xxx;mid=xxx"></textarea>
    </label>
    <p class="hint">仅支持包含 SToken 的 Cookie，它是后续刷新其它凭证的根凭证</p>`,
    "添加",
  );

  const raw = document.getElementById("ck-raw") as HTMLTextAreaElement;
  raw.addEventListener("input", () => {
    setOkEnabled(raw.value.trim().length > 0);
  });
  setOkEnabled(false);

  onDialogOk(() =>
    runWithOkGuard(async () => {
      setStatus("正在验证并初始化凭证链…");
      const user = await api.cookieLogin(raw.value.trim(), isOversea);
      closeDialog();
      currentUserId = user.id;
      toast(`已添加用户 ${user.nickname ?? ""}`, "success");
      await reload();
    }),
  );
  onDialogCancel(closeDialog);
}

// ---------------------------------------------------------------------------
// 数据加载
// ---------------------------------------------------------------------------

async function reload(): Promise<void> {
  users = await api.listUsers();
  if (currentUserId === null || !users.some((u) => u.id === currentUserId)) {
    currentUserId = users[0]?.id ?? null;
  }
  renderFooterUser();
  renderPage();
}

// ---------------------------------------------------------------------------
// 入口：窗口控制 + 导航 + 事件
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  // 平台判定最先执行：决定后续用桌面还是手机布局
  initPlatform();
  // 尽早恢复主题，避免首帧闪烁暗色
  initTheme();
  // 本地图像通道失败时自动直连官方地址（必须先于任何页面渲染）
  installImageFallback();

  // console.* → 后端日志文件（反馈中心采集用；不要改用 attachConsole，方向相反）
  const { initFrontendLog } = await import("./log");
  initFrontendLog();
  initReminderLifecycle();

  // 新版本首次启动展示更新说明（失败静默）
  void initChangelog();

  // 渲染异常直接显示在页面上，避免静默失败导致"某个控件不见了"却无从排查
  window.addEventListener("error", (ev) => {
    const el = document.getElementById("toast");
    if (el) {
      el.textContent = `页面错误: ${ev.message}`;
      el.className = "toast error";
      window.setTimeout(() => el.classList.add("hidden"), 6000);
    }
    console.error("页面错误:", ev.message);
  });

  initUpdateBadge();
  void initBackgroundTasks();
  let showWindow = (): void => undefined;
  if (isMobile()) {
    // 安卓没有窗口控制：标题栏变为顶部应用栏（抽屉按钮 + 页面标题）
    document.getElementById("nav-toggle")!.addEventListener("click", openDrawer);
    document.getElementById("nav-scrim")!.addEventListener("click", closeDrawer);
    void initMobileBack().catch((e: unknown) => console.warn(`[platform] 返回键监听注册失败: ${errText(e)}`));
  } else {
    // 标题栏窗口控制
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    const win = getCurrentWindow();
    showWindow = () => void win.show();
    // 窗口初始隐藏（tauri.conf visible:false）以消除启动白屏；万一初始化异常，3 秒兜底强制显示
    window.setTimeout(showWindow, 3000);
    document.getElementById("win-min")!.addEventListener("click", () => {
      void win.minimize();
    });
    document.getElementById("win-max")!.addEventListener("click", () => {
      void win.toggleMaximize();
    });
    document.getElementById("win-close")!.addEventListener("click", () => {
      void win.close();
    });
  }

  // 导航与用户菜单
  renderNav();
  // 导航骨架已渲染，显示窗口（消除启动白屏；visible:false 起）
  showWindow();

  // 首次启动引导（数据文件夹 + 图像资源），完成前不加载主界面数据
  await runGuideIfNeeded();
  document.getElementById("user-menu-btn")!.addEventListener("click", () => {
    const el = document.getElementById("user-flyout")!;
    if (el.classList.contains("hidden")) {
      showFlyout();
    } else {
      hideFlyout();
    }
  });
  document.addEventListener("click", (ev) => {
    const target = ev.target as HTMLElement;
    if (!target.closest(".nav-footer")) {
      hideFlyout();
    }
  });

  // 启动 5 秒后静默检查更新（不阻塞首屏）
  window.setTimeout(() => {
    void checkForUpdates(true);
  }, 5000);

  // 后端广播（启动懒刷新等）后统一重载
  const { listen } = await import("@tauri-apps/api/event");
  await listen("users://changed", () => {
    void reload().catch((e: unknown) => toast(errText(e), "error"));
  });

  await reload().catch((e: unknown) => toast(errText(e), "error"));
}

void main();
