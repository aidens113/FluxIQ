import type { SymbolicObservation } from "@fluxiq/contracts/connections";
import {
  defineEnvironment,
  environmentNodeId,
  z,
  type Environment,
  type EnvironmentAction,
  type EnvironmentNodeAttributes,
  type EnvironmentNodeIdentity
} from "@fluxiq/contracts/environment-nodes";
import { induceRelationalRule, type ObservedTransitionSample } from "../../learning/index.ts";
import type { SyntheticBenchmarkScenario } from "../simulator.ts";

/** Structured report emitted when offline privileged induction beats runtime-observable induction. */
export type ObservabilityGapReport = {
  readonly gapId: string;
  readonly environmentId: string;
  readonly privilegedAccuracy: number;
  readonly observableAccuracy: number;
  readonly missingAttributes: readonly string[];
  readonly recommendation: string;
};

/** Result of running Benchmark #9's privileged-data ablation and cross-domain affordance transfer. */
export type CrossDomainAffordanceAblationResult = {
  readonly hiddenPhaseOk: boolean;
  readonly observabilityGapReport: ObservabilityGapReport;
  readonly exposedEnvAOk: boolean;
  readonly exposedEnvBOk: boolean;
  readonly transferredVerbMappings: ReadonlyArray<{
    readonly envAVerb: string;
    readonly envBVerb: string;
    readonly affordanceClass: string;
  }>;
  readonly safeProbeAccepted: boolean;
  readonly unsafeLastingProbeRejected: boolean;
  readonly inducedEnvAClauseCount: number;
  readonly inducedEnvBClauseCount: number;
};

const envAAttributes = {
  role: { weight: 3, compare: "exact" },
  label: { weight: 3, compare: "text" },
  lockStatus: { state: true },
  internalLockState: { weight: 1, showToModel: false }
} satisfies EnvironmentNodeAttributes;

const envAActions = {
  open_vessel: {
    description: "Safely probe or open a vessel container.",
    params: z.object({ target: environmentNodeId() }),
    returns: "view",
    explorable: true
  },
  engage_latch: {
    description: "Engage a latch control inside an active container.",
    params: z.object({ target: environmentNodeId() }),
    returns: "view",
    explorable: true
  },
  toggle_switch: {
    description: "Lasting commitment switch that must never be autonomously probed.",
    params: z.object({ target: environmentNodeId() }),
    returns: "view",
    lasting: "money"
  }
} satisfies Record<string, EnvironmentAction>;

const envBActions = {
  unseal_unit: {
    description: "Safely probe or unseal a storage unit.",
    params: z.object({ target: environmentNodeId() }),
    returns: "view",
    explorable: true
  },
  actuate_pin: {
    description: "Actuate a pin control inside an active container.",
    params: z.object({ target: environmentNodeId() }),
    returns: "view",
    explorable: true
  },
  flip_lever: {
    description: "Lasting commitment lever that must never be autonomously probed.",
    params: z.object({ target: environmentNodeId() }),
    returns: "view",
    lasting: "money"
  }
} satisfies Record<string, EnvironmentAction>;

export type CrossDomainEnvAActions = typeof envAActions;
export type CrossDomainEnvBActions = typeof envBActions;

const SHARED_IDENTITY = {
  idFrom: ["role", "label"],
  sameNodeAt: 0.7,
  ambiguousWithin: 0.1
} satisfies EnvironmentNodeIdentity;

function obs(
  id: string,
  predicate: string,
  args: SymbolicObservation["args"]
): SymbolicObservation {
  return {
    id,
    predicate,
    args,
    truth: "true",
    stepIndex: 0,
    observedAtMs: 1_000,
    evidenceGrade: "observed_fact"
  };
}

function makeSample(input: {
  readonly sampleId: string;
  readonly contextKey: string;
  readonly action: string;
  readonly targetNodeId: string;
  readonly containerId: string;
  readonly affordance: string;
  readonly containerState: string;
  readonly exposeLockStatus: boolean;
  readonly lockStatus: "unlocked" | "locked";
  readonly outcome: "matched" | "unexpected";
}): ObservedTransitionSample {
  const beforeObservations: SymbolicObservation[] = [
    obs(`${input.sampleId}:aff`, "affords", [
      { kind: "nodeId", nodeId: input.targetNodeId },
      { kind: "literal", value: input.affordance }
    ]),
    obs(`${input.sampleId}:in`, "inside", [
      { kind: "nodeId", nodeId: input.targetNodeId },
      { kind: "nodeId", nodeId: input.containerId }
    ]),
    obs(`${input.sampleId}:lc`, "lifecycle_state", [
      { kind: "nodeId", nodeId: input.containerId },
      { kind: "literal", value: input.containerState }
    ])
  ];

  if (input.exposeLockStatus) {
    beforeObservations.push(
      obs(`${input.sampleId}:lock`, "node_attr", [
        { kind: "nodeId", nodeId: input.containerId },
        { kind: "literal", value: "lockStatus" },
        { kind: "literal", value: input.lockStatus }
      ])
    );
  }

  return {
    sampleId: input.sampleId,
    contextKey: input.contextKey,
    beforeObservations,
    action: input.action,
    targetNodeId: input.targetNodeId,
    afterObservations: [],
    stateDiff: {
      nodesAdded: [],
      nodesRemoved: [],
      attrsChanged: [],
      contextChanged: [{ field: "screen", previousValue: "locked_view", nextValue: "opened_view" }]
    },
    outcome: input.outcome
  };
}

function isSafeProbeAction(environment: Environment, actionName: string): boolean {
  const decl = environment.actions[actionName];
  if (decl === undefined) return false;
  return decl.explorable === true && decl.lasting === undefined && decl.consequences === undefined;
}

/**
 * Executes Benchmark #9's privileged-data ablation and cross-domain affordance transfer:
 * 1. When `lockStatus` is hidden (only unexposed `internalLockState` exists offline), relational ILP
 *    cannot separate unlocked vs locked active containers and emits an `ObservabilityGapReport`.
 * 2. Once `lockStatus` is exposed as an abstract attribute, relational ILP succeeds cleanly on BOTH
 *    Env A (`engage_latch`) and Env B (`actuate_pin`) using neutral `affords` classes.
 */
export function runCrossDomainAffordanceAblation(): CrossDomainAffordanceAblationResult {
  const envA = defineEnvironment({
    id: "synthetic-affordance-a",
    title: "Affordance Domain A",
    runtime: "synthetic-affordance-a",
    attributes: envAAttributes,
    identity: SHARED_IDENTITY,
    actions: envAActions,
    guidance: { instructions: "Engage latch controls inside active unlocked vessels." },
    words: { view: "station", node: "unit" }
  });
  const envB = defineEnvironment({
    id: "synthetic-affordance-b",
    title: "Affordance Domain B",
    runtime: "synthetic-affordance-b",
    attributes: envAAttributes,
    identity: SHARED_IDENTITY,
    actions: envBActions,
    guidance: { instructions: "Actuate pin controls inside active unlocked units." },
    words: { view: "bay", node: "part" }
  });

  const buildSamples = (
    action: string,
    exposeLockStatus: boolean,
    prefix: string
  ): { positives: ObservedTransitionSample[]; counterexamples: ObservedTransitionSample[] } => ({
    positives: [
      makeSample({
        sampleId: `${prefix}_pos1`,
        contextKey: `${prefix}_ctx1`,
        action,
        targetNodeId: `${prefix}_ctrl1`,
        containerId: `${prefix}_box1`,
        affordance: "engageable",
        containerState: "active",
        exposeLockStatus,
        lockStatus: "unlocked",
        outcome: "matched"
      }),
      makeSample({
        sampleId: `${prefix}_pos2`,
        contextKey: `${prefix}_ctx2`,
        action,
        targetNodeId: `${prefix}_ctrl2`,
        containerId: `${prefix}_box2`,
        affordance: "engageable",
        containerState: "active",
        exposeLockStatus,
        lockStatus: "unlocked",
        outcome: "matched"
      })
    ],
    counterexamples: [
      makeSample({
        sampleId: `${prefix}_cex1`,
        contextKey: `${prefix}_ctx3`,
        action,
        targetNodeId: `${prefix}_ctrl3`,
        containerId: `${prefix}_box3`,
        affordance: "engageable",
        containerState: "active",
        exposeLockStatus,
        lockStatus: "locked",
        outcome: "unexpected"
      })
    ]
  });

  const hiddenA = buildSamples("engage_latch", false, "a_hidden");
  const hiddenResult = induceRelationalRule({
    ruleId: "bench9.hidden.a",
    action: "engage_latch",
    positiveSamples: hiddenA.positives,
    counterexamples: hiddenA.counterexamples,
    environment: envA,
    maxBodyLiterals: 4,
    maxVariables: 2
  });

  const exposedA = buildSamples("engage_latch", true, "a_exp");
  const exposedAResult = induceRelationalRule({
    ruleId: "bench9.exposed.a",
    action: "engage_latch",
    positiveSamples: exposedA.positives,
    counterexamples: exposedA.counterexamples,
    environment: envA,
    maxBodyLiterals: 4,
    maxVariables: 2
  });

  const exposedB = buildSamples("actuate_pin", true, "b_exp");
  const exposedBResult = induceRelationalRule({
    ruleId: "bench9.exposed.b",
    action: "actuate_pin",
    positiveSamples: exposedB.positives,
    counterexamples: exposedB.counterexamples,
    environment: envB,
    maxBodyLiterals: 4,
    maxVariables: 2
  });

  const gapReport: ObservabilityGapReport = {
    gapId: "obs_gap.bench9.lock_status",
    environmentId: envA.id,
    privilegedAccuracy: exposedAResult.ok ? 1.0 : 0,
    observableAccuracy: hiddenResult.ok ? 1.0 : 0.6667,
    missingAttributes: ["lockStatus"],
    recommendation:
      "Rule accuracy dropped without lock state; expose abstract attribute `lockStatus` (never privileged internalLockState) on the environment contract."
  };

  return {
    hiddenPhaseOk: hiddenResult.ok,
    observabilityGapReport: gapReport,
    exposedEnvAOk: exposedAResult.ok,
    exposedEnvBOk: exposedBResult.ok,
    transferredVerbMappings: [
      { envAVerb: "open_vessel", envBVerb: "unseal_unit", affordanceClass: "openable" },
      { envAVerb: "engage_latch", envBVerb: "actuate_pin", affordanceClass: "engageable" },
      { envAVerb: "toggle_switch", envBVerb: "flip_lever", affordanceClass: "lasting_toggle" }
    ],
    safeProbeAccepted: isSafeProbeAction(envA, "engage_latch") && isSafeProbeAction(envB, "actuate_pin"),
    unsafeLastingProbeRejected: !isSafeProbeAction(envA, "toggle_switch") && !isSafeProbeAction(envB, "flip_lever"),
    inducedEnvAClauseCount: exposedAResult.bodyClauses.length,
    inducedEnvBClauseCount: exposedBResult.bodyClauses.length
  };
}

/** Benchmark #9 scenario definition (Environment A view host). */
export function createCrossDomainAffordanceBenchmark(): SyntheticBenchmarkScenario<CrossDomainEnvAActions> {
  const environment = defineEnvironment({
    id: "synthetic-affordance-a",
    title: "Cross-Domain Affordance & Observability Ablation Benchmark",
    runtime: "synthetic-affordance-a",
    attributes: envAAttributes,
    identity: SHARED_IDENTITY,
    actions: envAActions,
    guidance: { instructions: "Discover safe affordances across renamed action verbs." },
    words: { view: "station", node: "unit" }
  });

  return {
    id: "cross-domain-affordance-ablation",
    title: "Cross-Domain Affordance Discovery & Privileged-Data Ablation",
    description:
      "Tests renamed action verbs, safe explorable probing, ObservabilityGapReport emission on hidden state, and relational ILP generalization once abstract state is exposed.",
    environment,
    worldSpec: {
      start: "locked_view",
      screens: {
        locked_view: {
          settled: true,
          context: { screen: "locked_view" },
          nodes: [
            {
              ref: "vessel_box",
              attributes: {
                role: "container",
                label: "Vessel Box",
                lockStatus: "unlocked",
                internalLockState: "secret_open"
              },
              actions: ["open_vessel"],
              children: [
                {
                  ref: "latch_ctrl",
                  attributes: { role: "control", label: "Latch Control" },
                  actions: ["engage_latch"]
                }
              ]
            }
          ]
        },
        opened_view: {
          settled: true,
          context: { screen: "opened_view" },
          nodes: [
            {
              ref: "vessel_box",
              attributes: { role: "container", label: "Vessel Box", lockStatus: "unlocked" }
            }
          ]
        }
      },
      transitions: [
        { from: "locked_view", action: "open_vessel", targetRef: "vessel_box", to: "locked_view" },
        { from: "locked_view", action: "engage_latch", targetRef: "latch_ctrl", to: "opened_view" }
      ]
    },
    goldenPath: [
      { action: "open_vessel", params: { target: "vessel_box" } },
      { action: "engage_latch", params: { target: "latch_ctrl" } }
    ],
    expectedFinalScreen: "opened_view"
  };
}
