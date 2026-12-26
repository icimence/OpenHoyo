const pad = (n: number) => String(n).padStart(2, "0");
export function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) {
    return "-";
  }
  const d = new Date(sec * 1000);
  return `${pad(d.getMonth() + 1)}.${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 秒数时长 → "X分Y秒" */
export function fmtDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) {
    return "-";
  }
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}分${s}秒` : `${s}秒`;
}

/** 幽境危战用时：接口 best.seconds 恒为 0，实际数据在各间的 second 里，取三间之和 */
export function hcTotalSeconds(bestSeconds: number, challenges: { second: number }[]): number {
  if (bestSeconds > 0) {
    return bestSeconds;
  }
  return challenges.reduce((sum, c) => sum + Math.max(0, c.second), 0);
}

/** 大数值缩写：1234567 → 123.4w（对应原版 ValueFormatter） */
export function fmtValue(v: number | string): string {
  const n = typeof v === "string" ? Number(v) || 0 : v;
  if (n >= 100000000) {
    return `${(n / 100000000).toFixed(2)}亿`;
  }
  if (n >= 10000) {
    return `${(n / 10000).toFixed(2)}万`;
  }
  return n.toLocaleString("zh-CN");
}

export const THEATER_DIFFICULTY: Record<number, string> = {
  1: "轻简模式",
  2: "普通模式",
  3: "困难模式",
  4: "卓越模式",
  5: "月谕模式",
};

/** 幽境危战难度名（对应 ModelIntrinsicHardChallengeDifficultyLevel 本地化） */
export const HC_DIFFICULTY: Record<number, string> = {
  1: "普通",
  2: "进阶",
  3: "困难",
  4: "险恶",
  5: "绝境",
  6: "无畏",
};

export const HC_BEST_TYPE: Record<number, string> = { 1: "最强一击", 2: "最高总伤害" };
