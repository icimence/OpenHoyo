import { test, expect } from "@playwright/test";
import { launch } from "./fixture.mjs";
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";

test("当前版本的完整空间预估在下载前可见，选择在线模式不会下载", async ({ page }) => {
  const data = JSON.parse(readFileSync(new URL("../src-tauri/src/data/static_images.json", import.meta.url)));
  const sizePreview = [Object.values(data.wiki), data.images].map((files, i) => {
    const total_bytes = files.reduce((n, [, bytes]) => n + bytes, 0);
    return {
      key: i ? "records" : "wiki",
      total: files.length,
      cached: 0,
      total_bytes,
      remaining_bytes: total_bytes,
    };
  });
  const mb = (sizePreview.reduce((n, g) => n + g.total_bytes, 0) / 1048576).toFixed(1);
  const errors = await launch(page, { guide: true, guest: true, downloads: true, sizePreview });
  await page.getByRole("button", { name: "使用此位置" }).click();
  await expect(page.getByText("全部约 " + mb + " MB")).toBeVisible();
  await page.screenshot({ path: "test-results/images-first-install.png", animations: "disabled" });
  await page.getByRole("switch", { name: "保存到本地" }).click();
  await page.getByRole("button", { name: "开始使用" }).click();
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("tab", { name: "存储与图像资源" }).click();
  await expect(page.getByText("全部约 " + mb + " MB")).toBeVisible();
  await page.screenshot({ path: "test-results/images-total.png", animations: "disabled" });
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(violations.map((v) => [v.id, v.nodes[0].target, v.nodes[0].failureSummary])).toEqual([]);
  expect(await page.evaluate(() => window.downloadBatches)).toEqual([]);
  expect(errors).toEqual([]);
});

test("引导按勾选项扣除已保存的空间，支持停止和继续下载", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = await launch(page, { mobile: true, guide: true, guest: true, downloads: true });
  await expect(page.getByText("48.0 MB", { exact: true })).toBeVisible();
  await expect(page.getByText("全部约 50.0 MB")).toBeVisible();
  await page.screenshot({ path: "test-results/download-guide.png" });
  const option = page.getByRole("checkbox", { name: "角色、装备与战绩图片" });
  await option.click();
  await expect(page.getByText("8.0 MB", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "开始下载" }).click();
  await expect(page.getByRole("progressbar", { name: "图片下载总进度" })).toHaveAttribute(
    "aria-valuemax",
    "100",
  );
  await page.getByRole("button", { name: "停止下载" }).click();
  await expect(page.getByText("下载已停止", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "继续下载" }).click();
  await expect(page.getByText("下载完成", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "开始使用" }).click();
  await expect(page.getByText("欢迎回来，旅行者")).toBeVisible();
  expect(await page.evaluate(() => window.downloadBatches)).toEqual([["wiki"], ["wiki"]]);
  expect(errors).toEqual([]);
});

test("设置一键下载全部图片、显示总进度、只补失败文件", async ({ page }) => {
  const errors = await launch(page, { downloads: true, failedDownload: true });
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("tab", { name: "存储与图像资源" }).click();
  const estimate = page.getByText("48.0 MB", { exact: true });
  await expect(estimate).toBeAttached();
  await estimate.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/download-settings.png" });
  await page.getByRole("switch", { name: "保存到本地" }).click();
  const bar = page.getByRole("progressbar", { name: "图片下载总进度" });
  await expect(bar).toHaveAttribute("aria-valuemax", "500");
  await expect(bar).toHaveAttribute("aria-valuenow", "20");
  await page.screenshot({ path: "test-results/download-progress.png" });
  await expect(page.getByText(/1 张下载失败/)).toBeVisible();
  await expect(page.getByRole("progressbar", { name: "角色、装备与战绩图片" })).toHaveAttribute(
    "aria-valuenow", "99",
  );
  await expect(page.getByText("102 KB", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "继续下载" }).click();
  await expect(bar).toHaveAttribute("aria-valuenow", "499");
  await expect(page.getByText("下载完成", { exact: true })).toBeVisible();
  await expect(bar).toHaveAttribute("aria-valuenow", "500");
  await expect(page.getByText("0 KB", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.downloadBatches)).toEqual([
    ["wiki", "records"],
    ["wiki", "records"],
  ]);
  expect(errors).toEqual([]);
});
