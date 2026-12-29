import { useEffect, useMemo, useRef, useState } from "react";
import { api, errText, type AvatarPropertyDto } from "./api";
import { evaluate, type Catalog, type Plan, type Progress, type Target } from "./cultivation-model";
import { trainingRoster } from "./cultivation-roster";
import { useAlive } from "./components";
import { fetchWithVerification, isRiskError } from "./verify";

let catalog: Catalog | undefined;
export async function loadCatalog() {
  if (!catalog) {
    const raw = await import("../src-tauri/src/data/cultivation.json?raw");
    catalog = JSON.parse(raw.default) as Catalog;
  }
  return catalog;
}

const ttl = 8 * 60_000;

// 对比同步结果，只写回刚达成的目标。这里与“我的角色”、首页、养成页共用同一状态判定。
async function reconcile(id: number, uid: string, db: Catalog, roster: Progress[], plans: Plan[]) {
  let next = plans;
  for (const { plan, change } of evaluate(db, roster, plans)) {
    if (!change) continue;
    next = await api.cultivationChange(id, uid, change, plan.target, plan.revision);
    console.info(
      "[cultivation]",
      change === "complete" ? "计划已完成" : "武器目标已完成",
      plan.target.avatar_id,
    );
  }
  return next;
}

export async function recordProgress(id: number, uid: string, data: AvatarPropertyDto) {
  const plans = await api.cultivationList(id, uid);
  if (plans.some((p) => !p.completed_at)) {
    const db = await loadCatalog();
    await reconcile(id, uid, db, trainingRoster(db, data), plans);
  }
}

export function useCultivation(id?: number, uid?: string, home = false) {
  const alive = useAlive();
  const [db, setDb] = useState<Catalog>();
  const [plans, setPlans] = useState<Plan[]>([]);
  const [roster, setRoster] = useState<Progress[]>([]);
  const [updated, setUpdated] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const pending = useRef(false);
  const rows = useMemo(() => (db ? evaluate(db, roster, plans) : []), [db, roster, plans]);

  async function refresh(force = true) {
    if (pending.current) return;
    pending.current = true;
    const request = ++generation.current;
    const active = () => alive.current && request === generation.current;
    setBusy(true);
    setError("");
    try {
      let list = id && uid ? await api.cultivationList(id, uid) : [];
      if (!active()) return;
      setPlans(list);
      // 无进行中计划的首页无需加载目录、读取角色详情或请求额外的战绩。
      if (home && !list.some((p) => !p.completed_at)) return true;
      const catalog = await loadCatalog();
      if (!active()) return;
      setDb(catalog);
      if (!id || !uid) return true;
      const user = id,
        game = uid;
      async function apply(data: AvatarPropertyDto, timestamp: number) {
        const progress = trainingRoster(catalog, data);
        if (!active()) return;
        setRoster(progress);
        setUpdated(timestamp);
        setLoading(false);
        list = await reconcile(user, game, catalog, progress, list);
        if (active()) setPlans(list);
      }

      const cached = await api.avatarPropertyCache(id, uid).catch((e) => {
        console.warn("[cultivation] 角色缓存读取失败，将重新同步", errText(e));
        return null;
      });
      if (cached) await apply(cached.data, cached.updated_at);
      if (!active()) return;
      const ongoing = list.some((p) => !p.completed_at);
      if (home && !ongoing) return true;
      if (!force && cached && (!ongoing || Date.now() - cached.updated_at < ttl)) return true;
      console.info("[cultivation] 同步角色练度", home ? "首页" : "养成计划");
      const sync = (ch?: string) => api.avatarPropertyRefresh(user, game, ch, true);
      const data = force && !home ? await fetchWithVerification(id, sync, active) : await sync();
      if (!active()) return;
      await apply(data, Date.now());
      console.info("[cultivation] 同步完成", data.list?.list?.length ?? 0);
      return true;
    } catch (e) {
      if (active()) {
        console.warn("[cultivation] 读取计划或同步失败", errText(e));
        setError(isRiskError(e) ? "请在养成计划中点击同步角色，完成安全验证。" : errText(e));
      }
      return false;
    } finally {
      if (active()) {
        pending.current = false;
        setLoading(false);
        setBusy(false);
      }
    }
  }

  useEffect(() => {
    void refresh(false);
    const resume = () => void refresh(false);
    window.addEventListener("hoyo-resume", resume);
    return () => {
      generation.current++;
      pending.current = false;
      window.removeEventListener("hoyo-resume", resume);
    };
  }, [id, uid, home]);

  const tracking = rows.some((p) => !p.done);
  useEffect(() => {
    if (!tracking) return;
    const check = () => {
      if (!document.hidden && Date.now() - updated >= ttl) void refresh(false);
    };
    const timer = window.setInterval(check, ttl);
    window.addEventListener("focus", check);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [id, uid, tracking, updated, home]);

  async function change(action: "save" | "remove", target: Target, expected: number) {
    if (!id || !uid || pending.current || !alive.current) return false;
    pending.current = true;
    setBusy(true);
    setError("");
    console.info("[cultivation]", action === "save" ? "保存目标" : "移除计划", target.avatar_id);
    try {
      let next = await api.cultivationChange(id, uid, action, target, expected);
      if (action === "save" && db) {
        // 例如玩家确认了战绩缺失的 80 级突破，保存当下就可能已完成。
        next = await reconcile(id, uid, db, roster, next);
      }
      if (alive.current) setPlans(next);
      console.info("[cultivation] 计划已更新", next.length);
      return true;
    } catch (e) {
      console.warn("[cultivation] 修改计划失败", errText(e));
      if (alive.current) setError(errText(e));
      return false;
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  }

  return { db, rows, roster, updated, busy, loading, error, refresh, change };
}
