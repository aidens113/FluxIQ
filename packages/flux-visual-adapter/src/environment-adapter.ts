import type { FactAtom } from "@fluxiq/contracts/connections";
import {
  defineEnvironment,
  environmentNodeId,
  z
} from "@fluxiq/contracts/environment-nodes";
import type {
  Environment,
  EnvironmentNode,
  EnvironmentNodeAttributeMap,
  EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import { createVisualEntityTracker } from "./entity-tracker.ts";
import { extractRegionsInRects } from "./region-extractor.ts";
import type { RegionExtractorOptions } from "./region-extractor.ts";
import { createTileDiffEngine } from "./tile-diff.ts";
import type {
  ClientEntityGeometry,
  EntityTrackerOptions,
  RgbaFrame,
  TileDiffOptions,
  TileDiffResult,
  TopologyRelation,
  VisualEntity
} from "./types.ts";

/** Canonical environment id for the standalone pixel-based visual client adapter. */
export const FLUX_VISUAL_ENVIRONMENT_ID = "flux_visual" as const;
export const FLUX_VISUAL_RUNTIME_ID = "flux-visual" as const;

/**
 * Defines the domain-neutral visual environment contract using Core's `defineEnvironment`.
 * Exposes ONLY Tier 1 qualitative structural attributes and Tier 2 `vproto:<12hex>` IDs.
 * Raw pixels, bounding boxes, and color/edge arrays NEVER enter Core.
 */
export function defineFluxVisualEnvironment(): Environment {
  return defineEnvironment({
    id: FLUX_VISUAL_ENVIRONMENT_ID,
    title: "FluxVisual Symbolic Perception Adapter",
    runtime: FLUX_VISUAL_RUNTIME_ID,
    attributes: {
      entity_key: { weight: 1, compare: "exact", showToModel: false, exposeToReasoner: false },
      shape_class: { weight: 3, compare: "exact" },
      aspect_bucket: { weight: 1, compare: "exact" },
      size_bucket: { weight: 1, compare: "exact" },
      contrast_polarity: { weight: 2, compare: "exact" },
      border_style: { weight: 2, compare: "exact" },
      text_bearing: { weight: 1, compare: "exact" },
      has_icon_cue: { weight: 1, compare: "exact" },
      depth_layer: { weight: 0, compare: "exact", state: true },
      depth_bucket: { weight: 0, compare: "exact", state: true },
      reference_frame: { weight: 0, compare: "exact", state: true },
      vproto_id: { weight: 4, compare: "exact" },
      aligned_grid_group: { weight: 0, compare: "exact", state: true },
      occluded: { weight: 0, compare: "exact", state: true }
    },
    identity: {
      idFrom: ["entity_key"],
      sameNodeAt: 0.72,
      ambiguousWithin: 0.08
    },
    actions: {
      activate: {
        description: "Trigger primary activation on the target visual entity.",
        params: z.object({ target: environmentNodeId() })
      },
      focus: {
        description: "Focus or select an input-capable visual entity.",
        params: z.object({ target: environmentNodeId() })
      },
      inspect: {
        description: "Read-only inspection of the visual entity.",
        params: z.object({ target: environmentNodeId() }),
        returns: "data",
        offeredOn: "shown",
        explorable: true
      },
      dismiss: {
        description: "Dismiss an elevated overlay entity.",
        params: z.object({ target: environmentNodeId() })
      },
      approach: {
        description: "Execute closed-loop client approach macro-skill toward a spatial target.",
        params: z.object({
          target: environmentNodeId(),
          tolerance: z.number().positive().optional()
        })
      }
    },
    guidance: {
      instructions:
        "Automate pixel-only environments through standardized qualitative visual nodes and vproto signatures. Raw coordinates and pixels remain inside the client adapter."
    },
    words: {
      view: "frame",
      node: "region"
    }
  });
}

/** Configuration for `createFluxVisualAdapter`. */
export type FluxVisualAdapterOptions = {
  readonly tileDiff?: TileDiffOptions;
  readonly regionExtractor?: RegionExtractorOptions;
  readonly tracker?: EntityTrackerOptions;
  /** Optional policy mapping an entity's Tier 1 attributes to declared action names. */
  readonly resolveActions?: (entity: VisualEntity) => readonly string[];
};

/** Output of processing one RGBA frame through `FluxVisualAdapter`. */
export type FluxVisualFrameResult = {
  readonly view: EnvironmentView;
  readonly entities: readonly VisualEntity[];
  readonly relations: readonly TopologyRelation[];
  readonly topologyFacts: readonly FactAtom[];
  readonly diff: TileDiffResult;
  readonly extractMs: number;
  readonly trackMs: number;
  readonly totalMs: number;
  /** Client-only lookup mapping opaque `EnvironmentNode.ref` -> pixel coordinates & bounds. */
  readonly resolveGeometry: (ref: string) => ClientEntityGeometry | undefined;
  /** Builds topology facts keyed by Core node IDs once `ingestEnvironmentView` assigns them. */
  readonly buildCoreTopologyFacts: (resolveRef: (coreNodeId: string) => string | undefined, coreNodeIds: Iterable<string>) => readonly FactAtom[];
};

/** Stateful pixel-to-`EnvironmentView` client adapter keeping geometry and descriptors strictly client-side. */
export type FluxVisualAdapter = {
  readonly environment: Environment;
  readonly processFrame: (frame: RgbaFrame) => FluxVisualFrameResult;
  readonly reset: () => void;
};

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function defaultActionsForEntity(entity: VisualEntity): readonly string[] {
  const { shapeClass, contrastPolarity } = entity.attributes;
  if (entity.isOccluded) return [];
  if (shapeClass === "modal_overlay") return ["dismiss"];
  if (shapeClass === "input_box") return ["focus", "activate"];
  if (
    shapeClass === "pill" ||
    shapeClass === "rect_button" ||
    shapeClass === "badge" ||
    shapeClass === "icon_tile"
  ) {
    return contrastPolarity === "muted_inactive" ? ["inspect"] : ["activate"];
  }
  if (shapeClass === "card" && entity.attributes.referenceFrame === "independently_moving") {
    return ["approach", "activate"];
  }
  return ["inspect"];
}

function buildAttributes(entity: VisualEntity): EnvironmentNodeAttributeMap {
  const attrs: EnvironmentNodeAttributeMap = {
    entity_key: entity.entityId,
    shape_class: entity.attributes.shapeClass,
    aspect_bucket: entity.attributes.aspectBucket,
    size_bucket: entity.attributes.sizeBucket,
    contrast_polarity: entity.attributes.contrastPolarity,
    border_style: entity.attributes.borderStyle,
    text_bearing: entity.attributes.textBearing,
    has_icon_cue: entity.attributes.hasIconCue,
    depth_layer: entity.attributes.depthLayer,
    depth_bucket: entity.attributes.depthBucket,
    reference_frame: entity.attributes.referenceFrame,
    vproto_id: entity.attributes.vprotoId
  };
  if (entity.attributes.alignedGridGroup !== undefined) {
    attrs.aligned_grid_group = entity.attributes.alignedGridGroup;
  }
  if (entity.isOccluded) {
    attrs.occluded = true;
  }
  return attrs;
}

/**
 * Instantiates a change-driven `FluxVisualAdapter` running strictly client-side:
 * `RGBA frame -> TileDiff -> dirty-rect RegionExtractor -> EntityTracker -> EnvironmentView`.
 */
export function createFluxVisualAdapter(options: FluxVisualAdapterOptions = {}): FluxVisualAdapter {
  const environment = defineFluxVisualEnvironment();
  const tileDiff = createTileDiffEngine(options.tileDiff);
  const tracker = createVisualEntityTracker(options.tracker);
  const resolveActions = options.resolveActions ?? defaultActionsForEntity;
  const geometryByRef = new Map<string, ClientEntityGeometry>();

  return {
    environment,
    reset: () => {
      tileDiff.reset();
      tracker.reset();
      geometryByRef.clear();
    },
    processFrame: (frame: RgbaFrame): FluxVisualFrameResult => {
      const totalStart = nowMs();
      const diff = tileDiff.update(frame);

      const extractStart = nowMs();
      const regions =
        diff.dirtyRects.length > 0
          ? extractRegionsInRects(frame, diff.dirtyRects, options.regionExtractor)
          : [];
      const extractMs = nowMs() - extractStart;

      const trackStart = nowMs();
      const tracked = tracker.update(regions, diff.dirtyRects, diff.globalShift, frame.frameIndex);
      const trackMs = nowMs() - trackStart;

      geometryByRef.clear();
      const nodeByEntityId = new Map<string, EnvironmentNode>();
      const entityIdByRef = new Map<string, string>();
      const childSet = new Set<string>();

      for (const entity of tracked.activeEntities) {
        const ref = `fvref:${entity.entityId}`;
        entityIdByRef.set(ref, entity.entityId);
        geometryByRef.set(ref, {
          ref,
          entityId: entity.entityId,
          bounds: { ...entity.bounds },
          centerX: entity.bounds.x + entity.bounds.width * 0.5,
          centerY: entity.bounds.y + entity.bounds.height * 0.5,
          vprotoId: entity.attributes.vprotoId,
          referenceFrame: entity.attributes.referenceFrame
        });

        const node: EnvironmentNode = {
          ref,
          attributes: buildAttributes(entity),
          actions: [...resolveActions(entity)],
          ...(entity.isOccluded ? { hidden: true as const } : {}),
          children: []
        };
        nodeByEntityId.set(entity.entityId, node);
      }

      const rootNodes: EnvironmentNode[] = [];
      for (const entity of tracked.activeEntities) {
        const node = nodeByEntityId.get(entity.entityId)!;
        if (entity.parentEntityId !== undefined && nodeByEntityId.has(entity.parentEntityId)) {
          nodeByEntityId.get(entity.parentEntityId)!.children!.push(node);
          childSet.add(entity.entityId);
        }
      }
      for (const entity of tracked.activeEntities) {
        if (!childSet.has(entity.entityId)) {
          rootNodes.push(nodeByEntityId.get(entity.entityId)!);
        }
      }
      // Clean empty children arrays to keep views lean.
      for (const node of nodeByEntityId.values()) {
        if (node.children !== undefined && node.children.length === 0) {
          delete node.children;
        }
      }

      const view: EnvironmentView = {
        nodes: rootNodes,
        settled: true,
        context: {
          frame_index: String(frame.frameIndex),
          viewport_bucket: frame.width >= 1600 ? "wide_desktop" : frame.width >= 900 ? "standard" : "compact",
          dirty_tiles: String(diff.dirtyTileCount),
          global_shift_dx: String(diff.globalShift.dxTiles),
          global_shift_dy: String(diff.globalShift.dyTiles)
        }
      };

      const totalMs = nowMs() - totalStart;
      return {
        view,
        entities: tracked.activeEntities,
        relations: tracked.relations,
        topologyFacts: tracked.topologyFacts,
        diff,
        extractMs,
        trackMs,
        totalMs,
        resolveGeometry: (ref: string) => geometryByRef.get(ref),
        buildCoreTopologyFacts: (resolveRef, coreNodeIds) => {
          const entityToCoreId = new Map<string, string>();
          for (const coreId of coreNodeIds) {
            const ref = resolveRef(coreId);
            if (ref === undefined) continue;
            const eId = entityIdByRef.get(ref);
            if (eId !== undefined) entityToCoreId.set(eId, coreId);
          }

          const remapped: FactAtom[] = [];
          for (const atom of tracked.topologyFacts) {
            let valid = true;
            const mappedArgs = atom.args.map((arg) => {
              if (arg.kind !== "nodeId") return arg;
              const coreId = entityToCoreId.get(arg.nodeId);
              if (coreId === undefined) {
                valid = false;
                return arg;
              }
              return { kind: "nodeId" as const, nodeId: coreId };
            });
            if (valid) remapped.push({ predicate: atom.predicate, args: mappedArgs });
          }
          return remapped;
        }
      };
    }
  };
}
