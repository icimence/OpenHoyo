import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { parseAnnouncements } from "./official-gacha.mjs";
import { fetchOfficialItems, mergeCatalog, resolveAnnouncedItems } from "./official-items.mjs";
import { futureVersions } from "./version-table.mjs";

const fixture = (name) => JSON.parse(readFileSync(new URL(`fixtures/${name}.json`, import.meta.url), "utf8"));
const announcements = fixture("gacha-announcements-7.2");
const window = { version: "7.2", to: "2026-11-24 17:59:59" };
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

test("version-day 04:30 pipeline uses official sources and keeps numeric IDs and history", () => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const work = mkdtempSync(join(tmpdir(), "official-gacha-test-"));
  try {
    mkdirSync(join(work, "scripts"));
    mkdirSync(join(work, "src-tauri/src/data"), { recursive: true });
    for (const name of ["sync-item-catalog.mjs", "gen-gacha-events.mjs", "official-gacha.mjs", "official-items.mjs", "version-table.mjs"]) cpSync(join(root, "scripts", name), join(work, "scripts", name));
    for (const name of ["gacha_events.json", "item_names.json", "item_meta.json"]) cpSync(join(root, "src-tauri/src/data", name), join(work, "src-tauri/src/data", name));
    const before = JSON.parse(readFileSync(join(work, "src-tauri/src/data/gacha_events.json")));
    const mock = `
      const fixtures = ${JSON.stringify({ announcements, avatar, weapons })};
      Date.now = () => Date.parse('2026-11-03T20:30:00Z');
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
    const result = spawnSync(process.execPath, ["run.mjs"], { cwd: work, encoding: "utf8" });
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
    const events = JSON.parse(readFileSync(join(work, "src-tauri/src/data/gacha_events.json")));
    assert.equal(events.find((e) => e.Version === "7.2" && e.Type === 301).UpOrangeList[0], 10000136);
    for (const event of events) for (const id of [...event.UpOrangeList, ...event.UpPurpleList]) assert.equal(typeof id, "number");
    const history = (rows) => rows.filter((e) => e.Version !== "7.2").map(({ Version, Type, From, UpOrangeList, UpPurpleList }) => ({ Version, Type, From, UpOrangeList, UpPurpleList }));
    assert.deepEqual(history(events), history(before));
  } finally {
    assert.equal(dirname(realpathSync(work)), realpathSync(tmpdir()));
    assert.ok(basename(work).startsWith("official-gacha-test-"));
    rmSync(work, { recursive: true, force: true });
  }
});
