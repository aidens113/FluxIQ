import { ModelRunBudgetLedger, type ModelRunBudgetAllowance, type ModelRunBudgetLimits, type ModelRunBudgetReservationInput, type ModelRunBudgetDiagnostic, type ModelRunBudgetLease, type ModelRunBudgetReservation, type ModelRunCallRecord } from "../agents/ledger/index.ts";
import type { AutomationStudioLlmRunCallDescription, AutomationStudioLlmRunCallRecord } from "./run-call-record.ts";
import { AUTOMATION_STUDIO_LLM_PROMPT_VERSIONS, type AutomationStudioLlmTaskKind } from "./harness/index.ts";
import { isAutomationStudioLoopStage } from "./stages/index.ts";

export type AutomationStudioLlmRunBudgetAllowance = ModelRunBudgetAllowance;
/**
 * A run's limits: its tokens and its dollars. No count of calls is one (t1056), so none can be passed. Its dollars
 * are the run's purse, which the run names: there is no default total to fall back on (t1146).
 */
export type AutomationStudioLlmRunBudgetLimits = Omit<ModelRunBudgetLimits, "maxCallsPerRun" | "maxEstimatedCostUsdPerRun"> & { maxEstimatedCostUsdPerRun: number };
export type AutomationStudioLlmRunBudgetDiagnostic = ModelRunBudgetDiagnostic;
export type AutomationStudioLlmRunBudgetLease = ModelRunBudgetLease;
export type AutomationStudioLlmRunBudgetReservation = ModelRunBudgetReservation;
export type AutomationStudioLlmRunBudgetReservationInput = Omit<ModelRunBudgetReservationInput, "call"> & { call?: AutomationStudioLlmRunCallDescription };

const isTaskKind = (value: unknown): value is AutomationStudioLlmTaskKind => typeof value === "string" && Object.hasOwn(AUTOMATION_STUDIO_LLM_PROMPT_VERSIONS, value);
const receiptPolicy = { isTaskKind, isStage: isAutomationStudioLoopStage };
// **No count of calls ends a run (t1056; user, 2026-11-24: "THERE SHOULDNT BE ANY ARBITRARY FUCKING CALL LIMIT THAT
// RANDOMLY JUST RESETS EVERYTHING").** The generic ledger can refuse a call past a count (`llm_budget.run_call_limit`);
// Studio binds that count to nothing, so the run's dollar ceiling (`llm_budget.run_cost_limit`) is what ends a run, with
// its token ceilings beside it. It was a 250-call backstop, or a run's declared `maxCallsPerRun`, and it ended
// recoveries of cheap calls before their money did; Studio's limits take no count at all now.
// A run's receipt itemizes every call it made: the run owns its receipt, so no count of lines shortens it either.
// **The run's purse is the ledger's only total (t1146).** It held a run to the run cost ceiling ($0.25) when its
// limits named none; each ledger now binds its own run's total, and a reservation that names no worst case of its
// own holds what that purse allows. Reading a settled receipt reserves nothing, so it consults no total.
const policyFor = (limits: AutomationStudioLlmRunBudgetLimits) => ({ ...receiptPolicy, defaultCostCeilingUsd: limits.maxEstimatedCostUsdPerRun });
const receiptReading = { ...receiptPolicy, defaultCostCeilingUsd: Number.NaN };

/**
 * The limits without a call count. Studio's type has none, but one can still arrive through an untyped spread (a
 * resolver's or a fixture's object), and the generic ledger would honour it over the policy's Infinity (t1056).
 */
function withoutCallCount(limits: AutomationStudioLlmRunBudgetLimits): AutomationStudioLlmRunBudgetLimits {
  const { maxCallsPerRun: _dropped, ...rest } = limits as AutomationStudioLlmRunBudgetLimits & Pick<ModelRunBudgetLimits, "maxCallsPerRun">;
  return rest;
}

/** Studio binds its configured defaults and exact receipt vocabulary to the generic ledger. */
export class AutomationStudioLlmRunBudgetLedger extends ModelRunBudgetLedger {
  constructor(limits: AutomationStudioLlmRunBudgetLimits) {
    super(withoutCallCount(limits), policyFor(limits));
  }
  override reserve(input: AutomationStudioLlmRunBudgetReservationInput): AutomationStudioLlmRunBudgetReservation { return super.reserve(input); }
  override callRecords(runId: string): { calls: AutomationStudioLlmRunCallRecord[] } {
    return { calls: super.callRecords(runId).calls.map(specializedRecord) };
  }
  static override receiptChange(before: unknown, after: unknown): { calls: number; costUsd: number } | undefined {
    return ModelRunBudgetLedger.receiptChange(before, after, receiptReading);
  }
}

function specializedRecord(record: ModelRunCallRecord): AutomationStudioLlmRunCallRecord {
  const { taskKind, stage } = record;
  if (taskKind !== null && !isTaskKind(taskKind) || stage !== null && !isAutomationStudioLoopStage(stage)) throw new Error("Receipt escaped its Studio task vocabulary.");
  return { ...record, taskKind, stage };
}
