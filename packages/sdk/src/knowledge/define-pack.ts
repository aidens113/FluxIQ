import {
  computeKnowledgePackDigest,
  knowledgePackSchema,
  type KnowledgePack
} from "@fluxiq/contracts/connections";
import type { KnowledgePackDraft } from "./types.ts";

function freezeDeep<T>(value: T): T {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Object.isFrozen(value)) {
    return value;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      freezeDeep(item);
    }
    return Object.freeze(value);
  }
  for (const nested of Object.values(value as Record<string, unknown>)) {
    freezeDeep(nested);
  }
  return Object.freeze(value);
}

function stripDigest(draft: unknown): unknown {
  if (draft === null || typeof draft !== "object" || Array.isArray(draft)) {
    return draft;
  }
  const { digest: _staleDigest, ...withoutDigest } = draft as Record<string, unknown>;
  return withoutDigest;
}

/**
 * Validates a KnowledgePack draft via `knowledgePackSchema`, strips any stale digest,
 * stamps a canonical SHA-256 `digest`, and returns a deeply immutable `KnowledgePack`.
 */
export function defineKnowledgePack(draft: KnowledgePackDraft): KnowledgePack {
  const validated = knowledgePackSchema.parse(stripDigest(draft));
  const digest = computeKnowledgePackDigest(validated);
  const stamped: KnowledgePack = {
    ...validated,
    digest
  };
  return freezeDeep(stamped);
}
