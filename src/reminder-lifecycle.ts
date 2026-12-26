import { invoke } from "@tauri-apps/api/core";
import { errText } from "./api";

export function initReminderLifecycle() {
  window.addEventListener("hoyo-resume", () => {
    void invoke("reminder_resume")
      .then(() => {
        window.dispatchEvent(new Event("reminder-resume"));
      })
      .catch((e) => console.warn("[reminder] 恢复提醒失败", errText(e)));
  });
}
