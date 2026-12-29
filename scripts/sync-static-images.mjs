// 版本级官方图片清单。只对新增 URL 查询文件大小，客户端估算空间和下载使用同一份数据。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout as pause } from "node:timers/promises";
import { fetchList, fetchOfficialLists } from "./official-items.mjs";

const path = new URL("../src-tauri/src/data/static_images.json", import.meta.url);
const full = process.argv.includes("--full");
const previous = !full && existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
const cache = new URL("../node_modules/.cache/static-image-sizes-identity.json", import.meta.url);
mkdirSync(new URL(".", cache), { recursive: true });
const sizes = new Map([
  ...(!full && existsSync(cache) ? JSON.parse(readFileSync(cache, "utf8")) : []),
  ...(previous.images ?? []),
  ...Object.values(previous.wiki ?? {}),
]);
const wikiList =
  "https://api-static.mihoyo.com/common/blackboard/ys_obc/v1/home/content/list?app_sn=ys_obc&channel_id=189";
const official = (url) => /^https:\/\/[a-z0-9.-]+\.mihoyo\.com\/[^?#]+\.(png|jpe?g|gif|webp)$/i.test(url);

const [avatars, weapons] = await fetchOfficialLists();
const relics = await fetchList("reliquary");
const images = new Set();
function add(url) {
  if (!url) return;
  if (!official(url)) throw new Error("官方图片地址格式发生变化，请检查目录");
  images.add(url);
}
for (const a of avatars) {
  add(a.icon);
  add(a.item_icon);
  add(a.side_icon);
  for (const url of a.talent_icons) add(url);
  for (const item of [...a.talents, ...a.skill_list, ...a.profile_pictures]) add(item.icon);
}
for (const item of [...weapons, ...relics]) add(item.icon);

const response = await fetch(wikiList, { signal: AbortSignal.timeout(30000) });
if (!response.ok) throw new Error(`米哈游图鉴 HTTP ${response.status}`);
const { data, retcode, message } = await response.json();
if (retcode !== 0) throw new Error(`米哈游图鉴 retcode=${retcode} message=${message}`);
const icons = new Map();
for (const name of ["角色", "武器"]) {
  const group = data.list.flatMap((r) => r.children).find((g) => g.name === name);
  if (!group?.list?.length) throw new Error(`米哈游图鉴缺少${name}分组`);
  for (const { title, icon } of group.list) {
    if (!title || !official(icon)) throw new Error(`图鉴「${title}」没有可用的官方图标`);
    // 多种元素的旅行者共用名称，与客户端按名称取图的方式一致。
    icons.set(title, icon);
  }
}

async function measure(url) {
  for (let i = 1; ; i++) {
    try {
      // 默认的传输压缩使 Content-Length 与图片落盘字节数不同，明确要求原始文件。
      const res = await fetch(url, {
        method: "HEAD",
        headers: { "Accept-Encoding": "identity" },
        signal: AbortSignal.timeout(15000),
        redirect: "error",
      });
      const bytes = Number(res.headers.get("content-length"));
      if (
        !res.ok ||
        !Number.isSafeInteger(bytes) ||
        bytes <= 16 ||
        bytes > 15 * 1024 * 1024 ||
        ![null, "identity"].includes(res.headers.get("content-encoding"))
      ) {
        throw new Error(`HTTP ${res.status}, size=${bytes}`);
      }
      sizes.set(url, bytes);
      return;
    } catch (e) {
      if (i >= 3) throw new Error(`无法确认官方图片大小 ${url.split("?")[0]}：${e.message}`);
      await pause(i * 1200);
    }
  }
}

const urls = [...new Set([...images, ...icons.values()])].filter((url) => !sizes.has(url));
console.log(
  `[static] 图鉴 ${icons.size} 项，角色、装备和战绩 ${images.size} 张，查询 ${urls.length} 张新增图片的大小`,
);
for (let i = 0; i < urls.length; i += 6) {
  await Promise.all(urls.slice(i, i + 6).map(measure));
  if (i % 60 === 0) writeFileSync(cache, JSON.stringify([...sizes]));
  if (i % 180 === 0) console.log(`[static] ${Math.min(i + 6, urls.length)}/${urls.length}`);
  await pause(150);
}
const wiki = Object.fromEntries(
  [...icons].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, url]) => [k, [url, sizes.get(url)]]),
);
const rows = [...images].sort().map((url) => [url, sizes.get(url)]);
const entries = Object.entries(wiki).map(([name, item]) => JSON.stringify(name) + ":" + JSON.stringify(item));
writeFileSync(
  path,
  '{"wiki":{\n' +
    entries.join(",\n") +
    '\n},"images":[\n' +
    rows.map((x) => JSON.stringify(x)).join(",\n") +
    "\n]}\n",
);
const total = [...Object.values(wiki), ...rows].reduce((sum, [, n]) => sum + n, 0);
console.log(`[static] 已验证 ${icons.size + images.size} 张图，约 ${(total / 1048576).toFixed(1)} MB`);
