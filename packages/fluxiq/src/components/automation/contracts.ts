import type { RuntimeFailureRecord, RuntimeTargetActionabilityRecord } from "@fluxiq/contracts/runtime";
import type { JsonValue } from "../../core/index.ts";

export type AutomationNodeScope = "policy" | "routine" | "both";
export type AutomationNodeOrigin = "builtin" | "custom";

export type AutomationNodeClass =
  | "control-flow"
  | "logic"
  | "math"
  | "random"
  | "data"
  | "database"
  | "timing"
  | "policy"
  | "routine"
  | "runtime"
  | "custom";

export type AutomationNodeValueType =
  | "signal"
  | "boolean"
  | "number"
  | "string"
  | "object"
  | "array"
  | "policy"
  | "routine"
  | "any";

export type AutomationNodePort = {
  id: string;
  label: string;
  valueType: AutomationNodeValueType;
  role?: "control" | "success" | "failure" | "data" | "error" | "branch";
  required?: boolean;
  multiple?: boolean;
  /**
   * A data output only: where in the node's dispatched answer (`outputs.result`)
   * the value this port hands on lies, as a dotted path in the grammar a records
   * path uses. After a successful dispatch the executor copies the value found
   * there to `outputs.<id>`, so a later step reads it as `$step.<label>.<id>`
   * (`../runtime/executor/node-execution/result-path-outputs.ts`). Without it an
   * output node's answer stays under `result`, which no port declares.
   */
  resultPath?: string;
};

export type AutomationNodeParameter = {
  id: string;
  label: string;
  description?: string;
  valueType: AutomationNodeValueType | "expression" | "json";
  defaultValue?: JsonValue;
  options?: Array<{ label: string; value: string }>;
  ui?: {
    control: "text" | "textarea" | "identifier" | "path" | "field" | "reference" | "value" | "record-output";
    referenceType?: "action" | "task" | "policy" | "routine" | "database-collection" | "variable";
    placeholder?: string;
  };
  required?: boolean;
  /** Parameters are state-bindable by default; set false to restrict this field to manual values. */
  allowStateBinding?: boolean;
  /** Only a canonical registered declaration may opt this target field into identity refresh. */
  targetRefresh?: true;
  /**
   * `false` for a parameter the host fills from what a model names -- a
   * domain's own address and identity for an element the model named by a
   * handle -- and that a model never writes itself. It is left out of every
   * node entry and refusal shape a model reads
   * (`runtime/flow-bootstrap/plan/catalog.ts`, `.../issue-feedback.ts`); the
   * node still declares it, so a Flow that holds it validates and runs. Absent,
   * the parameter is shown.
   */
  shownToModel?: false;
  /**
   * `true` for a parameter that bounds how long the node waits for its act,
   * not what the act asks: the same call with another value acts on the same
   * thing. The repeat guard leaves it out of a call's identity
   * (`runtime/llm/repeat-guard/timing-free.ts`), except after a timeout.
   */
  timing?: true;
  example?: JsonValue;
  constraints?: {
    minimum?: number;
    maximum?: number;
    minLength?: number;
    maxLength?: number;
    pattern?: string;
    integer?: boolean;
  };
};

export type AutomationNodeParameterStateBinding = {
  $state: {
    path: string;
    /** The last literal value, used when the selected state path is unavailable. */
    fallback?: JsonValue;
  };
};

/** A host's verdict on whether an expected state holds. */
export type AutomationNodeExpectationEvaluation = {
  passed: boolean;
  /** How many conditions the host evaluated, reported instead of Core counting expected-state keys. */
  checkedConditionCount?: number;
  message?: string;
  failure?: RuntimeFailureRecord;
};

/** Why Core asked, and which attempt and host snapshot the question is about. */
export type AutomationNodeExpectationEvaluationContext = {
  source: "policy_node" | "transition_comparison";
  nodeId?: string;
  attemptId?: string;
  /** The host state snapshot the expectation is evaluated against, when one was captured. */
  stateRef?: string;
  signal?: AbortSignal;
};

/**
 * Decides whether an expected state holds. Core never evaluates the conditions
 * itself: with no evaluator bound, an expectation keeps its unconditional pass.
 */
export type AutomationNodeExpectationEvaluator = (
  conditions: JsonValue[],
  mode: string,
  timeoutMs: number,
  context: AutomationNodeExpectationEvaluationContext
) => AutomationNodeExpectationEvaluation | Promise<AutomationNodeExpectationEvaluation>;

/** Where a node that runs once per pass, such as For Each, keeps its place between passes. */
export type AutomationNodeIterationState = {
  /** The list being iterated, as it was read on the first pass. */
  items: JsonValue[];
  /** The position of the next item to hand out, from 0. */
  index: number;
};

export type AutomationNodeExecutionContext = {
  /** Opaque preloaded pure-data context; JSON cannot create a recognized token. */
  resultGraph?: import("./data/result-graph/index.ts").ResultGraphExecutionContext;
  /** Fixed reference for relative task dates; now() remains the live timer. */
  referenceNow?: number;
  inputs: Record<string, JsonValue>;
  parameters: Record<string, JsonValue>;
  /** The run's variables: one map shared by every node of a graph run, and not by a Call Flow child's run. */
  variables?: Map<string, JsonValue>;
  random?: () => number;
  now?: () => number;
  signal?: AbortSignal;
  /** Bound from the host runtime boundary; the expectation node awaits it. */
  expectationEvaluator?: AutomationNodeExpectationEvaluator;
  /**
   * This node's iteration state, kept under its id for as long as the run
   * executes. Absent when the node is executed outside a graph run.
   */
  iteration?: {
    get(): AutomationNodeIterationState | undefined;
    /** Stores the state, or clears it when called with none. */
    set(state?: AutomationNodeIterationState): void;
  };
};

/**
 * How an output-dispatching node resolved its element target before dispatch.
 *
 * `unresolved_no_candidates` means Core was given nothing to score the target
 * against: it resolved nothing, applied no confidence floor, and left resolving
 * the element to the output's adapter. That status carries no
 * `minimumConfidence`, because a number there reads as a floor that was enforced.
 * `unresolved_no_matcher` likewise delegates when no domain matcher was supplied,
 * even when opaque candidates were given; Core never substitutes partial scores.
 */
export type AutomationNodeTargetResolution =
  | { status: "unresolved_no_candidates"; candidateCount: 0 }
  | { status: "unresolved_no_matcher"; candidateCount: number }
  | {
    status: "matched" | "no_match" | "below_confidence";
    candidateCount: number;
    minimumConfidence: number;
    candidateId?: string;
    confidence?: number;
    normalizedScore?: number;
    matchedSignals?: string[];
    failedSignals?: string[];
  };

export type AutomationNodeExecutionResult = {
  /** The runtime's observation of this call's target; no readiness/effect authority. */
  actionability?: RuntimeTargetActionabilityRecord;
  outputs?: Record<string, JsonValue>;
  route?: string;
  status?: "success" | "failed" | "waiting" | "skipped";
  effects?: Array<{ type: string; payload?: JsonValue }>;
  /** Human-readable reason the node failed or is waiting. */
  message?: string;
  /** Structured failure; Core classifies from it before matching `message`. Parsed where the result becomes an attempt. */
  failure?: RuntimeFailureRecord;
  targetResolution?: AutomationNodeTargetResolution;
  /**
   * A wait on the target that cleared by itself while the node's output was
   * dispatched, in whole milliseconds, as the dispatch reported it
   * (`OutputDispatchResult.clearedWait`, `FluxIQRuntimeCommandResult.clearedWait`).
   * The executor tells the run's activity stream about it where the dispatch
   * answers; it is not kept on the attempt.
   */
  clearedWait?: { waitedMs: number };
};

export type AutomationNodeExecutor = (context: AutomationNodeExecutionContext) => AutomationNodeExecutionResult | Promise<AutomationNodeExecutionResult>;

export type AutomationNodeDefinition = {
  id: string;
  label: string;
  description: string;
  class: AutomationNodeClass;
  scope: AutomationNodeScope;
  origin: AutomationNodeOrigin;
  inputs: AutomationNodePort[];
  outputs: AutomationNodePort[];
  parameters: AutomationNodeParameter[];
  icon?: string;
  tags?: string[];
  privileged?: boolean;
  implementationKey: string;
  execute?: AutomationNodeExecutor;
};

export type AutomationNodeClassGroup = {
  id: AutomationNodeClass;
  label: string;
  description: string;
};
