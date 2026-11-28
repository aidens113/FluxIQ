// The runtime recovery path: a failed run, worked on, and what it cost.
//
// This was a private method on `AutomationStudioService`, and being there had
// two costs that had nothing to do with what it does. `service.ts` is frozen at
// its own line count, so the loop's later stages had to be argued for against a
// budget rather than on their merits -- Phase 2.3's exploration was written, the
// tests passed, and it could not be called from anywhere because the call was
// eleven lines the file did not have. And nothing could drive the path without a
// service, a project directory and a real failed run, so the assertions anyone
// wrote about a recovery were about the pure functions it happened to call.
//
// The path itself is unchanged by the move. It is the loop's four stages at the
// failure entry point:
//
// 1. **Diagnosis.** The gate decides whether a model is asked at all --
//    deterministic-first, so a known recovery or a reroute stops the provider
//    being resolved. Then one `runtime_diagnosis` call at `stage: "gather"`.
// 2. **Plan.** Deterministic, no provider call: what the diagnosis and the
//    policy between them allow to be asked for.
// 3. **Exploration.** Bounded, and only where the plan asked for one.
// 4. **Resolution.** One `runtime_patch` call, then each patch executed or
//    proposed, with a receipt either way.
//
// One permission gate stands over the stages that can act (`permissions.ts`).
// It holds the Flow chat's grants and refusals and closes asking before a repair acts. An uncovered
// act is refused as evidence; a patch without that authority cannot run. No permission question
// opens mid-Flow, and newly encountered classes are kept for the next task start.
//
// A check only a person can complete, met while exploring, is put to the
// person through the run's thread (`../runtime-exploration.ts`) and never shown
// to a model. When the person does not get past it, the recovery ends there
// like a permission request does: no re-plan, no patch call, and the patch is
// recorded skipped as `llm.runtime_patch_person_needed` at rung `exploration`.
//
// Every early return carries a `recoveryTrace`, and that is the property to
// keep. A recovery that stopped at the gate, one whose provider would not
// resolve and one that ran all four stages each describe themselves in the same
// four-stage vocabulary, so "nothing happened" is always a stage saying so
// rather than an absent record.

import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioUnattendedRepairRedemption } from "../../../result-verification/check-authorization/index.ts";
import type { AutomationStudioFlowDocument, AutomationStudioFlowRunDetail } from "../../../../flows/authoring/model/index.ts";
import type { AutomationStudioGraphExecutionOptions } from "../../../../framework/automation-service/executor/index.ts";
import {
  AUTOMATION_STUDIO_NO_REPAIR_REASONS,
  AutomationStudioLlmRunBudgetLedger,
  automationStudioLlmResolutionWithinFlowSettings,
  automationStudioLlmRoleRoutedResolution,
  resolveAutomationStudioLlmTokenLimits,
  runAutomationStudioLlmHarness,
  sanitizeAutomationStudioLlmFailureEvidence,
  type AutomationStudioLlmProvider,
  type AutomationStudioLlmRunPurse,
  type AutomationStudioRuntimeSessionLlm
} from "../../../llm/index.ts";
import type { AutomationStudioActionConsequence } from "../../../action-permission-requests/index.ts";
import { automationStudioWhileThinking, emitAutomationStudioActivityThought } from "../../../automation-activity/index.ts";
import { automationStudioMarkRunAdapting } from "../../../../framework/automation-service/run-control/index.ts";
import type { executeAutomationStudioRuntimePatch } from "../../live-patch.ts";
import { flowRunSummaryWithInterventionSummaries } from "../../../../framework/automation-service/service/index.ts";
import type {
  AutomationStudioLlmProviderResolution,
  AutomationStudioRuntimeAdaptationContext
} from "../../../../framework/automation-service/service.ts";
import type { AutomationStudioRunResultSummary } from "../../../result-verification/index.ts";
import { automationStudioResultRunAccounting } from "../../../result-verification/accounting/index.ts";
// The read-account barrel, not the result-verification one: `result-verification/run-outcome.ts` calls into recovery (`../refuted-result/brief.ts` says the same).
import { automationStudioResultSummaryWithoutTestedLabel } from "../../../result-verification/read-account/index.ts";
import { buildAutomationStudioRuntimeRecoveryContext } from "../context.ts";
import { AUTOMATION_STUDIO_RUNTIME_PATCH_SKIP_CODES, automationStudioRuntimePatchRefusalIsCheckableByExploration, type AutomationStudioRuntimeRecoveryRung } from "../diagnosis-chain.ts";
import { summarizeAutomationStudioRuntimeRecoveryContext } from "../context-summary.ts";
import { decideAutomationStudioRuntimeLlmInvocation } from "../llm-invocation.ts";
import { automationStudioUnresolvedFailedAttempt } from "../unresolved-failed-attempt.ts";
import { planAutomationStudioRuntimeRecovery } from "../plan.ts";
import { startAutomationStudioRecoveryDeadline } from "../recovery-deadline.ts";
import { automationStudioRuntimeRecoveryTrace } from "../stages.ts";
import { summarizeAutomationStudioRuntimeStructuredDiagnosis } from "../structured-diagnosis.ts";
import { runAutomationStudioRecoveryExploration, type AutomationStudioRecoveryExplorationResult } from "./exploration.ts";
import { holdAutomationStudioRecoveryPatchReserve } from "./patch-reserve.ts";
import type { AutomationStudioInRunRecovery } from "./in-run.ts";
import { applyAutomationStudioRuntimeRecoveryPatches, automationStudioDeclinedRepairAttempt } from "./patches.ts";
import { AUTOMATION_STUDIO_PERMISSION_ASK_TIMEOUT_MS, type AutomationStudioPermissionAsk } from "../../../automation-parking/index.ts";
import { automationStudioRecoveryEarlyRefusal } from "./early-refusal.ts";
import { automationStudioRecoveryPermissionGate } from "./permissions.ts";
import type { AutomationStudioRuntimeRecoveryPorts } from "./ports.ts";
import { replanAutomationStudioRecoveryAfterExploration } from "./replan.ts";
import { resolveAutomationStudioRecoveryRunBudget } from "./run-budget.ts";

export type AutomationStudioRuntimeRecoveryAnnotationInput = {
  ports: AutomationStudioRuntimeRecoveryPorts;
  detail: AutomationStudioFlowRunDetail;
  context: AutomationStudioRuntimeAdaptationContext | null;
  // Each optional field is written `| undefined` because the service passes its
  // own optional input straight through, and `exactOptionalPropertyTypes`
  // distinguishes "absent" from "present and undefined".
  runtimeFlow?: AutomationStudioFlowDocument | undefined;
  subflowId?: string | undefined;
  failedTraceAttempt?: Parameters<typeof executeAutomationStudioRuntimePatch>[0]["failedAttempt"] | undefined;
  authorizedExternalSideEffects?: boolean | undefined;
  graphOptions?: AutomationStudioGraphExecutionOptions | undefined;
  /** Present when a person asked the model into this run: who asked (whose key pays), and what for. */
  llmExecution?: AutomationStudioRuntimeSessionLlm | undefined;
  runPurse?: AutomationStudioLlmRunPurse | undefined;
  /** The lasting consequences the run's caller already allowed its actions to have. Absent, none: each is asked about. */
  permittedConsequences?: readonly AutomationStudioActionConsequence[] | undefined;
  useReusableContext?: true | undefined;
  /**
   * What the run produced, and the shape of the Flow that produced it. Present
   * when the recovery was entered from a result the verification refuted: that
   * repair is about the answer, so the answer is the one thing it may not be
   * asked to work without. Absent for a failed step, whose run produced no
   * result to summarize.
   */
  resultSummary?: AutomationStudioRunResultSummary | undefined;
  /**
   * What is left of the repair's purse, when this recovery is one part of a
   * refuted result's repair (`../refuted-result/purse.ts`). It is this
   * recovery's total, and with nothing left the model is not asked at all.
   * Absent for a recovery that is a whole repair of its own.
   */
  costLeftUsd?: number | undefined;
  /**
   * Present when the run is held at a true failure and asks here, in place
   * (C6 step 8, `./in-run.ts`): the patch request carries the unit, the plan
   * offers a handler and a unit's replacement, the patches are overlaid on the
   * held run, and the run's purse is shared by every incident it asks about.
   * Absent, the recovery is the one after the run, for a run that could not
   * hold.
   */
  inRun?: AutomationStudioInRunRecovery | undefined;
};

/** One failed run, taken through the loop's four stages at the failure entry point. */
export async function annotateAutomationStudioRunDetailWithRuntimeLlm(
  input: AutomationStudioRuntimeRecoveryAnnotationInput
): Promise<AutomationStudioFlowRunDetail> {
  const detail = await annotateRunDetail(input);
  const accounting = automationStudioResultRunAccounting(input.runPurse, detail.summary.runId, detail.metadata?.llmGate);
  return accounting ? { ...detail, metadata: { ...(detail.metadata ?? {}), llmGate: accounting } } : detail;
}

async function annotateRunDetail(input: AutomationStudioRuntimeRecoveryAnnotationInput): Promise<AutomationStudioFlowRunDetail> {
  const ports = input.ports;
  // The run is adapting from here, which the chat shows, until it takes a step again.
  automationStudioMarkRunAdapting(input.graphOptions?.runControl);
  if (!input.context) return input.detail;
  const { context } = input;
  if (input.detail.summary.status !== "failed") return input.detail;
  // A person who asked the model into this run is held to the run's own budget
  // -- the Flow's configured cost ceiling, else the resolver's default -- rather
  // than to the training settings' budget for runs nobody asked about.
  const intent = input.llmExecution?.intent;
  const explicitRunBudget = intent === "diagnose_and_adapt" || intent === "diagnosis_only" || intent === "explore_and_adapt";
  // The metadata key the provider reads to shape a proposal-only patch schema.
  const executionPurpose = intent === "diagnose_and_adapt" || intent === "explore_and_adapt" ? { executionPurpose: intent } : {};
  // The returns before any stage runs, each recorded in the same four-stage
  // vocabulary as every other outcome (`./early-refusal.ts`): a refusal that
  // left no trace made a Flow nothing would ever repair look like one whose
  // recovery ran and found nothing to change.
  const refusal = automationStudioRecoveryEarlyRefusal({ detail: input.detail, context: input.context, inRun: Boolean(input.inRun), refutedResult: Boolean(input.resultSummary), failedTraceAttempt: input.failedTraceAttempt, explicitRunBudget, costLeftUsd: input.costLeftUsd });
  if (refusal) return refusal;
  // One clock for the whole recovery, started once and read from by every stage
  // that follows. Starting it inside the exploration instead would make it that
  // exploration's clock, which is the distinction `recovery-deadline.ts` exists
  // to keep: "this exploration needs longer" and "the recovery as a whole needs
  // longer" are different pieces of advice.
  const recoveryDeadline = startAutomationStudioRecoveryDeadline({ startedAtMs: Date.now() });
  const invocation = decideAutomationStudioRuntimeLlmInvocation({ projectId: input.context.projectId, flowId: input.context.flowId, runId: input.detail.summary.runId, ...(input.subflowId ? { subflowId: input.subflowId } : {}), settings: input.context.settings, policy: input.context.policy, runsCompleted: input.context.runsCompleted, stabilityScore: input.context.metrics.stabilityScore, budgetState: input.context.budgetState, ...(input.failedTraceAttempt ? { failedAttempt: input.failedTraceAttempt } : {}), adaptations: input.context.recentAdaptations });
  // Deterministic-first: a known recovery or a reroute must run before the model is asked, and the provider is not even resolved when one is available.
  if (!invocation.invoke) return { ...input.detail, metadata: { ...(input.detail.metadata ?? {}), llmGate: { invoked: false, code: `llm.gate.${invocation.requiredPriorAction}`, reason: invocation.reason, requiredPriorAction: invocation.requiredPriorAction }, recoveryTrace: automationStudioRuntimeRecoveryTrace({ invocation, policy: input.context.policy }) as unknown as JsonObject } };
  const failedAttempt = automationStudioUnresolvedFailedAttempt(input.detail.actionAttempts ?? []);
  // Nothing failed that a diagnosis could be about, and nothing a patch could be
  // applied to. The diagnosis call used to be made anyway, billed, and followed
  // by a plan that asked for a patch and then ended `llm.runtime_patch_unavailable`
  // at `resolution` for want of an attempt (t193 wK, C9, live run munyzo8z). It
  // is decided here, before a provider is resolved, so the run's standing repair
  // authority is not drawn on either.
  if (!input.failedTraceAttempt && !failedAttempt) {
    const reason = "No failed attempt reached the recovery, so no model was asked.";
    const code = AUTOMATION_STUDIO_RUNTIME_PATCH_SKIP_CODES.no_failed_attempt;
    return {
      ...input.detail,
      metadata: {
        ...(input.detail.metadata ?? {}),
        llmGate: { invoked: false, code, reason, patchSkipped: reason, patchSkippedCode: code, patchSkippedRung: "diagnosis" },
        recoveryTrace: automationStudioRuntimeRecoveryTrace({ invocation, policy: input.context.policy, patchSkippedCode: code }) as unknown as JsonObject
      }
    };
  }
  const providerMetadata = input.context.policy.metadata;
  let provider: AutomationStudioLlmProvider | undefined;
  let providerResolution: AutomationStudioLlmProviderResolution | undefined;
  try {
    // The run's one starting model (user, 2026-11-20: "its just the model we start with"; t983): the
    // Flow's own, else the same default the run's build and its judge resolve
    // (`../../../llm/role-routing/resolution.ts`, `judge-model.ts`). Asked of the host's resolver
    // with no model, a diagnosis and its patch were served the host's default while the run's judge
    // asked for the starting model, so one run could be repaired on one model and judged on another.
    const resolvedProvider = ports.resolveLlmProvider ? await automationStudioLlmRoleRoutedResolution(ports.resolveLlmProvider, {
      projectId: input.context.projectId,
      flowId: input.context.flowId,
      ...(typeof providerMetadata?.llmProvider === "string" && providerMetadata.llmProvider !== "host" ? { providerId: providerMetadata.llmProvider } : {}),
      ...(typeof providerMetadata?.llmModel === "string" ? { modelId: providerMetadata.llmModel } : {}),
      ...(input.llmExecution ? { caller: { actorUserId: input.llmExecution.actorUserId, actorSessionId: input.llmExecution.actorSessionId } } : {}),
      ...(providerMetadata ? { metadata: providerMetadata } : {})
    }) : undefined;
    if (resolvedProvider && "provider" in resolvedProvider) {
      providerResolution = resolvedProvider;
      provider = resolvedProvider.provider;
    } else {
      provider = resolvedProvider;
    }
  } catch {
    // A thrown value from the resolver -- a key store, a provider client -- may
    // carry anything, so its message never travels; the run records that the
    // provider would not resolve, in the same four-stage vocabulary as every
    // other outcome.
    const reason = "LLM provider resolution failed.";
    return {
      ...input.detail,
      interventions: [...(input.detail.interventions ?? []), {
        schemaVersion: "0.1",
        interventionId: `llm.provider-resolution.${input.detail.summary.runId}`,
        runId: input.detail.summary.runId,
        flowId: input.context.flowId,
        projectId: input.context.projectId,
        kind: "diagnosis",
        reason,
        validation: { ok: false, issues: [`llm.provider_resolution_failed: ${reason}`] },
        createdAt: input.detail.summary.updatedAt || Date.now()
      }],
      metadata: { ...(input.detail.metadata ?? {}), llmGate: { invoked: false, reason, code: "llm.provider_resolution_failed" }, recoveryTrace: automationStudioRuntimeRecoveryTrace({ invocation, policy: input.context.policy, diagnosisFailure: reason }) as unknown as JsonObject }
    };
  }
  // Nobody asked the model into this run, and the host resolves nothing without
  // a caller whose key pays -- which is every unattended run in the shipped
  // host. The Flow's own standing authorization is the last authority such a run
  // has, so it is read here: after the caller's key, never instead of it, and
  // only where the model would otherwise be missing. A refusal is recorded either way, below.
  let repairAuthority: AutomationStudioUnattendedRepairRedemption | undefined;
  if (!provider && ports.resolveUnattendedRepairAuthority) {
    const authority = await ports.resolveUnattendedRepairAuthority();
    repairAuthority = authority.redemption;
    if (authority.resolution) {
      providerResolution = authority.resolution;
      provider = authority.resolution.provider;
    }
  }
  // The parent Flow, read once: where it is authored, which decides the
  // exploration's options, what its build stored about what the person's
  // instruction asks for, and the call-count and per-call cost limits
  // its settings configure, which lower the resolution before the run budget is
  // worked out from it (`llm/flow-execution-limits/`). The subflow graph that
  // ran carries none of these.
  const recoveryFlow = provider ? await ports.flowForRecovery(input.context.projectId, input.context.flowId) : undefined;
  providerResolution = automationStudioLlmResolutionWithinFlowSettings(providerResolution, recoveryFlow?.metadata);
  const instructions = await ports.flowInstructionSet({
    projectId: input.context.projectId,
    flowId: input.context.flowId
  }).catch(() => []);
  // What the run produced, carried only where the request can also declare the
  // domain's denied keys. The pre-send check holds a result summary to that
  // declaration like every other evidence slot, so a summary on a request that
  // cannot declare would not arrive with less context -- it would be refused,
  // and the repair call would never be made at all.
  // As a model is shown it: without Core's `testedLabel` bookkeeping, which no instruction describes (run-mux6naez-6c20f26e).
  const resultSummary = ports.llmEvidenceRuntime?.deniedEvidenceKeys && input.resultSummary ? automationStudioResultSummaryWithoutTestedLabel(input.resultSummary) : undefined;
  // Read once, for both calls, and deliberately not caught. A deployment that
  // keeps no thread supplies no port and this is empty; a deployment that keeps
  // one and cannot read it has a real fault, and repairing a Flow while
  // silently pretending the person said nothing is how a repair contradicts an
  // instruction they already gave.
  const conversation = (await ports.conversationForRecovery?.({
    projectId: input.context.projectId,
    flowId: input.context.flowId,
    runId: input.detail.summary.runId
  })) ?? [];
  // What the run may spend: its cost ceiling and token budget, with the call
  // count only a runaway backstop. `run-budget.ts` says why each number is what
  // it is; the clock lives in the exploration ledger.
  const budget = resolveAutomationStudioRecoveryRunBudget({
    explicitRunBudget,
    resolution: providerResolution,
    maxTokensPerRun: input.context.settings.budgets?.maxTokensPerRun,
    policyMaxEstimatedCostUsdPerRun: input.context.policy.maxEstimatedCostUsdPerRun,
    costLeftUsd: input.runPurse ? undefined : input.costLeftUsd,
    model: provider?.metadata.model
  });
  // What one call may reserve, priced at the rate in force as that call is made
  // rather than once here: a recovery can run from off-peak into a peak window
  // (`run-budget.ts`, t254). Read it in each call's request, never hoisted.
  const maxEstimatedCostUsdPerCall = (): number => budget.maxEstimatedCostUsdPerCallAt();
  const requestedTokenLimits = providerResolution?.tokenLimits;
  let failureEvidence: JsonObject | undefined;
  if (provider && failedAttempt && ports.llmEvidenceRuntime?.captureSanitizedFailureEvidence) {
    // The whole capture, with no byte allowance: the model sees the whole page.
    // Only a denied key or a value that is not JSON makes it unavailable.
    try {
      const captured = await ports.llmEvidenceRuntime.captureSanitizedFailureEvidence({
        projectId: input.context.projectId,
        flowId: input.context.flowId,
        runId: input.detail.summary.runId,
        failedAction: {
          attemptId: failedAttempt.attemptId,
          nodeId: failedAttempt.nodeId,
          definitionId: failedAttempt.definitionId,
          status: failedAttempt.status,
          ...(failedAttempt.route ? { route: failedAttempt.route } : {})
        },
        ...(input.graphOptions?.signal ? { signal: input.graphOptions.signal } : {})
      });
      if (captured !== undefined) {
        failureEvidence = sanitizeAutomationStudioLlmFailureEvidence("runtime_diagnosis", captured, ports.llmEvidenceRuntime?.deniedEvidenceKeys);
      }
    } catch {
      return {
        ...input.detail,
        interventions: [...input.detail.interventions, {
          schemaVersion: "0.1",
          interventionId: `llm.failure-evidence.${input.detail.summary.runId}`,
          runId: input.detail.summary.runId,
          flowId: input.context.flowId,
          projectId: input.context.projectId,
          kind: "diagnosis",
          reason: "Sanitized runtime failure evidence was unavailable.",
          validation: { ok: false, issues: ["llm.failure_evidence_invalid: Sanitized runtime failure evidence was unavailable."] },
          createdAt: input.detail.summary.updatedAt || Date.now()
        }],
        metadata: { ...(input.detail.metadata ?? {}), llmGate: { invoked: false, providerConfigured: true, code: "llm.failure_evidence_invalid", ...(repairAuthority ? { repairAuthority: repairAuthority as unknown as JsonObject } : {}) }, recoveryTrace: automationStudioRuntimeRecoveryTrace({ invocation, policy: input.context.policy, diagnosisFailure: "Sanitized runtime failure evidence was unavailable." }) as unknown as JsonObject }
      };
    }
  }
  // One gate for the whole recovery, built once the provider has resolved,
  // over the consequences the run's caller already allowed.
  // Where a request this recovery raises reaches a person: the run's own
  // thread, already bound by the executor for every other question a run asks.
  // Absent, nobody is asked and a request ends the recovery, as it always did.
  const permissionAsk: AutomationStudioPermissionAsk | undefined = input.graphOptions?.parking
    ? {
      port: input.graphOptions.parking,
      timeoutMs: AUTOMATION_STUDIO_PERMISSION_ASK_TIMEOUT_MS,
      ...(input.graphOptions.signal ? { signal: input.graphOptions.signal } : {})
    }
    : undefined;
  const permissions = provider ? automationStudioRecoveryPermissionGate({
    granted: input.permittedConsequences,
    storedInstructed: recoveryFlow?.metadata?.bootstrapInstructedConsequences,
    instructions,
    failureEvidence,
    // A repair runs inside a Flow's run, so nothing is put to a person here (t976, the user's rule: a
    // dangerous act asks only when a Flow or chat starts): uncovered actions are refused as evidence. The
    // run holds what its caller allowed and what the Flow's chat already answered (`runRuntimeSession`).
    answerable: false
  }) : undefined;
  if (permissions) {
    const ground = await ports.permissionForRecovery?.(input.context.projectId, input.context.flowId);
    if (ground?.held) permissions.gate.holdAnswer(ground.held);
    permissions.gate.closeAsking(ground?.unforeseen);
  }
  // An in-run recovery draws on the run's one purse, opened by the first one
  // that resolved a model: the cost ceiling is the run's, whatever the number
  // of incidents. Any other recovery is a whole run's recovery of its own.
  const shared = provider && input.runPurse ? input.runPurse.open(input.detail.summary.runId, budget) : undefined;
  if (provider && input.runPurse && !shared) return {
    ...input.detail,
    metadata: { ...(input.detail.metadata ?? {}), llmGate: {
      ...(typeof input.detail.metadata?.llmGate === "object" && input.detail.metadata.llmGate !== null && !Array.isArray(input.detail.metadata.llmGate) ? input.detail.metadata.llmGate : {}),
      accountingDiagnostic: { ...input.runPurse.diagnostic! }
    } }
  };
  const purse = shared ? input.runPurse!.current! : input.inRun?.purse.current ?? { budget, ledger: new AutomationStudioLlmRunBudgetLedger(budget.ledger) };
  if (input.inRun && provider && !input.inRun.purse.current) input.inRun.purse.current = purse;
  const runBudget = purse.ledger;
  const window = input.costLeftUsd === undefined ? undefined : runBudget.openCostWindow(input.detail.summary.runId, input.costLeftUsd);
  if (window?.ok === false) return { ...input.detail, metadata: { ...(input.detail.metadata ?? {}), llmGate: { code: window.diagnostic.code, reason: window.diagnostic.message, invoked: false } } };
  try {
  const reusableContextResult = input.useReusableContext === true && failureEvidence
    ? await ports.reusableLlmContextForFreshEvidence({
      optedIn: true, taskKind: "runtime_diagnosis", projectId: input.context.projectId, flowId: input.context.flowId,
      ...(input.subflowId ? { subflowId: input.subflowId } : {}), freshEvidence: failureEvidence, freshEvidenceCount: 1,
      maxInputTokens: resolveAutomationStudioLlmTokenLimits(requestedTokenLimits).limits.maxInputTokens,
      ...(input.llmExecution?.actorUserId ? { actorId: input.llmExecution.actorUserId } : {}), now: input.detail.summary.updatedAt || Date.now()
    })
    : input.useReusableContext === true && ports.reusableLlmContextEnabled
      ? { metadata: { status: "miss", reason: "fresh_evidence_required", freshContributionCount: 0, reusedContributionCount: 0, sourceRecordIds: [], sourceRunIds: [], sourceAdaptationIds: [] } as JsonObject }
      : undefined;
  // The router is read from the *parent* Flow, which is what `input.context`
  // names: a Subflow graph has none of its own, and the rule that selected it
  // is the parent's. A deployment that supplies no port, or a Flow with no
  // router, leaves the graph section carrying nodes and edges alone.
  const router = await ports.flowRouterForRecovery?.(input.context.projectId, input.context.flowId);
  const recoveryContext = buildAutomationStudioRuntimeRecoveryContext({
    detail: input.detail,
    ...(input.failedTraceAttempt ? { failedAttempt: input.failedTraceAttempt } : {}),
    ...(input.runtimeFlow ? { flow: input.runtimeFlow } : {}),
    ...(router ? { routers: [router] } : {}),
    // Passed through exactly as the domain declared it, absent included: an
    // absent declaration is what makes `step_parameters` refuse rather than
    // project, and turning it into `[]` here would be Core deciding that a
    // domain which said nothing denies nothing.
    ...(ports.llmEvidenceRuntime?.deniedEvidenceKeys ? { deniedEvidenceKeys: ports.llmEvidenceRuntime.deniedEvidenceKeys } : {}),
    ...(input.subflowId ? { subflowId: input.subflowId } : {}),
    adaptations: input.context.recentAdaptations
  });
  const now = () => input.detail.summary.updatedAt || Date.now();
  const result = await automationStudioWhileThinking({ role: "diagnosis", label: "Working out what went wrong", phase: "repairing" }, () => runAutomationStudioLlmHarness({
    taskKind: "runtime_diagnosis", stage: "gather",
    projectId: context.projectId,
    flowId: context.flowId,
    runId: input.detail.summary.runId,
    ...(input.subflowId ? { subflowId: input.subflowId } : {}),
    ...(failedAttempt?.nodeId ? { nodeId: failedAttempt.nodeId } : {}),
    instructions,
    runDetail: input.detail,
    ...(failureEvidence ? { failureEvidence } : {}), ...(ports.llmEvidenceRuntime?.deniedEvidenceKeys ? { deniedEvidenceKeys: ports.llmEvidenceRuntime.deniedEvidenceKeys } : {}), recoveryContext,
    ...(resultSummary ? { resultSummary } : {}), ...(conversation.length ? { conversation } : {}),
    ...(reusableContextResult?.packet ? { reusableContext: reusableContextResult.packet } : {}),
    policy: context.policy,
    // The diagnosis plans what the recovery may do, so it is told what the
    // gate permits rather than the side-effect flag the gate has replaced.
    ...(permissions ? { actionPermissions: permissions.summary() } : {}),
    ...(provider ? { provider } : {}),
    runBudget,
    ...(requestedTokenLimits ? { tokenLimits: requestedTokenLimits } : {}),
    ...(providerResolution?.timeoutMs !== undefined ? { timeoutMs: providerResolution.timeoutMs } : {}),
    maxEstimatedCostUsd: maxEstimatedCostUsdPerCall(),
    ...(input.graphOptions?.signal ? { signal: input.graphOptions.signal } : {}),
    now,
    metadata: { source: "runRuntimeSession", expectedOutput: "diagnosis", ...executionPurpose }
  }));
  emitAutomationStudioActivityThought({ phase: "repairing", title: "Working out what went wrong", text: result.response?.kind === "diagnosis" ? result.response.summary : undefined, max: 480 });
  // Stage B: the plan decides whether a patch is asked for at all, from the structured diagnosis and the policy, with no provider call.
  // Held in place, the plan also offers a handler and a unit's replacement (C6 step 8).
  const inRunRepair = Boolean(input.inRun);
  const plannedBeforeLooking = planAutomationStudioRuntimeRecovery({ ...(invocation.diagnosis ? { deterministic: invocation.diagnosis } : {}), result, policy: input.context.policy, inRunRepair });
  const explicitProposalRun = intent === "diagnose_and_adapt";
  // A refusal the page could overturn is not the end of the plan stage. The
  // model said the step's result can no longer be reached, about a page it had
  // not seen; the exploration runs anyway, and the plan is built again from what
  // it found (`replan.ts`). Without this the one claim a look could settle was
  // the one claim that cancelled the look.
  const refusalIsCheckable = automationStudioRuntimePatchRefusalIsCheckableByExploration(plannedBeforeLooking.patchRequest);
  // A `diagnose_and_adapt` run asks for one target override and nothing else, so
  // a failure it could not serve is neither explored nor asked about. It is
  // decided once, here, from the plan's allowed kinds and the failure class --
  // both of which come from Core's own classification, so no look can change
  // either, and re-deciding it after the exploration would only spend the
  // run's budget to reach the same answer.
  //
  // A `diagnosis_only` run ends with its diagnosis: no exploration, no re-plan
  // and no patch call, so no reserve is held for one either. Its fix could
  // never run (`service/runtime-session/in/run-repair.ts`), and the plan asked
  // for a patch whatever the intent; only a declared count of one call kept the
  // patch from being bought, and with no count of calls (t1056) it was paid for
  // and thrown away.
  const intentRefusal = intent === "diagnosis_only" ? DIAGNOSIS_ONLY_REASON : explicitProposalRun ? intentSkipReason(plannedBeforeLooking) : undefined;
  // What a patch would still need after the exploration, whichever plan is
  // standing by then. It bounds the reserve, so the share held back is held for
  // a patch that could actually be made.
  const patchCouldFollow = Boolean(provider && input.runtimeFlow && input.failedTraceAttempt && input.context.behavior.createAdaptations);
  // Stage C. `explorationRequested` is the plan's word and this is the only
  // thing that acts on it; before this the flag was recorded and never read.
  let explorationResult: AutomationStudioRecoveryExplorationResult | undefined;
  if (plannedBeforeLooking.explorationRequested && (plannedBeforeLooking.patchRequest.request || refusalIsCheckable) && !intentRefusal && provider && ports.llmEvidenceRuntime) {
    const scope = recoveryFlow?.scope;
    // Every call that comes after the exploration has its call, its tokens and
    // its money set aside before the exploration may spend anything, and handed
    // back the moment it ends. A checkable refusal adds one for the re-plan; a
    // patch that could follow adds one for itself. The exploration then spends
    // the rest of the purse, with no allowance of its own (t1057).
    const reservedCalls = (refusalIsCheckable ? 1 : 0) + (patchCouldFollow ? 1 : 0);
    const patchReserve = scope && reservedCalls > 0
      ? holdAutomationStudioRecoveryPatchReserve({ runBudget, runId: input.detail.summary.runId, tokenLimits: requestedTokenLimits, maxEstimatedCostUsd: maxEstimatedCostUsdPerCall(), reservedCalls, ...(provider?.estimateCostUsd ? { estimateCostUsd: provider.estimateCostUsd.bind(provider) } : {}) })
      : undefined;
    try {
      explorationResult = scope ? await runAutomationStudioRecoveryExploration({
        binding: ports.llmEvidenceRuntime,
        controlParameterKeys: ports.controlParameterKeys,
        ...(ports.stepLogPageText ? { stepLogPageText: ports.stepLogPageText } : {}),
        scope,
        policy: input.context.policy,
        // The authority over what an action may lastingly do. The policy's
        // side-effect flag is not read: a mutating option is offered, and the
        // gate permits its action or raises the request that ends the recovery.
        ...(permissions ? { permissionGate: permissions.gate, actionPermissions: permissions.summary() } : {}),
        ...(permissionAsk ? { permissionAsk } : {}),
        provider,
        context: {
          projectId: input.context.projectId,
          flowId: input.context.flowId,
          runId: input.detail.summary.runId,
          ...(input.subflowId ? { subflowId: input.subflowId } : {}),
          ...(failedAttempt?.nodeId ? { nodeId: failedAttempt.nodeId } : {})
        },
        instructions,
        runDetail: input.detail,
        recoveryContext,
        ...(reusableContextResult?.packet ? { reusableContext: reusableContextResult.packet } : {}),
        runBudget,
        ...(requestedTokenLimits ? { tokenLimits: requestedTokenLimits } : {}),
        ...(providerResolution?.timeoutMs !== undefined ? { timeoutMs: providerResolution.timeoutMs } : {}),
        maxEstimatedCostUsd: maxEstimatedCostUsdPerCall,
        recoveryDeadline,
        ...(input.graphOptions?.signal ? { signal: input.graphOptions.signal } : {})
      }) : undefined;
    } finally {
      patchReserve?.release();
    }
  }
  const exploration = explorationResult?.exploration;
  // A request raised while exploring ends the recovery. The patch call is not
  // made: a repair built without the step the person has not yet allowed would
  // be a guess, and the person's answer is what the next run needs.
  const permissionRequest = permissions?.gate.request;
  // A person's no that still stands when the exploration ends ends it the same
  // way. The exploration goes on after a no so the model can try another way
  // (`../runtime-exploration.ts`), and a grant on that other way lifts it; a no
  // nothing replaced means any repair would be built around the act the person
  // refused. It is not carried as the run's request: the person has answered it.
  const permissionStop = permissionRequest ?? permissions?.gate.standingDecline;
  // A check only a person can complete, which the person did not get past,
  // ends the recovery as well. Neither the re-plan nor the patch is asked for:
  // a repair model has nothing to act on while the check stands, and must
  // never be the one to act on it.
  const personStopped = exploration?.outcome === "user_intervention_required" && exploration.personNeeded?.ended !== undefined;
  // What the exploration saw, for whatever call comes next. Without this the
  // patch was shown the failure packet alone, and a control only the exploration
  // revealed could not be named in the repair. Every packet, with no share of
  // the input allowance: the model sees every page it looked at. No packets, no
  // slot: the request is the one it always was.
  const explorationEvidence = explorationResult && explorationResult.explored.length > 0
    ? { packets: explorationResult.explored }
    : undefined;
  // Stage B again, now that there is a page to weigh the refusal against. Only
  // on a refusal a look could overturn, only when the look actually returned
  // something, and never over a raised permission request, which ends the
  // recovery on its own. A re-plan that comes back with nothing leaves the
  // original refusal standing, and the record then says the refusal was never
  // checked rather than that the look confirmed it.
  const replan = refusalIsCheckable && !permissionStop && !personStopped && provider && explorationEvidence
    ? await replanAutomationStudioRecoveryAfterExploration({
      plan: plannedBeforeLooking,
      ...(invocation.diagnosis ? { deterministic: invocation.diagnosis } : {}),
      policy: input.context.policy,
      explorationEvidence,
      request: {
        projectId: input.context.projectId,
        flowId: input.context.flowId,
        runId: input.detail.summary.runId,
        ...(input.subflowId ? { subflowId: input.subflowId } : {}),
        ...(failedAttempt?.nodeId ? { nodeId: failedAttempt.nodeId } : {}),
        instructions,
        runDetail: input.detail,
        ...(failureEvidence ? { failureEvidence } : {}), ...(ports.llmEvidenceRuntime?.deniedEvidenceKeys ? { deniedEvidenceKeys: ports.llmEvidenceRuntime.deniedEvidenceKeys } : {}), recoveryContext,
        ...(resultSummary ? { resultSummary } : {}), ...(conversation.length ? { conversation } : {}),
        // Its own earlier answer, which is the subject of this call rather than
        // background to it: it said the goal was gone about a page it had not
        // seen, and the packets beside this are that page.
        ...(result.response?.kind === "diagnosis" && result.response.diagnosis ? { diagnosis: result.response.diagnosis } : {}),
        ...(reusableContextResult?.packet ? { reusableContext: reusableContextResult.packet } : {}),
        policy: input.context.policy,
        ...(permissions ? { actionPermissions: permissions.summary() } : {}),
        provider,
        runBudget,
        ...(requestedTokenLimits ? { tokenLimits: requestedTokenLimits } : {}),
        ...(providerResolution?.timeoutMs !== undefined ? { timeoutMs: providerResolution.timeoutMs } : {}),
        maxEstimatedCostUsd: maxEstimatedCostUsdPerCall(),
        ...(input.graphOptions?.signal ? { signal: input.graphOptions.signal } : {}),
        now
      },
      ...(executionPurpose.executionPurpose ? { metadata: executionPurpose } : {}),
      inRunRepair
    })
    : undefined;
  const plan = replan?.plan ?? plannedBeforeLooking;
  // The intent's refusal is recorded only where the plan would otherwise have
  // asked, so a plan that declined on its own keeps its own, more specific code.
  const intentSkip = plan.patchRequest.request ? intentRefusal : undefined;
  const patchWillFollow = Boolean(plan.patchRequest.request && !intentSkip && patchCouldFollow);
  // Why no patch call follows, and which rung decided it. The code was one word
  // -- `llm.runtime_patch_not_requested` -- for every clause of the plan's
  // refusal, so a reader that keeps codes and drops sentences could not tell a
  // model that said the goal was gone from a policy that permitted no patch
  // kind. The plan now carries its own code and rung, and both are recorded --
  // and after a re-plan the rung is `exploration`, which is how a reader tells
  // a refusal given before the look from one that survived it.
  // The code keeps its stored spelling: run records and the Lab match on it.
  const plannedPatchSkippedCode = intentSkip
    ? "llm.runtime_patch_grant_scope_refused"
    : !plan.patchRequest.request
      ? plan.patchRequest.code ?? "llm.runtime_patch_not_requested"
      : !patchWillFollow
        ? "llm.runtime_patch_unavailable"
        : undefined;
  const plannedPatchSkippedRung: AutomationStudioRuntimeRecoveryRung | undefined = intentSkip
    ? "plan"
    : !plan.patchRequest.request
      ? plan.patchRequest.rung ?? "plan"
      : !patchWillFollow
        ? "resolution"
        : undefined;
  const heldForPermission = Boolean(permissionStop && patchWillFollow);
  const heldForPerson = Boolean(personStopped && patchWillFollow && !heldForPermission);
  const patchSkippedCode = heldForPermission ? "llm.runtime_patch_permission_required" : heldForPerson ? "llm.runtime_patch_person_needed" : plannedPatchSkippedCode;
  const patchSkippedRung: AutomationStudioRuntimeRecoveryRung | undefined = heldForPermission || heldForPerson ? "exploration" : plannedPatchSkippedRung;
  const patchResult = patchWillFollow && !heldForPermission && !heldForPerson && provider && input.runtimeFlow && input.failedTraceAttempt
    ? await automationStudioWhileThinking({ role: "repair", label: "Working out how to fix it", phase: "repairing" }, () => runAutomationStudioLlmHarness({
      taskKind: "runtime_patch", stage: "implement", previousStage: "plan",
      projectId: context.projectId,
      flowId: context.flowId,
      runId: input.detail.summary.runId,
      ...(input.subflowId ? { subflowId: input.subflowId } : {}),
      ...(failedAttempt?.nodeId ? { nodeId: failedAttempt.nodeId } : {}),
      instructions,
      runDetail: input.detail,
      ...(failureEvidence ? { failureEvidence } : {}), ...(ports.llmEvidenceRuntime?.deniedEvidenceKeys ? { deniedEvidenceKeys: ports.llmEvidenceRuntime.deniedEvidenceKeys } : {}), recoveryContext,
      ...(resultSummary ? { resultSummary } : {}), ...(conversation.length ? { conversation } : {}),
      // The plan the stage instruction tells it to carry out. The model's own
      // answer one call earlier, not Core's reading of it.
      ...(result.response?.kind === "diagnosis" && result.response.diagnosis ? { diagnosis: result.response.diagnosis } : {}),
      ...(explorationEvidence ? { explorationEvidence } : {}),
      ...(reusableContextResult?.packet ? { reusableContext: reusableContextResult.packet } : {}),
      policy: context.policy,
      // A repair that may run is judged by the gate, not by the side-effect
      // flag, so it is told what the gate permits and that anything else is
      // asked of the person. A proposal runs nothing, and keeps the policy.
      ...(permissions && !explicitProposalRun ? { actionPermissions: permissions.summary() } : {}),
      provider,
      runBudget,
      ...(requestedTokenLimits ? { tokenLimits: requestedTokenLimits } : {}),
      ...(providerResolution?.timeoutMs !== undefined ? { timeoutMs: providerResolution.timeoutMs } : {}),
      maxEstimatedCostUsd: maxEstimatedCostUsdPerCall(),
      ...(input.graphOptions?.signal ? { signal: input.graphOptions.signal } : {}),
      expectedOutput: "runtime_patch",
      now,
      // Held in place, the request is held to the incident's unit: its
      // contract, the incident, and what the run already tried and did. The
      // slot brings the instruction that explains it.
      ...(input.inRun ? { inRunRepair: input.inRun.slot } : {}),
      // The kinds this plan may ask for, so the provider offers the model those
      // and no others. It was shown all five and wrote kinds the plan refused
      // (t193 wK, C3): a patch the model is never shown cannot be one it wastes the call on.
      metadata: { source: "runRuntimeSession", expectedOutput: "runtime_patch", allowedPatchKinds: [...plan.allowedPatchKinds], ...executionPurpose }
    }))
    : null;
  // The model's own refusal: an answer to the patch call rather than a failure
  // of it. It proposes nothing and changes nothing, and is recorded beside the
  // patch attempts, where a reader asking what the recovery did will look.
  const declined = patchResult?.response?.kind === "no_repair" ? patchResult.response : undefined;
  if (patchResult?.response) emitAutomationStudioActivityThought({ phase: "repairing", title: declined ? "Deciding the step can't be repaired" : "Deciding how to repair the step", text: patchResult.response.summary, max: 480 });
  // A patch call can end before it has a response (provider preflight, budget,
  // transport, or structured-output validation). That is a resolution-stage
  // failure, not the same outcome as a valid call that produced no change.
  // Preserve only Core's categorical code; provider text never enters the
  // recovery trace.
  const patchFailureCode = patchResult && !patchResult.ok
    ? patchResult.diagnostics.find((diagnostic) => diagnostic.severity === "error")?.code ?? "llm.runtime_patch_failed"
    : undefined;
  // Held in place, the patches are overlaid on the held run and the executor's
  // re-attempt is their trial; otherwise each is tried on a clone of the Flow.
  const applied = patchResult?.response?.kind === "runtime_patch" && input.runtimeFlow && input.failedTraceAttempt && input.inRun
    ? await input.inRun.apply({
      patches: patchResult.response.patches,
      allowedPatchKinds: plan.allowedPatchKinds,
      ...(failureEvidence ? { failureEvidence } : {}),
      ...(patchResult.request.context.explorationEvidence ? { explorationEvidence: patchResult.request.context.explorationEvidence } : {}),
      ...(reusableContextResult ? { reusableContextMetadata: reusableContextResult.metadata } : {}),
      ...(permissions ? { permissionGate: permissions.gate } : {})
    })
    : patchResult?.response?.kind === "runtime_patch" && input.runtimeFlow && input.failedTraceAttempt
    ? await applyAutomationStudioRuntimeRecoveryPatches({
      ports,
      context: input.context,
      runId: input.detail.summary.runId,
      ...(input.subflowId ? { subflowId: input.subflowId } : {}),
      flow: input.runtimeFlow,
      failedAttempt: input.failedTraceAttempt,
      patches: patchResult.response.patches,
      allowedPatchKinds: plan.allowedPatchKinds,
      explicitProposalRun,
      ...(failureEvidence ? { failureEvidence } : {}),
      // What the request carried, not what the exploration returned: a handle
      // is checked only against a packet the model was actually shown.
      ...(patchResult.request.context.explorationEvidence ? { explorationEvidence: patchResult.request.context.explorationEvidence } : {}),
      ...(reusableContextResult ? { reusableContextMetadata: reusableContextResult.metadata } : {}),
      ...(input.authorizedExternalSideEffects !== undefined ? { authorizedExternalSideEffects: input.authorizedExternalSideEffects } : {}),
      // The same gate the exploration answered to: a repair that would
      // lastingly act is allowed by it, or becomes its request.
      ...(permissions ? { permissionGate: permissions.gate } : {}),
      // Numbered after the run's own attempts: a trial that runs the Flow to its
      // end is adopted as the run's resumed pass, and the store drops a repeated id.
      ...(input.graphOptions ? { graphOptions: { ...input.graphOptions, priorAttemptCount: Math.max(input.graphOptions.priorAttemptCount ?? 0, input.detail.actionAttempts?.length ?? 0) } } : {})
    })
    : { attempts: [], adaptationIds: [], changeProposalIds: [] };
  // Read again after the patches: a repair that needed a permission nobody gave
  // raised the request there, and the run carries it exactly as it would one
  // raised while exploring. The resolution records why nothing ran.
  const raisedRequest = permissions?.gate.request;
  const patchHeldForPermission = Boolean(raisedRequest && !permissionRequest) || applied.attempts.some((attempt) => attempt.permissionRequired === true);
  const resolutionFailureCode = patchFailureCode ?? (patchHeldForPermission ? "llm.runtime_patch_permission_required" : undefined);
  const attempts = declined ? [...applied.attempts, automationStudioDeclinedRepairAttempt(declined.reason)] : applied.attempts;
  // One line per provider call, beside the totals they add up to. The
  // interventions below keep only the diagnosis and the patch; the calls that
  // gathered evidence between them leave none, and are itemized only here.
  const providerCalls = runBudget.callRecords(input.detail.summary.runId);
  const withIntervention: AutomationStudioFlowRunDetail = {
    ...input.detail,
    interventions: [...input.detail.interventions, result.intervention, ...(replan ? [replan.result.intervention] : []), ...(patchResult ? [patchResult.intervention] : [])],
    adaptationIds: [...new Set([...input.detail.adaptationIds, ...applied.adaptationIds])],
    changeProposalIds: [...new Set([...input.detail.changeProposalIds, ...applied.changeProposalIds])],
    metadata: {
      ...(input.detail.metadata ?? {}),
      llmGate: {
        invoked: Boolean(provider),
        providerConfigured: Boolean(provider),
        // Present on every run that had to reach for the Flow's own standing
        // authority, funded or refused. This is where a person finds out that
        // their Flow went unrepaired because its ceiling was spent rather than
        // because nobody had configured a model.
        ...(repairAuthority ? { repairAuthority: repairAuthority as unknown as JsonObject } : {}),
        ok: result.ok && (replan?.result.ok ?? true) && (patchResult?.ok ?? true),
        costAccounting: runBudget.snapshot(input.detail.summary.runId),
        providerCalls: providerCalls.calls,
        providerCallsOmitted: providerCalls.omitted,
        ...(intentSkip ? { patchSkipped: intentSkip } : heldForPermission && permissionStop ? { patchSkipped: permissionStop.sentence } : heldForPerson && exploration ? { patchSkipped: exploration.reason } : plan.patchRequest.request ? {} : { patchSkipped: plan.patchRequest.reason }),
        // A check handed to the person while exploring: how often they were
        // asked, and the person-needed code when the recovery ended on it.
        ...(exploration?.personNeeded ? { personNeeded: { asks: exploration.personNeeded.asks, ...(exploration.personNeeded.ended ? { ended: exploration.endedBy } : {}) } } : {}),
        ...(patchSkippedCode ? { patchSkippedCode } : {}),
        // Which rung declined, beside the code for why. A run that repaired
        // nothing and named no rung is the silence this pair exists to end.
        ...(patchSkippedRung ? { patchSkippedRung } : {}),
        // Whether the loop looked at the page before letting the refusal stand,
        // and whether looking changed its mind. A reader that sees no `replan`
        // is reading a decision made without a look.
        ...(replan ? { replan: { checked: replan.ok, changedDecision: replan.changed, before: plannedBeforeLooking.patchRequest.code ?? "llm.runtime_patch_not_requested" } } : {}),
        ...(patchHeldForPermission ? { patchHeldCode: "llm.runtime_patch_permission_required", patchHeldRung: "resolution" } : {}),
        // Classes only: what the recovery held, and why. The request below says what it lacked.
        ...(permissions ? { permissions: permissions.summary() } : {}),
        ...(declined ? { patchDeclined: declined.reason } : {}),
        ...(failureEvidence && result.intervention.contextSummary?.failureEvidence ? { failureEvidence: result.intervention.contextSummary.failureEvidence } : {}),
        ...(patchResult?.request.context.explorationEvidence ? { explorationEvidence: { carriedPackets: patchResult.request.context.explorationEvidence.packets.length } } : {}),
        recoveryContext: summarizeAutomationStudioRuntimeRecoveryContext(recoveryContext), structuredDiagnosis: summarizeAutomationStudioRuntimeStructuredDiagnosis(plan.diagnosis) as unknown as JsonObject,
        diagnostics: [...result.diagnostics, ...(replan?.result.diagnostics ?? []), ...(patchResult?.diagnostics ?? [])].map((diagnostic) => ({ code: diagnostic.code, severity: diagnostic.severity, message: diagnostic.message })),
        ...(reusableContextResult ? { reusableContext: reusableContextResult.metadata } : {})
      },
      // The person's question, where the run's reader looks for it: the same
      // `automation-studio.action-permission-request.v1` a build carries, at stage `recovery`.
      ...(raisedRequest ? { permissionRequest: raisedRequest as unknown as JsonObject } : {}),
      ...(attempts.length ? { runtimePatchAttempts: attempts } : {}), recoveryTrace: automationStudioRuntimeRecoveryTrace({ invocation, policy: input.context.policy, plan, ...(replan ? { replan: { checked: replan.ok, changedDecision: replan.changed } } : {}), ...(exploration ? { exploration } : {}), diagnosisOk: result.ok, patchRequested: Boolean(patchResult), ...(resolutionFailureCode ? { patchFailureCode: resolutionFailureCode } : {}), ...(patchSkippedCode ? { patchSkippedCode } : {}), patchAttemptCount: attempts.length, adaptationIds: applied.adaptationIds, changeProposalIds: applied.changeProposalIds }) as unknown as JsonObject
    }
  };
  return {
    ...withIntervention,
    summary: flowRunSummaryWithInterventionSummaries(withIntervention)
  };
  } finally {
    if (window?.ok) window.close();
  }
}

/**
 * Why a patch call is not worth making in a `diagnose_and_adapt` run, which
 * asks for one target override and nothing else.
 *
 * Two cases. The plan allows no target override at all for this failure -- a
 * guarded destination, a retired page, a record only a person can unlock -- so
 * the call could only return a substitute. Or the failure is a tie between
 * controls the page describes alike, which the matcher already read the page to
 * decide: a model shown the same page cannot break the tie, and in this run
 * its only answer would be one of them. Both are refusals the run records
 * without paying for a call.
 *
 * The first clause is also what refuses every run that executed cleanly and
 * answered wrongly: that failure is classified `recovery_path_or_reroute`,
 * whose allowed kinds never include a target override, so the refusal is
 * `llm.runtime_patch_grant_scope_refused` at rung `plan` -- three times in live
 * run `run-mufvlasz-c83071f7`, each after a validated diagnosis that had named
 * the missing step correctly. Widening this is deliberately NOT the fix: a Flow
 * that is missing a step needs editing, not a runtime patch, and that failure
 * belongs in the exploration-and-authoring loop rather than in the patch
 * planner at all (see the t124 report).
 */
/** Why a `diagnosis_only` run asks for no patch, in its record's words (`intentRefusal` above). */
const DIAGNOSIS_ONLY_REASON = "A diagnosis_only run asks for the diagnosis alone, so nothing was explored and no patch was requested.";

function intentSkipReason(plan: { allowedPatchKinds: readonly string[]; diagnosis: { failureClass: string } }): string | undefined {
  if (!plan.allowedPatchKinds.includes("temporary_target_override")) {
    return `A diagnose_and_adapt run asks for only a target override, and the recovery plan allows none for a ${plan.diagnosis.failureClass.replace(/_/gu, " ")} failure, so no patch was requested.`;
  }
  if (plan.diagnosis.failureClass === "target_ambiguous") {
    return `A diagnose_and_adapt run asks for only a target override, and ${AUTOMATION_STUDIO_NO_REPAIR_REASONS.several_alike}, so no patch was requested.`;
  }
  return undefined;
}
