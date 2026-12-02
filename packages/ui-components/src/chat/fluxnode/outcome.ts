// A FluxNode run's result as the answer turn's outcome: rows, the verdict, what it spent, and, on a
// wait or a budget-out run, the resume handle Carry on starts from. No DOM.
//
// A run that `achieved` with no confirmed verdict is `finished_unchecked`: found, never ticked, because
// an attempt is never `achieved` without a confirmed check (`ChatFinishedRunAttempt`). A FluxNode run has
// no steps counted and no loop record, so those read as zero; its budget is what its cost events last
// said (`context.budgetUsd`), and the whole cost once its budget is gone. A run that `failed` is its own ending,
// `failed`, never a stop, and carries its code and cause as `failure` for the answer to say.

import type { ChatJsonObject, ChatTaskOutcome, ChatTaskResult, FluxNodeRunResultView } from "../ports/index.ts";
import { outputsRows } from "./outputs-rows.ts";

/** What the result does not say of itself. */
export type FluxNodeOutcomeContext = { projectId?: string; budgetUsd?: number; liveSteps?: number };

const PREVIEW_ROWS = 50;
/** Said of a failed run whose result names no cause (an engine older than the ending fields). */
const FAILED_WITHOUT_CAUSE = "Something went wrong that it could not get past.";
const NO_LOOPS = { steered: 0, refused: 0, changeApproach: 0, askPerson: 0 };

function columnsOf(rows: readonly ChatJsonObject[]): Array<{ id: string; label: string }> {
  const ids: string[] = [];
  for (const row of rows) for (const id of Object.keys(row)) if (!ids.includes(id)) ids.push(id);
  return ids.map((id) => ({ id, label: id }));
}

function resultOf(result: FluxNodeRunResultView): ChatTaskResult {
  const rows = outputsRows(result.outputs);
  const label = result.verdict.label;
  const source = result.path === "replayed" ? "flow" : result.path === "explored" ? "exploration" : "both";
  const dataset = result.datasets?.[0];
  const common = {
    attemptId: result.attemptId ?? result.runId,
    label,
    timesChecked: result.verdict.by === undefined ? 0 : 1,
    source,
    acts: [] as never[],
    ...(result.verdict.reason === undefined || label === "confirmed" ? {} : { checkedWhat: result.verdict.reason })
  } as const;
  if (rows !== undefined) {
    return {
      ...common,
      kind: "rows",
      rows: {
        runId: result.runId,
        datasetId: dataset?.datasetId ?? "outputs",
        totalRows: dataset?.rowCount ?? rows.length,
        truncated: (dataset?.rowCount ?? rows.length) > Math.min(rows.length, PREVIEW_ROWS),
        columns: columnsOf(rows),
        previewRows: rows.slice(0, PREVIEW_ROWS)
      }
    };
  }
  if (typeof result.outputs === "string" && result.outputs.trim() !== "") return { ...common, kind: "plain_answer", answerText: { text: result.outputs, author: "model" } };
  if (result.outputs !== undefined && result.outputs !== null) return { ...common, kind: "plain_answer", answerText: { text: JSON.stringify(result.outputs), author: "model" } };
  return { ...common, kind: result.status === "achieved" ? "done_on_site" : "partial" };
}

function attemptOf(result: FluxNodeRunResultView, context: FluxNodeOutcomeContext): ChatTaskOutcome["attempt"] {
  const fields = {
    taskId: result.name,
    attemptId: result.attemptId ?? result.runId,
    ordinal: 1,
    projectId: result.projectId ?? context.projectId ?? "",
    ...(result.flowId === undefined ? {} : { flowId: result.flowId }),
    runId: result.runId,
    path: result.path === "replayed" ? "run_flow" : result.path === "repaired" ? "run_flow_then_repair" : "explore",
    spend: { calls: result.cost.calls, inputTokens: result.cost.tokens, outputTokens: 0, usd: result.cost.usd, ms: result.timings.durationMs },
    budget: { usd: result.status === "budget_out" ? result.cost.usd : context.budgetUsd ?? 0 },
    liveSteps: context.liveSteps ?? 0,
    loopsCaught: {
      exact_repeat: NO_LOOPS,
      near_repeat: NO_LOOPS,
      cycle: NO_LOOPS,
      no_progress: NO_LOOPS,
      same_fix: NO_LOOPS,
      same_act: NO_LOOPS
    },
    startedAtMs: result.timings.startedAt,
    endedAtMs: result.timings.endedAt
  } as const;
  switch (result.status) {
    case "achieved": return { ...fields, status: result.verdict.label === "confirmed" ? "achieved" : "finished_unchecked" };
    case "budget_out": return { ...fields, status: "budget_out" };
    case "stopped": return { ...fields, status: "stopped_by_person" };
    case "failed": return { ...fields, status: "failed" };
    case "waiting_for_person": return { ...fields, status: "waiting_for_person", waitingFor: result.waitingReason === "setup" ? "model_key_locked" : "person_only_check" };
  }
}

/** The outcome of `result`. A wait on setup carries its own words (`waitingWords`); a wait or a budget-out run carries its `resumeHandle`. */
export function fluxNodeOutcome(result: FluxNodeRunResultView, context: FluxNodeOutcomeContext = {}): ChatTaskOutcome {
  return {
    attempt: attemptOf(result, context),
    result: resultOf(result),
    ...(result.resumeHandle === undefined ? {} : { resumeHandle: result.resumeHandle }),
    ...(result.offline === undefined ? {} : { offline: result.offline }),
    ...(result.status === "failed" ? { failure: { code: result.endingCode ?? "run_failed", cause: result.endingCause ?? FAILED_WITHOUT_CAUSE } } : {}),
    ...(result.status === "waiting_for_person" && result.waitingReason === "setup" && result.waitingFor !== undefined ? { waitingWords: result.waitingFor } : {})
  };
}
