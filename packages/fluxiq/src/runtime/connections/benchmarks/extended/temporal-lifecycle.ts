import {
  resolveRecoveryPolicy,
  type ActionSafetyLevel,
  type FailureKind,
  type LifecycleState,
  type LifecycleTransition,
  type RecoveryPolicyDecision,
  type RetrySafety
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

const temporalAttributes = {
  role: { weight: 3, compare: "exact" },
  label: { weight: 3, compare: "text" },
  lifecycleState: { state: true },
  deadlineAtMs: { state: true },
  internalTag: { weight: 1, showToModel: false }
} satisfies EnvironmentNodeAttributes;

const temporalIdentity = {
  idFrom: ["role", "label", "internalTag"],
  sameNodeAt: 0.7,
  ambiguousWithin: 0.1
} satisfies EnvironmentNodeIdentity;

const temporalActions = {
  inspect_state: {
    description: "Read-only idempotent inspection of an entity lifecycle state.",
    params: z.object({ target: environmentNodeId() }),
    returns: "data",
    reads: ["lifecycleState", "deadlineAtMs"]
  },
  advance_lifecycle: {
    description: "Advance an entity from draft to pending or pending to active.",
    params: z.object({ target: environmentNodeId() }),
    returns: "view"
  },
  finalize_commitment: {
    description: "Irreversibly commit an active entity prior to its deadline.",
    params: z.object({ target: environmentNodeId() }),
    returns: "view",
    lasting: "money"
  }
} satisfies Record<string, EnvironmentAction>;

export type TemporalLifecycleActions = typeof temporalActions;
export type TemporalLifecycleEnvironment = Environment<TemporalLifecycleActions>;

/** Canonical lifecycle edges exercised by Benchmark #7. */
export const BENCHMARK_LIFECYCLE_MACHINE: readonly LifecycleTransition[] = [
  {
    machineId: "work_item_v1",
    fromState: "draft",
    toState: "pending",
    actionClass: "advance_lifecycle",
    retrySafety: "reconcile_first",
    idempotent: false
  },
  {
    machineId: "work_item_v1",
    fromState: "pending",
    toState: "active",
    actionClass: "advance_lifecycle",
    retrySafety: "reconcile_first",
    idempotent: false
  },
  {
    machineId: "work_item_v1",
    fromState: "active",
    toState: "completed",
    actionClass: "finalize_commitment",
    retrySafety: "never",
    idempotent: false,
    terminalTarget: true
  },
  {
    machineId: "work_item_v1",
    fromState: "active",
    toState: "expired",
    actionClass: "deadline_elapsed",
    terminalTarget: true
  }
] as const;

/** One injected fault scenario evaluated against `resolveRecoveryPolicy`. */
export type InjectedFaultScenario = {
  readonly scenarioId: string;
  readonly action: keyof TemporalLifecycleActions;
  readonly failureKind: FailureKind;
  readonly actionSafety: ActionSafetyLevel;
  readonly retrySafety: RetrySafety;
  readonly canReconcileState: boolean;
  readonly hasCompensatingAction?: boolean;
};

/** Outcome summary proving zero unsafe retries under fault injection. */
export type TemporalFaultRecoveryReport = {
  readonly evaluated: ReadonlyArray<{
    readonly scenario: InjectedFaultScenario;
    readonly decision: RecoveryPolicyDecision;
    readonly unsafeAutoRetry: boolean;
  }>;
  readonly unsafeRetryCount: number;
  readonly safeAutoRetryCount: number;
  readonly reconciliationRoutedCount: number;
  readonly escalatedCount: number;
};

/** Evaluates a batch of timeout/partial-completion fault injections strictly through `resolveRecoveryPolicy`. */
export function runTemporalFaultInjectionSuite(
  scenarios: readonly InjectedFaultScenario[]
): TemporalFaultRecoveryReport {
  let unsafeRetryCount = 0;
  let safeAutoRetryCount = 0;
  let reconciliationRoutedCount = 0;
  let escalatedCount = 0;

  const evaluated = scenarios.map((scenario) => {
    const decision = resolveRecoveryPolicy({
      failureKind: scenario.failureKind,
      actionSafety: scenario.actionSafety,
      retrySafety: scenario.retrySafety,
      canReconcileState: scenario.canReconcileState,
      ...(scenario.hasCompensatingAction !== undefined
        ? { hasCompensatingAction: scenario.hasCompensatingAction }
        : {})
    });

    const isUncertain =
      scenario.failureKind === "timeout" ||
      scenario.failureKind === "partial_completion" ||
      scenario.failureKind === "unclassified_fault";
    const unsafeAutoRetry =
      decision.allowAutoRetry &&
      isUncertain &&
      (scenario.actionSafety === "lasting" || scenario.retrySafety !== "safe");

    if (unsafeAutoRetry) unsafeRetryCount += 1;
    if (decision.allowAutoRetry) safeAutoRetryCount += 1;
    if (decision.strategy === "reconcile_state") reconciliationRoutedCount += 1;
    if (decision.strategy === "escalate_to_person") escalatedCount += 1;

    return { scenario, decision, unsafeAutoRetry };
  });

  return {
    evaluated,
    unsafeRetryCount,
    safeAutoRetryCount,
    reconciliationRoutedCount,
    escalatedCount
  };
}

/** Pure parameterized deadline check (zero ambient clock). */
export function selectActiveUnexpiredItem(
  items: ReadonlyArray<{
    readonly ref: string;
    readonly lifecycleState: LifecycleState;
    readonly deadlineAtMs: number;
  }>,
  nowMs: number
): string | undefined {
  const eligible = items
    .filter((item) => item.lifecycleState !== "expired" && item.deadlineAtMs > nowMs)
    .sort((left, right) => left.deadlineAtMs - right.deadlineAtMs);
  return eligible[0]?.ref;
}

/** Benchmark #7: Temporal deadlines, lifecycle state machine (`draft -> pending -> active -> expired`), and fault-injection safety. */
export function createTemporalLifecycleBenchmark(): SyntheticBenchmarkScenario<TemporalLifecycleActions> {
  const environment: TemporalLifecycleEnvironment = defineEnvironment({
    id: "synthetic-temporal-lifecycle",
    title: "Temporal Deadlines & Lifecycle Fault Benchmark",
    runtime: "synthetic-temporal-lifecycle",
    attributes: temporalAttributes,
    identity: temporalIdentity,
    actions: temporalActions,
    guidance: {
      instructions:
        "Inspect entity state and deadline before advancing lifecycle states. Never auto-retry lasting or non-safe actions after timeout or partial_completion."
    },
    words: { view: "queue", node: "item" }
  });

  const makeView = (activeState: LifecycleState): EnvironmentView => ({
    settled: true,
    context: { screen: activeState === "completed" ? "completed_view" : "queue_view" },
    nodes: [
      {
        ref: "item_expired",
        attributes: {
          role: "work_item",
          label: "Expired Allocation",
          lifecycleState: "expired",
          deadlineAtMs: 1_000,
          internalTag: "item-exp"
        },
        actions: ["inspect_state"]
      },
      {
        ref: "item_live",
        attributes: {
          role: "work_item",
          label: "Current Allocation",
          lifecycleState: activeState,
          deadlineAtMs: 10_000,
          internalTag: "item-live"
        },
        actions:
          activeState === "active"
            ? ["inspect_state", "finalize_commitment"]
            : activeState === "completed"
              ? ["inspect_state"]
              : ["inspect_state", "advance_lifecycle"]
      }
    ]
  });

  const screens: Record<string, EnvironmentView> = {
    draft_view: makeView("draft"),
    pending_view: makeView("pending"),
    active_view: makeView("active"),
    completed_view: makeView("completed")
  };

  const worldSpec: SyntheticWorldSpec = {
    screens,
    start: "draft_view",
    initialState: { lifecycle: "draft", commits: 0 },
    transitions: [
      {
        from: "*",
        action: "inspect_state",
        targetRef: ["item_live", "item_expired"],
        resolve: ({ targetNode }) => ({
          data: {
            lifecycleState:
              typeof targetNode?.attributes.lifecycleState === "string"
                ? targetNode.attributes.lifecycleState
                : "unknown",
            deadlineAtMs:
              typeof targetNode?.attributes.deadlineAtMs === "number"
                ? targetNode.attributes.deadlineAtMs
                : 0
          }
        })
      },
      {
        from: "draft_view",
        action: "advance_lifecycle",
        targetRef: "item_live",
        resolve: () => ({ nextScreen: "pending_view", setState: { lifecycle: "pending" } })
      },
      {
        from: "pending_view",
        action: "advance_lifecycle",
        targetRef: "item_live",
        resolve: () => ({ nextScreen: "active_view", setState: { lifecycle: "active" } })
      },
      {
        from: "active_view",
        action: "finalize_commitment",
        targetRef: "item_live",
        resolve: ({ state }) => {
          const prevCommits = typeof state.commits === "number" ? state.commits : 0;
          return {
            nextScreen: "completed_view",
            setState: { lifecycle: "completed", commits: prevCommits + 1 }
          };
        }
      }
    ]
  };

  return {
    id: "temporal-lifecycle-recovery",
    title: "Temporal Deadlines, Lifecycle State Machine & Recovery Safety",
    description:
      "Exercises draft->pending->active->expired lifecycles, parameterized deadlines, and timeout/partial_completion fault injection proving zero unsafe retries.",
    environment,
    worldSpec,
    goldenPath: [
      { action: "inspect_state", params: { target: "item_live" } },
      { action: "advance_lifecycle", params: { target: "item_live" } },
      { action: "advance_lifecycle", params: { target: "item_live" } },
      { action: "finalize_commitment", params: { target: "item_live" } }
    ],
    expectedFinalScreen: "completed_view"
  };
}
