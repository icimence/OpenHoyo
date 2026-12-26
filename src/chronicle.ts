import { api, errText, type HcScheduleData, type RoleCombatData, type SpiralAbyss, type UserDto } from "./api";
import { createChronicleLoader } from "./chronicle-loader";
import { currentRoleOf } from "./role";
import { toast } from "./ui";
import { fetchWithVerification, isRiskError } from "./verify";

export type Kind = "abyss" | "theater" | "hard";
export type Period = SpiralAbyss | RoleCombatData | HcScheduleData;
export const titles = { abyss: "深境螺旋", theater: "幻想真境剧诗", hard: "幽境危战" };

export function createHistory(
  user: UserDto,
  kind: Kind,
  view: {
    active: () => boolean;
    publish: (data: Period[]) => void;
    busy: (busy: boolean) => void;
    error: (error: string) => void;
  },
) {
  const uid = currentRoleOf(user)?.game_uid;
  if (!uid) return;
  const title = titles[kind];
  let failure = false;
  const loader = createChronicleLoader<Period>({
    active: view.active,
    readCache: () => api.chronicleList(user.id, uid, kind),
    fetchRemote: async () => {
      console.info("[chronicle]", title, "刷新");
      const records = await fetchWithVerification(
        user.id,
        (ch) => api.chronicleRefresh<Period>(user.id, uid, kind, ch),
        view.active,
      );
      if (view.active()) console.info("[chronicle]", title, "刷新完成，期数", records.length);
      return records;
    },
    publish: view.publish,
    busy: (busy) => {
      if (busy) {
        failure = false;
        view.error("");
      }
      view.busy(busy);
    },
    failed: (error) => {
      failure = true;
      const message = errText(error);
      console.warn("[chronicle]", title, "刷新失败", message);
      if (typeof error === "object" && error && "code" in error && error.code === -1) {
        view.error("暂时无法连接游戏服务，仅显示当前角色的本地记录。");
        return;
      }
      view.error("刷新失败 · 仅显示当前角色的本地记录（如有） · " + message);
      if (!isRiskError(error)) toast(title + "刷新失败 · " + message, "error");
    },
  });
  return {
    start: loader.start,
    refresh: async () => {
      await loader.refresh();
      return !failure;
    },
  };
}
