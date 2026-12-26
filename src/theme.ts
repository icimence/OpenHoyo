import { useSyncExternalStore } from "react";
import { syncSystemBars } from "./platform";

export type ThemeMode = "auto" | "light" | "dark";
const themeKey = "hoyo-theme";
const motionKey = "hoyo-reduce-motion";
const dark = matchMedia("(prefers-color-scheme: dark)");
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function readTheme(): ThemeMode {
  const saved = localStorage.getItem(themeKey);
  return saved === "light" || saved === "auto" ? saved : "dark";
}
const preferLess = () => localStorage.getItem(motionKey) === "1";
const reduce = () => reduced.matches || preferLess();

function apply() {
  const mode = readTheme();
  const root = document.documentElement;
  root.dataset.theme = mode === "auto" ? (dark.matches ? "dark" : "light") : mode;
  syncSystemBars(root.dataset.theme === "light");
  root.dataset.motion = reduce() ? "reduced" : "full";
  listeners.forEach((fn) => fn());
}
export function initTheme() {
  dark.addEventListener("change", apply);
  reduced.addEventListener("change", apply);
  apply();
}
export function setTheme(mode: ThemeMode) {
  localStorage.setItem(themeKey, mode);
  apply();
  console.info(`[theme] 已切换外观 ${mode}`);
}
export function setReducedMotion(value: boolean) {
  localStorage.setItem(motionKey, value ? "1" : "0");
  apply();
  console.info(`[theme] 减少动态效果 ${value}`);
}
export const useTheme = () => useSyncExternalStore(subscribe, readTheme);
export const useReducedMotion = () => useSyncExternalStore(subscribe, reduce);
export const useMotionPreference = () => useSyncExternalStore(subscribe, preferLess);
export const useSystemReducedMotion = () => useSyncExternalStore(subscribe, () => reduced.matches);
