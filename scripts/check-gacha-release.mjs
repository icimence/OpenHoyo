// 定时任务可能延迟或漏跑。以当前分支实际包含的卡池为准，缺失时补跑，已齐则跳过。
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { gachaWindow, localToIso } from "./version-table.mjs";

export function hasCompleteWindow(events, target) {
  const records = events.filter((event) => event.Version === target.version
    && event.From === localToIso(target.from) && event.To === localToIso(target.to));
  const valid = (ids, count) => Array.isArray(ids) && ids.length === count
    && new Set(ids).size === count && ids.every((id) => Number.isSafeInteger(id) && id > 0);
  return [301, 400, 302].every((type) => {
    const pools = records.filter((event) => event.Type === type);
    return pools.length === 1 && valid(pools[0].UpOrangeList, type === 302 ? 2 : 1)
      && valid(pools[0].UpPurpleList, type === 302 ? 5 : 3);
  });
}

export function releasePlan(events, version, now, force = false) {
  const target = gachaWindow(now, { prepare: true });
  if (!target || (!force && hasCompleteWindow(events, target))) return { should_run: false };
  const [major, minor, patch] = version.split(".");
  return {
    should_run: true,
    app_version: `${major}.${minor}.${Number(patch) + 1}`,
    game_version: target.version,
    game_phase: target.half === "secondHalf" ? "second" : "first",
    gacha_from: target.from,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
  const events = read("../src-tauri/src/data/gacha_events.json");
  const now = Date.now();
  const plan = releasePlan(events, read("../package.json").version, now, process.argv.includes("--force"));
  console.log("目标卡池", gachaWindow(now, { prepare: true }), "执行计划", plan);
  if (process.env.GITHUB_OUTPUT) {
    for (const [key, value] of Object.entries(plan)) appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`);
  }
}
