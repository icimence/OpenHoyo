// 将官方材料图标打包为一张透明图，避免每次打开页面分别请求几十张图片。
import { existsSync, readFileSync } from "node:fs";
import { setTimeout as pause } from "node:timers/promises";
import sharp from "sharp";

const SIZE = 64,
  COLUMNS = 24;
export const atlasPath = new URL("../public/cultivation.webp", import.meta.url);

async function fetchTile(m) {
  if (!/^https:\/\/[a-z0-9.-]+\.mihoyo\.com\/[^?#]+\.png$/i.test(m.icon)) {
    throw new Error(`${m.name} 不是米哈游官方图标`);
  }
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(m.icon, { redirect: "error", signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const bytes = Buffer.from(await response.arrayBuffer());
      return await sharp(bytes)
        .resize(SIZE, SIZE, { fit: "contain", background: "#00000000" })
        .png()
        .toBuffer();
    } catch (e) {
      if (attempt === 3) throw new Error(`${m.name} 官方材料图标下载失败：${e.message}`);
      await pause(attempt * 1000);
    }
  }
}

export async function packIcons(db, previous) {
  const old = previous && existsSync(atlasPath) ? readFileSync(atlasPath) : null;
  const previousTiles = old ? Object.values(previous.materials) : [];
  const blocks = [];
  let count = previousTiles.length;
  if (old) {
    const { width, height } = await sharp(old).metadata();
    if (width !== SIZE * COLUMNS || height !== SIZE * Math.ceil(count / COLUMNS)) {
      throw new Error("本地图标与目录不一致，请运行 --full 重建");
    }
    blocks.push({ input: old, top: 0, left: 0 });
  }
  const missing = [];
  for (const [id, m] of Object.entries(db.materials)) {
    const prior = old && previous.materials[id];
    m.tile = prior ? prior.tile : count++;
    if (!prior || prior.icon !== m.icon) {
      if (prior) {
        // 地址变化时先清空旧图标的透明边缘，避免新旧图案叠加。
        blocks.push({
          input: { create: { width: SIZE, height: SIZE, channels: 4, background: "#ffffffff" } },
          left: (m.tile % COLUMNS) * SIZE,
          top: Math.floor(m.tile / COLUMNS) * SIZE,
          blend: "dest-out",
        });
      }
      missing.push(m);
    }
  }
  const tiles = new Set(Object.values(db.materials).map((m) => m.tile));
  if (tiles.size !== count || [...tiles].some((i) => !Number.isInteger(i) || i < 0 || i >= count)) {
    throw new Error("材料图标序号重复或缺失，请运行 --full 重建");
  }
  if (!missing.length) return;
  console.info(`[cultivation] 下载 ${missing.length} 张新增或更新的官方材料图标`);
  for (let i = 0; i < missing.length; i += 4) {
    const part = await Promise.all(
      missing.slice(i, i + 4).map(async (m) => ({
        input: await fetchTile(m),
        left: (m.tile % COLUMNS) * SIZE,
        top: Math.floor(m.tile / COLUMNS) * SIZE,
      })),
    );
    blocks.push(...part);
    if (i % 80 === 0) console.info(`[cultivation] 图标 ${i + part.length}/${missing.length}`);
    await pause(150);
  }
  return sharp({
    create: {
      width: SIZE * COLUMNS,
      height: SIZE * Math.ceil(count / COLUMNS),
      channels: 4,
      background: "#00000000",
    },
  })
    .composite(blocks)
    .webp({ lossless: true })
    .toBuffer();
}
