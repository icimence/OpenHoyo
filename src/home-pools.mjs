import { parseAnnouncements } from "../scripts/official-gacha.mjs";
import { gachaWindow, localToIso } from "../scripts/version-table.mjs";

// 仅用于首页展示。物品 ID、星级和历史统计仍由构建时的官方目录校验。
export function homePools(feed, oversea, now = Date.now()) {
  if (oversea) return [];
  if (feed.pools.length) return feed.pools.filter((p) => p.end_time >= Math.floor(now / 1000));
  const window = gachaWindow(now);
  if (!window) return [];
  const list = feed.announcements.map((a) => ({
    ann_id: a.id, tag_label: a.category, title: a.title, end_time: a.end_time, content: a.content,
  }));
  const end = Date.parse(localToIso(window.to)) / 1000;
  return parseAnnouncements(list, list, window)
    .filter((pool) => pool.type !== 500)
    .sort((a, b) => a.type - b.type)
    .map((pool) => ({
      gacha_type: pool.type, name: pool.name, version: window.version,
      end_time: end, names: pool.orange.map((item) => item.Name),
    }));
}

// 结束时间含最后一秒。版本维护跨夜，次日仍在新版本上半，可由同一张版本表确定开池时间。
export function poolExpiry(pools, oversea, now = Date.now()) {
  if (oversea) return Infinity;
  if (pools.length) return (Math.min(...pools.map((pool) => pool.end_time)) + 1) * 1000;
  if (gachaWindow(now)) return 0;
  const next = gachaWindow(now + 86400_000, { prepare: true });
  return next ? Date.parse(localToIso(next.from)) : 0;
}
