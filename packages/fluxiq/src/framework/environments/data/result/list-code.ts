import { createHash } from "node:crypto";
import type { Environment } from "@fluxiq/contracts/environment-nodes";

/**
 * The code of the list a read read, for the draft's `reads` and the answer's
 * `listKey`: the same for the same list, opaque, and a digest, so the client's
 * own key never leaves Core.
 */
export function environmentListCode(environment: Environment, list: { key: string }): string {
  return `list:${createHash("sha256").update(JSON.stringify([environment.id, list.key])).digest("hex").slice(0, 16)}`;
}
