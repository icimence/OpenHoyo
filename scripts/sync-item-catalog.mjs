// 同步官方养成计算器的真实游戏 ID、名称、类型、星级，保留本地已验证历史条目。
import { readFileSync, writeFileSync } from "node:fs";
import { fetchOfficialItems, mergeCatalog } from "./official-items.mjs";

const data = new URL("../src-tauri/src/data/", import.meta.url);
const namesPath = new URL("item_names.json", data), metadataPath = new URL("item_meta.json", data);
console.log("[catalog] 同步米哈游官方角色/武器目录（公开接口，无登录凭证）");
const official = await fetchOfficialItems();
const merged = mergeCatalog(JSON.parse(readFileSync(namesPath, "utf8")), JSON.parse(readFileSync(metadataPath, "utf8")), official);
writeFileSync(namesPath, JSON.stringify(merged.names));
writeFileSync(metadataPath, JSON.stringify(merged.metadata));
console.log(`[catalog] 同步成功：官方 ${Object.keys(official).length} 项，合并历史后 ${Object.keys(merged.metadata).length} 项`);
