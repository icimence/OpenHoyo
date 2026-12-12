/** One loader belongs to one mounted page and captures one account/UID/kind. */
export function createChronicleLoader<T>(options: {
  active: () => boolean;
  readCache: () => Promise<T[]>;
  fetchRemote: () => Promise<T[]>;
  publish: (records: T[]) => void;
  busy: (value: boolean) => void;
  failed: (error: unknown) => void;
}) {
  let refreshing = false;
  let remoteSucceeded = false;
  let started = false;

  async function loadCache(): Promise<void> {
    try {
      const records = await options.readCache();
      // Even an empty successful remote response is authoritative.
      if (options.active() && !remoteSucceeded) options.publish(records);
    } catch {
      // A cache error must not prevent the network refresh.
    }
  }

  async function refresh(): Promise<void> {
    if (!options.active() || refreshing) return;
    refreshing = true;
    options.busy(true);
    try {
      const records = await options.fetchRemote();
      if (!options.active()) return;
      remoteSucceeded = true;
      options.publish(records);
    } catch (error) {
      if (options.active()) options.failed(error);
    } finally {
      refreshing = false;
      if (options.active()) options.busy(false);
    }
  }

  return {
    refresh,
    start() {
      if (started || !options.active()) return;
      started = true;
      return Promise.all([loadCache(), refresh()]);
    },
  };
}
