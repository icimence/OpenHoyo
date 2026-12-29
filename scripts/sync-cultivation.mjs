// node scripts/sync-cultivation.mjs [--full]，不使用账户、Cookie 或第三方数据库。
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fetchOfficialLists } from "./official-items.mjs";
import { buildCatalog } from "./official-cultivation.mjs";
import { packIcons, atlasPath } from "./cultivation-icons.mjs";

const output = new URL("../src-tauri/src/data/cultivation.json", import.meta.url);
const previous =
  !process.argv.includes("--full") && existsSync(output)
    ? JSON.parse(readFileSync(output, "utf8"))
    : undefined;
console.info(`[cultivation] ${previous ? "增量更新" : "重建"}米哈游官方养成目录`);
const db = await buildCatalog(await fetchOfficialLists(), previous);
const atlas = await packIcons(db, previous);
// 一行一个条目，便于核对每个版本的变动。所有校验通过后才替换原目录。
const json =
  "{\n" +
  Object.entries(db)
    .map(([name, value]) => {
      if (typeof value !== "object") return JSON.stringify(name) + ":" + JSON.stringify(value);
      const entries = Object.entries(value).map(
        ([key, entry]) => JSON.stringify(key) + ":" + JSON.stringify(entry),
      );
      return JSON.stringify(name) + ":{\n" + entries.join(",\n") + "\n}";
    })
    .join(",\n") +
  "\n}";
if (atlas) writeFileSync(atlasPath, atlas);
writeFileSync(output, json + "\n");
console.info(
  `[cultivation] 已校验 ${Object.keys(db.avatars).length} 个角色形态、${Object.keys(db.weapons).length} 把武器、${Object.keys(db.materials).length} 种材料`,
);
