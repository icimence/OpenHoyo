import { api, errText, type UserDto } from "./api";
import { currentRoleOf, selectRole } from "./role";
import { store } from "./store";
import { toast } from "./ui";
import { abandonActiveGeetest } from "./verify";

export type Page =
  | "announcement"
  | "gachalog"
  | "dailynote"
  | "avatarproperty"
  | "cultivation"
  | "spiralabyss"
  | "rolecombat"
  | "hardchallenge"
  | "setting";
export type SettingTab = "general" | "reminders" | "storage" | "feedback";
export interface Route {
  page: Page;
  tab?: SettingTab;
  action?: "refresh" | "import";
  archiveUid?: string;
  avatarId?: number;
}
export const route = store<Route>({ page: "announcement" });
let settingsParent: Page = "announcement";
export function backDestination(): Page {
  return route.get().page === "setting" ? settingsParent : "announcement";
}
export function navigate(page: Page, options: Omit<Route, "page"> = {}) {
  if (page === route.get().page && !options.action && !options.tab && !options.archiveUid && !options.avatarId) return;
  abandonActiveGeetest();
  if (page === "setting" && route.get().page !== "setting") settingsParent = route.get().page;
  console.info(`[nav] 进入页面 ${page}`);
  route.set({ page, ...options });
}

interface Session {
  users: UserDto[];
  user?: UserDto;
  loading: boolean;
  error?: string;
  revision: number;
}
export const session = store<Session>({ users: [], loading: true, revision: 0 });
let generation = 0;
export async function reloadUsers(preferredId?: number) {
  const token = ++generation;
  try {
    const users = await api.listUsers();
    if (token !== generation) return;
    const previous = session.get();
    const user = users.find((u) => u.id === (preferredId ?? previous.user?.id)) ?? users[0];
    // 启动时同一账号的凭证刷新不应清空正在填写的表单或视图状态。
    const changed =
      user?.id !== previous.user?.id || currentRoleOf(user)?.game_uid !== currentRoleOf(previous.user)?.game_uid;
    if (changed) abandonActiveGeetest();
    session.set({ users, user, loading: false, revision: previous.revision + Number(changed) });
    console.info(`[user] 已加载 ${users.length} 个账号`);
  } catch (e) {
    if (token !== generation) return;
    console.warn(`[user] 加载账号失败 ${errText(e)}`);
    session.set({ ...session.get(), loading: false, error: errText(e) });
  }
}
export function updateUser(updated: UserDto) {
  const previous = session.get();
  session.set({
    ...previous,
    users: previous.users.map((u) => (u.id === updated.id ? updated : u)),
    user: previous.user?.id === updated.id ? updated : previous.user,
  });
}
export function switchAccount(user: UserDto, uid?: string) {
  const previous = session.get();
  if (uid && !selectRole(user, uid)) return;
  abandonActiveGeetest();
  session.set({ ...previous, user, revision: previous.revision + 1 });
  console.info(`[user] 已切换当前${uid ? "角色" : "账号"}`);
  toast(uid ? "已切换当前角色" : "已切换当前账号", "success");
}
export function useAccount() {
  const value = session.useValue();
  return { ...value, role: currentRoleOf(value.user) };
}
