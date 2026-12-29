import { GameIcon } from "./game-icon";
import { Activity, Component, lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { onBackButtonPress } from "@tauri-apps/api/app";
import { MotionConfig, motion } from "motion/react";
import { ArrowLeft, Database, Minus, UserRound, PanelLeft, Square, X } from "lucide-react";
import {
  AnimatedSidebar,
  AnimatedSidebarProvider,
  AnimatedSidebarContent,
  AnimatedSidebarFooter,
  AnimatedSidebarGroup,
  AnimatedSidebarGroupLabel,
  AnimatedSidebarHeader,
  AnimatedSidebarMenu,
  AnimatedSidebarMenuButton,
  AnimatedSidebarMenuItem,
  AnimatedSidebarTrigger,
  useAnimatedSidebar,
} from "@/components/motion/animated-sidebar";
import { useIsMobile } from "@/components/motion/animated-sidebar/use-is-mobile";
import { Tabs, TabsList, TabsTrigger } from "@/components/motion/tabs";
import "./mobile.css";
import { messages } from "./locale";
import { LocaleProvider } from "@/lib/i18n";
import { EASE_OUT } from "@/lib/ease";
import { Button, Busy, Empty, Notice, Portrait } from "./components";
import { dialogOpen, DialogHost } from "./ui";
import { api, errText } from "./api";
import { isMobile, moveTaskToBack } from "./platform";
import { useReducedMotion } from "./theme";
import { backDestination, navigate, reloadUsers, route, useAccount, type Page, type Route } from "./session";
import { openAccounts } from "./account";
import { UpdateBadge } from "./updater";
import { BackgroundTasks } from "./bg-tasks";
import { Guide } from "./guide";
import { Home } from "./home";

const Gacha = lazy(() => import("./gacha"));
const DailyNote = lazy(() => import("./dailynote"));
const Characters = lazy(() => import("./avatarproperty"));
const Cultivation = lazy(() => import("./cultivation"));
const Chronicle = lazy(() => import("./chronicle-page"));
const SettingsPage = lazy(() => import("./settings"));

// 原神的导航图标有固定游戏含义。桌面、紧凑栏和手机导航共用原始资源与顺序。
const pages: Record<Page, string> = {
  announcement: "主页",
  gachalog: "祈愿记录",
  dailynote: "实时便笺",
  avatarproperty: "我的角色",
  cultivation: "养成计划",
  spiralabyss: "深境螺旋",
  rolecombat: "幻想真境剧诗",
  hardchallenge: "幽境危战",
  setting: "设置",
};
const groups: [string, Page[]][] = [
  ["", ["announcement"]],
  ["工具", ["gachalog", "dailynote", "avatarproperty", "cultivation"]],
  ["周期", ["spiralabyss", "rolecombat", "hardchallenge"]],
];

function SettingsGlyph() {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth="1.2"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}

function Navigation() {
  const { page } = route.useValue();
  const { open: full } = useAnimatedSidebar();
  const { user, role } = useAccount();
  function item(id: Page) {
    const label = pages[id];
    return (
      <AnimatedSidebarMenuItem key={id}>
        <AnimatedSidebarMenuButton
          className="fd-nav-item"
          icon={
            id === "setting" ? (
              <SettingsGlyph />
            ) : (
              <GameIcon name={id} className="nav-icon" size={21} />
            )
          }
          isActive={id === page}
          onSelect={() => navigate(id)}
        >
          {label}
        </AnimatedSidebarMenuButton>
      </AnimatedSidebarMenuItem>
    );
  }
  return (
    <AnimatedSidebar className="fd-sidebar" panelClassName="fd-sidebar-panel">
      <AnimatedSidebarHeader className="fd-brand" data-tauri-drag-region="">
        <img src="/app-icon.png" alt="" width={38} height={38} draggable={false} />
        {full && (
          <div>
            <b>霜舞工具箱</b>
            <span>FrostDance</span>
          </div>
        )}
      </AnimatedSidebarHeader>
      <AnimatedSidebarContent>
        {groups.map(([title, ids]) => (
          <AnimatedSidebarGroup key={title}>
            {title && <AnimatedSidebarGroupLabel>{title}</AnimatedSidebarGroupLabel>}
            <AnimatedSidebarMenu
              hoverPillClassName="rounded-xl"
              hoverPillContainerClassName="h-full"
              className="gap-1"
            >
              {ids.map(item)}
            </AnimatedSidebarMenu>
          </AnimatedSidebarGroup>
        ))}
      </AnimatedSidebarContent>
      <AnimatedSidebarFooter>
        <Button
          variant="ghost"
          className="fd-account-btn"
          aria-label={full ? undefined : user ? "管理账号与角色" : "登录米游社"}
          title={user ? "管理账号与角色" : "登录米游社"}
          onClick={openAccounts}
        >
          {user ? (
            <Portrait size={34} url={user.avatar} fallbackUrl={role?.avatar} name={user.nickname || "我"} />
          ) : (
            <span className="fd-guest" aria-hidden>-</span>
          )}
          {full && (
            <>
              <span className="fd-user-name">
                <b>{user ? user.nickname || "旅行者" : "登录米游社"}</b>
                <small>{role ? `UID ${role.game_uid}` : user ? "管理账号" : "同步游戏数据"}</small>
              </span>
              {user && <span className="sr-only">管理账号与角色</span>}
              <svg
                width="12"
                height="12"
                viewBox="0 0 16 16"
                className="rotate-90"
                stroke="currentColor"
                strokeWidth="1.4"
                fill="none"
              >
                <path d="M6 4l4 4-4 4" />
              </svg>
            </>
          )}
        </Button>
        <AnimatedSidebarMenu hoverPillClassName="rounded-xl" hoverPillContainerClassName="h-full">
          {item("setting")}
        </AnimatedSidebarMenu>
      </AnimatedSidebarFooter>
    </AnimatedSidebar>
  );
}

function TitleBar() {
  const win = isTauri() && !isMobile() ? getCurrentWindow() : undefined;
  return (
    <div className="fd-bar" data-tauri-drag-region="">
      <AnimatedSidebarTrigger className="fd-toggle" title="切换导航栏 (Ctrl+B)">
        <PanelLeft size={17} />
      </AnimatedSidebarTrigger>
      <div className="grow h-full" data-tauri-drag-region="" />
      <BackgroundTasks />
      <UpdateBadge />
      {win && (
        <div className="fd-win">
          <Button variant="ghost" aria-label="最小化" onClick={() => void win.minimize()}>
            <Minus size={15} />
          </Button>
          <Button variant="ghost" aria-label="最大化或还原" onClick={() => void win.toggleMaximize()}>
            <Square size={12} />
          </Button>
          <Button variant="ghost" aria-label="关闭窗口" onClick={() => void win.close()}>
            <X size={16} />
          </Button>
        </div>
      )}
    </div>
  );
}

function PageContent({ current }: { current: Route }) {
  switch (current.page) {
    case "announcement":
      return <Home />;
    case "gachalog":
      return <Gacha intent={current} />;
    case "dailynote":
      return <DailyNote />;
    case "avatarproperty":
      return <Characters />;
    case "cultivation":
      return <Cultivation avatarId={current.avatarId} />;
    case "setting":
      return <SettingsPage initial={current.tab} />;
    case "spiralabyss":
      return <Chronicle kind="abyss" />;
    case "rolecombat":
      return <Chronicle kind="theater" />;
    case "hardchallenge":
      return <Chronicle kind="hard" />;
  }
}

class PageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error) {
    console.error("[ui] 页面渲染失败", error.name);
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <Empty title="暂时无法显示此页" hint="重试后仍有问题，可前往设置中的反馈中心。">
        <Button onClick={() => this.setState({ failed: false })}>重新加载</Button>
      </Empty>
    );
  }
}

function Screen({ current }: { current: Route }) {
  const { loading, error } = useAccount();
  const reduce = useReducedMotion();
  return (
    <main className="fd-scroll" data-page={current.page} aria-label={pages[current.page]}>
      <motion.div
        className="fd-page"
        initial={reduce ? false : { opacity: 0, y: 5 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2, ease: EASE_OUT }}
      >
        {error && (
          <Notice error>
            账号读取失败 · {error}{" "}
            <Button size="sm" onClick={() => void reloadUsers()}>
              重试
            </Button>
          </Notice>
        )}
        <PageBoundary>
          <Suspense fallback={<Busy />}>
            {loading && isTauri() ? <Busy /> : <PageContent current={current} />}
          </Suspense>
        </PageBoundary>
      </motion.div>
    </main>
  );
}

function DesktopShell() {
  const current = route.useValue();
  const { revision } = useAccount();
  return (
    <AnimatedSidebarProvider
      className="fd-shell"
      defaultOpen={localStorage.getItem("fd-nav") !== "compact"}
      style={{ "--sidebar-width": "212px", "--sidebar-width-icon": "72px" }}
      onOpenChange={(v) => {
        localStorage.setItem("fd-nav", v ? "full" : "compact");
        console.info("[nav] 导航栏", v ? "展开" : "收起");
      }}
    >
      <Navigation />
      <div className="fd-main">
        <TitleBar />
        <Screen key={current.page + revision} current={current} />
      </div>
    </AnimatedSidebarProvider>
  );
}

const challengeIds = ["spiralabyss", "rolecombat", "hardchallenge"] as const;
type Challenge = (typeof challengeIds)[number];
function isChallenge(page: Page): page is Challenge {
  return page === "spiralabyss" || page === "rolecombat" || page === "hardchallenge";
}

function AppBar({ page }: { page: Page }) {
  const { user, role } = useAccount();
  return (
    <header className="mob-bar" data-destination={page}>
      {page === "setting" && (
        <Button size="icon" variant="ghost" aria-label="返回上一级" onClick={() => navigate(backDestination())}>
          <ArrowLeft size={22} />
        </Button>
      )}
      <h1>{isChallenge(page) ? "周期挑战" : pages[page]}</h1>
      <BackgroundTasks />
      <UpdateBadge />
      {page === "gachalog" ? (
        <div id="mobile-wish-actions" />
      ) : (
        <>
          {page !== "setting" && (
            <Button size="icon" variant="ghost" aria-label="设置" onClick={() => navigate("setting")}>
              <SettingsGlyph />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            aria-label={user ? "管理账号与角色" : "登录米游社"}
            onClick={openAccounts}
          >
            {user ? (
              <Portrait url={user.avatar} fallbackUrl={role?.avatar} name={user.nickname || "我"} size={32} />
            ) : (
              <UserRound size={21} />
            )}
          </Button>
        </>
      )}
    </header>
  );
}

function AppDestinations({ page, challenge }: { page: Page; challenge: Challenge }) {
  const reduce = useReducedMotion();
  const items = [
    ["announcement", "主页"],
    ["gachalog", "祈愿"],
    ["dailynote", "便笺"],
    ["avatarproperty", "角色"],
    [challenge, "挑战"],
  ] as const;
  return (
    <nav className="mob-nav" aria-label="主导航">
      {items.map(([id, name]) => {
        const active = page === id || (id === "avatarproperty" && page === "cultivation");
        return (
          <Button
            key={name}
            variant="ghost"
            aria-current={active ? "page" : undefined}
            onClick={() => {
              if (!active) {
                navigate(id);
                return;
              }
              const main = document.querySelector<HTMLElement>('main[data-page="' + page + '"]');
              const scroll = main?.querySelector(".fd-pull") ?? main;
              scroll?.scrollTo({ top: 0, behavior: reduce ? "instant" : "smooth" });
            }}
          >
            <span className="mob-pill">
              {active && (
                <motion.span
                  className="mob-highlight"
                  layoutId="mobile-current"
                  transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 480, damping: 38 }}
                />
              )}
              <GameIcon name={id} size={25} />
            </span>
            {name}
          </Button>
        );
      })}
    </nav>
  );
}

function MobileShell() {
  const current = route.useValue();
  const { page } = current;
  const { revision } = useAccount();
  const [lastChallenge, setLastChallenge] = useState<Challenge>("spiralabyss");
  const [visited, setVisited] = useState<Page[]>([page]);
  const challenge = isChallenge(page) ? page : lastChallenge;
  useEffect(() => {
    if (isChallenge(page)) setLastChallenge(page);
    if (page !== "setting") setVisited((prev) => (prev.includes(page) ? prev : [...prev, page]));
  }, [page]);
  useEffect(() => {
    if (!isMobile() || !isTauri()) return;
    const subscription = onBackButtonPress(() => {
      // beUI 的顶层菜单、选择框或对话框先处理返回。不可取消的导入等操作保持前台。
      const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      const overlay = dialogOpen();
      (document.activeElement ?? document).dispatchEvent(escape);
      if (escape.defaultPrevented || overlay) return;
      if (route.get().page === "announcement") moveTaskToBack();
      else navigate(backDestination());
    });
    return () => {
      void subscription
        .then((listener) => listener.unregister())
        .catch(() => console.warn("[platform] 返回键监听注销失败"));
    };
  }, []);

  // 每个已访问的一级页面保留自身滚动位置和筛选条件。隐藏时 Activity 停止其定时器与监听。
  const destinations = new Set([...visited, page]);
  return (
    <div className="mob-shell" data-settings={page === "setting"}>
      <AppBar page={page} />
      {(page === "avatarproperty" || page === "cultivation") && (
        <Tabs<"avatarproperty" | "cultivation">
          variant="underline"
          className="mob-challenges mob-characters"
          value={page}
          onValueChange={(v) => navigate(v)}
        >
          <TabsList aria-label="角色工具">
            {(["avatarproperty", "cultivation"] as const).map(id => (
              <TabsTrigger key={id} value={id} icon={<GameIcon name={id} size={20} />}>
                {pages[id]}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      )}
      {isChallenge(page) && (
        <Tabs<Challenge>
          variant="underline"
          className="mob-challenges"
          value={page}
          onValueChange={(v) => navigate(v)}
        >
          <TabsList aria-label="挑战类型">
            {challengeIds.map((id) => (
              <TabsTrigger
                key={id}
                value={id}
                icon={<GameIcon name={id} size={20} />}
              >
                {pages[id]}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      )}
      {Array.from(destinations, (id) => (
        <Activity key={id + revision} mode={page === id ? "visible" : "hidden"}>
          <Screen current={id === page ? current : { page: id }} />
        </Activity>
      ))}
      {page !== "setting" && <AppDestinations page={page} challenge={challenge} />}
    </div>
  );
}

export function App({
  onMount,
  onStorageReady,
  onReady,
}: {
  onMount: () => void;
  onStorageReady: () => void;
  onReady: () => Promise<void>;
}) {
  const [storage, setStorage] = useState(!isTauri());
  const [problem, setProblem] = useState("");
  async function checkStorage() {
    setProblem("");
    try {
      await api.ensureStorage();
      onStorageReady();
      setStorage(true);
    } catch (e) {
      setProblem(errText(e));
      console.warn("[startup] 存储暂不可用，暂停启动");
    }
  }
  useEffect(() => {
    if (isTauri()) void checkStorage();
  }, []);
  const [ready, setReady] = useState(!isTauri());
  const handheld = useIsMobile();
  const reduce = useReducedMotion();
  useEffect(onMount, [onMount]);
  useEffect(() => {
    if (ready) void onReady();
  }, [ready, onReady]);
  return (
    <LocaleProvider locale="zh-CN" messages={messages}>
      <MotionConfig reducedMotion={reduce ? "always" : "never"}>
        {!storage ? (
          <div className="fd-guide">
            {problem ? (
              <div data-tauri-drag-region="" className="m-auto w-full max-w-lg">
                <Empty icon={Database} title="暂时无法读取原数据" hint={problem}>
                  <p>已暂停加载，没有切换到其他存档。请保留原数据文件，切勿卸载应用。</p>
                  <div className="fd-actions">
                    {!isMobile() && (
                      <Button variant="secondary" onClick={() => void getCurrentWindow().close()}>
                        关闭应用
                      </Button>
                    )}
                    <Button onClick={() => void checkStorage()}>重新检查</Button>
                  </div>
                </Empty>
              </div>
            ) : (
              <Busy label="正在检查本地数据" />
            )}
          </div>
        ) : ready ? (
          handheld ? (
            <MobileShell />
          ) : (
            <DesktopShell />
          )
        ) : (
          <Guide onFinish={() => setReady(true)} />
        )}
        <DialogHost />
      </MotionConfig>
    </LocaleProvider>
  );
}
