import type { FactAtom, ReferenceFrameKind } from "@fluxiq/contracts/connections";
import { prototypeSimilarity } from "./prototype-hash.ts";
import type {
  BoundingBox,
  DirtyTile,
  EntityTrackerOptions,
  ExtractedVisualRegion,
  GlobalShiftVector,
  TopologyRelation,
  TrackerUpdateResult,
  VisualEntity,
  VisualEntityLifecycle
} from "./types.ts";

const DEFAULT_ENTITY_CAPACITY = 256;
const DEFAULT_TRACK_AFTER_FRAMES = 1;
const DEFAULT_ESTABLISH_AFTER_FRAMES = 2;
const DEFAULT_ARCHIVE_AFTER_MISSED = 3;
const DEFAULT_IOU_THRESHOLD = 0.25;
const DEFAULT_PROTO_SIMILARITY_THRESHOLD = 0.78;
const DEFAULT_INDEPENDENT_MOTION_PX = 6;

/** Persistent client-side entity tracker with IoU+prototype matching, occlusion, motion frames, and topology. */
export type VisualEntityTracker = {
  readonly update: (
    regions: readonly ExtractedVisualRegion[],
    dirtyRects: readonly BoundingBox[],
    globalShift: GlobalShiftVector,
    frameIndex: number
  ) => TrackerUpdateResult;
  readonly getEntity: (entityId: string) => VisualEntity | undefined;
  readonly reset: () => void;
};

type MutableEntity = {
  entityId: string;
  lifecycle: VisualEntityLifecycle;
  bounds: BoundingBox;
  velocityPx: { dx: number; dy: number };
  parentEntityId?: string;
  childEntityIds: string[];
  attributes: VisualEntity["attributes"];
  signature: VisualEntity["signature"];
  elevationScore: number;
  occludedByEntityId?: string;
  isOccluded: boolean;
  firstSeenFrame: number;
  lastSeenFrame: number;
  seenCount: number;
  missedFrames: number;
  observedMotionFrames: number;
  stickyObserverFrames: number;
};

function intersectionArea(a: BoundingBox, b: BoundingBox): number {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.width, b.x + b.width);
  const y1 = Math.min(a.y + a.height, b.y + b.height);
  if (x1 <= x0 || y1 <= y0) return 0;
  return (x1 - x0) * (y1 - y0);
}

function boxIou(a: BoundingBox, b: BoundingBox): number {
  const inter = intersectionArea(a, b);
  if (inter === 0) return 0;
  const union = a.width * a.height + b.width * b.height - inter;
  return union > 0 ? inter / union : 0;
}

function boxCenter(b: BoundingBox): { readonly cx: number; readonly cy: number } {
  return { cx: b.x + b.width * 0.5, cy: b.y + b.height * 0.5 };
}

function boxOverlapsAny(box: BoundingBox, rects: readonly BoundingBox[]): boolean {
  for (const r of rects) {
    if (intersectionArea(box, r) > 0) return true;
  }
  return false;
}

function isBoxContainedIn(inner: BoundingBox, outer: BoundingBox): boolean {
  const inter = intersectionArea(inner, outer);
  const innerArea = inner.width * inner.height;
  return innerArea > 0 && inter / innerArea >= 0.85 && innerArea < outer.width * outer.height;
}

function areAdjacent(a: BoundingBox, b: BoundingBox): boolean {
  const gapX = Math.max(0, Math.max(a.x - (b.x + b.width), b.x - (a.x + a.width)));
  const gapY = Math.max(0, Math.max(a.y - (b.y + b.height), b.y - (a.y + a.height)));
  const hOverlap = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const vOverlap = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (gapX <= 48 && vOverlap > Math.min(a.height, b.height) * 0.4) return true;
  if (gapY <= 48 && hOverlap > Math.min(a.width, b.width) * 0.4) return true;
  return false;
}

function depthRankOf(entity: MutableEntity): number {
  if (entity.attributes.shapeClass === "modal_overlay" || entity.elevationScore >= 0.8) return 3;
  if (entity.attributes.depthLayer === "foreground") return 2;
  if (entity.attributes.depthLayer === "midground") return 1;
  return 0;
}

function classifyReferenceFrame(
  entity: MutableEntity,
  displacementX: number,
  displacementY: number,
  globalShift: GlobalShiftVector,
  independentMotionPx: number
): ReferenceFrameKind {
  // Elevated overlay/HUD bar staying locked near viewport origin during camera pan -> observer_relative.
  const hasGlobalShift =
    globalShift.confidence >= 0.25 &&
    (Math.abs(globalShift.dxPx) >= 8 || Math.abs(globalShift.dyPx) >= 8);
  const rawMove = Math.hypot(displacementX, displacementY);
  const residualMove = Math.hypot(displacementX - globalShift.dxPx, displacementY - globalShift.dyPx);

  if (
    entity.attributes.shapeClass === "bar" &&
    entity.bounds.y <= 96 &&
    (!hasGlobalShift || rawMove <= independentMotionPx)
  ) {
    entity.stickyObserverFrames += 1;
    if (hasGlobalShift || entity.attributes.depthLayer === "foreground" || entity.stickyObserverFrames >= 1) {
      return "observer_relative";
    }
  }

  if (hasGlobalShift) {
    if (rawMove <= independentMotionPx) {
      entity.stickyObserverFrames += 1;
      return "observer_relative";
    }
    if (residualMove <= Math.max(independentMotionPx * 2, Math.abs(globalShift.dxPx) * 0.6)) {
      return "world_stationary";
    }
    entity.observedMotionFrames += 1;
    return "independently_moving";
  }

  if (rawMove > independentMotionPx) {
    entity.observedMotionFrames += 1;
    return "independently_moving";
  }
  if (entity.observedMotionFrames >= 1) return "independently_moving";
  if (entity.stickyObserverFrames >= 1 && entity.attributes.shapeClass === "bar" && entity.bounds.y <= 96) {
    return "observer_relative";
  }
  return "world_stationary";
}

function freezeEntity(e: MutableEntity): VisualEntity {
  return {
    entityId: e.entityId,
    lifecycle: e.lifecycle,
    bounds: { ...e.bounds },
    velocityPx: { ...e.velocityPx },
    ...(e.parentEntityId !== undefined ? { parentEntityId: e.parentEntityId } : {}),
    childEntityIds: [...e.childEntityIds],
    attributes: { ...e.attributes },
    signature: e.signature,
    elevationScore: e.elevationScore,
    ...(e.occludedByEntityId !== undefined ? { occludedByEntityId: e.occludedByEntityId } : {}),
    isOccluded: e.isOccluded,
    firstSeenFrame: e.firstSeenFrame,
    lastSeenFrame: e.lastSeenFrame,
    seenCount: e.seenCount,
    missedFrames: e.missedFrames,
    observedMotionFrames: e.observedMotionFrames
  };
}

function assignAlignedGridGroups(active: MutableEntity[]): TopologyRelation[] {
  const relations: TopologyRelation[] = [];
  const grouped = new Map<string, MutableEntity[]>();

  // Clear previous group labels before recomputing over current visible siblings.
  for (const e of active) {
    const { alignedGridGroup: _drop, ...rest } = e.attributes;
    e.attributes = rest;
  }

  const byParent = new Map<string, MutableEntity[]>();
  for (const e of active) {
    if (e.attributes.shapeClass === "panel" || e.attributes.shapeClass === "modal_overlay") continue;
    const pKey = e.parentEntityId ?? "__root__";
    const list = byParent.get(pKey);
    if (list !== undefined) list.push(e);
    else byParent.set(pKey, [e]);
  }

  let groupSeq = 0;
  for (const siblings of byParent.values()) {
    if (siblings.length < 2) continue;
    const visited = new Set<string>();
    for (let i = 0; i < siblings.length; i += 1) {
      const seed = siblings[i]!;
      if (visited.has(seed.entityId)) continue;
      const cluster = [seed];
      for (let j = i + 1; j < siblings.length; j += 1) {
        const other = siblings[j]!;
        if (visited.has(other.entityId)) continue;
        const sizeCompatible =
          Math.abs(seed.bounds.width - other.bounds.width) <= Math.max(24, seed.bounds.width * 0.25) &&
          Math.abs(seed.bounds.height - other.bounds.height) <= Math.max(24, seed.bounds.height * 0.25);
        const sameShape = seed.attributes.shapeClass === other.attributes.shapeClass;
        const rowAligned = Math.abs(seed.bounds.y - other.bounds.y) <= 14;
        const colAligned = Math.abs(seed.bounds.x - other.bounds.x) <= 14;
        if (sameShape && sizeCompatible && (rowAligned || colAligned)) {
          cluster.push(other);
        }
      }
      if (cluster.length >= 2) {
        const groupId = `grid_${String(groupSeq++)}`;
        grouped.set(groupId, cluster);
        for (const member of cluster) {
          visited.add(member.entityId);
          member.attributes = { ...member.attributes, alignedGridGroup: groupId };
        }
        cluster.sort((a, b) => a.entityId.localeCompare(b.entityId));
        for (let aIdx = 0; aIdx < cluster.length; aIdx += 1) {
          for (let bIdx = aIdx + 1; bIdx < cluster.length; bIdx += 1) {
            relations.push({
              kind: "aligned_with",
              fromEntityId: cluster[aIdx]!.entityId,
              toEntityId: cluster[bIdx]!.entityId
            });
            relations.push({
              kind: "aligned_with",
              fromEntityId: cluster[bIdx]!.entityId,
              toEntityId: cluster[aIdx]!.entityId
            });
          }
        }
      }
    }
  }
  return relations;
}

/**
 * Creates a persistent client-side visual entity tracker maintaining lifecycle
 * (`candidate -> tracked -> established -> archived`), hard memory capacity,
 * camera-vs-independent reference frame classification, occlusion detection,
 * grid alignment, and exact topological `FactAtom[]` emission.
 */
export function createVisualEntityTracker(options: EntityTrackerOptions = {}): VisualEntityTracker {
  const entityCapacity = Math.max(16, Math.floor(options.entityCapacity ?? DEFAULT_ENTITY_CAPACITY));
  const trackAfterFrames = Math.max(1, Math.floor(options.trackAfterFrames ?? DEFAULT_TRACK_AFTER_FRAMES));
  const establishAfterFrames = Math.max(
    trackAfterFrames,
    Math.floor(options.establishAfterFrames ?? DEFAULT_ESTABLISH_AFTER_FRAMES)
  );
  const archiveAfterMissed = Math.max(1, Math.floor(options.archiveAfterMissedFrames ?? DEFAULT_ARCHIVE_AFTER_MISSED));
  const iouThreshold = options.iouThreshold ?? DEFAULT_IOU_THRESHOLD;
  const protoThreshold = options.protoSimilarityThreshold ?? DEFAULT_PROTO_SIMILARITY_THRESHOLD;
  const independentMotionPx = options.independentMotionPx ?? DEFAULT_INDEPENDENT_MOTION_PX;

  const store = new Map<string, MutableEntity>();
  let seq = 0;

  function enforceCapacity(): string[] {
    const evicted: string[] = [];
    if (store.size <= entityCapacity) return evicted;
    const priority = (e: MutableEntity): number => {
      if (e.lifecycle === "archived") return 0;
      if (e.isOccluded) return 2;
      if (e.lifecycle === "candidate") return 1;
      if (e.lifecycle === "tracked") return 3;
      return 4;
    };
    const ordered = [...store.values()].sort(
      (a, b) => priority(a) - priority(b) || a.lastSeenFrame - b.lastSeenFrame || a.seenCount - b.seenCount
    );
    let idx = 0;
    while (store.size > entityCapacity && idx < ordered.length) {
      const victim = ordered[idx++]!;
      store.delete(victim.entityId);
      evicted.push(victim.entityId);
    }
    return evicted;
  }

  function advanceLifecycle(e: MutableEntity): void {
    if (e.seenCount >= establishAfterFrames) e.lifecycle = "established";
    else if (e.seenCount >= trackAfterFrames) e.lifecycle = "tracked";
    else e.lifecycle = "candidate";
  }

  return {
    reset: () => {
      store.clear();
      seq = 0;
    },
    getEntity: (entityId: string) => {
      const found = store.get(entityId);
      return found !== undefined ? freezeEntity(found) : undefined;
    },
    update: (regions, dirtyRects, globalShift, frameIndex): TrackerUpdateResult => {
      const unmatchedExisting = new Set<string>();
      for (const e of store.values()) {
        if (e.lifecycle === "archived") continue;
        if (boxOverlapsAny(e.bounds, dirtyRects)) {
          unmatchedExisting.add(e.entityId);
        } else if (!e.isOccluded) {
          // Entity stayed cleanly visible outside dirty rects on this frame.
          e.lastSeenFrame = frameIndex;
          e.seenCount += 1;
          advanceLifecycle(e);
        }
      }

      const tempToEntityId = new Map<string, string>();
      const matchedThisFrame = new Set<string>();
      const matchPairs: Array<{ readonly regionIdx: number; readonly entityId: string; readonly score: number }> = [];

      // Score candidate associations using spatial IoU (shifted by camera pan) + prototype similarity.
      for (let rIdx = 0; rIdx < regions.length; rIdx += 1) {
        const reg = regions[rIdx]!;
        for (const eId of unmatchedExisting) {
          const existing = store.get(eId)!;
          const shiftedBounds: BoundingBox = {
            x: existing.bounds.x + globalShift.dxPx,
            y: existing.bounds.y + globalShift.dyPx,
            width: existing.bounds.width,
            height: existing.bounds.height
          };
          const iouRaw = boxIou(reg.bounds, existing.bounds);
          const iouShifted = boxIou(reg.bounds, shiftedBounds);
          const bestIou = Math.max(iouRaw, iouShifted);
          const pSim = prototypeSimilarity(reg.signature, existing.signature);
          const shapeBonus = reg.attributes.shapeClass === existing.attributes.shapeClass ? 0.12 : 0;

          if (bestIou >= iouThreshold || (pSim >= protoThreshold && shapeBonus > 0)) {
            const score = bestIou * 0.65 + pSim * 0.28 + shapeBonus;
            matchPairs.push({ regionIdx: rIdx, entityId: eId, score });
          }
        }
      }

      matchPairs.sort((a, b) => b.score - a.score);
      const assignedRegions = new Set<number>();

      for (const pair of matchPairs) {
        if (assignedRegions.has(pair.regionIdx) || matchedThisFrame.has(pair.entityId)) continue;
        assignedRegions.add(pair.regionIdx);
        matchedThisFrame.add(pair.entityId);
        unmatchedExisting.delete(pair.entityId);

        const reg = regions[pair.regionIdx]!;
        const e = store.get(pair.entityId)!;
        const oldCenter = boxCenter(e.bounds);
        const newCenter = boxCenter(reg.bounds);
        const dx = newCenter.cx - oldCenter.cx;
        const dy = newCenter.cy - oldCenter.cy;

        e.bounds = { ...reg.bounds };
        e.velocityPx = { dx, dy };
        e.signature = reg.signature;
        e.elevationScore = reg.elevationScore;
        const refFrame = classifyReferenceFrame(e, dx, dy, globalShift, independentMotionPx);
        e.attributes = { ...reg.attributes, referenceFrame: refFrame };
        e.lastSeenFrame = frameIndex;
        e.seenCount += 1;
        e.missedFrames = 0;
        e.isOccluded = false;
        delete e.occludedByEntityId;
        advanceLifecycle(e);
        tempToEntityId.set(reg.tempId, e.entityId);
      }

      // Create new entities for unmatched detections.
      for (let rIdx = 0; rIdx < regions.length; rIdx += 1) {
        if (assignedRegions.has(rIdx)) continue;
        const reg = regions[rIdx]!;
        const entityId = `ve_${String(seq++).padStart(4, "0")}`;
        const initialRefFrame: ReferenceFrameKind =
          reg.attributes.shapeClass === "bar" && reg.bounds.y <= 96
            ? "observer_relative"
            : reg.attributes.referenceFrame;
        const created: MutableEntity = {
          entityId,
          lifecycle: trackAfterFrames <= 1 ? "tracked" : "candidate",
          bounds: { ...reg.bounds },
          velocityPx: { dx: 0, dy: 0 },
          childEntityIds: [],
          attributes: { ...reg.attributes, referenceFrame: initialRefFrame },
          signature: reg.signature,
          elevationScore: reg.elevationScore,
          isOccluded: false,
          firstSeenFrame: frameIndex,
          lastSeenFrame: frameIndex,
          seenCount: 1,
          missedFrames: 0,
          observedMotionFrames: 0,
          stickyObserverFrames: initialRefFrame === "observer_relative" ? 1 : 0
        };
        if (created.seenCount >= establishAfterFrames) created.lifecycle = "established";
        store.set(entityId, created);
        matchedThisFrame.add(entityId);
        tempToEntityId.set(reg.tempId, entityId);
      }

      // Link extracted parent-child hierarchy for matched/created regions.
      for (const reg of regions) {
        const childId = tempToEntityId.get(reg.tempId);
        if (childId === undefined) continue;
        const child = store.get(childId);
        if (child === undefined) continue;
        if (reg.parentTempId !== undefined) {
          const parentId = tempToEntityId.get(reg.parentTempId);
          if (parentId !== undefined && parentId !== childId) {
            child.parentEntityId = parentId;
            const parent = store.get(parentId);
            if (
              parent !== undefined &&
              parent.attributes.referenceFrame === "observer_relative" &&
              Math.hypot(child.velocityPx.dx, child.velocityPx.dy) <= independentMotionPx
            ) {
              child.attributes = { ...child.attributes, referenceFrame: "observer_relative" };
              child.stickyObserverFrames += 1;
            }
          }
        } else if (child.parentEntityId !== undefined) {
          delete child.parentEntityId;
        }
      }

      // Detect occlusion on disappeared entities inside dirty rects: if a higher-elevation visible
      // entity overlaps the missing entity's bounds, retain it as occluded instead of deleting it!
      const visibleCandidates = [...store.values()].filter(
        (e) => e.lifecycle !== "archived" && !unmatchedExisting.has(e.entityId)
      );
      for (const missingId of unmatchedExisting) {
        const missing = store.get(missingId)!;
        missing.missedFrames += 1;
        const occluder = visibleCandidates.find(
          (v) =>
            v.entityId !== missing.entityId &&
            depthRankOf(v) > depthRankOf(missing) &&
            intersectionArea(v.bounds, missing.bounds) >= Math.max(16, missing.bounds.width * missing.bounds.height * 0.15)
        );
        if (occluder !== undefined) {
          missing.isOccluded = true;
          missing.occludedByEntityId = occluder.entityId;
          missing.missedFrames = 0;
        } else if (missing.missedFrames >= archiveAfterMissed) {
          missing.lifecycle = "archived";
          missing.isOccluded = false;
          delete missing.occludedByEntityId;
        }
      }

      // Rebuild child lists cleanly over active (non-archived) entities.
      const active = [...store.values()].filter((e) => e.lifecycle !== "archived");
      const activeById = new Map(active.map((e) => [e.entityId, e]));
      for (const e of active) e.childEntityIds = [];
      for (const e of active) {
        if (e.parentEntityId !== undefined && activeById.has(e.parentEntityId)) {
          activeById.get(e.parentEntityId)!.childEntityIds.push(e.entityId);
        } else if (e.parentEntityId !== undefined) {
          delete e.parentEntityId;
        }
      }
      for (const e of active) e.childEntityIds.sort((a, b) => a.localeCompare(b));

      // Compute exact topological relations (contains, inside, adjacent_to, aligned_with, occludes).
      const relations: TopologyRelation[] = [];
      const seenRel = new Set<string>();
      const pushRel = (kind: TopologyRelation["kind"], fromEntityId: string, toEntityId: string): void => {
        if (fromEntityId === toEntityId) return;
        const key = `${kind}|${fromEntityId}|${toEntityId}`;
        if (seenRel.has(key)) return;
        seenRel.add(key);
        relations.push({ kind, fromEntityId, toEntityId });
      };

      for (const e of active) {
        if (e.parentEntityId !== undefined) {
          pushRel("inside", e.entityId, e.parentEntityId);
          pushRel("contains", e.parentEntityId, e.entityId);
        }
        if (e.isOccluded && e.occludedByEntityId !== undefined && activeById.has(e.occludedByEntityId)) {
          pushRel("occludes", e.occludedByEntityId, e.entityId);
        }
      }

      // Pairwise containment/occlusion/adjacency among non-archived entities.
      const sortedActive = [...active].sort((a, b) => a.entityId.localeCompare(b.entityId));
      for (let i = 0; i < sortedActive.length; i += 1) {
        const a = sortedActive[i]!;
        for (let j = i + 1; j < sortedActive.length; j += 1) {
          const b = sortedActive[j]!;
          const inter = intersectionArea(a.bounds, b.bounds);
          if (inter > 0) {
            const rankA = depthRankOf(a);
            const rankB = depthRankOf(b);
            if (rankA > rankB && (a.attributes.shapeClass === "modal_overlay" || a.elevationScore >= 0.8 || b.isOccluded)) {
              pushRel("occludes", a.entityId, b.entityId);
            } else if (rankB > rankA && (b.attributes.shapeClass === "modal_overlay" || b.elevationScore >= 0.8 || a.isOccluded)) {
              pushRel("occludes", b.entityId, a.entityId);
            } else if (a.parentEntityId === undefined && isBoxContainedIn(a.bounds, b.bounds)) {
              pushRel("inside", a.entityId, b.entityId);
              pushRel("contains", b.entityId, a.entityId);
            } else if (b.parentEntityId === undefined && isBoxContainedIn(b.bounds, a.bounds)) {
              pushRel("inside", b.entityId, a.entityId);
              pushRel("contains", a.entityId, b.entityId);
            }
          } else if (a.parentEntityId === b.parentEntityId && areAdjacent(a.bounds, b.bounds)) {
            pushRel("adjacent_to", a.entityId, b.entityId);
            pushRel("adjacent_to", b.entityId, a.entityId);
          }
        }
      }

      for (const rel of assignAlignedGridGroups(sortedActive)) {
        pushRel(rel.kind, rel.fromEntityId, rel.toEntityId);
      }

      const evictedEntityIds = enforceCapacity();
      const topologyFacts: FactAtom[] = [];
      for (const e of sortedActive) {
        topologyFacts.push({
          predicate: "visual_prototype",
          args: [
            { kind: "nodeId", nodeId: e.entityId },
            { kind: "literal", value: e.attributes.vprotoId }
          ]
        });
        topologyFacts.push({
          predicate: "reference_frame",
          args: [
            { kind: "nodeId", nodeId: e.entityId },
            { kind: "literal", value: e.attributes.referenceFrame }
          ]
        });
        topologyFacts.push({
          predicate: "depth_layer",
          args: [
            { kind: "nodeId", nodeId: e.entityId },
            { kind: "literal", value: e.attributes.depthLayer }
          ]
        });
      }
      for (const rel of relations) {
        topologyFacts.push({
          predicate: rel.kind,
          args: [
            { kind: "nodeId", nodeId: rel.fromEntityId },
            { kind: "nodeId", nodeId: rel.toEntityId }
          ]
        });
      }

      const finalAll = [...store.values()].sort((a, b) => a.entityId.localeCompare(b.entityId)).map(freezeEntity);
      const finalActive = finalAll.filter((e) => e.lifecycle !== "archived");

      return {
        entities: finalAll,
        activeEntities: finalActive,
        relations,
        topologyFacts,
        evictedEntityIds
      };
    }
  };
}

export type { DirtyTile };
