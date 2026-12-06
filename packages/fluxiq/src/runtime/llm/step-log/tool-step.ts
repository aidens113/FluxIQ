import { automationStudioLlmEvidenceToolResultInvalidCode } from "../evidence-loop-decision.ts";
import { automationStudioLlmStepLogCheckpoint } from "./checkpoint.ts";
import { automationStudioLlmStepLogDirectory } from "./directory.ts";
import { automationStudioLlmStepLogFieldNames } from "./field-names.ts";
import { automationStudioLlmStepLogWriter } from "./files.ts";
import { automationStudioLlmStepLogFolderRefused, automationStudioLlmStepLogOpenFolder, type AutomationStudioLlmStepLogFolder } from "./folder.ts";
import { automationStudioLlmStepLogListStep } from "./listing.ts";
import { automationStudioLlmStepLogNaming } from "./naming.ts";
import type { AutomationStudioLlmStepLogPageReader } from "./page-reader.ts";
import { automationStudioLlmStepLogScope, type AutomationStudioLlmStepLogPass } from "./scope.ts";
import { automationStudioLlmStepLogSpans } from "./span.ts";
import { automationStudioLlmStepLogSummary } from "./summary.ts";

/** A tool request as the evidence loop and the Flow test make it: `value` is the input the model wrote. */
type ToolRequest = { callId: string; toolId: string; value?: unknown };

/** Core's own call ids for a dry run's replay (`dryrun.<attempt>.<step|reset>`). */
const DRY_RUN_CALL = /^dryrun\./u;

/**
 * `run`, with every call written down as a step: `NNNN-tool-<toolId>/`, or
 * `NNNN-test-<toolId>/` for a replay inside a test scope or under a dry run's
 * call id. `call.json` holds the call as the model made it, `result.json`
 * exactly the `evidence` the loop hands the model back (the raw value when the
 * tool did not answer with an execution result; the error's name and code when
 * it threw), `page.txt` the page text the domain's reader (`pageText`, when given) reads out of the evidence,
 * a replay's row (`item`) and output values (`outputs`) by field names only,
 * and `meta.json`, last, the timing, the result code and `loopVerdict`: whether
 * Core read the value or refused it, so a refused one is no longer visible only
 * in the next request. A call made inside a pass scope also writes `pass`, `of`
 * and `row` (the pass's row label, never its values) to `meta.json`: live run
 * `run-musp474o-e0ed7432` left no record of which row a never-judged test's
 * pass checked. What the call's own work timed inside it (`./span.ts`) is
 * written as `spans`, where it timed anything. `run` itself, untouched, when
 * the step log is off.
 */
export function automationStudioLlmStepLogTool<R extends ToolRequest, O>(run: (request: R) => Promise<O>, env: Readonly<Record<string, string | undefined>> = process.env, pageText?: AutomationStudioLlmStepLogPageReader): (request: R) => Promise<O> {
  const directory = automationStudioLlmStepLogDirectory(env);
  if (!directory) return run;
  return async (request) => {
    const step = toolStep(directory, request, pageText);
    let spans: (() => Parameters<typeof automationStudioLlmStepLogSpans.written>[0]) | undefined;
    const timed = automationStudioLlmStepLogSpans.collect(() => automationStudioLlmStepLogCheckpoint.within(
      (partial) => step?.(partial, undefined, spans?.() ?? []),
      () => run(request)
    ));
    spans = timed.spans;
    let result: O;
    try {
      result = await timed.done;
    } catch (error) {
      step?.(undefined, error, timed.spans());
      throw error;
    }
    step?.(result, undefined, timed.spans());
    return result;
  };
}

function toolStep(directory: string, request: ToolRequest, pageText: AutomationStudioLlmStepLogPageReader | undefined): ((result: unknown, error: unknown, spans: Parameters<typeof automationStudioLlmStepLogSpans.written>[0]) => void) | undefined {
  const scope = automationStudioLlmStepLogScope.current();
  const toolId = typeof request.toolId === "string" ? request.toolId : "unnamed";
  const callId = typeof request.callId === "string" ? request.callId : "";
  const kind = scope?.phase === "test" || DRY_RUN_CALL.test(callId) ? "test" : "tool";
  let folder: AutomationStudioLlmStepLogFolder;
  try {
    folder = automationStudioLlmStepLogOpenFolder(directory, `${kind}-${automationStudioLlmStepLogNaming.toolSegment(toolId)}`);
  } catch (error) {
    // The disk refused the folder: no step, never a failed tool call.
    if (automationStudioLlmStepLogFolderRefused(error)) return undefined;
    throw error;
  }
  const started = Date.now();
  const files = automationStudioLlmStepLogWriter(folder.path);
  // A replay's row is page data: written as its field names (`./field-names.ts`).
  files.json("call.json", { callId, toolId, input: automationStudioLlmStepLogFieldNames.call(request.value) ?? null });
  return (result, error, spans) => {
    try {
      const execution = executionOf(result);
      const evidence = execution ? execution.evidence : result;
      files.json("result.json", error === undefined ? evidence ?? null : { error: thrown(error) });
      const page = error === undefined ? pageText?.(evidence) : undefined;
      if (page !== undefined) files.text("page.txt", page);
      // What Core made of the value, by the reader the loop and a test's replay both use. A value it
      // refuses reaches the model as a call that failed with no evidence, whatever `resultCode` says:
      // run 38's twelve reads were logged `web.inspect.succeeded` and every one was refused
      // `evidence_not_json` (`run-muqilf9s-c3211328`). The effect a tool declares never decides a refusal.
      const unread = error === undefined ? automationStudioLlmEvidenceToolResultInvalidCode(result, "observe") : undefined;
      const summary = automationStudioLlmStepLogSummary.tool(evidence, execution?.resultCode, error === undefined ? undefined : thrown(error), unread);
      const finished = Date.now();
      const outputs = automationStudioLlmStepLogFieldNames.outputs(execution?.outputs);
      files.meta({
        step: folder.step, kind, callId, toolId,
        startedAt: new Date(started).toISOString(), finishedAt: new Date(finished).toISOString(), ms: finished - started,
        part: scope?.part ?? null, round: scope?.round ?? null, phase: scope?.phase ?? automationStudioLlmStepLogNaming.phaseOfKind(kind),
        role: scope?.role ?? null, briefId: scope?.briefId ?? null,
        status: error === undefined ? "ok" : "threw",
        resultCode: typeof execution?.resultCode === "string" ? execution.resultCode : null,
        resultReason: typeof execution?.resultReason === "string" ? execution.resultReason : null,
        effectApplied: typeof execution?.effectApplied === "boolean" ? execution.effectApplied : null,
        // `read`, the code the loop records for a value it refused, or the one for a call that threw:
        // a throw that is an abort or a deadline is the loop being cancelled, not the tool failing (S5).
        loopVerdict: error !== undefined ? threwVerdict(error) : unread ?? "read",
        summary,
        // A replayed read's rows, as each output port's field names only.
        ...(outputs ? { outputs } : {}),
        // A repeat's pass: which, of how many, and its row's screened label (`./scope.ts`).
        ...passFields(scope?.pass),
        // Where the step's time went, as the call's own work timed it (task speed S0).
        ...(spans.length > 0 ? { spans: automationStudioLlmStepLogSpans.written(spans, started) } : {})
      });
      automationStudioLlmStepLogListStep(directory, { step: folder.step, kind, tool: toolId, summary, costUsd: undefined, role: scope?.role, briefId: scope?.briefId });
    } catch {
      /* best-effort: a step that cannot be finished never fails the tool call */
    }
  };
}

/** A pass's fields for `meta.json`: none outside a pass, `of` and `row` only where known. */
function passFields(pass: AutomationStudioLlmStepLogPass | undefined): { pass?: number; of?: number; row?: string } {
  if (!pass) return {};
  return { pass: pass.pass, ...(pass.of !== undefined ? { of: pass.of } : {}), ...(pass.row !== undefined ? { row: pass.row } : {}) };
}

/** The loop's execution result, when the tool answered with one (`../evidence-loop/tool-execution.ts`). */
function executionOf(result: unknown): { evidence: unknown; resultCode?: unknown; resultReason?: unknown; effectApplied?: unknown; outputs?: unknown } | undefined {
  return typeof result === "object" && result !== null && !Array.isArray(result) && (result as { kind?: unknown }).kind === "llm_evidence_tool_execution"
    ? result as { evidence: unknown }
    : undefined;
}

/** Names of a throw that cancels the work rather than failing the tool: an abort, or a deadline reached. */
const CANCELLED_NAMES: ReadonlySet<string> = new Set(["AbortError", "TimeoutError"]);

/**
 * The loop's verdict for a call that threw: `llm_evidence_loop.cancelled` for an
 * abort or a deadline (social rerun round 4, `run-mvgw3ve5-294881b5` 0196: the
 * build's work deadline fired during a node run and the loop ended cancelled,
 * while the step said `tool_failed`), `llm_evidence_loop.tool_failed` otherwise.
 */
function threwVerdict(error: unknown): string {
  return CANCELLED_NAMES.has(thrown(error).name) ? "llm_evidence_loop.cancelled" : "llm_evidence_loop.tool_failed";
}

/** A throw as its name and code: never its message, which may quote the page. */
function thrown(error: unknown): { name: string; code: string | null } {
  const record = (typeof error === "object" && error !== null ? error : {}) as { name?: unknown; code?: unknown };
  return { name: typeof record.name === "string" ? record.name : "non_error", code: typeof record.code === "string" ? record.code : null };
}
