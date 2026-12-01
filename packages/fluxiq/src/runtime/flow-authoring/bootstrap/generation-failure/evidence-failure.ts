// The endings of a build that reached its exploration and stopped for a person:
// a permission it needed, or a check only a person could get past. The loop's
// own endings, a refused completed plan and unusable decisions went with the
// older evidence-guided build (t1114 B8b).
//
// Each carries the loop's progress at the moment it stopped, because that is
// what says how much of the build's cost bought what.

import type { AutomationStudioLlmEvidenceLoopAccounting, AutomationStudioLlmEvidenceLoopExhaustion, AutomationStudioLlmEvidenceLoopTrace } from "../../../llm/index.ts";
import type { AutomationStudioActionPermissionRequest } from "../../../action-permission-requests/index.ts";
import { automationStudioFlowBootstrapEvidenceSteps } from "../evidence-loop-steps.ts";
import { flowBootstrapDiagnosticIssueCodes, type AutomationStudioFlowBootstrapFailureDiagnostic } from "./diagnostic.ts";
import { AutomationStudioFlowBootstrapGenerationError } from "./error.ts";

type EvidenceAccounting = NonNullable<AutomationStudioFlowBootstrapFailureDiagnostic["accounting"]>;

/**
 * The build stopped to ask a person: an action it needed would have had a
 * lasting consequence it was not permitted.
 *
 * Built from the loop's progress at the moment the request was raised, which
 * ended it; the request is Core's own, already bounded by the gate that raised
 * it. Not retryable as it stands -- the same permitted consequences would ask
 * the same question -- but a build that is also permitted
 * `permissionRequest.missing` can go on.
 */
export function flowBootstrapPermissionRequiredFailure(
  request: AutomationStudioActionPermissionRequest,
  progress: EvidenceLoopProgress,
  accounting?: EvidenceAccounting
): AutomationStudioFlowBootstrapGenerationError {
  return new AutomationStudioFlowBootstrapGenerationError({
    code: "flow_bootstrap.permission_required",
    stage: "provider_output_validation",
    retryable: false,
    providerInvocation: "attempted",
    providerResponse: "received",
    ...(accounting ? { accounting } : {}),
    evidenceLoop: evidenceLoopDiagnostic(progress),
    permissionRequest: request
  });
}

/**
 * The build stopped because only a person could get past what it met, and the
 * person did not.
 *
 * Built like the permission ending, from the loop's progress when the build
 * was stopped. Not retryable as it stands: the same check would stand in front
 * of the next build, and FluxIQ never answers one itself. The one issue code
 * says why the person did not get it past, from the closed list
 * `../person-needed.ts` writes.
 */
export function flowBootstrapUserInterventionRequiredFailure(
  reason: string,
  progress: EvidenceLoopProgress,
  accounting?: EvidenceAccounting
): AutomationStudioFlowBootstrapGenerationError {
  const issueCodes = flowBootstrapDiagnosticIssueCodes([reason]);
  return new AutomationStudioFlowBootstrapGenerationError({
    code: "flow_bootstrap.user_intervention_required",
    stage: "provider_output_validation",
    retryable: false,
    providerInvocation: "attempted",
    providerResponse: "received",
    ...(accounting ? { accounting } : {}),
    evidenceLoop: evidenceLoopDiagnostic(progress),
    ...(issueCodes.length ? { issueCodes } : {})
  });
}

/** What a loop has recorded so far: a finished result's, or a stopped loop's. */
type EvidenceLoopProgress = {
  /** The loop's rows, each carrying the moment it was recorded where the loop stamped one. */
  trace: readonly (AutomationStudioLlmEvidenceLoopTrace & { at?: number })[];
  accounting: Readonly<AutomationStudioLlmEvidenceLoopAccounting>;
};

/**
 * What an exhausted loop publishes about the allowance it ran out of.
 *
 * The last refusal's codes are left behind here on purpose: they travel as the
 * diagnostic's `issueCodes`, so a reader has one place to look for issue codes
 * rather than two that can disagree.
 */
function evidenceLoopExhausted(
  exhaustion: AutomationStudioLlmEvidenceLoopExhaustion
): NonNullable<NonNullable<AutomationStudioFlowBootstrapFailureDiagnostic["evidenceLoop"]>["exhausted"]> {
  return {
    bound: exhaustion.bound,
    iterations: exhaustion.iterations,
    draftSteps: exhaustion.draftSteps,
    proposableSteps: exhaustion.proposableSteps,
    completionAttempts: exhaustion.completionAttempts,
    ...(exhaustion.budgetBound ? { budgetBound: exhaustion.budgetBound } : {})
  };
}

function evidenceLoopDiagnostic(
  result: EvidenceLoopProgress,
  /** Present only for the one ending that ran out of something. */
  exhaustion?: AutomationStudioLlmEvidenceLoopExhaustion
): NonNullable<AutomationStudioFlowBootstrapFailureDiagnostic["evidenceLoop"]> {
  const steps = automationStudioFlowBootstrapEvidenceSteps(result.trace);
  return {
    iterationCount: result.accounting.iterations,
    // Decisions, not trace rows. One decision is one paid call, and the loop
    // writes two rows for the one kind of decision that edits the draft and
    // re-runs a step, so counting rows here reported a refused build as having
    // made more calls than it did -- the same defect the created build's audit
    // had (`runtime/service/flow-bootstrap-commands/evidence-trace.ts`), fixed
    // in the same work so the two paths cannot disagree about what a call is.
    decisionCount: new Set(result.trace.flatMap((item) => item.iteration > 0 ? [item.iteration] : [])).size,
    toolCallCount: result.accounting.toolCalls,
    evidenceBytes: result.accounting.evidenceBytes,
    ...(steps.length ? { steps } : {}),
    ...(exhaustion ? { exhausted: evidenceLoopExhausted(exhaustion) } : {})
  };
}
