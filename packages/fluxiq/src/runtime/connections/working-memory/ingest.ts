import { serializeCanonicalJson } from "@fluxiq/contracts/connections";
import type { FactTerm, SymbolicObservation } from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import {
  environmentNodeSecretNames,
  environmentViewWithoutSecrets,
  isAttributeExposedToReasoner,
  isEnvironmentNodeReference
} from "@fluxiq/contracts/environment-nodes";
import type {
  Environment,
  EnvironmentNode,
  EnvironmentNodeAttributeValue
} from "@fluxiq/contracts/environment-nodes";
import { emitGridStructure, type StructuralNodeRecord } from "./grid-structure.ts";
import { attachNodeRefMap, mintDeterministicNodeId } from "./node-id.ts";
import { emitRepeatingGroups } from "./repeating-groups.ts";
import { computeStateSignature, computeViewStateDiff } from "./state-diff.ts";
import type {
  IngestEnvironmentViewInput,
  WorkingMemoryNodeSnapshot,
  WorkingMemoryState
} from "./types.ts";

const ORDER_BEFORE = -1;
const ORDER_AFTER = 1;
const ORDER_EQUAL = 0;
const SNAPSHOT_SIG_PREFIX_CHARS = 8;

function compareCodeUnits(left: string, right: string): number {
  if (left < right) return ORDER_BEFORE;
  if (left > right) return ORDER_AFTER;
  return ORDER_EQUAL;
}

type VisibleNodeRecord = {
  readonly nodeId: string;
  readonly parentId?: string;
  readonly node: EnvironmentNode;
  readonly childIds: string[];
};

function toJsonValue(value: EnvironmentNodeAttributeValue): JsonValue {
  if (typeof value === "string" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : 0;
  }
  if (Array.isArray(value)) {
    return [...value];
  }
  const copy: Record<string, JsonValue> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string" || typeof entry === "number" || typeof entry === "boolean") {
      copy[key] = entry;
    }
  }
  return copy;
}

function collectShownActions(environment: Environment): readonly string[] {
  const shown: string[] = [];
  for (const [actionName, declaration] of Object.entries(environment.actions)) {
    if (declaration.offeredOn === "shown") {
      shown.push(actionName);
    }
  }
  shown.sort(compareCodeUnits);
  return shown;
}

function collectNodeActions(
  environment: Environment,
  node: EnvironmentNode,
  shownActions: readonly string[]
): readonly string[] {
  const unique = new Set<string>(shownActions);
  for (const actionName of node.actions ?? []) {
    if (Object.hasOwn(environment.actions, actionName)) {
      unique.add(actionName);
    }
  }
  return [...unique].sort(compareCodeUnits);
}

/**
 * Ingests an `EnvironmentView` into an immutable, reasoner-safe `WorkingMemoryState`.
 * Strips all secret values, keeps client `ref` mappings in a private side map, filters
 * attributes through `isAttributeExposedToReasoner`, emits typed `SymbolicObservation`s,
 * invokes optional `groundText` on exposed string attributes, and computes `stateSignature`.
 */
export function ingestEnvironmentView(input: IngestEnvironmentViewInput): WorkingMemoryState {
  const { environment, previous, lexicon, groundText } = input;
  const cleanView = environmentViewWithoutSecrets(input.view);
  const stepIndex = input.viewSequence ?? (previous !== undefined ? previous.stepIndex + 1 : 0);
  const observedAtMs = input.observedAtMs ?? 0;

  const baseCounts = new Map<string, number>();
  const usedIds = new Set<string>();
  const nodeIdToRef = new Map<string, string>();
  const refToNodeId = new Map<string, string>();
  const visibleRecords: VisibleNodeRecord[] = [];
  const rootNodeIds: string[] = [];

  function walkVisible(nodes: readonly EnvironmentNode[], parentId: string | undefined, parentChildren?: string[]): void {
    for (const node of nodes) {
      if (node.hidden === true) continue;
      const nodeId = mintDeterministicNodeId(environment, node, baseCounts, usedIds);
      nodeIdToRef.set(nodeId, node.ref);
      if (!refToNodeId.has(node.ref)) {
        refToNodeId.set(node.ref, nodeId);
      }

      const childIds: string[] = [];
      const record: VisibleNodeRecord = {
        nodeId,
        ...(parentId !== undefined ? { parentId } : {}),
        node,
        childIds
      };
      visibleRecords.push(record);

      if (parentChildren !== undefined) {
        parentChildren.push(nodeId);
      } else {
        rootNodeIds.push(nodeId);
      }

      if (node.children !== undefined && node.children.length > 0) {
        walkVisible(node.children, nodeId, childIds);
      }
    }
  }

  walkVisible(cleanView.nodes, undefined);

  const observations: SymbolicObservation[] = [];
  let observationSeq = 0;

  function emitObservation(
    predicate: string,
    args: readonly FactTerm[],
    nodeId?: string
  ): void {
    const id = `obs_${String(stepIndex)}_${String(observationSeq)}`;
    observationSeq += 1;
    observations.push({
      id,
      predicate,
      args: [...args],
      truth: "true",
      stepIndex,
      observedAtMs,
      ...(nodeId !== undefined ? { nodeId } : {}),
      evidenceGrade: "observed_fact",
      source: "working_memory.ingest"
    });
  }

  const shownActions = collectShownActions(environment);
  const nodeSnapshots = new Map<string, WorkingMemoryNodeSnapshot>();
  const structuralRecords: StructuralNodeRecord[] = [];
  const structuralRecordsById = new Map<string, StructuralNodeRecord>();

  for (const record of visibleRecords) {
    const { nodeId, parentId, node, childIds } = record;
    const isSecret = environmentNodeSecretNames(node as unknown as Record<string, unknown>);
    const secretAttributeNames = Array.isArray(node.secret)
      ? [...node.secret].filter((name): name is string => typeof name === "string").sort(compareCodeUnits)
      : [];

    emitObservation("node_present", [{ kind: "nodeId", nodeId }], nodeId);

    if (parentId !== undefined) {
      emitObservation(
        "child_of",
        [
          { kind: "nodeId", nodeId },
          { kind: "nodeId", nodeId: parentId }
        ],
        nodeId
      );
    }

    const exposedAttributes: Record<string, JsonValue> = {};
    const sortedAttrNames = Object.keys(node.attributes).sort(compareCodeUnits);

    for (const attrName of sortedAttrNames) {
      if (isSecret?.(attrName)) continue;
      const declaration = environment.attributes[attrName];
      if (declaration === undefined) continue;
      if (!isAttributeExposedToReasoner(declaration)) continue;

      const rawValue = node.attributes[attrName];
      if (rawValue === undefined) continue;

      if (isEnvironmentNodeReference(declaration)) {
        if (typeof rawValue === "string") {
          const targetId = refToNodeId.get(rawValue);
          if (targetId !== undefined) {
            exposedAttributes[attrName] = targetId;
            emitObservation(
              "node_attr",
              [
                { kind: "nodeId", nodeId },
                { kind: "literal", value: attrName },
                { kind: "nodeId", nodeId: targetId }
              ],
              nodeId
            );
          }
        } else if (Array.isArray(rawValue)) {
          const resolvedIds: string[] = [];
          for (const item of rawValue) {
            if (typeof item !== "string") continue;
            const targetId = refToNodeId.get(item);
            if (targetId !== undefined) {
              resolvedIds.push(targetId);
              emitObservation(
                "node_attr",
                [
                  { kind: "nodeId", nodeId },
                  { kind: "literal", value: attrName },
                  { kind: "nodeId", nodeId: targetId }
                ],
                nodeId
              );
            }
          }
          if (resolvedIds.length > 0) {
            exposedAttributes[attrName] = resolvedIds;
          }
        }
        continue;
      }

      if (typeof rawValue === "number" && !Number.isFinite(rawValue)) {
        continue;
      }

      exposedAttributes[attrName] = toJsonValue(rawValue);

      if (typeof rawValue === "string" || typeof rawValue === "number" || typeof rawValue === "boolean") {
        emitObservation(
          "node_attr",
          [
            { kind: "nodeId", nodeId },
            { kind: "literal", value: attrName },
            { kind: "literal", value: rawValue }
          ],
          nodeId
        );

        if (typeof rawValue === "string" && rawValue.length > 0 && groundText !== undefined) {
          const grounded = groundText({
            nodeId,
            attribute: attrName,
            text: rawValue,
            stepIndex,
            observedAtMs,
            ...(lexicon !== undefined ? { lexicon } : {})
          });
          for (const groundedObs of grounded) {
            observations.push(groundedObs);
          }
        }
      } else if (Array.isArray(rawValue)) {
        for (const item of rawValue) {
          if (typeof item !== "string") continue;
          emitObservation(
            "node_attr",
            [
              { kind: "nodeId", nodeId },
              { kind: "literal", value: attrName },
              { kind: "literal", value: item }
            ],
            nodeId
          );
          if (item.length > 0 && groundText !== undefined) {
            const grounded = groundText({
              nodeId,
              attribute: attrName,
              text: item,
              stepIndex,
              observedAtMs,
              ...(lexicon !== undefined ? { lexicon } : {})
            });
            for (const groundedObs of grounded) {
              observations.push(groundedObs);
            }
          }
        }
      } else {
        emitObservation(
          "node_attr",
          [
            { kind: "nodeId", nodeId },
            { kind: "literal", value: attrName },
            { kind: "literal", value: serializeCanonicalJson(exposedAttributes[attrName]) }
          ],
          nodeId
        );
      }
    }

    const actions = collectNodeActions(environment, node, shownActions);
    for (const actionName of actions) {
      emitObservation(
        "offers_action",
        [
          { kind: "nodeId", nodeId },
          { kind: "literal", value: actionName }
        ],
        nodeId
      );
    }

    const frozenAttributes = Object.freeze(exposedAttributes);
    nodeSnapshots.set(nodeId, {
      nodeId,
      ...(parentId !== undefined ? { parentId } : {}),
      childIds: [...childIds],
      attributes: frozenAttributes,
      actions,
      secretAttributeNames
    });

    const structuralRecord: StructuralNodeRecord = {
      nodeId,
      ...(parentId !== undefined ? { parentId } : {}),
      childIds,
      exposedAttributes: frozenAttributes,
      actions
    };
    structuralRecords.push(structuralRecord);
    structuralRecordsById.set(nodeId, structuralRecord);
  }

  function emitOrderedSiblings(siblingIds: readonly string[]): void {
    for (let index = 0; index < siblingIds.length; index += 1) {
      const currentId = siblingIds[index]!;
      emitObservation(
        "child_index",
        [
          { kind: "nodeId", nodeId: currentId },
          { kind: "literal", value: String(index) }
        ],
        currentId
      );
      if (index > 0) {
        const previousId = siblingIds[index - 1]!;
        emitObservation(
          "next_sibling",
          [
            { kind: "nodeId", nodeId: previousId },
            { kind: "nodeId", nodeId: currentId }
          ],
          previousId
        );
      }
    }
  }

  if (rootNodeIds.length > 0) {
    emitOrderedSiblings(rootNodeIds);
  }
  for (const record of visibleRecords) {
    if (record.childIds.length > 0) {
      emitOrderedSiblings(record.childIds);
    }
  }

  emitGridStructure({
    rootNodeIds,
    visibleRecords: structuralRecords,
    recordsById: structuralRecordsById,
    emitObservation
  });

  emitRepeatingGroups({
    environment,
    rootNodeIds,
    visibleRecords: structuralRecords,
    recordsById: structuralRecordsById,
    emitObservation
  });

  const contextCopy: Record<string, string> = {};
  const rawContext = cleanView.context ?? {};
  for (const key of Object.keys(rawContext).sort(compareCodeUnits)) {
    const value = rawContext[key];
    if (value === undefined) continue;
    contextCopy[key] = value;
    emitObservation("view_context", [
      { kind: "literal", value: key },
      { kind: "literal", value }
    ]);
  }

  const observationsByPredicate = new Map<string, SymbolicObservation[]>();
  const observationsByNodeId = new Map<string, SymbolicObservation[]>();
  for (const observation of observations) {
    const byPred = observationsByPredicate.get(observation.predicate);
    if (byPred !== undefined) {
      byPred.push(observation);
    } else {
      observationsByPredicate.set(observation.predicate, [observation]);
    }

    if (observation.nodeId !== undefined) {
      const byNode = observationsByNodeId.get(observation.nodeId);
      if (byNode !== undefined) {
        byNode.push(observation);
      } else {
        observationsByNodeId.set(observation.nodeId, [observation]);
      }
    }
  }

  const stateSignature = computeStateSignature({
    environmentId: environment.id,
    settled: cleanView.settled,
    context: contextCopy,
    nodes: nodeSnapshots
  });
  const snapshotId = `snap_${String(stepIndex)}_${stateSignature.slice(4, 4 + SNAPSHOT_SIG_PREFIX_CHARS)}`;

  const privateRefLookup = new Map(nodeIdToRef);

  const baseState: WorkingMemoryState = {
    snapshotId,
    environmentId: environment.id,
    stepIndex,
    observedAtMs,
    settled: cleanView.settled,
    context: Object.freeze(contextCopy),
    nodes: nodeSnapshots,
    rootNodeIds: Object.freeze(rootNodeIds),
    observations: Object.freeze(observations),
    observationsByPredicate,
    observationsByNodeId,
    stateSignature,
    resolveRef: (nodeId: string) => privateRefLookup.get(nodeId)
  };

  if (previous === undefined && input.dataReturned === undefined) {
    attachNodeRefMap(baseState, privateRefLookup);
    return baseState;
  }

  const diffFromPrevious = computeViewStateDiff(previous, baseState, input.dataReturned, {
    recordedAtMs: observedAtMs
  });
  const stateWithDiff: WorkingMemoryState = {
    ...baseState,
    diffFromPrevious
  };
  attachNodeRefMap(stateWithDiff, privateRefLookup);
  return stateWithDiff;
}
