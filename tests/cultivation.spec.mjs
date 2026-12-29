import { test, expect } from "@playwright/test";
import { launch } from "./fixture.mjs";
import AxeBuilder from "@axe-core/playwright";

const button = (p, name) => p.getByRole("button", { name, exact: true });
const tab = (p, name) => p.getByRole("tab", { name, exact: true });
const level = (p, name) => p.getByRole("spinbutton", { name, exact: true });
const main = (p) => p.locator("main:visible");
async function fits(p, label) {
  const size = await main(p).evaluate((el) => [el.clientWidth, el.scrollWidth]);
  expect(size[1]).toBeLessThanOrEqual(size[0] + 1);
  await p.screenshot({ path: "test-results/training-" + label + ".png", animations: "disabled" });
}
async function audit(page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(violations.map((v) => [v.id, v.nodes[0].target, v.nodes[0].failureSummary])).toEqual([]);
}
test("同步角色建计划、汇总、修改、切 UID、动态提醒和自动完成", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-30T10:00:00+08:00"));
  const errors = await launch(page, { training: true });
  await button(page, "我的角色").first().click();
  await button(page, "制定养成目标").click();
  await expect(level(page, "角色目标等级")).toHaveValue("90");
  await level(page, "元素爆发目标等级").fill("10");
  await page.getByRole("switch", { name: "同时养成武器" }).click();
  await expect(main(page)).toContainText("「诗文」的哲学");
  await expect(main(page)).toContainText("精锻用魔矿");
  await fits(page, "editor");
  await audit(page);
  await button(page, "加入养成计划").click();
  await expect(tab(page, "进行中 1")).toHaveAttribute("aria-selected", "true");
  await fits(page, "plan");
  await button(page, "修改温迪的目标").click();
  await level(page, "元素战技目标等级").fill("9");
  await button(page, "更新养成目标").click();
  await expect(main(page).locator(".cu-plan")).toContainText("7 → 9");
  await button(page, "主页").click();
  const reminder = main(page).locator(".hm-training");
  await expect(reminder).toContainText("温迪");
  await expect(reminder).toContainText("「诗文」的哲学");
  await expect(reminder).toContainText("忘却之峡");
  await expect(reminder).not.toContainText("精锻用魔矿");
  await fits(page, "today");
  await main(page).locator(".hm-role button").click();
  await page.getByRole("option", { name: /霜月/ }).click();
  await expect(reminder).toHaveCount(0);
  await main(page).locator(".hm-role button").click();
  await page.getByRole("option", { name: /星落/ }).click();
  await expect(reminder).toContainText("温迪");
  await page.evaluate(() => {
    const row = window.avatarData.detail.list[0];
    row.skills[1].level = 9;
    row.skills[2].level = 10;
    row.base.promote_level = 6;
  });
  await main(page).locator(".hm-hero .fd-refresh").click();
  await expect(reminder).toHaveCount(0);
  await button(page, "养成计划").first().click();
  await expect(tab(page, "进行中 1")).toBeVisible();
  await expect(main(page)).not.toContainText("「诗文」的哲学");
  await page.evaluate(() => {
    window.avatarData.list.list[0].level = 90;
    window.avatarData.detail.list[0].weapon.level = 90;
  });
  await button(page, "同步角色").click();
  await expect(tab(page, "已完成 1")).toBeVisible();
  await tab(page, "已完成 1").click();
  await expect(main(page).locator(".cu-plan")).toContainText("已完成");
  await expect.poll(() => page.evaluate(() => window.plans["1:100000001"][0].completed_at)).toBeTruthy();
  await button(page, "移除温迪的计划").click();
  await button(page.getByRole("dialog"), "移除").click();
  await expect(tab(page, "已完成 0")).toBeVisible();
  expect(errors).toEqual([]);
});

test("手机深色养成、添加多个计划、查看单人材料与离线失败回退", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const errors = await launch(page, { training: true, mobile: true, dark: true });
  await button(page.getByRole("navigation"), "角色").click();
  await tab(page, "养成计划").click();
  await expect(main(page)).toContainText("加入养成计划");
  await button(page, "全 10").click();
  await fits(page, "mobile");
  await audit(page);
  await button(page, "加入养成计划").click();
  await button(page, "新建计划").click();
  await expect(main(page).locator(".cu-choose")).toContainText("可莉");
  await button(page, "全 10").click();
  await button(page, "加入养成计划").click();
  await expect(tab(page, "进行中 2")).toBeVisible();
  await expect(main(page)).toContainText("「自由」的哲学");
  await expect(main(page)).toContainText("「诗文」的哲学");
  await button(page, "只看此角色材料").first().click();
  await expect(main(page).locator(".cu-materials")).not.toContainText("「诗文」的哲学");
  await button(page, "查看全部材料").click();
  await page.evaluate(() => {
    window.syncFailed = true;
  });
  await button(page, "同步角色").click();
  await expect(main(page)).toContainText("角色同步失败");
  await expect(tab(page, "进行中 2")).toBeVisible();
  await fits(page, "mobile-plans");
  expect(errors).toEqual([]);
});

test("未登录可手动计算角色三天赋及不同星级的武器", async ({ page }) => {
  const errors = await launch(page, { guest: true });
  await button(page, "养成计划").first().click();
  await page.getByRole("button", { name: /^选择角色，/ }).click();
  await page.getByLabel("搜索名称").fill("神里绫华");
  await page.getByRole("button", { name: /神里绫华/ }).click();
  await expect(main(page)).toContainText("7,050,030");
  await expect(main(page)).toContainText("「风雅」的哲学");
  await expect(main(page)).toContainText("×114");
  await expect(main(page)).toContainText("菫色之庭 · 周二、五、日");
  await tab(page, "天赋").click();
  await expect(main(page)).toContainText("4,957,500");
  await tab(page, "角色").click();
  await expect(main(page)).toContainText("2,092,530");
  await level(page, "角色当前等级").fill("80");
  await expect(main(page)).toContainText("804,625");
  await page.getByRole("checkbox", { name: "角色当前已突破" }).click();
  await expect(main(page)).toContainText("684,625");
  await expect(main(page)).not.toContainText("恒常机关之心");
  await tab(page, "武器").first().click();
  await page.getByRole("button", { name: /^选择武器，/ }).click();
  await page.getByLabel("搜索名称").fill("猎弓");
  await page.getByRole("button", { name: /^猎弓/ }).click();
  await expect(level(page, "武器目标等级")).toHaveValue("70");
  await expect(main(page)).toContainText("91,987");
  await expect(button(page, "加入养成计划")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("有计划时自动拉取过期练度，达标后重返主页不再额外拉取", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-30T10:00:00+08:00"));
  const errors = await launch(page, { training: true });
  await expect(page.getByText("36 / 36 星")).toBeVisible();
  expect(await page.evaluate(() => window.commands.includes("avatar_property_refresh"))).toBe(false);
  await button(page, "养成计划").first().click();
  await button(page, "全 10").click();
  await button(page, "加入养成计划").click();
  await expect(tab(page, "进行中 1")).toBeVisible();
  await page.evaluate(() => {
    window.finishTraining = true;
    window.staleTraining = true;
  });
  await button(page, "主页").click();
  await expect.poll(() => page.evaluate(() => window.plans["1:100000001"][0].completed_at)).toBeTruthy();
  await expect(main(page).locator(".hm-training")).toHaveCount(0);
  await button(page, "养成计划").first().click();
  await expect(tab(page, "已完成 1")).toHaveAttribute("aria-selected", "true");
  await page.evaluate(() => {
    window.staleTraining = true;
  });
  await button(page, "主页").click();
  await expect(page.getByText("36 / 36 星")).toBeVisible();
  expect(
    await page.evaluate(() => window.commands.filter((c) => c === "avatar_property_refresh").length),
  ).toBe(1);
  expect(errors).toEqual([]);
});

test("凌晨四点换日，已经打开的主页会按新一天筛选，离线图标可解码", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-28T03:59:30+08:00"));
  const errors = await launch(page, { training: true });
  await button(page, "养成计划").first().click();
  await button(page, "全 10").click();
  await button(page, "加入养成计划").click();
  await expect(tab(page, "进行中 1")).toBeVisible();
  await button(page, "主页").click();
  const today = main(page).locator(".hm-training");
  await expect(today).toContainText("周日");
  await expect(today).toContainText("「诗文」的哲学");
  const ready = await today
    .locator(".cu-icon > span")
    .first()
    .evaluate(async (element) => {
      const img = new Image();
      img.src = getComputedStyle(element).backgroundImage.split('"')[1];
      await img.decode();
      return img.naturalWidth === 24 * 64 && new URL(img.src).origin === location.origin;
    });
  expect(ready).toBe(true);
  await page.clock.setFixedTime(new Date("2026-12-28T04:00:00+08:00"));
  await page.evaluate(() => window.dispatchEvent(new Event("hoyo-resume")));
  await expect(today).toHaveCount(0);
  await page.clock.setFixedTime(new Date("2026-12-30T04:00:00+08:00"));
  await page.evaluate(() => window.dispatchEvent(new Event("hoyo-resume")));
  await expect(today).toContainText("周三");
  expect(errors).toEqual([]);
});

test("接口没有突破阶数时可以手动确认，保存后即时完成仅突破的目标", async ({ page }) => {
  const errors = await launch(page, { training: true });
  await page.evaluate(() => {
    delete window.avatarData.list.list[0].promote_level;
  });
  await button(page, "养成计划").first().click();
  await level(page, "角色目标等级").fill("80");
  await page.getByRole("checkbox", { name: /角色目标含突破/ }).click();
  await expect(main(page).locator(".cu-materials")).toContainText("120,000");
  await button(page, "加入养成计划").click();
  await button(page, "修改温迪的目标").click();
  await page.getByRole("checkbox", { name: /已完成 80 级突破/ }).click();
  await button(page, "保存并完成计划").click();
  await expect(tab(page, "已完成 1")).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => page.evaluate(() => window.plans["1:100000001"][0].completed_at)).toBeTruthy();
  expect(errors).toEqual([]);
});
