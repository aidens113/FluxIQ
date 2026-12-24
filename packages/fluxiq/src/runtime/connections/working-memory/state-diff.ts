import { serializeCanonicalJson } from "@fluxiq/contracts/connections";
import type { AttributeChange, ContextChange, ViewStateDiff } from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import { environmentNodeKeyDigest } from "@fluxiq/contracts/environment-nodes";
import type { ViewStateDiffMeta, WorkingMemoryNodeSnapshot, WorkingMemoryState } from "./types.ts";

const ORDER_BEFORE = -1;
const ORDER_AFTER = 1;
const ORDER_EQUAL = 0;

function compareCodeUnits(left: string, right: string): number {
  if (left < right) return ORDER_BEFORE;
  if (left > right) return ORDER_AFTER;
  return ORDER_EQUAL;
}

type StateSignatureInput = {
  readonly environmentId: string;
  readonly settled: boolean;
  readonly context: Readonly<Record<string, string>>;
  readonly nodes: ReadonlyMap<string, WorkingMemoryNodeSnapshot>;
};

/**
 * Computes a deterministic signature string over the visible structure of a working-memory state.
 * Invariant to private `ref` strings and stripped secret values; suitable for cycle detection.
 */
export function computeStateSignature(state: StateSignatureInput): string {
  const sortedContextEntries = Object.keys(state.context)
    .sort(compareCodeUnits)
    .map((key) => [key, state.context[key] ?? ""] as const);

  const sortedNodePayloads = [...state.nodes.values()]
    .sort((left, right) => compareCodeUnits(left.nodeId, right.nodeId))
    .map((node) => ({
      nodeId: node.nodeId,
      parentId: node.parentId ?? null,
      childIds: [...node.childIds],
      attributes: node.attributes,
      actions: [...node.actions].sort(compareCodeUnits)
    }));

  const canonical = serializeCanonicalJson({
    environmentId: state.environmentId,
    settled: state.settled,
    context: sortedContextEntries,
    nodes: sortedNodePayloads
  });

  return `sig_${environmentNodeKeyDigest([canonical])}`;
}

function jsonValuesEqual(left: JsonValue | undefined, right: JsonValue | undefined): boolean {
  if (left === undefined && right === undefined) return true;
  if (left === undefined || right === undefined) return false;
  return serializeCanonicalJson(left) === serializeCanonicalJson(right);
}

/**
 * Computes the exact structural ViewStateDiff between `previous` and `current` working-memory states.
 * All arrays are canonically sorted for bit-for-bit reproducibility.
 */
export function computeViewStateDiff(
  previous: WorkingMemoryState | undefined,
  current: WorkingMemoryState,
  dataReturned?: JsonValue,
  meta?: ViewStateDiffMeta
): ViewStateDiff {
  const nodesAdded: string[] = [];
  const nodesRemoved: string[] = [];
  const attrsChanged: AttributeChange[] = [];
  const contextChanged: ContextChange[] = [];

  const previousNodes = previous?.nodes;
  for (const nodeId of current.nodes.keys()) {
    if (previousNodes === undefined || !previousNodes.has(nodeId)) {
      nodesAdded.push(nodeId);
    }
  }
  nodesAdded.sort(compareCodeUnits);

  if (previousNodes !== undefined) {
    for (const nodeId of previousNodes.keys()) {
      if (!current.nodes.has(nodeId)) {
        nodesRemoved.push(nodeId);
      }
    }
    nodesRemoved.sort(compareCodeUnits);

    const sharedNodeIds = [...current.nodes.keys()]
      .filter((nodeId) => previousNodes.has(nodeId))
      .sort(compareCodeUnits);

    for (const nodeId of sharedNodeIds) {
      const prevNode = previousNodes.get(nodeId);
      const nextNode = current.nodes.get(nodeId);
      if (prevNode === undefined || nextNode === undefined) continue;

      const attrNames = new Set<string>([
        ...Object.keys(prevNode.attributes),
        ...Object.keys(nextNode.attributes)
      ]);
      const sortedAttrNames = [...attrNames].sort(compareCodeUnits);

      for (const attribute of sortedAttrNames) {
        const previousValue = prevNode.attributes[attribute];
        const nextValue = nextNode.attributes[attribute];
        if (!jsonValuesEqual(previousValue, nextValue)) {
          attrsChanged.push({
            nodeId,
            attribute,
            ...(previousValue !== undefined ? { previousValue } : {}),
            ...(nextValue !== undefined ? { nextValue } : {})
          });
        }
      }
    }
  }

  const prevContext = previous?.context ?? {};
  const nextContext = current.context;
  const contextKeys = new Set<string>([...Object.keys(prevContext), ...Object.keys(nextContext)]);
  const sortedContextKeys = [...contextKeys].sort(compareCodeUnits);

  for (const field of sortedContextKeys) {
    const previousValue = prevContext[field];
    const nextValue = nextContext[field];
    if (previousValue !== nextValue) {
      contextChanged.push({
        field,
        ...(previousValue !== undefined ? { previousValue } : {}),
        ...(nextValue !== undefined ? { nextValue } : {})
      });
    }
  }

  return {
    ...(previous !== undefined ? { beforeSnapshotId: previous.snapshotId } : {}),
    afterSnapshotId: current.snapshotId,
    nodesAdded,
    nodesRemoved,
    attrsChanged,
    contextChanged,
    ...(dataReturned !== undefined ? { dataReturned } : {}),
    ...(meta?.actionId !== undefined ? { actionId: meta.actionId } : {}),
    ...(meta?.targetNodeId !== undefined ? { targetNodeId: meta.targetNodeId } : {}),
    ...(meta?.recordedAtMs !== undefined ? { recordedAtMs: meta.recordedAtMs } : {})
  };
}
