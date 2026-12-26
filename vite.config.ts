import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// `tauri android dev` 会注入 TAURI_DEV_HOST（本机局域网地址），手机/模拟器经此访问开发服务器
const host = process.env.TAURI_DEV_HOST;
// 5173 可能落在 Windows 动态保留端口段内，可用 VITE_PORT 覆盖（需同步 tauri devUrl）
const port = Number(process.env.VITE_PORT) || 5173;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src/beui", import.meta.url)) } },
  clearScreen: false,
  // 只扫描应用入口，避免把 Rust / Android 构建目录中的报告和历史产物当作页面。
  optimizeDeps: {
    entries: ["index.html"],
    include: ["@tanstack/react-virtual", "@tauri-apps/plugin-notification"],
  },
  server: {
    watch: { ignored: ["**/src-tauri/**", "**/dist-android/**", "**/test-results/**"] },
    port,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: port + 1 } : undefined,
  },
  build: {
    target: "chrome110",
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return "react";
          if (/node_modules\/(motion|motion-dom|motion-utils|framer-motion)\//.test(id)) return "motion";
        },
      },
    },
  },
});
