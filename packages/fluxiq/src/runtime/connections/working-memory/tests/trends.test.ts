import {
  defineEnvironment,
  environmentNodeId,
  z,
  type EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import { createObservationTrendTracker, ingestEnvironmentView } from "../index.ts";

const trendEnv = defineEnvironment({
  id: "synthetic-trend-env",
  title: "Trend Test Environment",
  runtime: "synthetic-trend-env",
  attributes: {
    role: { weight: 2, compare: "exact" },
    label: { weight: 2, compare: "text" },
    frameId: { weight: 1, compare: "exact" },
    posX: { state: true },
    posY: { state: true },
    unit: { weight: 1, compare: "exact" },
    level: { state: true },
    apertureMm: { state: true }
  },
  identity: {
    idFrom: ["role", "label"],
    sameNodeAt: 0.7,
    ambiguousWithin: 0.1
  },
  actions: {
    move_actor: {
      description: "Move an actor node.",
      params: z.object({ target: environmentNodeId() }),
      returns: "view"
    }
  },
  guidance: { instructions: "Observe metric trends and spatial motion." },
  words: { view: "state", node: "entity" }
});

function nodeIdByRef(state: ReturnType<typeof ingestEnvironmentView>, ref: string): string {
  for (const nodeId of state.nodes.keys()) {
    if (state.resolveRef(nodeId) === ref) return nodeId;
  }
  throw new Error(`Missing nodeId for ref "${ref}".`);
}

function makeView(nodes: EnvironmentView["nodes"]): EnvironmentView {
  return { settled: true, context: { screen: "s" }, nodes };
}

describe("working-memory observation trend tracker & agency detector", () => {
  it("keeps ring buffer bounded and emits metric_rate and all metric_trend classes", () => {
    const tracker = createObservationTrendTracker(3);

    const s0 = ingestEnvironmentView({
      environment: trendEnv,
      view: makeView([
        { ref: "sensor", attributes: { role: "indicator", label: "S", level: 10 } }
      ]),
      viewSequence: 0,
      observedAtMs: 0
    });
    const sensorId = nodeIdByRef(s0, "sensor");
    const obs0 = tracker.record(s0, { isIdleTick: false });
    expect(tracker.size()).toBe(1);
    expect(
      obs0.find((o) => o.predicate === "metric_trend" && o.nodeId === sensorId)?.args[2]
    ).toEqual({ kind: "literal", value: "unknown" });

    const s1 = ingestEnvironmentView({
      environment: trendEnv,
      view: makeView([
        { ref: "sensor", attributes: { role: "indicator", label: "S", level: 20 } }
      ]),
      previous: s0,
      viewSequence: 1,
      observedAtMs: 1_000
    });
    const obs1 = tracker.record(s1, { isIdleTick: false, actionId: "move_actor", targetNodeId: sensorId });
    expect(tracker.size()).toBe(2);
    expect(
      obs1.find((o) => o.predicate === "metric_rate" && o.nodeId === sensorId)?.args[2]
    ).toEqual({ kind: "literal", value: 10 });
    expect(
      obs1.find((o) => o.predicate === "metric_trend" && o.nodeId === sensorId)?.args[2]
    ).toEqual({ kind: "literal", value: "increasing" });

    // Reversal creates oscillating trend
    const s2 = ingestEnvironmentView({
      environment: trendEnv,
      view: makeView([
        { ref: "sensor", attributes: { role: "indicator", label: "S", level: 15 } }
      ]),
      previous: s1,
      viewSequence: 2,
      observedAtMs: 2_000
    });
    const obs2 = tracker.record(s2, { isIdleTick: false });
    expect(tracker.size()).toBe(3);
    expect(
      obs2.find((o) => o.predicate === "metric_trend" && o.nodeId === sensorId)?.args[2]
    ).toEqual({ kind: "literal", value: "oscillating" });

    // Push two more decreasing values; ring buffer evicts s0 and s1
    const s3 = ingestEnvironmentView({
      environment: trendEnv,
      view: makeView([
        { ref: "sensor", attributes: { role: "indicator", label: "S", level: 10 } }
      ]),
      previous: s2,
      viewSequence: 3,
      observedAtMs: 3_000
    });
    const obs3 = tracker.record(s3, { isIdleTick: false });
    expect(tracker.size()).toBe(3);
    expect(
      obs3.find((o) => o.predicate === "metric_trend" && o.nodeId === sensorId)?.args[2]
    ).toEqual({ kind: "literal", value: "decreasing" });

    // Constant values become stable
    const s4 = ingestEnvironmentView({
      environment: trendEnv,
      view: makeView([
        { ref: "sensor", attributes: { role: "indicator", label: "S", level: 10 } }
      ]),
      previous: s3,
      viewSequence: 4,
      observedAtMs: 4_000
    });
    tracker.record(s4, { isIdleTick: false });
    const s5 = ingestEnvironmentView({
      environment: trendEnv,
      view: makeView([
        { ref: "sensor", attributes: { role: "indicator", label: "S", level: 10 } }
      ]),
      previous: s4,
      viewSequence: 5,
      observedAtMs: 5_000
    });
    const obs5 = tracker.record(s5, { isIdleTick: false });
    expect(
      obs5.find((o) => o.predicate === "metric_trend" && o.nodeId === sensorId)?.args[2]
    ).toEqual({ kind: "literal", value: "stable" });
  });

  it("emits approaching/receding strictly within matching reference_frame and never across frames", () => {
    const tracker = createObservationTrendTracker(4);

    const s0 = ingestEnvironmentView({
      environment: trendEnv,
      view: makeView([
        { ref: "a", attributes: { role: "actor", label: "A", frameId: "world_stationary", posX: 0, posY: 0, unit: "m" } },
        { ref: "b", attributes: { role: "target", label: "B", frameId: "world_stationary", posX: 10, posY: 0, unit: "m" } },
        { ref: "hud", attributes: { role: "indicator", label: "Panel", frameId: "observer_relative", posX: 1, posY: 0, unit: "m" } }
      ]),
      viewSequence: 0,
      observedAtMs: 0
    });
    const aId = nodeIdByRef(s0, "a");
    const bId = nodeIdByRef(s0, "b");
    const hudId = nodeIdByRef(s0, "hud");
    tracker.record(s0, { isIdleTick: false });

    const s1 = ingestEnvironmentView({
      environment: trendEnv,
      view: makeView([
        { ref: "a", attributes: { role: "actor", label: "A", frameId: "world_stationary", posX: 5, posY: 0, unit: "m" } },
        { ref: "b", attributes: { role: "target", label: "B", frameId: "world_stationary", posX: 10, posY: 0, unit: "m" } },
        { ref: "hud", attributes: { role: "indicator", label: "Panel", frameId: "observer_relative", posX: 1, posY: 0, unit: "m" } }
      ]),
      previous: s0,
      viewSequence: 1,
      observedAtMs: 1_000
    });
    const approachingObs = tracker.record(s1, { isIdleTick: false, actionId: "move_actor", targetNodeId: aId });
    const app = approachingObs.find((o) => o.predicate === "approaching");
    expect(app).toBeDefined();
    expect(app?.args[0]).toEqual({ kind: "nodeId", nodeId: aId });
    expect(app?.args[1]).toEqual({ kind: "nodeId", nodeId: bId });
    expect(app?.args[2]).toEqual({ kind: "literal", value: "world_stationary" });
    expect(app?.args[3]).toEqual({ kind: "literal", value: 1_000 });
    expect(
      approachingObs.some(
        (o) =>
          (o.predicate === "approaching" || o.predicate === "receding") &&
          o.args.some((arg) => arg.kind === "nodeId" && arg.nodeId === hudId)
      )
    ).toBe(false);

    // Moving away monotonically on a fresh 2-sample window emits receding
    const recedingTracker = createObservationTrendTracker(2);
    recedingTracker.record(s1, { isIdleTick: false, actionId: "move_actor", targetNodeId: aId });
    const s2 = ingestEnvironmentView({
      environment: trendEnv,
      view: makeView([
        { ref: "a", attributes: { role: "actor", label: "A", frameId: "world_stationary", posX: -2, posY: 0, unit: "m" } },
        { ref: "b", attributes: { role: "target", label: "B", frameId: "world_stationary", posX: 10, posY: 0, unit: "m" } },
        { ref: "hud", attributes: { role: "indicator", label: "Panel", frameId: "observer_relative", posX: 1, posY: 0, unit: "m" } }
      ]),
      previous: s1,
      viewSequence: 2,
      observedAtMs: 2_000
    });
    const recedingObs = recedingTracker.record(s2, {
      isIdleTick: false,
      actionId: "move_actor",
      targetNodeId: aId
    }, { spatialPairs: [{ aNodeId: aId, bNodeId: bId }, { aNodeId: hudId, bNodeId: bId }] });
    expect(recedingObs.filter((o) => o.predicate === "receding")).toHaveLength(1);
    expect(recedingObs.find((o) => o.predicate === "receding")?.args[2]).toEqual({
      kind: "literal",
      value: "world_stationary"
    });
    // Non-monotonic distance (10 -> 5 -> 12) must not falsely emit receding on the 4-sample tracker
    expect(
      tracker.record(s2, { isIdleTick: false, actionId: "move_actor", targetNodeId: aId })
        .filter((o) => o.predicate === "receding")
    ).toHaveLength(0);
  });

  it("emits converging_to with ETA and detects trailing stalled after prior motion", () => {
    const tracker = createObservationTrendTracker(6, { stallWindowMs: 1_000 });
    const s0 = ingestEnvironmentView({
      environment: trendEnv,
      view: makeView([
        { ref: "arm", attributes: { role: "control", label: "Arm", apertureMm: 100 }, actions: ["move_actor"] }
      ]),
      viewSequence: 0,
      observedAtMs: 0
    });
    const armId = nodeIdByRef(s0, "arm");
    const opts = {
      convergenceTargets: [{ nodeId: armId, metric: "apertureMm", targetValue: 10, tolerance: 2 }],
      activeMetrics: [{ nodeId: armId, metric: "apertureMm" }]
    };
    tracker.record(s0, { isIdleTick: false, actionId: "move_actor", targetNodeId: armId }, opts);

    const s1 = ingestEnvironmentView({
      environment: trendEnv,
      view: makeView([
        { ref: "arm", attributes: { role: "control", label: "Arm", apertureMm: 55 }, actions: ["move_actor"] }
      ]),
      previous: s0,
      viewSequence: 1,
      observedAtMs: 1_000
    });
    const obs1 = tracker.record(s1, { isIdleTick: false, actionId: "move_actor", targetNodeId: armId }, opts);
    const conv1 = obs1.find((o) => o.predicate === "converging_to");
    expect(conv1).toBeDefined();
    expect(conv1?.args[4]).toEqual({ kind: "literal", value: 1_000 });

    // Stalls at 55 for 1000ms after prior motion
    const s2 = ingestEnvironmentView({
      environment: trendEnv,
      view: makeView([
        { ref: "arm", attributes: { role: "control", label: "Arm", apertureMm: 55 }, actions: ["move_actor"] }
      ]),
      previous: s1,
      viewSequence: 2,
      observedAtMs: 2_000
    });
    const obs2 = tracker.record(s2, { isIdleTick: false, actionId: "move_actor", targetNodeId: armId }, opts);
    const stall = obs2.find((o) => o.predicate === "stalled" && o.nodeId === armId);
    expect(stall).toBeDefined();
    expect(stall?.args[2]).toEqual({ kind: "literal", value: 1_000 });

    // Reaches tolerance
    const s3 = ingestEnvironmentView({
      environment: trendEnv,
      view: makeView([
        { ref: "arm", attributes: { role: "control", label: "Arm", apertureMm: 11 }, actions: ["move_actor"] }
      ]),
      previous: s2,
      viewSequence: 3,
      observedAtMs: 3_000
    });
    const obs3 = tracker.record(s3, { isIdleTick: false, actionId: "move_actor", targetNodeId: armId }, opts);
    const convDone = obs3.find((o) => o.predicate === "converging_to");
    expect(convDone?.args[4]).toEqual({ kind: "literal", value: 0 });
  });

  it("classifies passive_indicator, interactive_control, container, and exogenous dynamic_agent", () => {
    const tracker = createObservationTrendTracker(4);

    const s0 = ingestEnvironmentView({
      environment: trendEnv,
      view: makeView([
        { ref: "label_node", attributes: { role: "indicator", label: "Readout", level: 1 } },
        { ref: "ctrl_node", attributes: { role: "control", label: "Trigger" }, actions: ["move_actor"] },
        {
          ref: "box_node",
          attributes: { role: "container", label: "Box" },
          children: [{ ref: "inner_node", attributes: { role: "indicator", label: "Inner" } }]
        },
        { ref: "rover_node", attributes: { role: "marker", label: "Rover", level: 1 } }
      ]),
      viewSequence: 0,
      observedAtMs: 0
    });
    const labelId = nodeIdByRef(s0, "label_node");
    const ctrlId = nodeIdByRef(s0, "ctrl_node");
    const boxId = nodeIdByRef(s0, "box_node");
    const roverId = nodeIdByRef(s0, "rover_node");
    tracker.record(s0, { isIdleTick: false });

    // Idle tick: only rover_node drifts exogenously!
    const s1 = ingestEnvironmentView({
      environment: trendEnv,
      view: makeView([
        { ref: "label_node", attributes: { role: "indicator", label: "Readout", level: 1 } },
        { ref: "ctrl_node", attributes: { role: "control", label: "Trigger" }, actions: ["move_actor"] },
        {
          ref: "box_node",
          attributes: { role: "container", label: "Box" },
          children: [{ ref: "inner_node", attributes: { role: "indicator", label: "Inner" } }]
        },
        { ref: "rover_node", attributes: { role: "marker", label: "Rover", level: 9 } }
      ]),
      previous: s0,
      viewSequence: 1,
      observedAtMs: 500
    });
    tracker.record(s1, { isIdleTick: true });

    expect(tracker.classifyAgency(labelId)).toBe("passive_indicator");
    expect(tracker.classifyAgency(ctrlId)).toBe("interactive_control");
    expect(tracker.classifyAgency(boxId)).toBe("container");
    expect(tracker.classifyAgency(roverId)).toBe("dynamic_agent");
    expect(tracker.classifyAllAgencies().size).toBe(5);

    tracker.clear();
    expect(tracker.size()).toBe(0);
    expect(tracker.classifyAgency(roverId)).toBe("passive_indicator");
  });
});
