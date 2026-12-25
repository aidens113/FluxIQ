import {
  knowledgePackSchema,
  type FactTerm,
  type KnowledgePack,
  type ReferenceFrame,
  type SpatialVector
} from "@fluxiq/contracts/connections";
import {
  defineEnvironment,
  environmentNodeId,
  z,
  type Environment,
  type EnvironmentAction,
  type EnvironmentNodeAttributes,
  type EnvironmentNodeIdentity,
  type EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import type { SyntheticBenchmarkScenario, SyntheticWorldSpec } from "../simulator.ts";

const spatialAttributes = {
  role: { weight: 3, compare: "exact" },
  label: { weight: 3, compare: "text" },
  status: { state: true },
  frameId: { weight: 2, compare: "exact" },
  posX: { state: true },
  posY: { state: true },
  posZ: { state: true },
  unit: { weight: 1, compare: "exact" },
  depthOrder: { state: true },
  occludedBy: { state: true },
  internalTag: { weight: 1, showToModel: false }
} satisfies EnvironmentNodeAttributes;

const spatialIdentity = {
  idFrom: ["role", "label", "frameId", "internalTag"],
  sameNodeAt: 0.7,
  ambiguousWithin: 0.1
} satisfies EnvironmentNodeIdentity;

const spatialActions = {
  reposition: {
    description: "Move the observer to clear an occluding barrier in world_stationary coordinates.",
    params: z.object({
      target: environmentNodeId()
    }),
    returns: "view"
  },
  engage: {
    description: "Engage an unoccluded target node in the current view.",
    params: z.object({
      target: environmentNodeId()
    }),
    returns: "view"
  }
} satisfies Record<string, EnvironmentAction>;

export type SpatialOcclusionActions = typeof spatialActions;
export type SpatialOcclusionEnvironment = Environment<SpatialOcclusionActions>;

/** Pure frame-checked spatial distance result returning `"unknown"` on frame or unit mismatch. */
export type FrameCheckedDistanceResult =
  | { readonly truth: "true"; readonly distance: number; readonly unit: string; readonly frameId: string }
  | { readonly truth: "unknown"; readonly reason: string };

/**
 * Evaluates Euclidean distance between two N-D `SpatialVector` poses strictly within the same
 * `reference_frame`, unit, and dimensionality. Never subtracts coordinates across mismatched frames.
 */
export function evaluateFrameCheckedDistance(
  left: SpatialVector,
  right: SpatialVector,
  frames?: ReadonlyMap<string, ReferenceFrame>
): FrameCheckedDistanceResult {
  if (left.frameId !== right.frameId) {
    return {
      truth: "unknown",
      reason: `Reference frame mismatch: "${left.frameId}" cannot be subtracted from "${right.frameId}".`
    };
  }
  const declaredFrame = frames?.get(left.frameId);
  if (declaredFrame !== undefined && declaredFrame.frameId !== right.frameId) {
    return {
      truth: "unknown",
      reason: `Declared frame "${declaredFrame.frameId}" does not match target vector frame "${right.frameId}".`
    };
  }
  if (left.unit !== right.unit) {
    return {
      truth: "unknown",
      reason: `Unit mismatch: "${left.unit}" vs "${right.unit}".`
    };
  }
  if (left.components.length !== right.components.length) {
    return {
      truth: "unknown",
      reason: `Dimension mismatch: ${String(left.components.length)}D vs ${String(right.components.length)}D.`
    };
  }
  let sumSq = 0;
  for (let i = 0; i < left.components.length; i += 1) {
    const delta = (right.components[i] ?? 0) - (left.components[i] ?? 0);
    sumSq += delta * delta;
  }
  return {
    truth: "true",
    distance: Math.round(Math.sqrt(sumSq) * 1_000_000) / 1_000_000,
    unit: left.unit,
    frameId: left.frameId
  };
}

function lit(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function v(name: string, valueType?: string): FactTerm {
  return valueType !== undefined ? { kind: "variable", name, valueType } : { kind: "variable", name };
}

/**
 * Domain-neutral L2 pack proving 2.5D spatial navigation around an `occludes` barrier
 * under moving `observer_relative` vs `world_stationary` reference frames.
 */
export function buildSpatialOcclusionPack(): KnowledgePack {
  return knowledgePackSchema.parse({
    schemaVersion: "1.0.0",
    id: "fluxiq.bench.spatial-occlusion.l2",
    version: "1.0.0",
    name: "Spatial Occlusion Benchmark Pack",
    layer: "l2_environment",
    description: "Spatial occlusion clearance and unoccluded target engagement rules.",
    facts: [
      {
        id: "bench6.frame.observer",
        predicate: "reference_frame",
        args: [lit("observer_relative"), lit("observer_relative")],
        layer: "l2_environment",
        evidenceGrade: "validated"
      },
      {
        id: "bench6.frame.world",
        predicate: "reference_frame",
        args: [lit("world_stationary"), lit("world_stationary")],
        layer: "l2_environment",
        evidenceGrade: "validated"
      }
    ],
    lexicon: [],
    rules: [
      {
        kind: "fact",
        id: "bench6.fact.target-occluded",
        stratum: 0,
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: {
          supportCount: 2,
          distinctContextCount: 2,
          logicalCounterexampleCount: 0,
          environmentFaultCount: 0,
          specificity: 2,
          recencyMs: 1_000,
          linguisticMatchStrength: 1,
          supportIds: ["bench6.fact.target-occluded"],
          logicalCounterexampleIds: [],
          source: "benchmark.spatial_occlusion"
        },
        when: [
          {
            atom: {
              predicate: "node_attr",
              args: [v("$target", "nodeId"), lit("occludedBy"), lit("barrier_panel")]
            },
            expectedTruth: "true"
          }
        ],
        assert: {
          predicate: "occludes",
          args: [lit("barrier_panel"), v("$target", "nodeId")]
        },
        assertTruth: "true"
      },
      {
        kind: "transition",
        id: "bench6.trans.reposition-to-unocclude",
        name: "Reposition around occluding barrier",
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: {
          supportCount: 3,
          distinctContextCount: 2,
          logicalCounterexampleCount: 0,
          environmentFaultCount: 0,
          specificity: 3,
          recencyMs: 1_000,
          linguisticMatchStrength: 1,
          supportIds: ["bench6.trans.reposition-to-unocclude"],
          logicalCounterexampleIds: [],
          source: "benchmark.spatial_occlusion"
        },
        when: [
          {
            atom: { predicate: "offers_action", args: [v("$lane", "nodeId"), lit("reposition")] },
            expectedTruth: "true"
          },
          {
            atom: { predicate: "node_attr", args: [v("$lane", "nodeId"), lit("role"), lit("waypoint")] },
            expectedTruth: "true"
          },
          {
            atom: { predicate: "node_attr", args: [v("$lane", "nodeId"), lit("frameId"), lit("world_stationary")] },
            expectedTruth: "true"
          },
          {
            atom: { predicate: "occludes", args: [lit("barrier_panel"), v("$blocked", "nodeId")] },
            expectedTruth: "true"
          }
        ],
        do: {
          action: "reposition",
          target: v("$lane", "nodeId")
        },
        expect: [{ kind: "context_changed", field: "screen", expectedValue: lit("clear_line_of_sight") }],
        safety: "reversible"
      },
      {
        kind: "transition",
        id: "bench6.trans.engage-unoccluded-target",
        name: "Engage target once unoccluded",
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: {
          supportCount: 3,
          distinctContextCount: 2,
          logicalCounterexampleCount: 0,
          environmentFaultCount: 0,
          specificity: 3,
          recencyMs: 1_000,
          linguisticMatchStrength: 1,
          supportIds: ["bench6.trans.engage-unoccluded-target"],
          logicalCounterexampleIds: [],
          source: "benchmark.spatial_occlusion"
        },
        when: [
          {
            atom: { predicate: "offers_action", args: [v("$target", "nodeId"), lit("engage")] },
            expectedTruth: "true"
          },
          {
            atom: { predicate: "node_attr", args: [v("$target", "nodeId"), lit("role"), lit("target_beacon")] },
            expectedTruth: "true"
          },
          {
            atom: { predicate: "occludes", args: [lit("barrier_panel"), v("$target", "nodeId")] },
            expectedTruth: "unknown"
          }
        ],
        do: {
          action: "engage",
          target: v("$target", "nodeId")
        },
        expect: [{ kind: "context_changed", field: "screen", expectedValue: lit("target_engaged") }],
        safety: "reversible"
      }
    ]
  });
}

/** Benchmark #6: 2.5D spatial navigation, `occludes` barrier, and `observer_relative` vs `world_stationary` frames. */
export function createSpatialOcclusionBenchmark(): SyntheticBenchmarkScenario<SpatialOcclusionActions> {
  const environment: SpatialOcclusionEnvironment = defineEnvironment({
    id: "synthetic-spatial-occlusion",
    title: "2.5D Spatial Occlusion & Reference Frame Benchmark",
    runtime: "synthetic-spatial-occlusion",
    attributes: spatialAttributes,
    identity: spatialIdentity,
    actions: spatialActions,
    guidance: {
      instructions:
        "Reposition along a world_stationary waypoint to clear any occludes barrier before engaging the target beacon."
    },
    words: { view: "scene", node: "entity" }
  });

  const screens: Record<string, EnvironmentView> = {
    occluded_view: {
      settled: true,
      context: { screen: "occluded_view", observerPose: "origin" },
      nodes: [
        {
          ref: "observer_status_panel",
          attributes: {
            role: "indicator",
            label: "Status Panel",
            frameId: "observer_relative",
            posX: 0,
            posY: 0,
            posZ: 0.5,
            unit: "m",
            depthOrder: 0,
            internalTag: "obs-panel"
          }
        },
        {
          ref: "barrier_panel",
          attributes: {
            role: "barrier",
            label: "Partition Barrier",
            frameId: "world_stationary",
            posX: 2,
            posY: 0,
            posZ: 1,
            unit: "m",
            depthOrder: 1,
            internalTag: "barrier-1"
          }
        },
        {
          ref: "target_beacon",
          attributes: {
            role: "target_beacon",
            label: "Target Beacon",
            status: "blocked",
            frameId: "world_stationary",
            posX: 5,
            posY: 0,
            posZ: 1,
            unit: "m",
            depthOrder: 2,
            occludedBy: "barrier_panel",
            internalTag: "target-1"
          },
          actions: ["engage"]
        },
        {
          ref: "side_waypoint",
          attributes: {
            role: "waypoint",
            label: "Lateral Clear Waypoint",
            status: "open",
            frameId: "world_stationary",
            posX: 2,
            posY: 3,
            posZ: 1,
            unit: "m",
            depthOrder: 1,
            internalTag: "wp-lateral"
          },
          actions: ["reposition"]
        }
      ]
    },
    clear_line_of_sight: {
      settled: true,
      context: { screen: "clear_line_of_sight", observerPose: "lateral_shifted" },
      nodes: [
        {
          ref: "observer_status_panel",
          attributes: {
            role: "indicator",
            label: "Status Panel",
            frameId: "observer_relative",
            posX: 0,
            posY: 0,
            posZ: 0.5,
            unit: "m",
            depthOrder: 0,
            internalTag: "obs-panel"
          }
        },
        {
          ref: "barrier_panel",
          attributes: {
            role: "barrier",
            label: "Partition Barrier",
            frameId: "world_stationary",
            posX: 2,
            posY: 0,
            posZ: 1,
            unit: "m",
            depthOrder: 3,
            internalTag: "barrier-1"
          }
        },
        {
          ref: "target_beacon",
          attributes: {
            role: "target_beacon",
            label: "Target Beacon",
            status: "clear",
            frameId: "world_stationary",
            posX: 5,
            posY: 0,
            posZ: 1,
            unit: "m",
            depthOrder: 1,
            internalTag: "target-1"
          },
          actions: ["engage"]
        }
      ]
    },
    target_engaged: {
      settled: true,
      context: { screen: "target_engaged", observerPose: "lateral_shifted" },
      nodes: [
        {
          ref: "target_beacon",
          attributes: {
            role: "target_beacon",
            label: "Target Beacon",
            status: "engaged",
            frameId: "world_stationary",
            posX: 5,
            posY: 0,
            posZ: 1,
            unit: "m",
            depthOrder: 1,
            internalTag: "target-1"
          }
        }
      ]
    }
  };

  const worldSpec: SyntheticWorldSpec = {
    screens,
    start: "occluded_view",
    initialState: { unoccluded: false, engaged: false },
    transitions: [
      {
        from: "occluded_view",
        action: "engage",
        targetRef: "target_beacon",
        resolve: () => ({ error: "Target beacon is occluded by barrier_panel." })
      },
      {
        from: "occluded_view",
        action: "reposition",
        targetRef: "side_waypoint",
        resolve: () => ({ nextScreen: "clear_line_of_sight", setState: { unoccluded: true } })
      },
      {
        from: "clear_line_of_sight",
        action: "engage",
        targetRef: "target_beacon",
        resolve: () => ({ nextScreen: "target_engaged", setState: { engaged: true } })
      }
    ]
  };

  return {
    id: "spatial-occlusion-frames",
    title: "2.5D Spatial Occlusion & Moving Reference Frames",
    description:
      "Demonstrates strict reference_frame mismatch abstention, moving observer frame stability, clearing an occludes barrier, and engaging an unoccluded target.",
    environment,
    worldSpec,
    goldenPath: [
      { action: "reposition", params: { target: "side_waypoint" } },
      { action: "engage", params: { target: "target_beacon" } }
    ],
    expectedFinalScreen: "target_engaged"
  };
}
