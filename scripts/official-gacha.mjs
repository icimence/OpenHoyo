// 当期 UP 决策只读米哈游公告列表和正文；真实游戏 ID 另从官方养成计算器补齐。
import { gachaWindow } from "./version-table.mjs";

const BASE = "https://hk4e-ann-api.mihoyo.com/common/hk4e_cn/announcement/api/";
const QUERY = "?game=hk4e&game_biz=hk4e_cn&lang=zh-cn&bundle_id=hk4e_cn&platform=pc&region=cn_gf01&level=55&uid=100000000";

function plain(html) {
  return html.replace(/<[^>]*>/g, "").replace(/&nbsp;|&#160;/g, " ")
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").trim();
}

function quotedNames(text) {
  return [...text.matchAll(/「([^」]+)」/g)].map(([, raw]) =>
    raw.replace(/^[^·]+·/, "").replace(/[（(][^()（）]*[)）]$/, "").trim());
}

function rankAndType(text) {
  const rank = text.match(/([45四五])星/);
  const type = text.match(/角色|武器/);
  return rank && type ? { rank: /5|五/.test(rank[1]) ? 5 : 4, type: type[0] } : null;
}

/** 表格 → 二维网格：rowspan/colspan 展开后每格都有值 */
function tableGrids(content) {
  const grids = [];
  for (const [table] of content.matchAll(/<table\b[^>]*>[\s\S]*?<\/table>/gi)) {
    const grid = [];
    let rowIndex = 0;
    for (const [, row] of table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
      const cells = grid[rowIndex] ??= [];
      let column = 0;
      for (const [, attrs, html] of row.matchAll(/<t[dh]\b([^>]*)>([\s\S]*?)<\/t[dh]>/gi)) {
        while (cells[column] !== undefined) column++;
        const rows = Number(attrs.match(/rowspan=["']?(\d+)/i)?.[1] ?? 1);
        const columns = Number(attrs.match(/colspan=["']?(\d+)/i)?.[1] ?? 1);
        if (rows > 100 || columns > 20) throw new Error("公告表格跨度异常");
        const text = plain(html);
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < columns; c++) (grid[rowIndex + r] ??= [])[column + c] = text;
        }
        column += columns;
      }
      rowIndex++;
    }
    grids.push(grid);
  }
  return grids;
}

function tableItems(content) {
  const items = [];
  for (const grid of tableGrids(content)) {
    const headers = new Map();
    for (const row of grid) {
      row.forEach((text, column) => {
        if (/^(?:概率提升|本期|可获取)/.test(text)) {
          const header = rankAndType(text);
          if (header) headers.set(column, header);
        } else if (headers.has(column)) {
          const { rank, type } = headers.get(column);
          for (const name of quotedNames(text)) items.push({ Name: name, Type: type, rank });
        }
      });
    }
  }
  return items;
}

function paragraphItems(content) {
  const items = [];
  for (const [, html] of content.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)) {
    const text = plain(html);
    if (!/概率.*(?:大幅提升|大幅提高)/.test(text)) continue;
    const groups = [...text.matchAll(/([45四五])星(角色|武器)/g)];
    groups.forEach((match, index) => {
      const rank = /5|五/.test(match[1]) ? 5 : 4;
      const segment = text.slice(match.index + match[0].length, groups[index + 1]?.index);
      for (const name of quotedNames(segment)) items.push({ Name: name, Type: match[2], rank });
    });
  }
  return items;
}

/**
 * 集录祈愿与角色/武器池结构不同，独立解析。隔多个版本才开一期，当期没有公告就不生成 500 记录。
 * 官方正文用三处名单互相印证：表格「可定轨5星角色｜可定轨5星武器」、段落「限定5星角色/武器」、
 * 「本期集录祈愿的所有5星物品及4星物品范围」清单。可定轨的即概率提升的5星物品；
 * 集录祈愿没有四星概率提升，四星名单恒为空。
 */
function chronicledPool(title, content, fail) {
  const header = /^可定轨\s*5星(角色|武器)$/;
  const grid = tableGrids(content).find((rows) => rows.some((row) => row.some((text) => header.test(text))));
  if (!grid) fail("集录祈愿正文缺少「可定轨5星角色 / 可定轨5星武器」表格，无法确定定轨名单");
  const chartable = { 角色: [], 武器: [] };
  grid.forEach((row, r) => row.forEach((text, column) => {
    const kind = text.match(header)?.[1];
    if (kind) {
      for (const cells of grid.slice(r + 1)) {
        for (const name of quotedNames(cells[column] ?? "")) if (!chartable[kind].includes(name)) chartable[kind].push(name);
      }
    }
  }));
  const lines = [...content.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map(([, html]) => plain(html)).join("\n");
  const limited = { 角色: [], 武器: [] }, range = { 角色: [], 武器: [] };
  for (const [, kind, names] of lines.matchAll(/限定\s*5星(角色|武器)((?:\s*「[^」]+」)+)/g)) limited[kind].push(...quotedNames(names));
  for (const [, kind, names] of lines.matchAll(/(?:^|\n)\s*5星(角色|武器)[：:]\s*([^\n]+)/g)) {
    range[kind].push(...names.split("/").map((name) => name.trim()).filter(Boolean));
  }
  const sorted = (names) => JSON.stringify([...names].sort());
  for (const kind of ["角色", "武器"]) {
    if (!chartable[kind].length) fail(`集录祈愿「可定轨5星${kind}」名单解析为空，需检查官方正文格式`);
    if (!limited[kind].length || !range[kind].length) fail(`集录祈愿正文缺少「限定5星${kind}」或「5星${kind}」范围清单，无法交叉核对`);
    if (sorted(chartable[kind]) !== sorted(limited[kind])) fail(`集录祈愿定轨5星${kind}与「限定5星${kind}」名单不一致`);
    if (sorted(chartable[kind]) !== sorted(range[kind])) fail(`集录祈愿定轨5星${kind}与本期5星${kind}范围不一致`);
  }
  return {
    type: 500,
    name: title.match(/「([^」]+)」/)?.[1],
    orange: [
      ...chartable.角色.map((Name) => ({ Name, Type: "角色" })),
      ...chartable.武器.map((Name) => ({ Name, Type: "武器" })),
    ],
    purple: [],
  };
}

export function parseAnnouncements(list, contents, expectedWindow) {
  const bodies = new Map(contents.map((a) => [String(a.ann_id), a.content]));
  const pools = [];
  const endDate = expectedWindow?.to.slice(0, 10);
  const otherDates = new Set();
  for (const announcement of list) {
    const title = announcement.title ?? "";
    if (announcement.tag_label !== "扭蛋" || !/概率\s*UP|集录祈愿/.test(title) || /常驻祈愿/.test(title)) continue;
    const fail = (message) => { throw new Error(`官方公告 ${announcement.ann_id}「${title}」：${message}`); };
    // 新池预告和仍在开放的旧池会同时列出。先按版本表的结束日期分期，再校验本期正文。
    if (endDate) {
      const date = announcement.end_time?.slice(0, 10);
      const midday = Date.parse(`${date}T12:00:00+08:00`);
      if (!Number.isFinite(midday)) fail("缺少有效公告结束日期");
      if (date !== endDate) {
        // 仅排除能确认属于另一窗口的公告，避免静默丢掉日期异常的集录祈愿。
        if (gachaWindow(midday)?.to.slice(0, 10) !== date) fail(`公告结束日期 ${date} 与版本表不符`);
        otherDates.add(date);
        continue;
      }
    }
    const content = bodies.get(String(announcement.ann_id));
    if (!content) fail("缺少正文，无法解析完整五星/四星名单（getAnnContent 需要 level=55）");
    const text = plain(content);
    const type = /集录/.test(title) ? 500 : /神铸赋形/.test(title) ? 302
      : /本祈愿属于「角色活动祈愿[-－]2」/.test(text) ? 400
      : /本祈愿属于「角色活动祈愿」/.test(text) ? 301 : null;
    if (!type) fail("无法从正文识别角色活动祈愿类型，禁止按公告顺序猜测");
    if (expectedWindow) {
      const version = text.match(/(\d+\.\d+)版本更新后/)?.[1];
      if (version && version !== expectedWindow.version) fail(`公告版本 ${version} 与目标版本 ${expectedWindow.version} 不符`);
    }
    if (pools.some((p) => p.type === type)) fail(`同类卡池 ${type} 出现多期公告，无法唯一确定目标`);
    if (type === 500) {
      pools.push(chronicledPool(title, content, fail));
      continue;
    }
    const fromTable = tableItems(content);
    const fromParagraphs = paragraphItems(content);
    const dedupe = (items) => [...new Map(items.map((item) => [`${item.rank}|${item.Type}|${item.Name}`, item])).values()];
    const items = dedupe(fromTable.length ? fromTable : fromParagraphs);
    // 两种呈现同时存在时交叉核对，避免表格布局变更造成静默漏项。
    if (fromTable.length && fromParagraphs.length) {
      const keys = (values) => dedupe(values).map((i) => `${i.rank}|${i.Type}|${i.Name}`).sort().join("\n");
      if (keys(fromTable) !== keys(fromParagraphs)) fail("正文表格与概率提升段落名单不一致");
    }
    const grade = (rank) => items.filter((i) => i.rank === rank).map(({ Name, Type }) => ({ Name, Type }));
    const orange = grade(5), purple = grade(4);
    const expected = type === 302 ? [2, 5, "武器"] : [1, 3, "角色"];
    if (!orange.length || !purple.length || orange.length !== expected[0] || purple.length !== expected[1] || items.some((i) => i.Type !== expected[2])) {
      fail(`五星/四星名单解析不完整：${orange.length}/${purple.length}，停止更新，需检查官方正文格式`);
    }
    if (JSON.stringify(orange.map((i) => i.Name).sort()) !== JSON.stringify(quotedNames(title).slice(1).sort())) fail("标题与正文五星名单不一致");
    pools.push({ type, name: title.match(/「([^」]+)」/)?.[1], orange, purple });
  }
  // 集录祈愿不在必需之列：它隔多期才开一次，没有公告就不生成 500 记录。
  const missing = [301, 400, 302].filter((type) => !pools.some((p) => p.type === type));
  if (missing.length) {
    const dates = otherDates.size ? `公告结束日期 ${[...otherDates].join("、")} 与目标窗口 ${endDate} 不符，` : "";
    throw new Error(`${dates}官方公告缺少完整的角色双池/武器池（缺少 ${missing.join("、")}），停止更新`);
  }
  return pools;
}

export async function fetchAnnouncements(expectedWindow) {
  const read = async (method) => {
    const response = await fetch(BASE + method + QUERY, { signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(`官方公告 ${method} HTTP ${response.status}`);
    const json = await response.json();
    if (json.retcode !== 0) throw new Error(`官方公告 ${method} retcode=${json.retcode} message=${json.message}`);
    if (!Array.isArray(json.data?.list)) throw new Error(`官方公告 ${method} 缺少 data.list`);
    return json.data.list;
  };
  const [groups, contents] = await Promise.all([read("getAnnList"), read("getAnnContent")]);
  return parseAnnouncements(groups.flatMap((g) => g.list ?? []), contents, expectedWindow);
}
