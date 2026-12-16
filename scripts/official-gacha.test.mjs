import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { parseAnnouncements } from "./official-gacha.mjs";
import { fetchOfficialItems, mergeCatalog, resolveAnnouncedItems } from "./official-items.mjs";
import { activeVersion, futureVersions, gachaWindow } from "./version-table.mjs";
import { releasePlan } from "./check-gacha-release.mjs";

const fixture = (name) => JSON.parse(readFileSync(new URL(`fixtures/${name}.json`, import.meta.url), "utf8"));
const announcements = fixture("gacha-announcements-7.2");
const window = { version: "7.2", to: "2026-11-24 17:59:59" };
// 7.2 下半：角色双池 + 武器池 + 集录祈愿「炎天铸名」的真实官方公告
const second = fixture("gacha-announcements-7.2-second");
const secondWindow = { version: "7.2", to: "2026-12-15 14:59:59" };
const avatar = fixture("official-avatar-catalog-7.2");
const weapons = [fixture("official-weapon-catalog-7.2"), fixture("official-weapon-catalog-page2-7.2")];

function officialRequest(calls = []) {
  return async (url, options) => {
    assert.equal(new URL(url).origin, "https://api-takumi.mihoyo.com");
    assert.equal(options.method, "POST");
    assert.equal(options.headers.Cookie, undefined);
    const body = JSON.parse(options.body);
    assert.equal(body.is_all, true);
    calls.push({ url, page: body.page });
    const json = url.endsWith("avatar/list") ? avatar : weapons[body.page - 1];
    assert.ok(json, `unexpected page ${body.page}`);
    return { ok: true, json: async () => json };
  };
}

test("real 7.2 official responses provide IDs and complete five/four-star UP lists", async () => {
  const calls = [];
  const metadata = await fetchOfficialItems(officialRequest(calls));
  assert.deepEqual(metadata[10000136], ["米提亚", "角色", 5]);
  assert.deepEqual(metadata[10000137], ["瓦列里", "角色", 4]);
  assert.deepEqual(metadata[14525], ["秘星典谕", "武器", 5]);
  assert.equal(calls.filter((c) => c.url.endsWith("weapon/list")).length, 2);
  assert.ok(Object.keys(metadata).length > 370);
  const pools = parseAnnouncements([...announcements.list].reverse(), announcements.contents, window);
  const first = pools.find((p) => p.type === 301);
  assert.deepEqual(resolveAnnouncedItems(first.orange, 5, metadata, first.name), [10000136]);
  assert.deepEqual(first.purple.map((i) => i.Name), ["瓦列里", "夏洛蒂", "罗莎莉亚"]);
  assert.equal(pools.find((p) => p.type === 400).orange[0].Name, "芙宁娜");
  const weapon = pools.find((p) => p.type === 302);
  assert.deepEqual(resolveAnnouncedItems(weapon.orange, 5, metadata, weapon.name), [14525, 11513]);
  assert.equal(weapon.purple.length, 5);
});

test("official metadata merges preserve retired local items without losing ID/name consistency", () => {
  const result = mergeCatalog({ 1: "历史物品", 10000136: "旧名" }, { 1: ["历史物品", "武器", 3] }, { 10000136: ["米提亚", "角色", 5] });
  assert.deepEqual(result.names, { 1: "历史物品", 10000136: "米提亚" });
  assert.deepEqual(result.metadata[1], ["历史物品", "武器", 3]);
});

test("version extrapolation keeps the current version after the static table grows old", () => {
  const versions = futureVersions("2027-02-01", 2);
  assert.ok(versions.some((v) => v.version === "7.2" && v.date === "2026-11-04"));
  assert.ok(versions.some((v) => v.version === "7.4" && v.date === "2027-01-27"));
  assert.equal(versions.filter((v) => v.date > "2027-02-01").length, 2);
});

const at = (local) => Date.parse(local + "+08:00");
const events = JSON.parse(readFileSync(new URL("../src-tauri/src/data/gacha_events.json", import.meta.url)));
const through72 = events.filter((e) => e.From < "2026-12-16");

test("版本日未执行时次日仍能补齐 7.3 上半，版本间的空档不补发旧池", () => {
  const plan = (time) => releasePlan(through72, "0.2.7", at(time));
  assert.equal(plan("2026-12-15T23:02:00").should_run, false);
  assert.equal(activeVersion("2026-12-16").version, "7.3");
  const expected = { should_run: true, app_version: "0.2.8", game_version: "7.3",
    game_phase: "first", gacha_from: "2026-12-16 06:00:00" };
  assert.deepEqual(plan("2026-12-16T04:30:00"), expected);
  assert.deepEqual(plan("2026-12-17T11:30:00"), expected);
  assert.equal(gachaWindow(at("2026-12-16T05:59:59")), null);
  assert.equal(gachaWindow(at("2026-12-16T06:00:00")).to, "2027-01-05 17:59:59");
  assert.equal(plan("2027-01-05T04:30:00").game_phase, "second");
});

test("半池切换日提前同步，不重复发布，漏池和缺失的武器双 UP 会重试", () => {
  const now = at("2026-11-24T04:30:00");
  const plan = (rows, force) => releasePlan(rows, "0.2.3", now, force);
  assert.equal(gachaWindow(now).half, "firstHalf");
  assert.equal(plan(through72).should_run, false);
  assert.equal(plan(through72, true).game_phase, "second");
  assert.equal(plan(through72.filter((e) => e.Type !== 500)).should_run, false);
  for (const type of [301, 400, 302]) {
    assert.equal(plan(through72.filter((e) => e.Type !== type)).game_phase, "second");
  }
  const broken = structuredClone(through72);
  broken.findLast((e) => e.Type === 302).UpOrangeList.pop();
  assert.equal(plan(broken).should_run, true);
});

test("同一公告列表里仅解析本期的完整正文，不能跨期拼凑", () => {
  const both = [...second.list, ...announcements.list];
  for (const [source, target] of [[announcements, window], [second, secondWindow]]) {
    assert.deepEqual(parseAnnouncements(both, source.contents, target),
      parseAnnouncements(source.list, source.contents, target));
  }
  assert.throws(() => parseAnnouncements([...second.list, ...announcements.list.slice(1)],
    [...second.contents, ...announcements.contents], window), /缺少 301/);
  assert.throws(() => parseAnnouncements([{ ...announcements.list[0], end_time: "" }, ...both],
    announcements.contents, window), /缺少有效公告结束日期/);
  const irregular = second.list.map((a) => /集录/.test(a.title) ? { ...a, end_time: "2026-12-14 14:59:59" } : a);
  assert.throws(() => parseAnnouncements(irregular, second.contents, secondWindow), /集录.*结束日期.*与版本表不符/);
});

test("missing or ambiguous game IDs stop generation instead of inventing IDs", () => {
  const item = [{ Name: "新物品", Type: "角色" }];
  for (const metadata of [{}, { 10000136: ["新物品", "角色", 4] }, { 10000136: ["新物品", "角色", 5], 10000137: ["新物品", "角色", 5] }]) {
    assert.throws(() => resolveAnnouncedItems(item, 5, metadata, "卡池"), /无法唯一匹配真实游戏 ID/);
  }
});

test("incomplete official pagination and placeholder IDs are rejected", async () => {
  await assert.rejects(fetchOfficialItems(async (url, options) => {
    const body = JSON.parse(options.body);
    const json = url.endsWith("avatar/list") ? avatar : { retcode: 0, data: { total: 253, list: body.page === 1 ? weapons[0].data.list : [] } };
    return { ok: true, json: async () => json };
  }), /分页提前结束/);
  await assert.rejects(fetchOfficialItems(async (url) => ({ ok: true, json: async () => url.endsWith("avatar/list")
    ? { retcode: 0, data: { total: 1, list: [{ id: -2, name: "米提亚", avatar_level: 5 }] } }
    : { retcode: 0, data: { total: 1, list: [weapons[0].data.list[0]] } } })), /无效游戏 ID/);
});

test("missing body, changed layouts, stale announcements and inconsistent UP lists fail clearly", () => {
  assert.throws(() => parseAnnouncements(announcements.list, [], window), /21975.*缺少正文/);
  assert.throws(() => parseAnnouncements(announcements.list, announcements.contents, { ...window, to: "2026-12-15 17:59:59" }), /结束日期.*不符/);
  assert.throws(() => parseAnnouncements(announcements.list, announcements.contents, { ...window, version: "7.3" }), /公告版本.*不符/);
  const missingFourStar = structuredClone(announcements.contents);
  missingFourStar[0].content = missingFourStar[0].content.replaceAll("「霆骇军垒·瓦列里(雷)」", "");
  assert.throws(() => parseAnnouncements(announcements.list, missingFourStar, window), /名单解析不完整/);
  const mismatch = structuredClone(announcements.contents);
  mismatch[0].content = mismatch[0].content.replace("列律名虚·米提亚", "列律名虚·其他角色");
  assert.throws(() => parseAnnouncements(announcements.list, mismatch, window), /名单不一致/);
  assert.throws(() => parseAnnouncements(announcements.list.slice(0, 2), announcements.contents, window), /缺少完整/);
});

test("paragraph-only announcements parse all UP items when tables are absent", () => {
  const contents = announcements.contents.map((a) => ({ ...a, content: a.content.replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, "") }));
  assert.deepEqual(parseAnnouncements(announcements.list, contents, window), parseAnnouncements(announcements.list, announcements.contents, window));
});

test("half-switch day parses the chronicled wish from its own layout, with real IDs and no four-star UP", async () => {
  const metadata = await fetchOfficialItems(officialRequest());
  const pools = parseAnnouncements(second.list, second.contents, secondWindow);
  assert.deepEqual(pools.map((p) => p.type), [301, 400, 302, 500]);
  const chronicled = pools.find((p) => p.type === 500);
  assert.equal(chronicled.name, "炎天铸名");
  assert.deepEqual(chronicled.purple, []);
  const names = (type) => chronicled.orange.filter((i) => i.Type === type).map((i) => i.Name);
  assert.deepEqual(names("角色"), ["瓦雷莎", "恰斯卡", "希诺宁", "玛拉妮", "基尼奇"]);
  assert.deepEqual(names("武器"), ["溢彩心念", "星鹫赤羽", "岩峰巡歌", "冲浪时光", "山王长牙"]);
  assert.deepEqual(resolveAnnouncedItems(chronicled.orange, 5, metadata, chronicled.name),
    [10000111, 10000104, 10000103, 10000102, 10000101, 14519, 15514, 11516, 14516, 12513]);
  const avatar = pools.find((p) => p.type === 301), weapon = pools.find((p) => p.type === 302);
  assert.deepEqual(resolveAnnouncedItems(avatar.orange, 5, metadata, avatar.name), [10000126]);
  assert.deepEqual(resolveAnnouncedItems(weapon.orange, 5, metadata, weapon.name), [11519, 15516]);
});

test("chronicled wish fails closed when its lists disagree, and is optional when absent", () => {
  const edit = (change) => second.contents.map((a) => ({ ...a, content: change(a.content) }));
  // 表格与「限定」段落同时少一把武器：与「5星武器」范围清单对不上
  assert.throws(() => parseAnnouncements(second.list, edit((c) => c.replaceAll("「弓·星鹫赤羽」", "")), secondWindow), /定轨5星武器与本期5星武器范围不一致/);
  // 仅范围清单少一个角色
  assert.throws(() => parseAnnouncements(second.list, edit((c) => c.replace("/基尼奇", "")), secondWindow), /定轨5星角色与本期5星角色范围不一致/);
  // 表头变化：武器列识别不到 / 整张表都找不到
  assert.throws(() => parseAnnouncements(second.list, edit((c) => c.replaceAll("可定轨5星武器", "概率提升5星武器")), secondWindow), /「可定轨5星武器」名单解析为空/);
  assert.throws(() => parseAnnouncements(second.list, edit((c) => c.replaceAll("可定轨", "定轨")), secondWindow), /缺少「可定轨5星角色/);
  // 同期两份集录公告
  assert.throws(() => parseAnnouncements([...second.list, second.list.find((a) => /集录/.test(a.title))], second.contents, secondWindow), /同类卡池 500 出现多期公告/);
  // 集录祈愿隔多期才开一次：没有它的版本日不产生 500，也不报错
  assert.equal(parseAnnouncements(announcements.list, announcements.contents, window).some((p) => p.type === 500), false);
});

/** 在临时目录用 fixture 冒充官方源，按 CI 的顺序跑数据脚本（sync-item-catalog → gen-gacha-events） */
function runPipeline(source, now) {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const work = mkdtempSync(join(tmpdir(), "official-gacha-test-"));
  try {
    mkdirSync(join(work, "scripts"));
    mkdirSync(join(work, "src-tauri/src/data"), { recursive: true });
    for (const name of ["sync-item-catalog.mjs", "gen-gacha-events.mjs", "official-gacha.mjs", "official-items.mjs", "version-table.mjs"]) cpSync(join(root, "scripts", name), join(work, "scripts", name));
    for (const name of ["gacha_events.json", "item_names.json", "item_meta.json"]) cpSync(join(root, "src-tauri/src/data", name), join(work, "src-tauri/src/data", name));
    // 回放 7.2 时只比较当时已有的历史，后续版本入库不应使旧样本失效。
    const before = through72;
    writeFileSync(join(work, "src-tauri/src/data/gacha_events.json"), JSON.stringify(before));
    const mock = `
      const fixtures = ${JSON.stringify(source)};
      Date.now = () => Date.parse('${now}');
      globalThis.fetch = async (url, options) => {
        const parsed = new URL(url);
        let json;
        if (parsed.host === 'api-takumi.mihoyo.com') {
          const page = JSON.parse(options.body).page;
          json = parsed.pathname.endsWith('/avatar/list') ? fixtures.avatar : fixtures.weapons[page-1];
        } else if (parsed.host === 'hk4e-ann-api.mihoyo.com') {
          if (parsed.searchParams.get('level') !== '55') throw new Error('Missing level');
          json = {retcode:0,data:{list:parsed.pathname.endsWith('getAnnList')?[{list:fixtures.announcements.list}]:fixtures.announcements.contents}};
        } else throw new Error('Unexpected external source: ' + parsed.host);
        return {ok:true,json:async()=>json};
      };
      await import('./scripts/sync-item-catalog.mjs');
      await import('./scripts/gen-gacha-events.mjs');
    `;
    writeFileSync(join(work, "run.mjs"), mock);
    const result = spawnSync(process.execPath, ["run.mjs"], { cwd: work, encoding: "utf8", env: { ...process.env, GACHA_FROM: "" } });
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
    return { before, after: JSON.parse(readFileSync(join(work, "src-tauri/src/data/gacha_events.json"))) };
  } finally {
    assert.equal(dirname(realpathSync(work)), realpathSync(tmpdir()));
    assert.ok(basename(work).startsWith("official-gacha-test-"));
    rmSync(work, { recursive: true, force: true });
  }
}

const history = (rows) => rows.filter((e) => e.Version !== "7.2").map(({ Version, Type, From, UpOrangeList, UpPurpleList }) => ({ Version, Type, From, UpOrangeList, UpPurpleList }));

test("version-day 04:30 pipeline uses official sources and keeps numeric IDs and history", () => {
  const { before, after: events } = runPipeline({ announcements, avatar, weapons }, "2026-11-03T20:30:00Z");
  assert.equal(events.find((e) => e.Version === "7.2" && e.Type === 301).UpOrangeList[0], 10000136);
  for (const event of events) for (const id of [...event.UpOrangeList, ...event.UpPurpleList]) assert.equal(typeof id, "number");
  assert.deepEqual(history(events), history(before));
});

test("half-switch day 04:30 pipeline adds the new banners and the chronicled wish without touching history", () => {
  const { before, after: events } = runPipeline({ announcements: second, avatar, weapons }, "2026-11-23T20:30:00Z");
  const secondHalf = events.filter((e) => e.Version === "7.2" && e.From === "2026-11-24T18:00:00+08:00");
  assert.deepEqual(secondHalf.map((e) => e.Type), [301, 302, 400, 500]);
  const by = (type) => secondHalf.find((e) => e.Type === type);
  assert.deepEqual(by(301).UpOrangeList, [10000126]);
  assert.deepEqual(by(400).UpOrangeList, [10000130]);
  assert.deepEqual(by(302).UpOrangeList, [11519, 15516]);
  assert.equal(by(500).Name, "炎天铸名");
  assert.deepEqual(by(500).UpOrangeList, [10000111, 10000104, 10000103, 10000102, 10000101, 14519, 15514, 11516, 14516, 12513]);
  assert.deepEqual(by(500).UpPurpleList, []);
  assert.equal(by(500).To, "2026-12-15T14:59:59+08:00");
  // 上半记录沿用现有文件，不被下半生成覆盖
  const firstHalf = (rows) => rows.filter((e) => e.Version === "7.2" && e.From === "2026-11-04T06:00:00+08:00");
  assert.deepEqual(firstHalf(events), firstHalf(before));
  assert.deepEqual(history(events), history(before));
});
