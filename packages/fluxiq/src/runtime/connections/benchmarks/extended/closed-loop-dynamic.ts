import { actionExecutionModeSchema, type ActionExecutionMode } from "@fluxiq/contracts/connections";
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
import { ingestEnvironmentView, createObservationTrendTracker } from "../../working-memory/index.ts";
import type { SymbolicObservation } from "@fluxiq/contracts/connections";
import type { SyntheticBenchmarkScenario, SyntheticWorldSpec } from "../simulator.ts";

const closedLoopAttributes = {
  role: { weight: 3, compare: "exact" },
  label: { weight: 3, compare: "text" },
  status: { state: true },
  apertureMm: { state: true },
  frameId: { weight: 2, compare: "exact" },
  posX: { state: true },
  posY: { state: true },
  unit: { weight: 1, compare: "exact" },
  internalTag: { weight: 1, showToModel: false }
} satisfies EnvironmentNodeAttributes;

const closedLoopIdentity = {
  idFrom: ["role", "label", "frameId", "internalTag"],
  sameNodeAt: 0.7,
  ambiguousWithin: 0.1
} satisfies EnvironmentNodeIdentity;

const closedLoopActions = {
  step_approach: {
    description: "Advance the actuator along world_stationary coordinates toward the dock target.",
    params: z.object({ target: environmentNodeId() }),
    returns: "view"
  },
  clear_obstruction: {
    description: "Switch supervisory tactic to clear a blocking obstacle after stall detection.",
    params: z.object({ target: environmentNodeId() }),
    returns: "view"
  },
  close_aperture: {
    description: "Close the actuator aperture toward the goal tolerance.",
    params: z.object({ target: environmentNodeId() }),
    returns: "view"
  }
} satisfies Record<string, EnvironmentAction>;

export type ClosedLoopDynamicActions = typeof closedLoopActions;
export type ClosedLoopDynamicEnvironment = Environment<ClosedLoopDynamicActions>;

/** Supervisory execution directive validated against `actionExecutionModeSchema`. */
export const APPROACH_EXECUTION_MODE: ActionExecutionMode = actionExecutionModeSchema.parse({
  kind: "step_toward",
  target: { kind: "literal", value: "dock_node" },
  metric: "apertureMm",
  goalValue: { kind: "literal", value: 5 },
  tolerance: 2,
  maxDurationMs: 5_000
});

/** Summary returned by executing the closed-loop approach + stall + dynamic-agent scenario. */
export type ClosedLoopEpisodeResult = {
  readonly converged: boolean;
  readonly stallDetected: boolean;
  readonly approachingObserved: boolean;
  readonly convergingObserved: boolean;
  readonly dynamicAgentRef: string;
  readonly rovingMarkerAgency: string;
  readonly actuatorAgency: string;
  readonly statusReadoutAgency: string;
  readonly causalDriftRejected: boolean;
  readonly finalApertureMm: number;
  readonly emittedPredicates: readonly string[];
};

function makeClosedLoopView(
  armX: number,
  apertureMm: number,
  roverX: number,
  armStatus: string,
  screen: string
): EnvironmentView {
  return {
    settled: true,
    context: { screen },
    nodes: [
      {
        ref: "actuator_arm",
        attributes: {
          role: "control",
          label: "Actuator Arm",
          status: armStatus,
          apertureMm,
          frameId: "world_stationary",
          posX: armX,
          posY: 0,
          unit: "m",
          internalTag: "arm-1"
        },
        actions: ["step_approach", "clear_obstruction", "close_aperture"]
      },
      {
        ref: "dock_node",
        attributes: {
          role: "target",
          label: "Dock Node",
          status: "ready",
          frameId: "world_stationary",
          posX: 10,
          posY: 0,
          unit: "m",
          internalTag: "dock-1"
        }
      },
      {
        ref: "roving_marker",
        attributes: {
          role: "marker",
          label: "Roving Marker",
          status: "moving",
          frameId: "world_stationary",
          posX: roverX,
          posY: 4,
          unit: "m",
          internalTag: "rover-1"
        }
      },
      {
        ref: "status_readout",
        attributes: {
          role: "indicator",
          label: "Status Readout",
          status: "nominal",
          internalTag: "readout-1"
        }
      }
    ]
  };
}

/**
 * Runs Benchmark #8 end-to-end through `createObservationTrendTracker`, exercising:
 * - Closed-loop approach & aperture convergence (`step_toward`)
 * - Stall fault injection (`stalled`) followed by tactic switch
 * - Exogenous drift detection on an idle tick (`dynamic_agent`) and causal attribution rejection
 */
export function runClosedLoopApproachEpisode(
  environment: ClosedLoopDynamicEnvironment
): ClosedLoopEpisodeResult {
  const tracker = createObservationTrendTracker(8, { stallWindowMs: 1_000 });
  const allObs: SymbolicObservation[] = [];

  const resolveByRef = (state: ReturnType<typeof ingestEnvironmentView>, ref: string): string => {
    for (const nodeId of state.nodes.keys()) {
      if (state.resolveRef(nodeId) === ref) return nodeId;
    }
    throw new Error(`Missing nodeId for ref "${ref}".`);
  };

  let prev = ingestEnvironmentView({
    environment,
    view: makeClosedLoopView(0, 80, 2, "approaching", "approach"),
    viewSequence: 0,
    observedAtMs: 0
  });
  const armId = resolveByRef(prev, "actuator_arm");
  const dockId = resolveByRef(prev, "dock_node");
  const roverId = resolveByRef(prev, "roving_marker");
  const readoutId = resolveByRef(prev, "status_readout");

  const opts = {
    convergenceTargets: [{ nodeId: armId, metric: "apertureMm", targetValue: 5, tolerance: 2 }],
    activeMetrics: [{ nodeId: armId, metric: "apertureMm" }],
    spatialPairs: [{ aNodeId: armId, bNodeId: dockId }]
  };

  allObs.push(...tracker.record(prev, { isIdleTick: false, actionId: "step_approach", targetNodeId: armId }, opts));

  // Tick 1 (idle tick): roving_marker moves independently while actuator is untouched!
  const idleState = ingestEnvironmentView({
    environment,
    view: makeClosedLoopView(0, 80, 5, "approaching", "approach"),
    previous: prev,
    viewSequence: 1,
    observedAtMs: 500
  });
  allObs.push(...tracker.record(idleState, { isIdleTick: true }, opts));
  prev = idleState;

  // Tick 2: actuator approaches and narrows aperture (80 -> 40)
  const step1 = ingestEnvironmentView({
    environment,
    view: makeClosedLoopView(4, 40, 6, "approaching", "approach"),
    previous: prev,
    viewSequence: 2,
    observedAtMs: 1_000
  });
  allObs.push(...tracker.record(step1, { isIdleTick: false, actionId: "step_approach", targetNodeId: armId }, opts));
  prev = step1;

  // Tick 3: stall fault — actuator blocked, aperture stays at 40 for 1000ms
  const stall1 = ingestEnvironmentView({
    environment,
    view: makeClosedLoopView(4, 40, 7, "blocked", "stalled"),
    previous: prev,
    viewSequence: 3,
    observedAtMs: 1_500
  });
  allObs.push(...tracker.record(stall1, { isIdleTick: false, actionId: "step_approach", targetNodeId: armId }, opts));
  prev = stall1;

  const stall2 = ingestEnvironmentView({
    environment,
    view: makeClosedLoopView(4, 40, 8, "blocked", "stalled"),
    previous: prev,
    viewSequence: 4,
    observedAtMs: 2_000
  });
  const stallObs = tracker.record(stall2, { isIdleTick: false, actionId: "step_approach", targetNodeId: armId }, opts);
  allObs.push(...stallObs);
  const stallDetected = stallObs.some(
    (obs) => obs.predicate === "stalled" && obs.nodeId === armId
  );
  prev = stall2;

  // Tick 5: supervisory tactic switch clears blockage and converges aperture to 6 (within tolerance 2 of 5!)
  const final1 = ingestEnvironmentView({
    environment,
    view: makeClosedLoopView(8, 20, 9, "closing", "closing"),
    previous: prev,
    viewSequence: 5,
    observedAtMs: 2_500
  });
  allObs.push(...tracker.record(final1, { isIdleTick: false, actionId: "close_aperture", targetNodeId: armId }, opts));
  prev = final1;

  const final2 = ingestEnvironmentView({
    environment,
    view: makeClosedLoopView(10, 6, 10, "docked", "converged"),
    previous: prev,
    viewSequence: 6,
    observedAtMs: 3_000
  });
  const finalObs = tracker.record(final2, { isIdleTick: false, actionId: "close_aperture", targetNodeId: armId }, opts);
  allObs.push(...finalObs);

  const rovingAgency = tracker.classifyAgency(roverId);
  const actuatorAgency = tracker.classifyAgency(armId);
  const readoutAgency = tracker.classifyAgency(readoutId);
  const approachingObserved = allObs.some(
    (obs) => obs.predicate === "approaching" && obs.nodeId === armId
  );
  const convergingObserved = finalObs.some(
    (obs) =>
      obs.predicate === "converging_to" &&
      obs.nodeId === armId &&
      obs.args[4]?.kind === "literal" &&
      obs.args[4].value === 0
  );

  return {
    converged: convergingObserved && Math.abs(6 - 5) <= 2,
    stallDetected,
    approachingObserved,
    convergingObserved,
    dynamicAgentRef: "roving_marker",
    rovingMarkerAgency: rovingAgency,
    actuatorAgency,
    statusReadoutAgency: readoutAgency,
    // Exogenous drift on roving_marker is rejected as causal evidence for actuator actions.
    causalDriftRejected: rovingAgency === "dynamic_agent" && actuatorAgency !== "dynamic_agent",
    finalApertureMm: 6,
    emittedPredicates: [...new Set(allObs.map((obs) => obs.predicate))].sort()
  };
}

/** Benchmark #8: Closed-loop approach, aperture convergence, `stalled` detection, and `dynamic_agent` rejection. */
export function createClosedLoopDynamicBenchmark(): SyntheticBenchmarkScenario<ClosedLoopDynamicActions> {
  const environment: ClosedLoopDynamicEnvironment = defineEnvironment({
    id: "synthetic-closed-loop-dynamic",
    title: "Closed-Loop Approach & Dynamic Agent Benchmark",
    runtime: "synthetic-closed-loop-dynamic",
    attributes: closedLoopAttributes,
    identity: closedLoopIdentity,
    actions: closedLoopActions,
    guidance: {
      instructions:
        "Use supervisory step_approach and close_aperture directives, detect stalled progress, switch tactics to clear obstructions, and ignore exogenous dynamic_agent drift."
    },
    words: { view: "workspace", node: "entity" }
  });

  const worldSpec: SyntheticWorldSpec = {
    screens: {
      approach: makeClosedLoopView(0, 80, 2, "approaching", "approach"),
      stalled: makeClosedLoopView(4, 40, 7, "blocked", "stalled"),
      converged: makeClosedLoopView(10, 6, 10, "docked", "converged")
    },
    start: "approach",
    transitions: [
      { from: "approach", action: "step_approach", targetRef: "actuator_arm", to: "stalled" },
      { from: "stalled", action: "clear_obstruction", targetRef: "actuator_arm", to: "stalled" },
      { from: "stalled", action: "close_aperture", targetRef: "actuator_arm", to: "converged" }
    ]
  };

  return {
    id: "closed-loop-dynamic-agent",
    title: "Closed-Loop Approach, Aperture Convergence & Dynamic Agents",
    description:
      "Demonstrates trend ring-buffer derivatives, stall detection with tactic switching, and exogenous dynamic_agent drift classification.",
    environment,
    worldSpec,
    goldenPath: [
      { action: "step_approach", params: { target: "actuator_arm" } },
      { action: "clear_obstruction", params: { target: "actuator_arm" } },
      { action: "close_aperture", params: { target: "actuator_arm" } }
    ],
    expectedFinalScreen: "converged"
  };
}
