import {
  knowledgePackSchema,
  type ConditionClause,
  type FactAtom,
  type FactTerm,
  type GoalSpec
} from "@fluxiq/contracts/connections";
import {
  defineEnvironment,
  environmentNodeId,
  z,
  type EnvironmentAction,
  type EnvironmentNode,
  type EnvironmentNodeAttributes,
  type EnvironmentNodeIdentity,
  type EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import type { SeededRandom } from "./prng.ts";
import type { GeneratedRandomizedEnvironment } from "./types.ts";

const spatialAttributes = {
  role: { weight: 3, compare: "exact" },
  label: { weight: 3, compare: "text" },
  frameId: { weight: 2, compare: "exact" },
  posX: { state: true },
  posY: { state: true },
  posZ: { state: true },
  occludedBy: { state: true },
  status: { state: true },
  disabled: { state: true, modelFormat: "flag" },
  internalTag: { weight: 1, showToModel: false }
} satisfies EnvironmentNodeAttributes;

const spatialIdentity = {
  idFrom: ["role", "label", "frameId", "internalTag"],
  sameNodeAt: 0.7,
  ambiguousWithin: 0.1
} satisfies EnvironmentNodeIdentity;

const spatialActions = {
  reposition: {
    description: "Shift to an enabled world_stationary waypoint to clear occluding barriers.",
    params: z.object({ target: environmentNodeId() }),
    returns: "view"
  },
  engage: {
    description: "Engage the target beacon once line of sight is unoccluded.",
    params: z.object({ target: environmentNodeId() }),
    returns: "view"
  }
} satisfies Record<string, EnvironmentAction>;

const WAYPOINT_LABELS = ["Clear Sightline", "Shift Lateral", "Bypass Partition", "Reposition Route", "Offset Lane"] as const;
const BEACON_LABELS = ["Target Beacon", "Marker Node", "Objective Relay", "Signal Anchor"] as const;

const lit = (value: string | number | boolean | null): FactTerm => ({ kind: "literal", value });
const v = (name: string, valueType?: string): FactTerm =>
  valueType !== undefined ? { kind: "variable", name, valueType } : { kind: "variable", name };
const atom = (predicate: string, ...args: FactTerm[]): FactAtom => ({ predicate, args });
const clause = (factAtom: FactAtom, expectedTruth?: "true" | "false" | "unknown"): ConditionClause =>
  expectedTruth !== undefined ? { atom: factAtom, expectedTruth } : { atom: factAtom };

const prov = (id: string, specificity: number) => ({
  supportCount: 3,
  distinctContextCount: 2,
  logicalCounterexampleCount: 0,
  environmentFaultCount: 0,
  specificity,
  recencyMs: 1_000,
  linguisticMatchStrength: 1,
  supportIds: [id],
  logicalCounterexampleIds: [],
  source: "randomized.spatial_occlusion"
});

/** Generates a randomized 2.5D/3D spatial occlusion & reference-frame navigation environment. */
export function buildSpatialArchetype(
  seed: number,
  rng: SeededRandom
): GeneratedRandomizedEnvironment {
  const envId = `rand-spatial-${String(seed)}`;
  const barrierTotal = rng.int(1, 3);
  const distractorTotal = rng.int(3, 8);
  const waypointLabel = rng.pick(WAYPOINT_LABELS);
  const beaconLabel = `${rng.pick(BEACON_LABELS)} #${String(rng.int(10, 99))}`;
  const targetRef = rng.token("sp_target");
  const targetX = rng.int(4, 15);
  const targetY = rng.int(2, 12);
  const targetZ = rng.int(0, 4);

  const barrierIds: string[] = [];
  const waypointRefs: string[] = [];
  for (let b = 0; b < barrierTotal; b += 1) {
    barrierIds.push(rng.token(`barrier_${String(b)}`));
    waypointRefs.push(rng.token(`wp_clear_${String(b)}`));
  }

  const decoys: EnvironmentNode[] = [];
  const badWaypointRefs: string[] = [];
  for (let d = 0; d < distractorTotal; d += 1) {
    const ref = rng.token(`sp_decoy_${String(d)}`);
    badWaypointRefs.push(ref);
    const isWrongFrame = d % 2 === 0;
    decoys.push({
      ref,
      attributes: {
        role: "waypoint",
        label: `${waypointLabel} Decoy ${String(d)}`,
        frameId: isWrongFrame ? "observer_relative" : "world_stationary",
        posX: rng.int(0, 20),
        posY: rng.int(0, 20),
        posZ: rng.int(0, 5),
        status: isWrongFrame ? "drifting" : "blocked",
        ...(isWrongFrame ? {} : { disabled: true }),
        internalTag: rng.token("tag_decoy")
      },
      actions: ["reposition"]
    });
  }

  const screens: Record<string, EnvironmentView> = {};
  const transitions: GeneratedRandomizedEnvironment["worldSpec"]["transitions"][number][] = [];

  for (let stage = 0; stage <= barrierTotal; stage += 1) {
    const screenName = stage === barrierTotal ? "clear_sightline" : `occluded_${String(stage)}`;
    const activeBarrier = stage < barrierTotal ? barrierIds[stage] : undefined;
    const nodes: EnvironmentNode[] = [
      ...decoys,
      {
        ref: rng.token(`sp_obs_${String(stage)}`),
        attributes: {
          role: "indicator",
          label: "Observer Frame Marker",
          frameId: "observer_relative",
          posX: 0,
          posY: 0,
          posZ: 0.5,
          status: "tracking",
          internalTag: rng.token("tag_obs")
        }
      },
      {
        ref: targetRef,
        attributes: {
          role: "target_beacon",
          label: beaconLabel,
          frameId: "world_stationary",
          posX: targetX,
          posY: targetY,
          posZ: targetZ,
          ...(activeBarrier !== undefined ? { occludedBy: activeBarrier } : {}),
          status: activeBarrier !== undefined ? "occluded" : "clear",
          internalTag: rng.token("tag_tgt_base")
        },
        actions: ["engage"]
      }
    ];

    if (activeBarrier !== undefined) {
      const wpRef = waypointRefs[stage]!;
      const nextScreen = stage + 1 === barrierTotal ? "clear_sightline" : `occluded_${String(stage + 1)}`;
      nodes.push({
        ref: activeBarrier,
        attributes: {
          role: "barrier",
          label: `Partition ${String(stage + 1)}`,
          frameId: "world_stationary",
          posX: targetX - 2,
          posY: targetY,
          posZ: targetZ,
          status: "solid",
          internalTag: activeBarrier
        }
      });
      nodes.push({
        ref: wpRef,
        attributes: {
          role: "waypoint",
          label: `${waypointLabel} Stage ${String(stage + 1)}`,
          frameId: "world_stationary",
          posX: targetX - 2,
          posY: targetY + rng.int(2, 5),
          posZ: targetZ,
          status: "open",
          internalTag: rng.token(`tag_wp_${String(stage)}`)
        },
        actions: ["reposition"]
      });
      transitions.push({
        from: screenName,
        action: "reposition",
        targetRef: wpRef,
        to: nextScreen
      });
      transitions.push({
        from: screenName,
        action: "engage",
        targetRef: targetRef,
        resolve: () => ({ error: `Target occluded by ${activeBarrier}.` })
      });
    } else {
      transitions.push({
        from: screenName,
        action: "engage",
        targetRef: targetRef,
        resolve: () => ({ nextScreen: "beacon_engaged", setState: { engaged: true } })
      });
    }

    transitions.push({
      from: screenName,
      action: "reposition",
      targetRef: badWaypointRefs,
      resolve: () => ({ error: "Selected invalid observer_relative or blocked decoy waypoint." })
    });

    screens[screenName] = { settled: true, context: { screen: screenName }, nodes: rng.shuffle(nodes) };
  }

  screens.beacon_engaged = {
    settled: true,
    context: { screen: "beacon_engaged" },
    nodes: [
      {
        ref: rng.token("sp_done"),
        attributes: {
          role: "summary",
          label: `Engaged ${beaconLabel}`,
          frameId: "world_stationary",
          posX: targetX,
          posY: targetY,
          posZ: targetZ,
          status: "engaged",
          internalTag: rng.token("tag_done")
        }
      }
    ]
  };

  const environment = defineEnvironment({
    id: envId,
    title: `Randomized Spatial Occlusion #${String(seed)}`,
    runtime: envId,
    attributes: spatialAttributes,
    identity: spatialIdentity,
    actions: spatialActions,
    guidance: { instructions: "Use only open world_stationary waypoints to clear every occluding barrier, then engage the target beacon." },
    words: { view: "scene", node: "entity" }
  });

  const pack = knowledgePackSchema.parse({
    schemaVersion: "1.0.0",
    id: "fluxiq.rand.spatial.l2",
    version: "1.0.0",
    name: "Shared Randomized Spatial Occlusion L2 Pack",
    layer: "l2_environment",
    facts: [
      { id: "rs.disj.frames", predicate: "disjoint_with", args: [lit("observer_relative"), lit("world_stationary")], layer: "l1_global", evidenceGrade: "promoted" }
    ],
    lexicon: [],
    rules: [
      {
        kind: "fact",
        id: "rs.fact.occluded",
        stratum: 0,
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: prov("rs.fact.occluded", 2),
        when: [
          clause(atom("node_attr", v("$t", "nodeId"), lit("role"), lit("target_beacon"))),
          clause(atom("node_attr", v("$t", "nodeId"), lit("occludedBy"), v("$b", "string")))
        ],
        assert: atom("target_occluded", v("$t", "nodeId"), v("$b", "string"))
      },
      {
        kind: "fact",
        id: "rs.fact.frame_mismatch",
        stratum: 0,
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: prov("rs.fact.frame_mismatch", 2),
        when: [
          clause(atom("spatial_distance", lit(0), lit(0), lit(0), lit(targetX), lit(targetY), lit(targetZ), lit("observer_relative"), lit("world_stationary"), v("$d", "number")), "unknown")
        ],
        assert: atom("cross_frame_distance_unknown", lit("confirmed"))
      },
      {
        kind: "transition",
        id: "rs.trans.reposition",
        name: "Reposition via open world_stationary waypoint when target occluded",
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: prov("rs.trans.reposition", 5),
        when: [
          clause(atom("target_occluded", v("$t", "nodeId"), v("$b", "string"))),
          clause(atom("node_attr", v("$wp", "nodeId"), lit("role"), lit("waypoint"))),
          clause(atom("node_attr", v("$wp", "nodeId"), lit("frameId"), lit("world_stationary"))),
          clause(atom("node_attr", v("$wp", "nodeId"), lit("status"), lit("open"))),
          clause(atom("offers_action", v("$wp", "nodeId"), lit("reposition")))
        ],
        do: { action: "reposition", target: v("$wp", "nodeId") },
        expect: [],
        safety: "reversible"
      },
      {
        kind: "transition",
        id: "rs.trans.engage",
        name: "Engage beacon once unoccluded",
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: prov("rs.trans.engage", 4),
        when: [
          clause(atom("node_attr", v("$t", "nodeId"), lit("role"), lit("target_beacon"))),
          clause(atom("target_occluded", v("$t", "nodeId"), v("$b", "string")), "unknown"),
          clause(atom("offers_action", v("$t", "nodeId"), lit("engage")))
        ],
        do: { action: "engage", target: v("$t", "nodeId") },
        expect: [{ kind: "context_changed", field: "screen", expectedValue: lit("beacon_engaged") }],
        safety: "reversible"
      }
    ]
  });

  const goal: GoalSpec = {
    id: `goal-spatial-${String(seed)}`,
    kind: "achieve_facts",
    facts: [clause(atom("node_attr", v("$t", "nodeId"), lit("status"), lit("engaged")))]
  };

  return {
    seed,
    archetype: "spatial_occlusion",
    environment,
    pack,
    goal,
    worldSpec: { screens, start: "occluded_0", initialState: { engaged: false }, transitions },
    expectedFinalScreen: "beacon_engaged",
    hasLastingAction: false,
    distractorTotal,
    actionLabels: { reposition: waypointLabel }
  };
}
