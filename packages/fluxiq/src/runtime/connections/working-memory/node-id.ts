import { serializeCanonicalJson } from "@fluxiq/contracts/connections";
import {
  environmentNodeKeyDigest,
  environmentNodeSecretNames,
  isEnvironmentNodeReference
} from "@fluxiq/contracts/environment-nodes";
import type { Environment, EnvironmentNode } from "@fluxiq/contracts/environment-nodes";
import type { WorkingMemoryState } from "./types.ts";

const NODE_ID_DIGEST_CHARS = 8;

/** Private side map keeping client `ref` values completely outside serialized state and observations. */
const WORKING_MEMORY_REF_STORE = new WeakMap<WorkingMemoryState, ReadonlyMap<string, string>>();

/** Associates an immutable `nodeId -> ref` map with a WorkingMemoryState instance. */
export function attachNodeRefMap(state: WorkingMemoryState, nodeIdToRef: ReadonlyMap<string, string>): void {
  WORKING_MEMORY_REF_STORE.set(state, new Map(nodeIdToRef));
}

/** Resolves the private client `ref` for a Core node ID on a given working-memory state. */
export function resolveNodeRef(state: WorkingMemoryState, nodeId: string): string | undefined {
  return WORKING_MEMORY_REF_STORE.get(state)?.get(nodeId);
}

/** Checks whether a Core node ID has a private client `ref` binding in this working-memory state. */
export function hasNodeRef(state: WorkingMemoryState, nodeId: string): boolean {
  return WORKING_MEMORY_REF_STORE.get(state)?.has(nodeId) ?? false;
}

/**
 * Mints a deterministic Core node ID (`n<short-hash>`) solely from `environment.id`
 * and the non-secret, non-reference `identity.idFrom` attributes plus a collision counter.
 * Never reads `node.ref` or any secret attribute value.
 */
export function mintDeterministicNodeId(
  environment: Environment,
  node: EnvironmentNode,
  baseCounts: Map<string, number>,
  usedIds: Set<string>
): string {
  const isSecret = environmentNodeSecretNames(node as unknown as Record<string, unknown>);
  const parts: string[] = [environment.id];

  for (const attrName of environment.identity.idFrom) {
    if (isSecret?.(attrName)) {
      parts.push(`${attrName}:<withheld>`);
      continue;
    }
    const declaration = environment.attributes[attrName];
    if (isEnvironmentNodeReference(declaration)) {
      parts.push(`${attrName}:<ref>`);
      continue;
    }
    const attrValue = node.attributes[attrName];
    if (attrValue === undefined) {
      parts.push(`${attrName}:<absent>`);
      continue;
    }
    parts.push(`${attrName}=${serializeCanonicalJson(attrValue)}`);
  }

  const baseDigest = environmentNodeKeyDigest(parts);
  const occurrence = baseCounts.get(baseDigest) ?? 0;
  baseCounts.set(baseDigest, occurrence + 1);

  if (occurrence === 0) {
    const candidate = `n${baseDigest.slice(0, NODE_ID_DIGEST_CHARS)}`;
    if (!usedIds.has(candidate)) {
      usedIds.add(candidate);
      return candidate;
    }
  }

  let collisionIndex = occurrence;
  while (true) {
    const disambiguatedDigest = environmentNodeKeyDigest([...parts, `collision:${String(collisionIndex)}`]);
    const candidate = `n${disambiguatedDigest.slice(0, NODE_ID_DIGEST_CHARS)}`;
    if (!usedIds.has(candidate)) {
      usedIds.add(candidate);
      return candidate;
    }
    collisionIndex += 1;
  }
}
