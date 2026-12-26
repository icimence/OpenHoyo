import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { launch } from "./fixture.mjs";

test("主要页面的控件名称、语义和对比度", async ({ page }) => {
  test.setTimeout(90000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const errors = await launch(page);
  const violations = [];
  for (const name of ["主页", "祈愿记录", "分析", "我的角色", "设置", "提醒", "反馈中心"]) {
    if (["分析", "提醒", "反馈中心"].includes(name)) await page.getByRole("tab", { name, exact: true }).click();
    else await page.getByRole("button", { name, exact: true }).first().click();
    await page.waitForTimeout(600);
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    for (const v of results.violations) {
      violations.push([
        name,
        v.id,
        v.nodes.length,
        v.nodes.slice(0, 5).map((n) => n.target),
        v.nodes[0].failureSummary,
      ]);
    }
  }
  expect(errors).toEqual([]);
  expect(violations).toEqual([]);
});

test("Android 深色模式的底部导航和表单", async ({ page }) => {
  test.setTimeout(60000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = await launch(page, { mobile: true, dark: true });
  const issues = [];
  for (const name of ["主页", "祈愿", "角色", "挑战", "设置"]) {
    if (name === "设置") await page.getByRole("button", { name, exact: true }).click();
    else await page.getByRole("navigation").getByRole("button", { name, exact: true }).click();
    await page.waitForTimeout(500);
    const { violations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    for (const v of violations)
      issues.push([name, v.id, v.nodes.map((n) => n.target).slice(0, 3), v.nodes[0].failureSummary]);
  }
  expect(errors).toEqual([]);
  expect(issues).toEqual([]);
});
