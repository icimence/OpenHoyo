import { test, expect } from "@playwright/test";
import { launch } from "./fixture.mjs";

test("首页、角色、游戏公告与周期记录", async ({ page }) => {
  const errors = await launch(page);
  await expect(page.getByText("36 / 36 星")).toBeVisible();
  await page.waitForTimeout(850);
  await page.screenshot({ path: "test-results/home.png", fullPage: true });
  await page
    .getByRole("button", { name: /版本更新说明/ })
    .first()
    .click();
  await expect(page.getByRole("dialog")).toContainText("公告正文示例");
  expect(await page.evaluate(() => window.untrusted)).toBeFalsy();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "实时便笺", exact: true }).click();
  await expect(page.getByText("派遣已全部完成").or(page.getByText("已完成 2 人")).first()).toBeVisible();
  await page.waitForTimeout(750);
  await page.screenshot({ path: "test-results/notes.png" });
  for (const pageName of ["深境螺旋", "幻想真境剧诗", "幽境危战"]) {
    await page.getByRole("button", { name: pageName, exact: true }).click();
    await expect(page.getByRole("heading", { name: pageName })).toBeVisible();
    await page.getByRole("button", { name: /近 5 期/ }).click();
    await expect(page.locator("[data-slot=line-chart]")).toBeVisible();
  }
  const blings = page.locator(".ch-group").filter({ hasText: "闪耀榜角色" });
  await expect(blings.locator(".ch-tile")).toHaveCount(2);
  await expect(blings.locator(".ch-tile").first()).toContainText("✦");
  await expect(blings.locator(".ch-tile").last()).not.toContainText("✦");
  await expect(blings.locator(".ch-tile").last()).toHaveCSS("opacity", "1");
  expect(errors).toEqual([]);
});

const tab = (p, name) => p.getByRole("tab", { name, exact: true });
const button = (p, name) => p.getByRole("button", { name, exact: true });
async function capture(page, name) {
  await page.waitForTimeout(570);
  await page.screenshot({ path: "test-results/" + name + ".png" });
}
async function fits(page) {
  const widths = await page.locator("main:visible").evaluate((el) => [el.clientWidth, el.scrollWidth]);
  expect(widths[1]).toBeLessThanOrEqual(widths[0] + 1);
}

async function expectChartOnlyAnalysis(page) {
  await expect(page.locator(".ga-charts + *").getByRole("heading", { name: "历年五星获取分布" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /祈愿明细/ })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "搜索祈愿明细" })).toHaveCount(0);
  // 图表用隐藏的表格向读屏软件提供数值，分析页不再显示逐抽记录表。
  await expect(page.locator("main:visible table:not(.sr-only table)")).toHaveCount(0);
}

test("祈愿统计、日历、活动期与计时", async ({ page }) => {
  const errors = await launch(page);
  await button(page, "祈愿记录").first().click();
  await expect(page.getByText("五星记录 · 5").first()).toBeVisible();
  const desktopTiles = page.locator(".ga-summary").first().locator(".flat-tile");
  expect(
    await desktopTiles.evaluateAll((els) => els.filter((el) => el.offsetTop === els[0].offsetTop).length),
  ).toBe(5);
  await capture(page, "gacha");
  await page.getByRole("switch", { name: "合并抽数" }).click();
  await expect(page.getByText("限定五星 · 3")).toBeVisible();
  await tab(page, "星级占比").first().click();
  await expect(page.getByRole("img", { name: /星级占比/ })).toBeVisible();
  await tab(page, "分析").click();
  await expect(page.locator("[data-slot=bar-chart]")).toBeVisible();
  await capture(page, "analysis");
  await tab(page, "占比").click();
  await expect(page.getByRole("region", { name: "各卡池每月占比" })).toBeVisible();
  await page.locator("[data-heat-cell]").nth(10).click();
  await expect(page.locator("[data-heat-cell][aria-pressed=true]")).toHaveCount(1);
  await page.locator("[data-heat-cell]").nth(15).click();
  await expectChartOnlyAnalysis(page);
  await page.getByRole("region", { name: "五星抽数分布" }).scrollIntoViewIfNeeded();
  await capture(page, "distribution");
  await tab(page, "历史").click();
  await expect(page.getByRole("heading", { name: "活动 1", exact: true, level: 2 })).toBeVisible();
  await capture(page, "history");
  await tab(page, "角色").click();
  await tab(page, "数量占比").click();
  await expect(page.locator("[data-slot=treemap]")).toBeVisible();
  await tab(page, "武器").click();
  await expect(page.getByText("天空之翼")).toBeVisible();
  await tab(page, "UP 计时").click();
  await expect(page.getByText("29 天")).toBeVisible();
  await fits(page);
  expect(errors).toEqual([]);
});

test("角色网格、筛选、装备详情和复制菜单", async ({ page }) => {
  const errors = await launch(page);
  await button(page, "我的角色").first().click();
  await expect(page.getByText("共 10 位角色")).toBeVisible();
  await capture(page, "roster");
  await page
    .getByRole("button", { name: /天空之翼/ })
    .first()
    .click();
  await expect(page.getByRole("dialog")).toContainText("武器说明");
  await page.keyboard.press("Escape");
  await tab(page, "网格").click();
  await expect(page.locator(".ap-unit")).toHaveCount(10);
  await page.getByRole("combobox").click();
  await page.getByRole("option", { name: "火", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.locator(".ap-unit")).toHaveCount(3);
  await page.locator(".ap-unit").first().click();
  await expect(page.getByText("共 3 位角色")).toBeVisible();
  await button(page, "导出文本").click();
  await expect(page.getByRole("menuitem", { name: /复制筛选结果/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await fits(page);
  expect(errors).toEqual([]);
});

test("设置、动效偏好和提醒编辑", async ({ page }) => {
  const errors = await launch(page);
  await button(page, "设置").click();
  await tab(page, "深色").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("switch", { name: "减少动态效果" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-motion", "reduced");
  await capture(page, "settings");
  await tab(page, "提醒").click();
  await button(page, "添加提醒节点").first().click();
  const field = page.getByRole("textbox", { name: "提醒数值" });
  await field.fill("180");
  await button(page, "保存").click();
  await expect(page.getByRole("alert")).toContainText("已经有");
  await field.fill("166");
  await capture(page, "editor");
  await button(page, "保存").click();
  await expect(page.getByRole("button", { name: /编辑原粹树脂 166/ })).toBeVisible();
  await capture(page, "reminders");
  await page.getByRole("button", { name: /编辑原粹树脂 166/ }).click();
  await button(page, "删除这个提醒节点").click();
  await expect(page.getByRole("button", { name: /编辑原粹树脂 166/ })).toHaveCount(0);
  await tab(page, "存储与图像资源").click();
  await page.getByRole("switch", { name: "保存到本地" }).click();
  await expect(button(page, "下载")).toBeEnabled();
  await tab(page, "反馈中心").click();
  await page.getByRole("textbox", { name: "问题描述" }).fill("测试输入内容保留");
  await tab(page, "常规").click();
  await tab(page, "反馈中心").click();
  await expect(page.getByRole("textbox", { name: "问题描述" })).toHaveValue("测试输入内容保留");
  await button(page, "提交反馈到 GitHub").click();
  await button(page, "取消").click();
  expect(await page.evaluate(() => window.commands.includes("feedback_submit"))).toBe(false);
  expect(errors).toEqual([]);
});

test("未登录、首次启动与登录窗口", async ({ page }) => {
  const errors = await launch(page, { guide: true, guest: true, empty: true });
  await expect(page.getByText("选择数据文件夹")).toBeVisible();
  await expect(page.locator(".fd-welcome-sky img")).toHaveAttribute("src", "/app-icon.png");
  await capture(page, "guide");
  await button(page, "使用此位置").click();
  await page.getByRole("switch", { name: "保存到本地" }).click();
  await button(page, "开始使用").click();
  await expect(page.getByText("欢迎回来，旅行者")).toBeVisible();
  await capture(page, "guest");
  await button(page, "登录米游社").last().click();
  await expect(page.getByAltText("米游社登录二维码")).toBeVisible();
  await tab(page, "验证码").click();
  await expect(button(page, "发送验证码")).toBeDisabled();
  await tab(page, "Cookie").click();
  await expect(page.getByLabel("Cookie 字符串")).toHaveAttribute("type", "password");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).not.toBeVisible();
  expect(errors).toEqual([]);
});

test("Android 底栏、挑战标签、设置返回与横屏导航轨", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = await launch(page, { mobile: true, dark: true });
  const nav = page.getByRole("navigation", { name: "主导航" });
  await expect(page.getByText("36 / 36 星")).toBeAttached();
  await expect(nav.getByRole("button")).toHaveCount(5);
  await expect(page.locator(".fd-sidebar")).toHaveCount(0);
  const size = await nav.getByRole("button").evaluateAll((els) => els.map((el) => el.getBoundingClientRect()));
  expect(size.every((r) => r.width >= 48 && r.height >= 48 && r.bottom <= 822)).toBe(true);
  await capture(page, "mobile");
  await fits(page);
  for (const [label, title] of [
    ["祈愿", "祈愿记录"],
    ["便笺", "实时便笺"],
    ["角色", "我的角色"],
    ["挑战", "周期挑战"],
  ]) {
    await button(nav, label).click();
    await expect(page.locator(".mob-bar")).toContainText(title);
    await capture(page, "m-" + title);
    await fits(page);
  }
  await tab(page, "幻想真境剧诗").click();
  await expect(page.locator(".ch-stat small").filter({ hasText: "通关幕数" })).toBeVisible();
  await button(page, "设置").click();
  await expect(nav).not.toBeVisible();
  await capture(page, "m-设置");
  await button(page, "返回上一级").click();
  await expect(tab(page, "幻想真境剧诗")).toHaveAttribute("aria-selected", "true");
  await page.setViewportSize({ width: 844, height: 390 });
  await expect.poll(async () => (await nav.boundingBox())?.width).toBeLessThan(100);
  await capture(page, "landscape");
  await fits(page);
  expect(errors).toEqual([]);
});

const gameIcons = [
  "Announcement",
  "GachaLog",
  "DailyNote",
  "AvatarProperty",
  "Cultivation",
  "SpiralAbyss",
  "RoleCombat",
  "HardChallenge",
];
async function originalNav(page) {
  const icons = page.locator(".fd-sidebar .fd-nav-item img");
  await expect(icons).toHaveCount(8);
  await expect
    .poll(async () =>
      icons.evaluateAll((nodes) =>
        nodes.map((n) => n.naturalWidth > 0 && n.getBoundingClientRect().width > 0 && n.getAttribute("src")),
      ),
    )
    .toEqual(gameIcons.map((name) => "/icons/nav/" + name + ".png"));
}
test("原图在桌面展开和折叠以及手机导航中保持不变", async ({ page }) => {
  const errors = await launch(page);
  await page.setViewportSize({ width: 980, height: 640 });
  await originalNav(page);
  await capture(page, "nav");
  await button(page, "切换导航栏").click();
  await expect(button(page, "切换导航栏")).toHaveAttribute("aria-expanded", "false");
  await originalNav(page);
  await capture(page, "rail");
  await page.setViewportSize({ width: 375, height: 812 });
  const nav = page.getByRole("navigation");
  await expect(nav).toBeVisible();
  expect(await nav.locator("img").evaluateAll((images) => images.map((n) => n.getAttribute("src")))).toEqual(
    ["Announcement", "GachaLog", "DailyNote", "AvatarProperty", "SpiralAbyss"].map(
      (n) => "/icons/nav/" + n + ".png",
    ),
  );
  await button(nav, "挑战").click();
  await expect(page.locator(".mob-challenges img")).toHaveCount(3);
  expect(
    await page.locator(".mob-challenges img").evaluateAll((images) => images.map((n) => n.getAttribute("src"))),
  ).toEqual(gameIcons.slice(5).map((n) => "/icons/nav/" + n + ".png"));
  expect(errors).toEqual([]);
});

test("旧版偏好、失联磁盘保护与原地恢复", async ({ page }) => {
  const errors = await launch(page, { storageFailure: true, dark: true });
  await expect(page.getByText("暂时无法读取原数据")).toBeVisible();
  await capture(page, "recovery");
  const old = {
    "hoyo-selected-role:1": "100000002",
    "hoyo-theme": "dark",
    "hoyo-settings-tab": "feedback",
    "hoyo-avatar-property-sort": "FetterLevel",
    "hoyo-avatar-property-layout": "Grid",
    "hoyo-device-id": "fixture-id",
    "hoyo-last-changelog": "0.2.9",
    "legacy-key": "不能覆盖",
  };
  await page.evaluate((data) => {
    Object.entries(data).forEach(([k, v]) => localStorage.setItem(k, v));
    window.storageRestored = true;
  }, old);
  expect(await page.evaluate(() => window.commands.filter((c) => !c.startsWith("plugin:")))).toEqual([
    "ensure_storage",
  ]);
  await button(page, "重新检查").click();
  await expect(page.getByText("欢迎回来，霜月")).toBeVisible();
  await expect(page.getByText("此角色还没有祈愿记录")).toBeVisible();
  await button(page, "我的角色").first().click();
  await expect(tab(page, "网格")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("button", { name: /好感度顺序/ })).toBeVisible();
  await button(page, "设置").click();
  await expect(tab(page, "反馈中心")).toHaveAttribute("aria-selected", "true");
  expect(await page.evaluate(() => ({ ...localStorage }))).toMatchObject(old);
  expect(
    await page.evaluate(() =>
      window.commands.filter((c) =>
        /delete|remove_user|clear|reminder_save|data_folder_set|guide_set_step|static_res_set/.test(c),
      ),
    ),
  ).toEqual([]);
  expect(errors).toEqual([]);
});

test("手机祈愿分析滚动时，年份选择器不会挡住总览和分析", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const errors = await launch(page, { mobile: true, multipleYears: true });
  await button(page.getByRole("navigation"), "祈愿").click();
  await tab(page, "分析").click();
  const year = page.getByRole("button", { name: /祈愿年份/ });
  await year.click();
  await page.getByRole("option", { name: "2025 年" }).click();
  await expect(year).toContainText("2025 年");
  await expect(page.getByText(/记录覆盖 1 天 · 共 1 抽/)).toBeVisible();
  await expect(year).toHaveAttribute("aria-expanded", "false");
  const tabs = page.getByRole("tablist", { name: "祈愿记录分类" });
  const main = page.locator("main:visible");
  const top = (await tabs.boundingBox()).y;
  const offset = (await year.boundingBox()).y - top;
  await main.evaluate((el, dy) => { el.scrollTop = dy; }, offset);
  await expect.poll(async () => Math.abs((await year.boundingBox()).y - top)).toBeLessThan(2);
  for (const name of ["总览", "分析"]) {
    const item = tab(tabs, name);
    expect(await item.evaluate((el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    })).toBe(true);
  }
  await main.evaluate((el) => { el.scrollTop = 0; });
  await year.click();
  await expect(page.getByRole("listbox", { name: /祈愿年份/ })).toBeVisible();
  await main.evaluate((el, dy) => { el.scrollTop = dy; }, offset + 48);
  await expect(year).toHaveAttribute("aria-expanded", "false");
  await tab(tabs, "总览").click();
  await expect(tab(tabs, "总览")).toHaveAttribute("aria-selected", "true");
  expect(errors).toEqual([]);
});

test("Android 保留页面状态、系统返回及输入法边距", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const errors = await launch(page, { mobile: true, large: true });
  const nav = page.getByRole("navigation");
  await button(nav, "祈愿").click();
  await tab(page, "分析").click();
  await expect(page.getByText(/共 24,000 抽/)).toBeVisible();
  await expectChartOnlyAnalysis(page);
  await fits(page);
  await capture(page, "android-charts");
  await tab(page, "1–3月").click();
  await page.locator("[data-heat-cell]").nth(7).click();
  await button(nav, "角色").click();
  await button(nav, "祈愿").click();
  await expect(tab(page, "分析")).toHaveAttribute("aria-selected", "true");
  await expect(tab(page, "1–3月")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("[data-heat-cell]").nth(7)).toHaveAttribute("aria-pressed", "true");
  await expectChartOnlyAnalysis(page);
  await page.getByRole("heading", { name: "历年五星获取分布" }).scrollIntoViewIfNeeded();
  await capture(page, "mobile-analysis-distribution");
  await button(page, "更多存档操作").click();
  await page.getByRole("menuitem", { name: "设置" }).click();
  await tab(page, "反馈中心").click();
  await page.getByRole("textbox", { name: "问题描述" }).focus();
  await page.evaluate(() => {
    window.nativeInsets.keyboard = window.nativeInsets.bottom = 320;
    window.dispatchEvent(new Event("hoyo-insets"));
  });
  await expect(page.locator("html")).toHaveAttribute("data-ime", "open");
  await page.evaluate(() => {
    window.nativeInsets.keyboard = 0;
    window.nativeInsets.bottom = 22;
    window.dispatchEvent(new Event("hoyo-insets"));
    window.back();
  });
  await expect(tab(page, "分析")).toHaveAttribute("aria-selected", "true");
  expect(errors).toEqual([]);
});

test("只有摘要的旧版快照仍可阅读", async ({ page }) => {
  const errors = await launch(page, { sparse: true });
  await button(page, "深境螺旋").click();
  await expect(page.getByText("36 / 36", { exact: true })).toBeVisible();
  await expect(page.getByText(/本期仅有成绩摘要/)).toBeVisible();
  await button(page, "幻想真境剧诗").click();
  await expect(page.getByText("本期有挑战记录")).toBeVisible();
  await button(page, "幽境危战").click();
  await expect(page.getByRole("button", { name: /第 14 期/ })).toBeVisible();
  await tab(page, "多人").click();
  await expect(page.getByText("尚未挑战", { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test("账号切换、角色选择隔离与取消移除", async ({ page }) => {
  const errors = await launch(page, { multiple: true });
  await page.getByRole("button", { name: /当前游戏角色/ }).click();
  await page.getByRole("option", { name: /霜月/ }).click();
  await expect(page.getByText("欢迎回来，霜月")).toBeVisible();
  await expect(page.getByText("此角色还没有祈愿记录")).toBeVisible();
  await page.getByRole("button", { name: /管理账号与角色/ }).click();
  await page.getByRole("button", { name: /第二个账号/ }).click();
  await expect(page.getByText("欢迎回来，星落")).toBeVisible();
  await button(page, "移除账号").first().click();
  await button(page, "取消").click();
  expect(await page.evaluate(() => window.commands.includes("remove_user"))).toBe(false);
  expect(errors).toEqual([]);
});

test("刷新、导出、取消删除与不可中断的导入进度", async ({ page }) => {
  const errors = await launch(page, { unknown: true });
  await button(page, "刷新记录").click();
  await page.getByRole("menuitem", { name: "手动输入 URL" }).click();
  await page.getByLabel("祈愿记录页面 URL").fill("https://example.invalid/wishes?authkey=testing");
  await page.getByRole("checkbox", { name: "全量刷新" }).click();
  await button(page, "获取记录").click();
  await expect(page.getByRole("dialog")).toContainText("正在获取");
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await expect(page.getByRole("switch", { name: "合并抽数" })).toBeDisabled();
  await button(page, "更多存档操作").click();
  await page.getByRole("menuitem", { name: "删除存档" }).click();
  await button(page, "取消").click();
  await button(page, "更多存档操作").click();
  await page.getByRole("menuitem", { name: "导出 UIGF 记录" }).click();
  await expect(page.getByText(/已导出到/).first()).toBeAttached();
  await button(page, "更多存档操作").click();
  await page.getByRole("menuitem", { name: "导入 UIGF 记录" }).click();
  const bar = page.getByRole("progressbar", { name: "导入进度" });
  await expect(bar).toHaveAttribute("aria-valuenow", "42");
  await page.keyboard.press("Escape");
  await expect(bar).toBeVisible();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  const commands = await page.evaluate(() => window.commands);
  expect(commands.filter((c) => c === "uigf_import")).toHaveLength(1);
  expect(commands).not.toContain("gacha_remove_archive");
  expect(errors).toEqual([]);
});

test("验证码登录模拟、键盘关闭与后台更新不会覆盖反馈文字", async ({ page }) => {
  const errors = await launch(page, { guest: true });
  await button(page, "登录米游社").first().click();
  await tab(page, "验证码").click();
  await page.getByLabel("手机号").fill("10000000000");
  await button(page, "发送验证码").click();
  await page.getByLabel("短信验证码").fill("000000");
  await button(page, "登录").click();
  await expect(page.getByText("欢迎回来，星落")).toBeVisible();
  await button(page, "设置").click();
  await tab(page, "反馈中心").click();
  const input = page.getByLabel("问题描述");
  await input.fill("操作步骤还没有写完");
  await page.evaluate(() => window.emitTest("users://changed", {}));
  await expect(input).toHaveValue("操作步骤还没有写完");
  await button(page, "提交反馈到 GitHub").click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).not.toBeVisible();
  expect(errors).toEqual([]);
});

test("日历方向键与范围选择", async ({ page }) => {
  const errors = await launch(page);
  await button(page, "祈愿记录").first().click();
  await tab(page, "分析").click();
  await tab(page, "1–3月").click();
  const days = page.locator("[data-heat-cell]");
  await expect(days).toHaveCount(90);
  await days.first().focus();
  await page.keyboard.press("ArrowRight");
  await expect(days.nth(7)).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.getByText("2 天", { exact: true })).toBeVisible();
  await expect(page.locator("[data-heat-cell][aria-pressed=true]")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-heat-cell][aria-pressed=true]")).toHaveCount(0);
  await expectChartOnlyAnalysis(page);
  expect(errors).toEqual([]);
});

for (const [width, height, expected, opts] of [
  [390, 844, 18, { manyFiveStars: true }],
  [360, 740, 10, { multipleArchives: true, manyFiveStars: true }],
  [320, 640, 5, { chronicled: true, manyFiveStars: true }],
  [390, 844, 1, { single: true }],
]) {
  const scenario = opts.single ? "单抽" : width;
  test(`手机祈愿首屏 ${scenario} 无需滚动可看全部保底和至少 ${expected} 条五星`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const errors = await launch(page, { mobile: true, ...opts });
    const nav = page.getByRole("navigation");
    await button(nav, "祈愿").click();
    await expect(page.locator(".gc-recent .orange-flat > li").first()).toBeVisible();
    await capture(page, "dense-" + scenario);
    const bottom = (await nav.boundingBox()).y;
    const visible = await page
      .locator(".gc-recent .orange-flat > li")
      .evaluateAll((items, y) => items.filter((item) => item.getBoundingClientRect().bottom <= y).length, bottom);
    expect(visible).toBeGreaterThanOrEqual(expected);
    expect(await page.locator(".gc-pool").count()).toEqual(opts.single ? 1 : opts.chronicled ? 4 : 3);
    expect(await page.locator("main:visible").evaluate((el) => el.scrollTop)).toBe(0);
    await fits(page);
    await expect(page.getByRole("tab", { name: "抽数统计" })).toHaveCount(0);
    await expect(page.getByRole("tablist", { name: "选择祈愿卡池" })).toHaveCount(0);
    await page.locator(".gc-pool button").first().click();
    await expect(page.locator('.gc-pool [data-slot="collapsible-content"]').first()).toHaveAttribute(
      "data-state",
      "open",
    );
    const tiles = page.locator(".gc-recent").first().locator(".flat-tile");
    if (!opts.single) {
      const across = await tiles.evaluateAll(
        (items) => items.filter((i) => i.offsetTop === items[0].offsetTop).length,
      );
      expect(across).toBeGreaterThanOrEqual(5);
      await expect(tiles).toHaveCount(18);
      await page.getByRole("switch", { name: "合并抽数" }).click();
      await expect(tiles).toHaveCount(14);
    }
    const tile = tiles.first().locator("button");
    await expect(tile.locator(".tile-face img")).toBeVisible();
    await expect(tile.locator(".flat-count")).toBeVisible();
    await expect(tile.locator(".flat-count")).toHaveText(/^\d+$/);
    await expect(tile.locator(":scope > :not(.sr-only)")).toHaveCount(2);
    expect(errors).toEqual([]);
  });
}

test.describe("手机祈愿头像", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("点按头像查看详情，保留头像下方的抽数", async ({ page }) => {
    const errors = await launch(page, { mobile: true, dark: true, manyFiveStars: true });
    await button(page.getByRole("navigation"), "祈愿").tap();
    const tile = page.locator(".ga-five-tile").first();
    await expect(tile.locator(".flat-count")).toHaveText("69");
    await expect(tile.locator("time")).toHaveCount(0);
    await capture(page, "mobile-grid-dark");
    await tile.tap();
    await expect(page.getByRole("tooltip")).toContainText("甘雨");
    await expect(page.getByRole("tooltip")).toContainText("2026-");
    await capture(page, "mobile-grid-touch");
    await tile.tap();
    await expect(page.getByRole("tooltip")).not.toBeVisible();
    expect(errors).toEqual([]);
  });
});
