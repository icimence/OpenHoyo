import { useSyncExternalStore } from "react";

/** Tauri 事件和异步任务独立于页面生命周期，界面只订阅快照。 */
export function store<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const get = () => value;
  return {
    get,
    set(next: T) {
      value = next;
      listeners.forEach((fn) => fn());
    },
    useValue: () => useSyncExternalStore(subscribe, get),
  };
}
