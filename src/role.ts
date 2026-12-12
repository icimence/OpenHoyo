// 按账号保存选中的游戏角色（localStorage 持久化；各页面统一从这里取当前角色）
import type { GameRoleDto, UserDto } from "./api";

const roleKey = (userId: number): string => `hoyo-selected-role:${userId}`;

export function currentRoleOf(u: UserDto | undefined): GameRoleDto | undefined {
  if (!u || u.game_roles.length === 0) {
    return undefined;
  }
  const selected = localStorage.getItem(roleKey(u.id));
  return (
    u.game_roles.find((r) => r.game_uid === selected) ??
    u.game_roles.find((r) => r.game_biz.includes("hk4e_cn")) ??
    u.game_roles[0]
  );
}

export function selectRole(user: UserDto, uid: string): boolean {
  if (!user.game_roles.some((role) => role.game_uid === uid)) return false;
  localStorage.setItem(roleKey(user.id), uid);
  return true;
}
