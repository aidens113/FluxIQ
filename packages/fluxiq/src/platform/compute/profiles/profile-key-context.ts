import { createHash } from "node:crypto";
import type { SecretKeyProtectionContext } from "../../custody/index.ts";

/**
 * The host keyring's context for one workspace profile key, so a sealed key opens only as that key of
 * that workspace in that store. `sealDigest` is the SHA-256 of the canonical JSON naming the key's
 * purpose, store, workspace and version: there is no separately sealed record to digest, so the digest
 * binds what the key is for.
 */
export function profileKeyContext(storeId: string, workspaceId: string, version: number): SecretKeyProtectionContext {
  if (!Number.isSafeInteger(version) || version < 1) throw new TypeError("Invalid profile key version.");
  const sealDigest = createHash("sha256").update(JSON.stringify(["fluxiq.compute.profile-key.v1", storeId, workspaceId, version]), "utf8").digest("hex");
  return { storeId, ownerUserId: workspaceId, recordId: `profile-key:${workspaceId}:${version}`, sealDigest };
}
