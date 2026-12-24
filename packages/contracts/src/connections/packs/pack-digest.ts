import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { serializeCanonicalJson } from "./canonical-json.ts";
import type { KnowledgePack } from "./knowledge-pack.ts";

const ORDER_BEFORE = -1;
const ORDER_AFTER = 1;
const ORDER_EQUAL = 0;

function compareCodeUnits(left: string, right: string): number {
  if (left < right) return ORDER_BEFORE;
  if (left > right) return ORDER_AFTER;
  return ORDER_EQUAL;
}

function sortByIdCanonical<T extends { id: string }>(items: readonly T[]): T[] {
  return [...items].sort((left, right) => {
    const idOrder = compareCodeUnits(left.id, right.id);
    if (idOrder !== ORDER_EQUAL) return idOrder;
    return compareCodeUnits(serializeCanonicalJson(left), serializeCanonicalJson(right));
  });
}

export type KnowledgePackDigestInput = Omit<KnowledgePack, "digest"> & {
  digest?: string | undefined;
};

/**
 * Computes a deterministic lowercase SHA-256 hex digest over a KnowledgePack.
 * Excludes any pre-existing `digest` field, sorts object keys lexicographically,
 * and orders top-level `facts`, `lexicon`, and `rules` collections canonically by `id`.
 */
export function computeKnowledgePackDigest(pack: KnowledgePackDigestInput): string {
  const { digest: _omittedDigest, ...rest } = pack;
  const canonicalPayload = {
    ...rest,
    facts: sortByIdCanonical(pack.facts),
    lexicon: sortByIdCanonical(pack.lexicon),
    rules: sortByIdCanonical(pack.rules)
  };
  const canonicalText = serializeCanonicalJson(canonicalPayload);
  return bytesToHex(sha256(utf8ToBytes(canonicalText)));
}
