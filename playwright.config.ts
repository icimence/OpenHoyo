import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  fullyParallel: true,
  workers: 2,
  use: {
    baseURL: "http://127.0.0.1:5874",
    browserName: "chromium",
    channel: process.env.PW_CHANNEL ?? (process.platform === "win32" ? "chrome" : undefined),
    viewport: { width: 1200, height: 800 },
    locale: "zh-CN",
    timezoneId: "Asia/Shanghai",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: process.env.PW_PREVIEW
      ? "npm run preview -- --host 127.0.0.1 --port 5874 --strictPort"
      : "npm run dev -- --host 127.0.0.1 --port 5874",
    url: "http://127.0.0.1:5874",
    reuseExistingServer: false,
  },
  timeout: 30000,
});
