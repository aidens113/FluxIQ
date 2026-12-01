// The run store with nothing written down (`./store.ts`): records live as long as this store, so a service
// made again over the same store in one process reads them back, and a new process starts with none.

import type { FluxNodeRunRecord } from "./record.ts";
import type { FluxNodeRunStore } from "./store.ts";

export function createMemoryFluxNodeRunStore(): FluxNodeRunStore {
  const records = new Map<string, FluxNodeRunRecord>();
  return {
    load: async () => [...records.values()].map((record) => structuredClone(record)),
    save: async (record) => { records.set(record.runId, structuredClone(record)); }
  };
}
