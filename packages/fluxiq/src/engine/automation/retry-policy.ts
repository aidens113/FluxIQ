import type { JsonObject, JsonValue } from "../../core/index.ts";
import type { AutomationStudioFlowDocument } from "../../flows/executable/graph/index.ts";
import type { AutomationStudioFlowNode } from "../../flows/executable/graph/index.ts";
import type { AutomationStudioResolvedActionEffect } from "../../components/automation/index.ts";
import type { AutomationStudioGraphExecutionOptions, AutomationStudioNodeAttemptTrace } from "./contracts.ts";
import { AUTOMATION_STUDIO_CALL_SUBFLOW_DEFINITION_ID } from "../../components/automation/control-flow/index.ts";
import { AUTOMATION_STUDIO_MAX_DECLARED_NODE_ATTEMPTS } from "../../components/automation/timing/index.ts";
import { AUTOMATION_STUDIO_MAX_RETRY_WAIT_MS, automationStudioAttemptFaultIsAbsorbed } from "./defensive/index.ts";
import { automationStudioExplicitSetting } from "../../runtime/run-settings/index.ts";

/**
 * How many times one node may be attempted, and how long the run waits between
 * those attempts.
 *
 * `maxAttempts` counts the first attempt, so the default of four means one
 * attempt and three retries. `backoffMs` is read by attempt number: the wait
 * before attempt two is `backoffMs[0]`, before attempt three `backoffMs[1]`,
 * and a policy with fewer entries than attempts repeats its last one.
 *
 * `growth` makes one wait a rule instead: the wait before each attempt is worked
 * out from `backoffMs[0]` and the attempt's own number when it is needed. A
 * policy never holds an entry per attempt, so what it costs does not depend on
 * how many attempts it declares (t1131 H-1).
 */
export type AutomationStudioNodeRetryPolicy = {
  maxAttempts: number;
  backoffMs: readonly number[];
  growth?: "linear" | "exponential";
};

/**
 * Retries are on by default, and this is that default: the first attempt and
 * three retries, at 250 ms, then 1 s, then 2 s.
 *
 * **The user's rule (2026-10-07): three retries is always the default, for
 * every node, on every path** -- a saved Flow's playback, a build's candidate
 * trial, the build's own test runs, and every call it makes while exploring.
 * This constant is the one place that number is written. The graph executor
 * reads it below; a node run outside a graph run -- a domain running one node
 * against a live page while a build explores or tests its draft -- goes
 * through `automationStudioDispatchWithNodeRetries` (`./outside-graph/retries.ts`),
 * which reads it too. A new Flow's settings store no retry count (t1131).
 *
 * It is a floor. A Flow, a node, a Retry node or a run may ask for more
 * attempts, and the run's `maxRetriesPerAction` caps what they ask for, but
 * nothing lowers a node below this: what ends a node's retries early is the
 * per-fault assessment refusing to repeat an act whose effect is uncertain
 * (`defensive/assess.ts`), asked of every fault rather than declared ahead of
 * time. Settings stored before 2026-10-07 carry `maxRetriesPerAction: 2` from
 * the old default of three attempts; the floor keeps those Flows from running
 * one retry short.
 *
 * A run may raise this floor for itself (W3, t899): see
 * `automationStudioRunNodeRetryPolicy`, which every path reads in its place.
 */
export const AUTOMATION_STUDIO_DEFAULT_NODE_RETRY_POLICY: AutomationStudioNodeRetryPolicy = Object.freeze({
  maxAttempts: 4,
  backoffMs: Object.freeze([250, 1_000, 2_000])
});

/**
 * Core's default policy as the current run sets it (W3, t899), read by every
 * attempt path: a graph run's floor below, and a node run outside a graph run
 * (`./outside-graph/retries.ts`).
 *
 * A run's overrides frame (`runWithAutomationStudioRunOverrides`) may raise the
 * attempts every node gets and give the waits between them. Its attempts are a
 * floor, never fewer than the default's, and held to the bound every
 * declaration is (`AUTOMATION_STUDIO_MAX_DECLARED_NODE_ATTEMPTS`). Without a
 * frame, or for what a frame leaves out, this is the default above, the very
 * object. The frame lives in the run's own async chain, so two runs in one
 * process each read their own.
 */
export function automationStudioRunNodeRetryPolicy(): AutomationStudioNodeRetryPolicy {
  const fallback = AUTOMATION_STUDIO_DEFAULT_NODE_RETRY_POLICY;
  const retries = automationStudioExplicitSetting<number>("retries");
  const asked = typeof retries === "number" && Number.isFinite(retries) ? retries + 1 : undefined;
  const maxAttempts = asked !== undefined ? Math.min(AUTOMATION_STUDIO_MAX_DECLARED_NODE_ATTEMPTS, Math.max(fallback.maxAttempts, Math.floor(asked))) : fallback.maxAttempts;
  const backoff = automationStudioExplicitSetting<readonly number[]>("retryWaits.backoffMs");
  const waits = writtenWaits(Array.isArray(backoff) ? backoff : []);
  if (maxAttempts === fallback.maxAttempts && !waits.length) return fallback;
  return { maxAttempts, backoffMs: waits.length ? waits : fallback.backoffMs };
}

/**
 * A container's policy: one attempt. A Call Subflow node runs a whole Subflow
 * whose own steps each keep the floor above; running the container again would
 * repeat every act those steps already did (state-aware recovery plan, C1).
 */
const CONTAINER_RETRY_POLICY: AutomationStudioNodeRetryPolicy = Object.freeze({ maxAttempts: 1, backoffMs: Object.freeze([]) });

/** The node that declares a retry policy for the branch its `success` port feeds. */
const RETRY_NODE_DEFINITION_ID = "builtin.timing.retry";

/**
 * The policy this node runs under -- a Call Subflow container excepted, which
 * runs once while its child steps keep their own -- its own declaration first, then a Retry node
 * guarding its branch, then the Flow's, then the run's, then Core's default as
 * the run sets it (`automationStudioRunNodeRetryPolicy`); never fewer attempts
 * than that default, and capped by the run's `maxRetriesPerAction` allowance
 * only above it. A declaration that names attempts but no waits takes the
 * run's waits.
 *
 * The cap is why `maxRetriesPerAction` is now read here. It was a budget whose
 * only effect was to *remove* the Flow's own authored failed route once a node
 * had already failed in the run -- a cap wearing the name of an allowance. It
 * now means what it says: how many further attempts of the same action a run
 * may make, above the default every node gets.
 */
export function automationStudioNodeRetryPolicy(
  flow: AutomationStudioFlowDocument,
  node: AutomationStudioFlowNode,
  options: AutomationStudioGraphExecutionOptions
): AutomationStudioNodeRetryPolicy {
  if (node.definitionId === AUTOMATION_STUDIO_CALL_SUBFLOW_DEFINITION_ID) return CONTAINER_RETRY_POLICY;
  const runDefault = automationStudioRunNodeRetryPolicy();
  const asked = declaredRetryPolicy(node.parameterValues?.retry, runDefault.backoffMs)
    ?? declaredRetryPolicy(node.metadata?.retry, runDefault.backoffMs)
    ?? branchRetryPolicy(flow, node)
    ?? declaredRetryPolicy(flow.metadata?.retry, runDefault.backoffMs)
    ?? boundedPolicy(options.retryPolicy, runDefault.backoffMs)
    ?? runDefault;
  const floor = runDefault.maxAttempts;
  const declared = asked.maxAttempts >= floor ? asked : { ...asked, maxAttempts: floor };
  const allowance = options.recoveryBudget?.maxRetriesPerAction;
  if (allowance === undefined || !Number.isFinite(allowance)) return declared;
  const capped = Math.max(floor, Math.floor(allowance) + 1);
  return capped >= declared.maxAttempts ? declared : { ...declared, maxAttempts: capped };
}

/**
 * The wait before `attemptNumber`, which is 1 for the first attempt and needs no
 * wait.
 *
 * Bounded by `AUTOMATION_STUDIO_MAX_RETRY_WAIT_MS`, because a document decides
 * this number and a document asking for an hour between attempts is asking for a
 * hang. The node's and the run's allowances are applied where the wait is taken,
 * by `automationStudioBoundedRetryWaitMs`, which also honours a delay the failing
 * source asked for.
 */
export function automationStudioRetryBackoffMs(policy: AutomationStudioNodeRetryPolicy, attemptNumber: number): number {
  if (attemptNumber <= 1 || !policy.backoffMs.length) return 0;
  const retry = attemptNumber - 1;
  const base = Math.max(0, policy.backoffMs[policy.growth ? 0 : Math.min(retry, policy.backoffMs.length) - 1] ?? 0);
  const waitMs = policy.growth === "linear" ? base * retry : policy.growth === "exponential" ? base * 2 ** (retry - 1) : base;
  return Math.min(AUTOMATION_STUDIO_MAX_RETRY_WAIT_MS, waitMs);
}

/**
 * Whether this node may be dispatched again.
 *
 * The question is answered by the default defensive policy, not here: see
 * `automationStudioAssessAttemptFault`. It reads a fault classified where it
 * happened, then the producer's own record, then -- for every node that reports a
 * failure without one -- what the node said, and it refuses a retry that would
 * repeat an act on the world.
 *
 * This used to demand a structured failure record and answer no without one,
 * which meant a node that threw, and every node that knows nothing about Core's
 * failure taxonomy, could not be retried at all. `node` is optional only so an
 * existing caller keeps working; pass it, or a mutating node loses its protection
 * against being acted twice.
 */
export function automationStudioAttemptIsRetryable(attempt: AutomationStudioNodeAttemptTrace, node?: AutomationStudioFlowNode, actionEffect?: AutomationStudioResolvedActionEffect): boolean {
  return automationStudioAttemptFaultIsAbsorbed(attempt, node, 0, actionEffect);
}

/**
 * A Retry node declares the policy for the branch its `success` port feeds: the
 * target of that edge, and each node after it that only this branch reaches.
 *
 * Until now the node returned its own parameters as outputs and retried
 * nothing. The branch stops at the first node another edge also reaches,
 * because past that point the nodes are no longer this Retry node's to govern.
 */
function branchRetryPolicy(flow: AutomationStudioFlowDocument, node: AutomationStudioFlowNode): AutomationStudioNodeRetryPolicy | undefined {
  for (const retryNode of flow.nodes) {
    if (retryNode.definitionId !== RETRY_NODE_DEFINITION_ID) continue;
    if (!retryNodeGovernsNode(flow, retryNode, node.id)) continue;
    const policy = retryNodeRetryPolicy(retryNode);
    if (policy) return policy;
  }
  return undefined;
}

function retryNodeGovernsNode(flow: AutomationStudioFlowDocument, retryNode: AutomationStudioFlowNode, nodeId: string): boolean {
  const start = flow.edges.find((edge) => edge.sourceNodeId === retryNode.id && (edge.sourcePortId ?? "success") === "success");
  if (!start) return false;
  const visited = new Set<string>([retryNode.id]);
  let current: string | undefined = start.targetNodeId;
  while (current && !visited.has(current)) {
    visited.add(current);
    // One way in keeps the branch unambiguous: a node another edge also reaches
    // is a join, and what the Retry node governs ends before it.
    if (flow.edges.filter((edge) => edge.targetNodeId === current).length !== 1) return false;
    if (current === nodeId) return true;
    const outgoing = flow.edges.filter((edge) => edge.sourceNodeId === current && (edge.sourcePortId ?? "success") === "success");
    if (outgoing.length !== 1) return false;
    current = outgoing[0]?.targetNodeId;
  }
  return false;
}

/** The Retry node's own parameters, read as a policy: `attempts`, `delayMs` and `backoff` become attempts and waits. */
function retryNodeRetryPolicy(retryNode: AutomationStudioFlowNode): AutomationStudioNodeRetryPolicy | undefined {
  const parameters = retryNode.parameterValues ?? {};
  const attempts = declaredAttempts(parameters.attempts);
  const delayMs = finiteNonNegative(parameters.delayMs) ?? 500;
  if (attempts === undefined) return undefined;
  const growth = parameters.backoff === "linear" || parameters.backoff === "exponential" ? parameters.backoff : undefined;
  return { maxAttempts: attempts, backoffMs: [delayMs], ...(growth ? { growth } : {}) };
}

/** A declared policy, in either the `{maxAttempts, backoffMs}` shape or the Retry node's `{attempts, delayMs}` one. */
function declaredRetryPolicy(value: JsonValue | undefined, defaultBackoffMs: readonly number[]): AutomationStudioNodeRetryPolicy | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const declared = value as JsonObject;
  const attempts = declaredAttempts(declared.maxAttempts ?? declared.attempts);
  if (attempts === undefined) return undefined;
  const backoffMs = declaredBackoff(declared.backoffMs ?? declared.delayMs);
  return { maxAttempts: attempts, backoffMs: backoffMs ?? defaultBackoffMs };
}

/** The waits a declaration writes: its own list, or its one wait, which repeats for every retry. */
function declaredBackoff(value: JsonValue | undefined): readonly number[] | undefined {
  if (Array.isArray(value)) {
    const waits = writtenWaits(value);
    return waits.length ? waits : undefined;
  }
  const single = finiteNonNegative(value);
  return single === undefined ? undefined : [single];
}

/** The usable waits of a written list, no more of them than a policy has retries to wait before. */
function writtenWaits(written: readonly (JsonValue | undefined)[]): number[] {
  const waits: number[] = [];
  for (const entry of written) {
    if (waits.length >= AUTOMATION_STUDIO_MAX_DECLARED_NODE_ATTEMPTS - 1) break;
    const wait = finiteNonNegative(entry);
    if (wait !== undefined) waits.push(wait);
  }
  return waits;
}

/** A policy the caller supplied directly, held to the same bounds as a declared one. */
function boundedPolicy(policy: AutomationStudioNodeRetryPolicy | undefined, defaultBackoffMs: readonly number[]): AutomationStudioNodeRetryPolicy | undefined {
  if (!policy) return undefined;
  const attempts = declaredAttempts(policy.maxAttempts);
  if (attempts === undefined) return undefined;
  const waits = writtenWaits(policy.backoffMs);
  return { maxAttempts: attempts, backoffMs: waits.length ? waits : defaultBackoffMs, ...(waits.length && policy.growth ? { growth: policy.growth } : {}) };
}

/**
 * A declaration's attempts, held to `AUTOMATION_STUDIO_MAX_DECLARED_NODE_ATTEMPTS`
 * here as well as refused past it where a Flow is saved, so no stored document
 * can ask a run for more (t1131 H-1). A value below one is not a declaration and
 * is read as none. A Stop ends a node between its attempts and in its wait.
 */
function declaredAttempts(value: JsonValue | undefined): number | undefined {
  const attempts = finiteNonNegative(value);
  return attempts === undefined || attempts < 1 ? undefined : Math.min(AUTOMATION_STUDIO_MAX_DECLARED_NODE_ATTEMPTS, Math.floor(attempts));
}

function finiteNonNegative(value: JsonValue | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}
