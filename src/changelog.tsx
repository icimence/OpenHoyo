import { getVersion } from "@tauri-apps/api/app";
import { api, errText } from "./api";
import { isNewerVersion } from "./updater";
import { closeDialog, dialogOpen, Notes, openDialog } from "./ui";

const KEY = "hoyo-last-changelog";

/** 首次安装仅记录版本基线，升级后确认阅读才标记已读。 */
export async function initChangelog() {
  try {
    const current = await getVersion();
    const stored = localStorage.getItem(KEY);
    if (!stored) {
      localStorage.setItem(KEY, current);
      return;
    }
    if (!isNewerVersion(current, stored)) return;
    const notes = await api.updateNotes(current);
    if (!notes.trim() || dialogOpen()) {
      console.warn("[changelog] 说明为空或正在操作，保留未读状态");
      return;
    }
    console.info(`[changelog] 展示 v${current} 更新说明`);
    openDialog(`更新到 v${current}`, <Notes text={notes} />, "知道了", {
      cancelable: false,
      onOk: () => {
        localStorage.setItem(KEY, current);
        closeDialog();
      },
    });
  } catch (error) {
    console.warn(`[changelog] 读取更新说明失败 ${errText(error)}`);
  }
}
