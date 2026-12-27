import { expect, test } from "@playwright/test";
import { launch } from "./fixture.mjs";

async function icons(root, selector, paths) {
  const images = root.locator(selector);
  await expect(images).toHaveCount(paths.length);
  await expect
    .poll(() =>
      images.evaluateAll((nodes) =>
        nodes.map(
          (img) => img.naturalWidth > 0 && img.getBoundingClientRect().width > 0 && img.getAttribute("src"),
        ),
      ),
    )
    .toEqual(paths.map((path) => "/icons/" + path + ".png"));
}

const board = [
  "ui/UI_ItemIcon_106",
  "ui/UI_ItemIcon_204",
  "ui/UI_MarkQuest_Events_Proce",
  "ui/UI_MarkTower",
  "nav/DailyNote",
];
const capture = (page, name) =>
  page.screenshot({ path: "test-results/icons-" + name + ".png", animations: "disabled" });

test("手机主页、便笺、角色选择和资源提醒使用游戏原图", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = await launch(page, { mobile: true });
  const nav = page.getByRole("navigation", { name: "主导航" });
  const open = (name) => nav.getByRole("button", { name, exact: true }).click();
  const main = page.locator("main:visible");
  await icons(main, ".hm-note .fd-section-title img", ["nav/DailyNote"]);
  await icons(main, ".hm-pity .fd-section-title img", ["nav/GachaLog"]);
  await icons(main, ".dn-board img", board);
  await icons(main, ".hm-foot img", ["ui/UI_ItemIcon_220021"]);
  await icons(main, ".hm-quick img", ["nav/AvatarProperty", "nav/GachaLog"]);
  await icons(main, ".hm-cycle img", ["nav/SpiralAbyss", "nav/RoleCombat", "nav/HardChallenge"]);
  await capture(page, "home");

  await open("便笺");
  await icons(main, ".dn-more >> nth=0 >> .fd-section-title img", [
    "ui/UI_MarkQuest_Main_Proce",
    "ui/UI_ItemIcon_220021",
  ]);
  await expect(main.locator(".dn-expeditions img").first()).toHaveAttribute("src", /[?]side$/);
  await main.locator(".dn-more").first().scrollIntoViewIfNeeded();
  await capture(page, "daily");

  await open("角色");
  const picker = main.locator(".ap-mobile-select button").first();
  await expect(picker.locator("img")).toHaveAttribute("src", /[?]side$/);
  await expect(main.locator(".ap-promote")).toHaveCount(2);
  await expect(main.locator(".ap-con .ap-lock")).toHaveCount(4);
  await expect(main.locator(".ap-weapon img")).toHaveAttribute(
    "src",
    "/gacha-icons/" + encodeURIComponent("天空之翼") + ".webp",
  );
  await capture(page, "character");
  await picker.click();
  await expect(page.getByRole("option").locator('img[src$="?side"]')).toHaveCount(10);
  await capture(page, "select");
  await page.getByRole("option").nth(1).click();
  await expect(picker).toContainText("可莉");

  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("tab", { name: "提醒", exact: true }).click();
  await icons(main, ".rm-group .fd-section-title img", ["ui/UI_ItemIcon_106", "ui/UI_ItemIcon_204"]);
  await main.locator(".rm-group").nth(1).scrollIntoViewIfNeeded();
  await capture(page, "reminders");
  expect(errors).toEqual([]);
});

for (const dark of [false, true]) {
  test("手机深境螺旋和剧诗区分已获得和未获得的原版标记 " + (dark ? "深色" : "浅色"), async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    const errors = await launch(page, { mobile: true, dark, partialStars: true });
    await page.getByRole("navigation").getByRole("button", { name: "挑战" }).click();
    const main = page.locator("main:visible");
    await icons(main, ".ch-stars img", Array(12).fill("ui/UI_Icon_Tower_Star"));
    await expect(main.locator(".ch-stars .on")).toHaveCount(10);
    await expect(main.getByRole("img", { name: "8 / 9 星" })).toBeVisible();
    await main.locator(".ch-level").scrollIntoViewIfNeeded();
    await capture(page, dark ? "abyss-dark" : "abyss");
    await page.getByRole("tab", { name: "幻想真境剧诗" }).click();
    await expect(main.locator(".ch-medal")).toHaveCount(2);
    await expect(main.locator(".ch-medal.on")).toHaveText("★");
    expect(errors).toEqual([]);
  });
}

test("星级占比 2798 抽 45 个五星，弧长按比例且不会被四星遮挡", async ({ page }) => {
  const errors = await launch(page, { smallSlice: true });
  await page.getByRole("button", { name: "祈愿记录", exact: true }).first().click();
  await page.getByRole("tab", { name: "星级占比" }).first().click();
  const chart = page.getByRole("img", { name: "角色活动祈愿星级占比" });
  const block = chart.locator("../..");
  const center = block.locator("[aria-live=polite]");
  await expect(center).toContainText("2,798");
  await chart.scrollIntoViewIfNeeded();
  await expect(chart.locator("g").first()).toHaveCSS("opacity", "1");
  const slices = await chart.evaluate((svg) => {
    const paths = [...svg.querySelectorAll("path[stroke]:not([stroke=transparent])")];
    const lengths = paths.map((p) => p.getTotalLength());
    return paths.map((p, i) => ({
      share: lengths[i] / lengths.reduce((a, b) => a + b, 0),
      clear: Array.from({ length: 21 }, (_, j) => p.getPointAtLength((lengths[i] * j) / 20)).every(
        (point) => !paths.some((other) => other !== p && other.isPointInStroke(point)),
      ),
    }));
  });
  expect(slices).toHaveLength(3);
  expect(slices.every((s) => s.clear)).toBe(true);
  expect(slices[0].share).toBeCloseTo(45 / 2798, 5);
  const legend = block.locator("[data-donut-legend]");
  await expect(legend.first()).toContainText("1.6%");
  await block.screenshot({ path: "test-results/ratio-2798.png", animations: "disabled" });
  await legend.first().focus();
  await expect(center).toContainText("五星 · 1.6%");
  await expect(center.locator("p:first-child")).toHaveText("45");
  await block.screenshot({ path: "test-results/ratio-focused.png", animations: "disabled" });
  await page.keyboard.press("ArrowDown");
  await expect(center.locator("p:first-child")).toHaveText("322");
  await legend.nth(1).blur();
  await expect(center.locator("p:first-child")).toHaveText("2,798");
  expect(errors).toEqual([]);
});
