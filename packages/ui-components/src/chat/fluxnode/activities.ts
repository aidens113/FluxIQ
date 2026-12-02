// A FluxNode run's events as the activity rows the chat already draws, so the step
// messages and cards render unchanged (`stepMessages`, `buildChatStream`). No DOM.
//
//   step           the way Core reports a run step, which the stream reads: `started` announces it
//                  (numbered by the order its steps first appear), the next row settles it as done,
//                  and a step that did not work (`failed`, `retrying`) is settled by the row that
//                  says so for its node; `succeeded` is a bare status (the next row settles the
//                  step), `skipped` a note (held back, not run; never "already done")
//   offline        the offline engine's row (`detail.kind: "offline"`): started, then its verdict
//   activity       the row it names (a decision, an action, a check, a question, a note); a
//                  recovery or a supervisor card has no row of its own in the chat's stream,
//                  so it is a note, and a status change is a bare status with no row
//   person_needed  a question waiting on the person: the `ask` row that opens the wait
//   cost           a bare status: what the run has spent says nothing a card could
//   ended          the last row of the run; a wait for a person is not final
//
// `check_needed` and `transform_needed` are the SDK's callbacks and draw nothing.

import type { ClientGatewayActivity } from "fluxiq/ui";
import type { FluxNodeRunEventView, FluxNodeRunResultView } from "../ports/index.ts";
import { rowBase, type FluxNodeActivityContext } from "./row-base.ts";

type Detail = NonNullable<ClientGatewayActivity["detail"]>;

/** What a run that ended says, in a sentence for the live line. */
function endedWords(result: FluxNodeRunResultView): string {
  switch (result.status) {
    case "achieved": return "Done";
    case "budget_out": return "Reached the budget";
    case "stopped": return "Stopped";
    case "failed": return result.endingCause === undefined ? "Failed" : `Failed: ${result.endingCause}`;
    case "waiting_for_person": return result.waitingFor ?? "Waiting for you";
  }
}

function row(event: FluxNodeRunEventView, context: FluxNodeActivityContext, flowIds: Map<string, string>, numbers: Map<string, number>): ClientGatewayActivity | undefined {
  switch (event.type) {
    case "step": {
      if (event.flowId !== undefined) flowIds.set(event.runId, event.flowId);
      const at = rowBase(event, context, event.flowId ?? flowIds.get(event.runId));
      const key = `${event.runId}#${event.stepId}`;
      if (!numbers.has(key)) numbers.set(key, numbers.size + 1);
      const index = numbers.get(key)!;
      if (event.state === "started") {
        return { ...at, phase: "running", label: event.label, step: { index, count: numbers.size, nodeId: event.stepId, label: event.label }, detail: { kind: "step", title: event.label, status: "started", ref: event.stepId } };
      }
      if (event.state === "succeeded") return { ...at, phase: "running", label: event.label };
      // FluxNode says a step is skipped when it was held back and not run (a pinned change held for review), never because it was already done.
      if (event.state === "skipped") return { ...at, phase: "running", label: event.label, detail: { kind: "note", title: event.label, text: "Skipped, so it was not run." } };
      // A step that did not work: the row Core sends as a recovery opens, which settles that step's card as failed and is no message.
      return { ...at, phase: "repairing", label: event.label, detail: { kind: "step", title: event.label, status: "failed", ref: event.stepId } };
    }
    case "activity": {
      if (event.flowId !== undefined) flowIds.set(event.runId, event.flowId);
      const flowId = event.flowId ?? flowIds.get(event.runId);
      if (event.kind === "status") return { ...rowBase(event, context, flowId), phase: "running", label: event.title };
      const kind: Detail["kind"] = event.kind === "recovery" || event.kind === "project" ? "note" : event.kind;
      const phase: ClientGatewayActivity["phase"] = kind === "thought" ? "thinking" : kind === "check" ? "verifying" : event.kind === "recovery" ? "repairing" : kind === "ask" && event.status === "started" ? "waiting_permission" : "running";
      const detail: Detail = {
        kind,
        title: event.title,
        ...(event.detail === undefined ? {} : { text: event.detail }),
        ...(event.status === undefined ? {} : { status: event.status }),
        ...(event.ref === undefined ? {} : { ref: event.ref })
      };
      return { ...rowBase(event, context, flowId), phase, label: event.title, detail };
    }
    case "offline": {
      const at = rowBase(event, context, flowIds.get(event.runId));
      const { outcome } = event;
      const started = event.phase === "started";
      const title = started ? "Checking against the saved recordings" : outcome?.verdict ?? event.note ?? "Checked against the saved recordings";
      const status: Detail["status"] = started ? "started" : outcome !== undefined && outcome.failed > 0 ? "failed" : "succeeded";
      const text = event.note ?? (outcome === undefined ? undefined : `${outcome.passed} passed, ${outcome.failed} failed, ${outcome.notCovered} not covered.`);
      return {
        ...at,
        phase: "verifying",
        label: title,
        detail: { kind: "offline", title, status, ...(text === undefined ? {} : { text }), offline: { phase: event.phase, scope: event.scope, ...(outcome === undefined ? {} : { outcome }), ...(event.note === undefined ? {} : { note: event.note }) } }
      };
    }
    case "person_needed":
      return {
        ...rowBase(event, context, flowIds.get(event.runId)),
        phase: "waiting_permission",
        label: event.reason,
        detail: { kind: "ask", title: event.reason, text: event.reason, status: "started", ref: event.eventId }
      };
    case "cost":
      return { ...rowBase(event, context, flowIds.get(event.runId)), phase: "running", label: "Working" };
    case "ended": {
      const { result } = event;
      const waiting = result.status === "waiting_for_person";
      const phase: ClientGatewayActivity["phase"] = waiting ? "waiting_permission" : result.status === "achieved" ? "done" : "failed";
      return {
        ...rowBase(event, context, result.flowId),
        phase,
        label: endedWords(result),
        ...(waiting ? {} : { final: true as const }),
        ...(result.status === "stopped" ? { stopped: true as const } : {})
      };
    }
    case "check_needed":
    case "transform_needed":
      return undefined;
  }
}

/** `events`, oldest first, as the chat's activity rows. A run's rows share one activity id, `run:<runId>`, and carry the run's sequence numbers. */
export function fluxNodeActivities(events: readonly FluxNodeRunEventView[], context: FluxNodeActivityContext = {}): ClientGatewayActivity[] {
  const flowIds = new Map<string, string>();
  const numbers = new Map<string, number>();
  const rows: ClientGatewayActivity[] = [];
  for (const event of events) {
    const made = row(event, context, flowIds, numbers);
    if (made !== undefined) rows.push(made);
  }
  return rows;
}
