import {
  isAttributeExposedToReasoner,
  isEnvironmentNodeReference
} from "@fluxiq/contracts/environment-nodes";
import type {
  Environment,
  EnvironmentNode,
  EnvironmentNodeAttributeDeclaration
} from "@fluxiq/contracts/environment-nodes";
import { environmentViewRunsOf } from "../../environment-nodes/view/runs/index.ts";
import {
  getExposedSpanAttr,
  isGridDataRowWithCells,
  isGridHeaderRowRecord,
  isGridRowRecord,
  type EmitObservationFn,
  type StructuralNodeRecord
} from "./grid-structure.ts";

type ViewRunEntry = Parameters<typeof environmentViewRunsOf>[0][number];

const VIEW_ROOT_PARENT_ID = "view_root";
const NEUTRAL_KIND_ATTRIBUTES = ["role", "kind", "type", "nodeType", "node_type"] as const;
const ORDER_BEFORE = -1;
const ORDER_AFTER = 1;
const ORDER_EQUAL = 0;

function compareCodeUnits(left: string, right: string): number {
  if (left < right) return ORDER_BEFORE;
  if (left > right) return ORDER_AFTER;
  return ORDER_EQUAL;
}

function saysHowItStands(declaration: EnvironmentNodeAttributeDeclaration): boolean {
  return (
    declaration.modelFormat === "flag" ||
    declaration.state !== undefined ||
    isEnvironmentNodeReference(declaration)
  );
}

function findPrimaryKindAttribute(environment: Environment): string | undefined {
  let fallback: string | undefined;
  for (const [name, declaration] of Object.entries(environment.attributes)) {
    if (!isAttributeExposedToReasoner(declaration) || saysHowItStands(declaration)) continue;
    if (declaration.modelFormat === "value") {
      if (declaration.showToModel !== false) return name;
      fallback ??= name;
    }
  }
  if (fallback !== undefined) return fallback;
  for (const candidate of NEUTRAL_KIND_ATTRIBUTES) {
    const declaration = environment.attributes[candidate];
    if (
      declaration !== undefined &&
      isAttributeExposedToReasoner(declaration) &&
      !saysHowItStands(declaration)
    ) {
      return candidate;
    }
  }
  return undefined;
}

function buildNodeShape(
  record: StructuralNodeRecord,
  environment: Environment,
  primaryKindAttr: string | undefined
): string {
  const actions = record.actions;
  const colSpan = getExposedSpanAttr(record, "col");
  const rowSpan = getExposedSpanAttr(record, "row");
  const spanSuffix =
    colSpan > 1 || rowSpan > 1 ? { colSpan, rowSpan } : undefined;

  if (primaryKindAttr !== undefined) {
    const kindValue = record.exposedAttributes[primaryKindAttr];
    if (typeof kindValue === "string" || typeof kindValue === "number" || typeof kindValue === "boolean") {
      return JSON.stringify({
        kind: kindValue,
        actions,
        ...(spanSuffix !== undefined ? spanSuffix : {})
      });
    }
  }

  const shows = Object.keys(record.exposedAttributes)
    .filter((name) => {
      const declaration = environment.attributes[name];
      return declaration !== undefined && !saysHowItStands(declaration);
    })
    .sort(compareCodeUnits);

  return JSON.stringify({
    shows,
    actions,
    ...(spanSuffix !== undefined ? spanSuffix : {})
  });
}

function buildEntrySubtree(
  record: StructuralNodeRecord,
  environment: Environment,
  primaryKindAttr: string | undefined,
  recordsById: ReadonlyMap<string, StructuralNodeRecord>,
  nodeIdByEntryNode: WeakMap<EnvironmentNode, string>,
  cache: Map<string, ViewRunEntry>
): ViewRunEntry {
  const existing = cache.get(record.nodeId);
  if (existing !== undefined) return existing;

  const syntheticNode: EnvironmentNode = { ref: record.nodeId, attributes: {} };
  nodeIdByEntryNode.set(syntheticNode, record.nodeId);

  const children: ViewRunEntry[] = [];
  const parts = new Set<string>();
  for (const childId of record.childIds) {
    const childRecord = recordsById.get(childId);
    if (childRecord === undefined) continue;
    const childEntry = buildEntrySubtree(
      childRecord,
      environment,
      primaryKindAttr,
      recordsById,
      nodeIdByEntryNode,
      cache
    );
    children.push(childEntry);
    parts.add(childEntry.shape);
    // Include grandchild shapes so uniform wrapper cells (e.g. row -> cell -> content)
    // still distinguish alternating row templates in multi-row records.
    for (const grandChild of childEntry.children) {
      parts.add(grandChild.shape);
    }
  }

  // Row cardinality separates multi-row record layouts (e.g. 3-cell title row,
  // 2-cell meta row, 0/1-cell spacer row) without affecting card lists.
  if (isGridRowRecord(record, recordsById)) {
    parts.add(`child_count:${String(record.childIds.length)}`);
  }

  const entry: ViewRunEntry = {
    node: syntheticNode,
    children,
    shape: buildNodeShape(record, environment, primaryKindAttr),
    parts
  };
  cache.set(record.nodeId, entry);
  return entry;
}

function splitAroundHeaderRows(
  childIds: readonly string[],
  recordsById: ReadonlyMap<string, StructuralNodeRecord>
): string[][] {
  const segments: string[][] = [];
  let current: string[] = [];

  for (const childId of childIds) {
    const record = recordsById.get(childId);
    if (record === undefined) continue;
    if (isGridHeaderRowRecord(record, recordsById)) {
      if (current.length > 0) {
        segments.push(current);
        current = [];
      }
      continue;
    }
    current.push(childId);
  }
  if (current.length > 0) {
    segments.push(current);
  }
  return segments;
}

function emitRecordOwners(
  memberNodeId: string,
  groupId: string,
  recordsById: ReadonlyMap<string, StructuralNodeRecord>,
  emitObservation: EmitObservationFn
): void {
  const stack: string[] = [memberNodeId];
  while (stack.length > 0) {
    const currentId = stack.pop()!;
    emitObservation(
      "record_owner",
      [
        { kind: "nodeId", nodeId: currentId },
        { kind: "nodeId", nodeId: groupId }
      ],
      currentId
    );
    const current = recordsById.get(currentId);
    if (current === undefined) continue;
    for (let i = current.childIds.length - 1; i >= 0; i -= 1) {
      stack.push(current.childIds[i]!);
    }
  }
}

/**
 * Reuses Core's `environmentViewRunsOf` / `environmentRecordWidth` to detect repeating
 * sibling runs (both `W = 1` card lists and `W >= 2` paired multi-row records) and emits:
 * - `repeating_group(parentId, groupId, width)`
 * - `record_member(groupId, memberNodeId, offset)`
 * - `record_owner(descendantNodeId, groupId)` for every member and descendant subtree node
 */
export function emitRepeatingGroups(input: {
  readonly environment: Environment;
  readonly rootNodeIds: readonly string[];
  readonly visibleRecords: readonly StructuralNodeRecord[];
  readonly recordsById: ReadonlyMap<string, StructuralNodeRecord>;
  readonly emitObservation: EmitObservationFn;
}): void {
  const { environment, rootNodeIds, visibleRecords, recordsById, emitObservation } = input;
  const primaryKindAttr = findPrimaryKindAttribute(environment);
  const nodeIdByEntryNode = new WeakMap<EnvironmentNode, string>();
  const entryCache = new Map<string, ViewRunEntry>();

  function processSiblingContainer(parentId: string, childIds: readonly string[]): void {
    if (childIds.length < 2) return;
    const segments = splitAroundHeaderRows(childIds, recordsById);

    for (const segmentIds of segments) {
      if (segmentIds.length < 2) continue;
      const entries: ViewRunEntry[] = [];
      for (const childId of segmentIds) {
        const record = recordsById.get(childId);
        if (record === undefined) continue;
        entries.push(
          buildEntrySubtree(record, environment, primaryKindAttr, recordsById, nodeIdByEntryNode, entryCache)
        );
      }
      if (entries.length < 2) continue;

      const runs = environmentViewRunsOf(entries);
      for (const run of runs) {
        if (run.length < 2) continue;
        for (const recordEntries of run) {
          const width = recordEntries.length;
          if (width === 0) continue;
          const firstNodeId = nodeIdByEntryNode.get(recordEntries[0]!.node);
          if (firstNodeId === undefined) continue;
          const groupId = `grp_${firstNodeId}`;

          emitObservation(
            "repeating_group",
            [
              { kind: "nodeId", nodeId: parentId },
              { kind: "nodeId", nodeId: groupId },
              { kind: "literal", value: String(width) }
            ],
            groupId
          );

          for (let offset = 0; offset < width; offset += 1) {
            const memberNodeId = nodeIdByEntryNode.get(recordEntries[offset]!.node);
            if (memberNodeId === undefined) continue;
            emitObservation(
              "record_member",
              [
                { kind: "nodeId", nodeId: groupId },
                { kind: "nodeId", nodeId: memberNodeId },
                { kind: "literal", value: String(offset) }
              ],
              memberNodeId
            );
            emitRecordOwners(memberNodeId, groupId, recordsById, emitObservation);
          }
        }
      }
    }
  }

  processSiblingContainer(VIEW_ROOT_PARENT_ID, rootNodeIds);
  for (const record of visibleRecords) {
    if (record.childIds.length < 2) continue;
    // Direct cells of a grid row are columns of one record, not repeating records.
    if (isGridDataRowWithCells(record, recordsById)) continue;
    processSiblingContainer(record.nodeId, record.childIds);
  }
}
