import { serializeCanonicalJson } from "@fluxiq/contracts/connections";
import type {
  AttributeChange,
  ContextChange,
  FactTerm,
  SymbolicObservation,
  ViewStateDiff
} from "@fluxiq/contracts/connections";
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

function toDiffLiteralTerm(value: JsonValue | undefined): FactTerm {
  if (value === undefined || value === null) {
    return { kind: "literal", value: null };
  }
  if (typeof value === "string" || typeof value === "boolean") {
    return { kind: "literal", value };
  }
  if (typeof value === "number") {
    return Number.isFinite(value)
      ? { kind: "literal", value }
      : { kind: "literal", value: serializeCanonicalJson(value) };
  }
  return { kind: "literal", value: serializeCanonicalJson(value) };
}

function compareAttributeChanges(left: AttributeChange, right: AttributeChange): number {
  const nodeOrder = compareCodeUnits(left.nodeId, right.nodeId);
  if (nodeOrder !== 0) return nodeOrder;
  return compareCodeUnits(left.attribute, right.attribute);
}

/**
 * Emits canonical symbolic causal-diff observations from a `ViewStateDiff`:
 * - `appeared_node(nodeId)` for every node in `diff.nodesAdded`
 * - `disappeared_node(nodeId)` for every node in `diff.nodesRemoved`
 * - `changed_attr(nodeId, attr, beforeVal, afterVal)` for every entry in `diff.attrsChanged`
 * Sorted deterministically for snapshot-replayable rule matching and relational learning.
 */
export function buildCausalDiffObservations(
  diff: ViewStateDiff,
  stepIndex: number,
  observedAtMs: number
): readonly SymbolicObservation[] {
  const observations: SymbolicObservation[] = [];
  let seq = 0;

  const pushDiffObs = (predicate: string, nodeId: string, args: readonly FactTerm[]): void => {
    observations.push({
      id: `obs_diff_${String(stepIndex)}_${String(seq)}`,
      predicate,
      args: [...args],
      truth: "true",
      stepIndex,
      observedAtMs,
      nodeId,
      evidenceGrade: "observed_fact",
      source: "working_memory.state_diff"
    });
    seq += 1;
  };

  for (const nodeId of [...diff.nodesAdded].sort(compareCodeUnits)) {
    pushDiffObs("appeared_node", nodeId, [{ kind: "nodeId", nodeId }]);
  }

  for (const nodeId of [...diff.nodesRemoved].sort(compareCodeUnits)) {
    pushDiffObs("disappeared_node", nodeId, [{ kind: "nodeId", nodeId }]);
  }

  for (const change of [...diff.attrsChanged].sort(compareAttributeChanges)) {
    pushDiffObs("changed_attr", change.nodeId, [
      { kind: "nodeId", nodeId: change.nodeId },
      { kind: "literal", value: change.attribute },
      toDiffLiteralTerm(change.previousValue),
      toDiffLiteralTerm(change.nextValue)
    ]);
  }

  return observations;
}
