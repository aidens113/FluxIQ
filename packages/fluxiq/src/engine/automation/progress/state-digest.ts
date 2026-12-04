import type { JsonObject } from "../../../core/index.ts";
import { automationStudioProgressDigest } from "./digest.ts";

/** What a snapshot says of the state it was taken in. */
type SeenState = { stateDigest?: string | undefined; summary?: JsonObject | undefined };

/** Each snapshot's digest, worked out once: the page a step ended on is often the one the next began on. */
const digests = new WeakMap<object, string>();

/**
 * One captured state as a digest, for equality alone: the host's own
 * (`stateDigest`) when it states one, which leaves out what differs between two
 * captures of one state, else the digest of the summary it gave. Nothing for a
 * capture that says neither, which is a state nobody saw.
 */
export function automationStudioStateDigest(snapshot: SeenState | undefined): string | undefined {
  if (!snapshot) return undefined;
  if (typeof snapshot.stateDigest === "string" && snapshot.stateDigest) return snapshot.stateDigest;
  if (!snapshot.summary) return undefined;
  const known = digests.get(snapshot.summary);
  if (known !== undefined) return known;
  const digest = automationStudioProgressDigest(snapshot.summary);
  digests.set(snapshot.summary, digest);
  return digest;
}
