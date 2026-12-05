import { randomUUID } from "node:crypto";
import type { AutomationStudioLlmRunCallOutcome } from "../run-call-record.ts";
import {
  AUTOMATION_STUDIO_LLM_DEFAULT_TIMEOUT_MS,
  AUTOMATION_STUDIO_LLM_MAX_TIMEOUT_MS,
  automationStudioLlmProviderPaidUsage
} from "../provider-contract.ts";
import { automationStudioLlmProviderCall, type AutomationStudioLlmProviderRetryAccount } from "../provider-retry/index.ts";
import { AutomationStudioLlmModelPacing, automationStudioLlmTimeoutsInARow } from "../../models/retry/index.ts";
import { automationStudioLlmProviderFailureCharge, automationStudioLlmProviderThrowWords } from "../../models/failures/index.ts";
import { AUTOMATION_STUDIO_LLM_BUILD_CALL_RESERVES, automationStudioLlmBuildPurseObservedCost, AutomationStudioLlmCallAdmission, automationStudioLlmProjectedCallCostUsd } from "../build-purse/index.ts";
import { automationStudioLlmStepLogNote } from "../step-log/index.ts";
import { automationStudioLoopStageTransition } from "../stages/index.ts";
import { automationStudioRunOverrides } from "../../run-overrides/index.ts";
import type { AutomationStudioLlmDiagnostic } from "../../models/limits/index.ts";
import type { AutomationStudioLlmProvider, AutomationStudioLlmUsageSummary } from "./provider.ts";
import { interventionFromLlmResult } from "./intervention.ts";
import { automationStudioLlmSizedRequest } from "./sized-request.ts";
import { packAutomationStudioLlmContext } from "./context-packet.ts";
import { isRecord, validRequestIdentity } from "./json-bounds.ts";
import { automationStudioLlmModelServiceWaitSaid } from "../model-wait/index.ts";
import { automationStudioLlmScreenedProviderThrow } from "./throw-screen.ts";
import { parseAutomationStudioLlmProviderResult } from "./provider-result.ts";
import { expectedOutputForTask } from "./task-kind.ts";
import type { AutomationStudioLlmHarnessInput, AutomationStudioLlmTaskRequest, AutomationStudioLlmTaskResult } from "./task-request.ts";
import {
  AUTOMATION_STUDIO_LLM_ABSOLUTE_MAX_ESTIMATED_COST_USD,
  validateAutomationStudioLlmUsage
} from "../../models/limits/index.ts";

export async function runAutomationStudioLlmHarness(input: AutomationStudioLlmHarnessInput): Promise<AutomationStudioLlmTaskResult> {
  const now = input.now ?? Date.now;
  const expectedOutput = input.expectedOutput ?? expectedOutputForTask(input.taskKind);
  const requestId = validRequestIdentity(input.requestId) ? input.requestId : `llm.${input.taskKind}.${randomUUID()}`;
  const idempotencyKey = validRequestIdentity(input.idempotencyKey) ? input.idempotencyKey : requestId;
  // How long the model service may be silent (`../../models/retry/call.ts`). A run's own (W3 overrides frame, bounded 1-45 s by the contract) wins over what the caller passed: answer-first passes the provider's timeout explicitly. The 45 s maximum below still refuses anything above it.
  const timeoutMs = automationStudioRunOverrides()?.deadlines?.llmCallMs ?? input.timeoutMs ?? AUTOMATION_STUDIO_LLM_DEFAULT_TIMEOUT_MS;
  // A call that names no worst case of its own is held below at its priced worst case, under only the server's bound
  // on one request: never at a constant share of a purse (t1146). The run's purse holds it against what it has left.
  const maxEstimatedCostUsd = input.maxEstimatedCostUsd ?? AUTOMATION_STUDIO_LLM_ABSOLUTE_MAX_ESTIMATED_COST_USD;
  const timeoutDiagnostics: AutomationStudioLlmDiagnostic[] = !Number.isInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > AUTOMATION_STUDIO_LLM_MAX_TIMEOUT_MS
    ? [{ severity: "error", code: "llm.provider_invalid_timeout", message: `LLM timeout must be between 1 and ${AUTOMATION_STUDIO_LLM_MAX_TIMEOUT_MS} milliseconds.`, path: "timeoutMs" }]
    : [];
  // The instructions are carried whole whatever the task (`./instruction.ts`):
  // the budget they are reported against is the request's own input limit,
  // the model's window less the reply. A flow bootstrap was held to 384
  // instruction tokens and its node catalog to 4,000 input tokens until
  // 2026-09-30; neither bound remains.
  // What the request measures, stated on any refusal below: a request over the
  // model's context window is refused loudly and never trimmed to fit. One
  // estimator (UTF-8 bytes / 3) for the harness and the adapter alike, applied
  // to the messages the provider will actually send -- the adapter's own
  // measure, so the adapter can never refuse, without a size, a request this
  // passed. The packed request carries the whole node catalog, which is never
  // sent or billed: it was the larger measure here until t748, so the window
  // counted a catalog the model never reads, and pricing it (until t254) held
  // each build decision about 12,800 tokens over what the provider would read.
  // Built to the limits of, measured, held, charged, sent and recorded by the
  // model that serves it: a run may give each role its own (`../role-routing/`,
  // `servedBy`), and a provider is bound to one model. A provider that does not
  // route serves itself (`./sized-request.ts`).
  const sized = automationStudioLlmSizedRequest(input, { requestId, idempotencyKey, timeoutMs, expectedOutput, maxEstimatedCostUsd }, packAutomationStudioLlmContext);
  const { context, tokenLimitResolution, served } = sized;
  const { estimatedInputTokens, estimatedInputBytes, pricedInputTokens } = sized.measured;
  // The declaration travels beside the context so a provider can re-check every
  // evidence slot before sending. Added after the estimate because it is never
  // sent, and only when one was made: absent stays absent, never an empty list.
  const request: AutomationStudioLlmTaskRequest = {
    ...sized.request,
    estimatedInputTokens,
    ...(input.deniedEvidenceKeys !== undefined ? { deniedEvidenceKeys: Object.freeze([...input.deniedEvidenceKeys]) } : {})
  };
  // What the reply is held at before the call: no reply is capped (user, 2026-10-03, t254), so it is the largest reply observed for the call's kind with a margin, where Core has observed it (`../build-purse/build-call-reserves.ts`).
  const replyReserveTokens = replyReserveFor(input.taskKind, request.tokenLimits.maxOutputTokens);
  const budgetDiagnostics = [...tokenLimitResolution.diagnostics, ...timeoutDiagnostics];
  // The stage protocol is enforced here, before a provider is resolved or a
  // budget reserved, so a call that breaks Core's order costs nothing and
  // returns the rule it broke. Enforcing it anywhere later would make the order
  // advisory: the request would already have been sent.
  if (input.stage) {
    const transition = automationStudioLoopStageTransition(input.previousStage, input.stage);
    if (!transition.ok) budgetDiagnostics.push({ severity: "error", code: transition.code, message: transition.message, path: "stage" });
  } else if (input.previousStage) {
    budgetDiagnostics.push({ severity: "error", code: "loop_stage.unknown_stage", message: "A call that follows a stage must name the stage it is in. Leaving a run's stage unset part-way through abandons the fixed order.", path: "stage" });
  }
  if (input.taskKind === "flow_bootstrap" && !input.flowBootstrap) budgetDiagnostics.push({ severity: "error", code: "bootstrap.registry_context_missing", message: "Flow bootstrap requires a scope-aware node registry context.", path: "flowBootstrap" });
  if (input.taskKind === "evidence_tool_decision" && !input.evidenceLoop) budgetDiagnostics.push({ severity: "error", code: "evidence_loop.context_missing", message: "Evidence tool decisions require bounded tool and evidence context.", path: "evidenceLoop" });
if (input.taskKind === "flow_bootstrap" && context.instructions.instructions.length === 0) budgetDiagnostics.push({ severity: "error", code: "bootstrap.instructions_missing", message: "Flow bootstrap requires at least one effective active instruction.", path: "instructions" });
  if (input.taskKind === "flow_bootstrap" && context.flowBootstrap?.nodeCatalog.length === 0) budgetDiagnostics.push({ severity: "error", code: "bootstrap.catalog_empty", message: "Flow bootstrap requires a viable node catalog.", path: "flowBootstrap.nodeCatalog" });
  if (input.taskKind === "flow_bootstrap" && context.flowBootstrap?.catalogSelection.missingRequiredTerms.length) budgetDiagnostics.push({
    severity: "error",
    code: "bootstrap.catalog_essentials_missing",
    message: `Required instruction vocabulary could not fit the bounded node catalog: ${context.flowBootstrap.catalogSelection.missingRequiredTerms.join(", ")}.`,
    path: "flowBootstrap.catalogSelection"
  });
  if (!Number.isFinite(maxEstimatedCostUsd) || maxEstimatedCostUsd <= 0 || maxEstimatedCostUsd > AUTOMATION_STUDIO_LLM_ABSOLUTE_MAX_ESTIMATED_COST_USD) budgetDiagnostics.push({ severity: "error", code: "llm_budget.invalid_cost_limit", message: "Estimated cost limit is outside the server range.", path: "maxEstimatedCostUsd" });
  if (estimatedInputTokens > request.tokenLimits.maxInputTokens) {
    budgetDiagnostics.push({ severity: "error", code: "llm_budget.input_limit_exceeded", message: `Packed LLM request is an estimated ${estimatedInputTokens} input tokens (${estimatedInputBytes} bytes), over its ${request.tokenLimits.maxInputTokens}-token input limit: the ${request.tokenLimits.maxTotalTokens}-token context window less ${request.tokenLimits.maxOutputTokens} reserved for the reply. It was not sent, and nothing was trimmed to fit.`, path: "context", metadata: { estimatedInputTokens, estimatedInputBytes, maxInputTokens: request.tokenLimits.maxInputTokens, maxOutputTokens: request.tokenLimits.maxOutputTokens, maxTotalTokens: request.tokenLimits.maxTotalTokens } });
  }
  if (estimatedInputTokens + request.tokenLimits.maxOutputTokens > request.tokenLimits.maxTotalTokens) {
    budgetDiagnostics.push({ severity: "error", code: "llm_budget.request_total_exceeded", message: `Packed LLM request is an estimated ${estimatedInputTokens} input tokens (${estimatedInputBytes} bytes) plus ${request.tokenLimits.maxOutputTokens} reserved for the reply, over the ${request.tokenLimits.maxTotalTokens}-token context window. It was not sent, and nothing was trimmed to fit.`, path: "tokenLimits", metadata: { estimatedInputTokens, estimatedInputBytes, maxOutputTokens: request.tokenLimits.maxOutputTokens, maxTotalTokens: request.tokenLimits.maxTotalTokens } });
  }
  if (budgetDiagnostics.some((diagnostic) => diagnostic.severity === "error")) {
    const diagnostics = [...context.instructions.diagnostics, ...budgetDiagnostics];
    return {
      ok: false,
      request,
      providerInvocation: "not_attempted",
      diagnostics,
      intervention: interventionFromLlmResult(input, request, diagnostics, now())
    };
  }
  if (input.dryRun || !input.provider || !served) {
    const diagnostics = [
      ...context.instructions.diagnostics,
      { severity: input.dryRun ? "info" as const : "error" as const, code: input.dryRun ? "llm.dry_run" : "llm.provider_missing", message: input.dryRun ? "Dry run recorded without invoking an LLM provider." : "No LLM provider is configured." }
    ];
    return {
      ok: input.dryRun === true,
      request,
      providerInvocation: "not_attempted",
      diagnostics,
      intervention: interventionFromLlmResult(input, request, diagnostics, now())
    };
  }
  // The build's purse, when the call is made under one (`../build-purse/`):
  // this request's hold -- the input it sends all uncached, at the rate in
  // force now, and its reply at the observed-maximum reserve -- held against
  // what the build has spent and has in flight, and the call refused, unsent,
  // when that would cross the build's ceiling. A judge's call
  // (`loop_verification`) draws on the judging reserve the purse keeps back from
  // every other call. That reserve is priced, before a judge has been, by the
  // model a judge's call would be served by, which is not this call's where a run
  // judges on its own.
  const judgedBy = input.provider.servedBy?.({ ...request, taskKind: "loop_verification" }) ?? served;
  const admission = new AutomationStudioLlmCallAdmission({
    runBudget: input.runBudget,
    reservation: input.runBudget && input.runId ? {
      runId: input.runId,
      requestId,
      // The request's own measured size, not its limit: the limit is now the
      // model's window (992,000 tokens), and reserving it on every call priced
      // each one as a full-window request against the run's ledger. What is
      // sent, never the packed request (t254).
      estimatedInputTokens: pricedInputTokens,
      maxOutputTokens: request.tokenLimits.maxOutputTokens,
      // The request's own worst case, under its ceiling: a small call is not
      // held at the price of a full window, which at the window profile is
      // the whole run purse and refused every call after the first.
      maxEstimatedCostUsd: reservedCostUsd(served, pricedInputTokens, replyReserveTokens, request.maxEstimatedCostUsd),
      ...(input.runBudgetAllowance ? { allowance: input.runBudgetAllowance } : {}),
      // What the call is, for its own line on the run's receipt.
      call: {
        taskKind: request.taskKind,
        ...(input.stage ? { stage: input.stage } : {}),
        promptVersion: request.promptVersion,
        provider: served.metadata.provider,
        model: served.metadata.model
      }
    } : undefined,
    purse: { provider: served, judgePricing: judgedBy, estimatedInputTokens: pricedInputTokens, maxOutputTokens: replyReserveTokens, judge: input.taskKind === "loop_verification" }
  });
  // A reservation the run's budget or the build's purse refused ends the call
  // here, before the provider is invoked. Nothing about a provider may be
  // claimed from here on:
  // this return used to carry `provider: input.provider.metadata` -- the
  // provider it *would* have called -- and the projection that builds a stored
  // failure reads the presence of that metadata as the request having been made.
  // Two live runs ended on this branch and were recorded as an attempted
  // provider request whose answer was unknown, with the provider and model
  // named, no usage and no status; they were then read for a day as DeepSeek
  // rejecting our request. No request was ever made. Saying so is one word, and
  // it is the caller's word to say -- a reader cannot infer it from an absence.
  const refusedBy = admission.admit();
  if (refusedBy) {
    const diagnostics = [...context.instructions.diagnostics, refusedBy];
    return {
      ok: false,
      request,
      providerInvocation: "not_attempted",
      diagnostics,
      intervention: interventionFromLlmResult(input, request, diagnostics, now())
    };
  }
  // A fault the adapter called temporary -- a 429, a 5xx, a network failure -- is
  // asked again with backoff inside this call, because the flag it already set
  // was read by nothing and a rate limit ended a whole build
  // (`../../models/retry/call.ts`). Each attempt is charged as it fails and the
  // next admitted (`../build-purse/call-admission.ts`).
  let notAdmitted: AutomationStudioLlmDiagnostic | undefined;
  const call = await automationStudioLlmProviderCall({
    provider: served,
    request,
    now,
    // A long wait is said to the person while it stands (`../model-wait/said.ts`), and every wait for a throw nobody named says what it was.
    onWait: async ({ waitMs, why, thrown }, take) => {
      const cause = thrown ? automationStudioLlmProviderThrowWords(automationStudioLlmScreenedProviderThrow(thrown)) : undefined;
      if (thrown) automationStudioLlmStepLogNote(`Asking the model failed (${cause ?? THREW_UNDESCRIBED}); asking again after ${waitMs} ms.`);
      await automationStudioLlmModelServiceWaitSaid({ waitMs, ...(why ? { why } : {}), ...(thrown ? { cause: cause ?? THREW_UNDESCRIBED } : {}) }, take);
    },
    asking: () => admission.sending(),
    progress: input.progress,
    // Counted for the run, which is what its spend is held on (`../../models/retry/timeouts-in-a-row.ts`).
    timeouts: automationStudioLlmTimeoutsInARow(automationStudioLlmBuildPurseObservedCost.inScope().at(-1) ?? input.runBudget ?? AutomationStudioLlmModelPacing.current()?.run, request.taskKind),
    again: (failure) => {
      notAdmitted = admission.again(failure);
      return notAdmitted === undefined;
    },
    ...(input.signal ? { signal: input.signal } : {}),
    ...(input.providerRetry?.maxAttempts !== undefined ? { maxAttempts: input.providerRetry.maxAttempts } : {}),
    ...(input.providerRetry?.wait ? { wait: input.providerRetry.wait } : {})
  }).catch((error: unknown) => {
    // Only a wait to be ready throws out of a call, and it sent nothing: what was held for it is given back.
    admission.abandoned();
    throw error;
  });
  // One predicate for both channels: the field on the result and the code on the
  // receipt say the same thing or neither says anything. An ordinary
  // single-attempt failure -- the 400 that ended two live builds -- is not a
  // retry account, and publishing an empty one would make every failed call look
  // like a retried one.
  const retryDiagnostics = providerRetryDiagnostics(call.retry);
  const retryStated = retryDiagnostics.length > 0 ? { providerRetry: call.retry } : {};
  if (!call.ok) {
    const failure = call.failure;
    // An untyped throw's own account, screened here and nowhere earlier
    // (`./throw-screen.ts`): the normalizer holds its message unscreened.
    const providerThrow = failure.thrown ? automationStudioLlmScreenedProviderThrow(failure.thrown) : undefined;
    if (failure.code === "llm.provider_threw_the_same") automationStudioLlmStepLogNote(`Asking the model failed the same way ${call.retry.attempts.length} times in a row (${automationStudioLlmProviderThrowWords(providerThrow) ?? THREW_UNDESCRIBED}) with nothing to show it was sent, so it waits for a person.`);
    if (failure.code === "llm.provider_timed_out_the_same") automationStudioLlmStepLogNote("Asking the model ran out of time several times in a row with no sign of a reply, so it waits for a person.");
    const diagnostics = [
      ...context.instructions.diagnostics,
      {
        // The purse refusing to pay for another attempt is what ended the call, and is its error; the fault it met stands beside it.
        severity: call.refused ? "warning" as const : "error" as const,
        code: failure.code,
        message: failure.message,
        metadata: {
          retryable: failure.retryable,
          ...(failure.status !== undefined ? { providerStatus: failure.status } : {}),
          // The refused request's size, when the adapter refused it as too large.
          ...(failure.inputSize ? { inputSize: failure.inputSize } : {}),
          // Metadata, never the diagnostic's message: the message is what an
          // intervention's validation line prints.
          ...(providerThrow ? { providerThrow } : {}),
          // A reply that arrived and could not be read: which case, its finish
          // reason, length and cost, never its content (`../reply-account.ts`).
          ...(failure.reply ? { providerReply: failure.reply } : {})
        }
      },
      // After the failure, never before it, and never as an error. The projection
      // that stores a failed build takes the *newest* error diagnostic
      // (`flow-bootstrap/generation-failure/harness-failure.ts`), so an error
      // here would replace the provider's own code with an unrecognized one and
      // the build would be recorded as `provider_transport_unknown` -- the very
      // misreading this work exists to stop.
      ...retryDiagnostics,
      ...(call.refused && notAdmitted ? [notAdmitted] : [])
    ];
    // A reply the adapter refused was still paid for: what the provider said it
    // cost, from the malformed reply's account or from any other refusal of a
    // reply that arrived. Without it both ledgers charged the hold, and
    // `run-muqiojz4-04a7a8fc` step 0108 cost $0.0041 and was charged $0.0144. What
    // a failure that reported no cost is charged -- nothing where the provider
    // refused it or it was never sent, its hold where it was sent and nobody knows
    // -- is the one rule of `../../models/failures/charge.ts`, in both ledgers.
    const charge = automationStudioLlmProviderFailureCharge(failure);
    const paid = charge.kind === "measured" && costed(charge.usage) ? charge.usage : undefined;
    admission.failed(failure, callOutcome(diagnostics), call.charged);
    return {
      ok: false,
      request,
      provider: served.metadata,
      // The failure's own account of how far the call got, not this function's
      // guess: a pre-flight refusal inside the adapter never sent anything, a
      // transport error did, and a deadline cannot say.
      providerInvocation: failure.provenance.providerInvocation,
      ...(failure.refusal ? { providerRefusal: failure.refusal } : {}),
      ...(paid ? { usage: paid } : {}),
      ...retryStated,
      diagnostics,
      intervention: interventionFromLlmResult(input, request, diagnostics, now(), undefined, served.metadata, paid)
    };
  }
  let providerResult: ReturnType<typeof parseAutomationStudioLlmProviderResult>;
  // The call answered, so what it reported costing is charged even when its
  // result cannot be parsed: read first, bounded to numbers, and inside the try
  // so a result that throws on being read is charged at its hold, as before.
  let reported: AutomationStudioLlmUsageSummary | undefined;
  try {
    reported = automationStudioLlmProviderPaidUsage(isRecord(call.result) ? call.result.usage : undefined);
    providerResult = parseAutomationStudioLlmProviderResult(call.result, expectedOutput, input.flowBootstrap, input.evidenceLoop?.tools, input.taskKind === "loop_verification");
  } catch {
    const diagnostics = [...context.instructions.diagnostics, { severity: "error" as const, code: "llm_output.invalid_provider_result", message: "LLM provider result parsing failed." }, ...retryDiagnostics];
    admission.answered(reported, callOutcome(diagnostics));
    return { ok: false, request, provider: served.metadata, providerInvocation: "attempted", ...(reported ? { usage: reported } : {}), ...retryStated, diagnostics, intervention: interventionFromLlmResult(input, request, diagnostics, now(), undefined, served.metadata, reported) };
  }
  const usageDiagnostics = validateAutomationStudioLlmUsage(providerResult.usage, request.tokenLimits);
  const diagnostics = [...context.instructions.diagnostics, ...providerResult.diagnostics, ...usageDiagnostics, ...retryDiagnostics];
  const ok = diagnostics.every((diagnostic) => diagnostic.severity !== "error");
  // The provider's report goes to the ledger as it was given, over the
  // request's limits or not. Withholding an overage made the ledger charge the
  // smaller reservation instead and never count the breach, so a run that
  // overspent read as a run that spent exactly what it reserved.
  admission.answered(providerResult.usage, callOutcome(diagnostics));
  return {
    ok,
    request,
    ...(providerResult.response ? { response: providerResult.response } : {}),
    provider: served.metadata,
    providerInvocation: "attempted",
    ...(providerResult.usage ? { usage: providerResult.usage } : {}),
    ...retryStated,
    diagnostics,
    intervention: interventionFromLlmResult(input, request, diagnostics, now(), providerResult.response, served.metadata, providerResult.usage)
  };
}

/** How a call ended, as its line on the run's receipt records it: codes, never messages. */
function callOutcome(diagnostics: readonly AutomationStudioLlmDiagnostic[]): AutomationStudioLlmRunCallOutcome {
  return {
    validationOk: diagnostics.every((diagnostic) => diagnostic.severity !== "error"),
    issueCodes: diagnostics.map((diagnostic) => diagnostic.code)
  };
}

/**
 * What the retrying did, as a line on the run's receipt.
 *
 * **Why it is recorded even when nothing was retried in the end.** A fault the
 * adapter called temporary that was *not* asked again is the more interesting
 * half: something stopped it -- the attempts its caller allowed, the purse, a wait
 * the provider asked for, the same throw again -- and a stop that is silent is
 * indistinguishable from none. `stop` names which one, so a call the purse would
 * not pay for again reads as that and never as the provider having simply failed.
 *
 * `info` when the call went on to answer, `warning` when it did not; never
 * `error`, because the error is the provider's fault and this is the account of
 * what Core did about it.
 */
function providerRetryDiagnostics(retry: AutomationStudioLlmProviderRetryAccount): AutomationStudioLlmDiagnostic[] {
  const nothingToSay = retry.attempts.length === 0 || (retry.retries === 0 && (retry.stop === "not_retryable" || retry.stop === "answered"));
  if (nothingToSay) return [];
  return [{
    severity: retry.stop === "answered" ? "info" : "warning",
    code: "llm.provider_retried",
    message: retry.stop === "answered"
      ? `The LLM provider answered after ${retry.retries} further ${retry.retries === 1 ? "attempt" : "attempts"}.`
      : `The LLM provider was asked ${retry.attempts.length} ${retry.attempts.length === 1 ? "time" : "times"} and no further attempt was made (${retry.stop}).`,
    metadata: {
      stop: retry.stop,
      retries: retry.retries,
      waitedMs: retry.waitedMs,
      addedMs: retry.addedMs,
      attempts: retry.attempts.map((attempt) => ({
        attempt: attempt.attempt,
        code: attempt.code,
        ...(attempt.status !== undefined ? { status: attempt.status } : {}),
        retryable: attempt.retryable,
        elapsedMs: attempt.elapsedMs,
        waitedMs: attempt.waitedMs,
        ...(attempt.waitSource !== undefined ? { waitSource: attempt.waitSource } : {})
      }))
    }
  }];
}

/**
 * What a call's reply is held at before it is sent (t254). A build decision and
 * the instruction reading (`evidence_tool_decision`) and a judge
 * (`loop_verification`) at the largest reply observed for the kind, twice over;
 * every other kind, which no corpus has measured, at what its context-window
 * check sets aside for the reply. Never sent as a cap.
 */
function replyReserveFor(taskKind: AutomationStudioLlmHarnessInput["taskKind"], windowReplyTokens: number): number {
  if (taskKind === "evidence_tool_decision") return AUTOMATION_STUDIO_LLM_BUILD_CALL_RESERVES.decisionReplyTokens;
  if (taskKind === "loop_verification") return AUTOMATION_STUDIO_LLM_BUILD_CALL_RESERVES.judgeReplyTokens;
  return windowReplyTokens;
}

/**
 * What the ledger holds for this call: the provider's price for the request's
 * own measured input plus the reply's reserve, never more than the call's
 * cost ceiling. A provider that does not price, or prices nonsense, is held at
 * the ceiling, as every call was before.
 */
function reservedCostUsd(provider: AutomationStudioLlmProvider, inputTokens: number, outputTokens: number, ceilingUsd: number): number {
  const priced = automationStudioLlmProjectedCallCostUsd(provider, inputTokens, outputTokens);
  return priced !== undefined ? Math.min(ceilingUsd, priced) : ceilingUsd;
}

/** Whether a failed call says what it cost, in money: what its result reports as its usage. */
function costed(usage: AutomationStudioLlmUsageSummary): boolean {
  const cost = usage.estimatedCostUsd;
  return typeof cost === "number" && Number.isFinite(cost) && cost >= 0;
}

/** What a throw that gave no account of itself is called. */
const THREW_UNDESCRIBED = "it threw something that says nothing of itself";
