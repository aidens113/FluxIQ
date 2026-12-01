import path from "node:path";
import type { SQLiteEnvironmentStore } from "fluxiq/platform";
import type { EnvironmentHoldings } from "./holdings";

// The same process-wide registries `getEnvironmentStore` and `getEnvironmentHoldings` keep.
const state = globalThis as typeof globalThis & {
  __fluxiqEnvironmentStores?: Map<string, SQLiteEnvironmentStore>;
  __fluxiqEnvironmentHoldings?: Map<string, EnvironmentHoldings>;
};

/**
 * Closes a drained FluxIQ root's environment store, whose connection is kept between operations
 * (t1121), so nothing waits on the idle timer at exit. Its holdings go with it, so a runtime started
 * on the root again gets one new store and holdings over it. Opens nothing.
 */
export async function closeEnvironmentStore(platformRoot: string): Promise<void> {
  const root = path.resolve(platformRoot);
  const store = state.__fluxiqEnvironmentStores?.get(root);
  state.__fluxiqEnvironmentStores?.delete(root);
  state.__fluxiqEnvironmentHoldings?.delete(root);
  await store?.close();
}
