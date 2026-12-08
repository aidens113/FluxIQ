import path from "node:path";
import { SQLiteModelSpendAuthority, SQLiteSpendingLimitStore, SpendingStorage } from "fluxiq/platform";
import type { SpendingPort } from "./types";

const state = globalThis as typeof globalThis & { __fluxiqSpending?: Map<string, { storage: SpendingStorage; port: SpendingPort }> };
const held = state.__fluxiqSpending ??= new Map();

/**
 * The spending limits and the month's spend of this web server's platform root
 * (the primary instance's FluxIQ root). One per root, shared by separately
 * bundled routes. Limits carry their workspace id, so one file serves them all.
 */
export async function getSpendingPort(): Promise<SpendingPort> {
  const { getFluxIQAfterReload } = await import("../../../lib/fluxiq");
  const root = path.resolve((await getFluxIQAfterReload()).paths.fluxiq);
  let entry = held.get(root);
  if (!entry) {
    const storage = new SpendingStorage({ rootDir: path.join(root, "platform", "spending") });
    entry = { storage, port: { limits: new SQLiteSpendingLimitStore(storage), authority: new SQLiteModelSpendAuthority(storage) } };
    held.set(root, entry);
  }
  return entry.port;
}
