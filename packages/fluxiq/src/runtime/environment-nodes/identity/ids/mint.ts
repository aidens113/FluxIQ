import { environmentNodeKeyDigest } from "@fluxiq/contracts/environment-nodes";

/** The fewest digest characters an id carries. */
const SHORTEST = 4;

/**
 * A new id for a node whose key is `parts`: `n` and the first four characters of
 * the key's digest under `key` (the secret Core holds for the environment's
 * runs), lengthened one character at a time while that id was already given
 * out in this run. Past the digest's full length the key is salted and hashed
 * again, so minting never fails. Without `key` nobody can work an id out from
 * the attribute values it was made from.
 */
export function mintEnvironmentNodeId(parts: readonly string[], used: { has(id: string): boolean }, key: Uint8Array): string {
  for (let salt = 0; ; salt += 1) {
    const digest = environmentNodeKeyDigest(salt === 0 ? parts : [...parts, `~${String(salt)}`], key);
    for (let length = SHORTEST; length <= digest.length; length += 1) {
      const id = `n${digest.slice(0, length)}`;
      if (!used.has(id)) return id;
    }
  }
}
