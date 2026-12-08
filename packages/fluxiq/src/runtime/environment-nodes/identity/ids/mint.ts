import { environmentNodeKeyDigest } from "@fluxiq/contracts/environment-nodes";

/** The fewest digest characters an id carries. */
const SHORTEST = 4;

/** Sets of node ids currently in use on the view (`live`) and retired from prior views (`retired`). */
export type EnvironmentNodeUsedIds =
  | { has(id: string): boolean }
  | { live: { has(id: string): boolean }; retired?: { has(id: string): boolean } | undefined };

/** Number of salted short-hash attempts before falling back to longer prefixes when only retired ids conflict. */
const RETIRED_SHORT_SALTS = 256;

/**
 * A new id for a node whose key is `parts`: `n` and the first four characters of
 * the key's digest under `key` (the secret Core holds for the environment's
 * runs). When an id collides with a live node in the current view it lengthens
 * one character at a time so live siblings stay prefix-linked; when it collides
 * only with retired nodes from prior views, it tries fresh salted four-character
 * digests first so active handles do not grow across SPA route revisits. Past
 * those attempts it lengthens and salts monotonically, so minting never fails.
 */
export function mintEnvironmentNodeId(parts: readonly string[], used: EnvironmentNodeUsedIds, key: Uint8Array): string {
  const live = "has" in used ? used : used.live;
  const retired = "has" in used ? undefined : used.retired;
  const digest0 = environmentNodeKeyDigest(parts, key);
  for (let length = SHORTEST; length <= digest0.length; length += 1) {
    const id = `n${digest0.slice(0, length)}`;
    if (live.has(id)) continue;
    if (!retired?.has(id)) return id;
    break;
  }
  if (retired !== undefined) {
    for (let salt = 1; salt <= RETIRED_SHORT_SALTS; salt += 1) {
      const digest = environmentNodeKeyDigest([...parts, `~${String(salt)}`], key);
      const id = `n${digest.slice(0, SHORTEST)}`;
      if (!live.has(id) && !retired.has(id)) return id;
    }
  }
  for (let salt = 0; ; salt += 1) {
    const digest = environmentNodeKeyDigest(salt === 0 ? parts : [...parts, `~${String(salt)}`], key);
    for (let length = SHORTEST; length <= digest.length; length += 1) {
      const id = `n${digest.slice(0, length)}`;
      if (!live.has(id) && !retired?.has(id)) return id;
    }
  }
}
