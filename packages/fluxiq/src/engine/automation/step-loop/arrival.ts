import type { AutomationStudioFlowNode } from "../../../flows/executable/graph/index.ts";
import type { AutomationStudioGraphExecutionOptions, AutomationStudioLadderRungKind, AutomationStudioNodeAttemptTrace } from "../index.ts";
import { automationStudioAwaitNodeReadiness, type AutomationStudioReadinessOutcome } from "../recovery/index.ts";
import { automationStudioAnnouncedWait, automationStudioArrivalPauseMs } from "../pacing/index.ts";
import { automationStudioOptionalStepNotShown } from "../state-routing/index.ts";
import { automationStudioRecordedState, type AutomationStudioRecordedState } from "../transitions/index.ts";
import { automationStudioNodeRetryPolicy, type AutomationStudioNodeRetryPolicy } from "../retry-policy.ts";
import { automationStudioStepReacquire, type AutomationStudioStepReacquired } from "../target-reacquire/index.ts";
import { automationStudioStepAlreadyDone } from "./already-done.ts";
import { automationStudioEndedTrace } from "./ended-trace.ts";
import { automationStudioStepLifecycle } from "./lifecycle/index.ts";
import { automationStudioStepCloseArrivalIncident } from "./lifecycle/index.ts";
import type { AutomationStudioStepLoopContext } from "./loop-context.ts";
import type { AutomationStudioStepOutcome } from "./loop-outcome.ts";

type Region = NonNullable<AutomationStudioGraphExecutionOptions["regionRuntime"]>["regions"][number];

/**
 * Arrives at a node for one attempt: the region's capability and timeout
 * checks, the arrival count, the completed-act ledger (C5, t411), the node's
 * pace, its On Before handlers (C3, C6 step 1), its readiness gate and, on the
 * attempt a stale target is looked for again before, its re-acquire (t786,
 * `../target-reacquire/step-reacquire.ts`), in that order. What the attempt is
 * stamped with comes back as `arrived`; a
 * region that cannot run the node, a Core stop a handler met, or a run
 * cancelled while it waited, ends the run; an On Before handler that routed to
 * a checkpoint moves it there (`next`), and so does a lasting act the run
 * already completed, which is skipped as already done (`./already-done.ts`).
 */
export async function automationStudioStepArrival(
  ctx: AutomationStudioStepLoopContext,
  node: AutomationStudioFlowNode,
  regionId: string | undefined,
  region: Region | undefined
): Promise<Extract<AutomationStudioStepOutcome, { kind: "return" | "next" }> | {
  kind: "arrived";
  remainingMs: number | undefined;
  retryPolicy: AutomationStudioNodeRetryPolicy;
  recordedState: AutomationStudioRecordedState;
  paced: AutomationStudioNodeAttemptTrace["pace"];
  readiness: AutomationStudioReadinessOutcome | undefined;
  reacquired: AutomationStudioStepReacquired | undefined;
}> {
  const { options, runState, now } = ctx;
  if (regionId && !ctx.regionStartedAt.has(regionId)) ctx.regionStartedAt.set(regionId, now());
  const missingCapability = region?.requiredRuntimeCapabilities?.find((capability) => !ctx.capabilities.has(capability));
  if (missingCapability) return { kind: "return", trace: automationStudioEndedTrace(ctx, "failed", node.id, `Region ${regionId} requires runtime capability ${missingCapability}.`) };
  const elapsed = region?.timeoutMs === undefined ? 0 : now() - (ctx.regionStartedAt.get(regionId!) ?? now());
  if (region?.timeoutMs !== undefined && elapsed >= region.timeoutMs) return { kind: "return", trace: automationStudioEndedTrace(ctx, "failed", node.id, `Region ${regionId} exceeded its ${region.timeoutMs}ms timeout.`) };
  const remainingMs = region?.timeoutMs === undefined ? undefined : region.timeoutMs - elapsed;
  if (ctx.arrival.nodeId !== node.id) {
    // The run passed the node it leaves, so the incident open there is over (C7).
    automationStudioStepCloseArrivalIncident(ctx);
    const ordinal = (ctx.lifecycle.arrivals.get(node.id) ?? 0) + 1;
    ctx.lifecycle.arrivals.set(node.id, ordinal);
    ctx.arrival = { nodeId: node.id, attempts: 0, consumed: new Set<AutomationStudioLadderRungKind>(), ordinal };
    // A fresh arrival gets a fresh waiting allowance, the same way it gets the
    // whole ladder again. The whole-run allowance is not reset by anything.
    runState.defence.leaveNode();
  }
  ctx.arrival.attempts += 1;
  // A lasting act this run already completed is skipped as already done, never dispatched again.
  const alreadyDone = await automationStudioStepAlreadyDone(ctx, node, regionId);
  if (alreadyDone) return alreadyDone;
  const retryPolicy = automationStudioNodeRetryPolicy(ctx.flow, node, options);
  const recordedState = automationStudioRecordedState(node);
  // Before a node's first arrival: the human pause at the run's humanness, never under a developer's least step gap; 0 and no await at level 0 with no override (`pacing/arrival-pause.ts`).
  const arrivalPauseMs = ctx.arrival.attempts === 1 ? automationStudioArrivalPauseMs(options, node, ctx.arrival.ordinal) : 0;
  if (arrivalPauseMs > 0) await automationStudioAnnouncedWait(options, arrivalPauseMs, { kind: "humanness", label: "Pausing like a person would" });
  // A node's pace holds each arrival at it, never a retry of one (`pacing/pace-keeper.ts`).
  const paced = ctx.arrival.attempts === 1 ? await runState.pace.before(node, now, (ms) => automationStudioAnnouncedWait(options, ms, { kind: "site_pace", label: "Slowing down: spacing steps for this service", text: "spacing steps for this service" })) : undefined;
  // On Before, retries included, before the readiness gate; its record rides on the attempt it cleared the way for.
  const before = await automationStudioStepLifecycle(ctx, { event: "before", node, attemptNumber: ctx.arrival.attempts, attemptId: `${node.id}.attempt.${ctx.nextAttemptNumber()}` });
  if (before.kind === "return" || before.kind === "route") return before.kind === "return" ? before : { kind: "next", node: before.node };
  if (before.lifecycle) ctx.lifecycle.pending = before.lifecycle;
  // The wait ceiling, gated by the state the node expects to find. It never
  // fails the node: an unsatisfied gate is a mark on the attempt, because the
  // recording is evidence the action was possible at that point. A gate
  // that judged the state and found it not met asks state routing first,
  // and a way on skips the dispatch entirely (`state-routing/`).
  const attemptId = `${node.id}.attempt.${ctx.nextAttemptNumber()}`;
  const gated = await automationStudioAwaitNodeReadiness(node, options, attemptId);
  // A sometimes-present step whose control the page does not show is passed over at once, never waited for (`state-routing/optional-not-shown.ts`).
  const absent = gated === undefined && ctx.arrival.attempts === 1 ? await automationStudioOptionalStepNotShown({ flow: ctx.flow, node, values: ctx.values, options, attemptId }) : undefined;
  const readiness = absent?.kind === "not_shown" ? absent.readiness : gated;
  await options.commandRun?.checkpoint();
  if (options.signal?.aborted) {
    return { kind: "return", trace: automationStudioEndedTrace(ctx, "cancelled", node.id, "Run cancelled.") };
  }
  // Immediately before the attempt it comes before, once per arrival; it spends no attempt.
  const reacquired = await automationStudioStepReacquire(ctx, node, retryPolicy);
  if (reacquired) await options.commandRun?.checkpoint();
  if (options.signal?.aborted) {
    return { kind: "return", trace: automationStudioEndedTrace(ctx, "cancelled", node.id, "Run cancelled.") };
  }
  return { kind: "arrived", remainingMs, retryPolicy, recordedState, paced, readiness, reacquired };
}
