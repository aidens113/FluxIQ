// Where a FluxNode run's person-only moments go (fluxnode-plan N6): the attempt's person-ask sink
// (`AutomationStudioAnswerFirstPersonAskSink`) as a `person_needed` event, waited on in place until the
// program's `person_answer` or `waitUntil`. No answer by then is nobody answering, and the attempt
// waits for a person as it does with nobody to ask, whatever it was doing (exploring, or running its
// saved Flow): the run ends `waiting_for_person` with a resume handle. The scope is the standing grant, so a permission question reaches here only for a caller
// with no scope, which a FluxNode never is.
//
// **A program that answers while the check stands is paced** (t1131 H-5). Each answer that left the check where it was is
// told back as the same question (`standing`), and where a program answered it the next question waits, by the one wait
// schedule a failing model is waited out on (`runtime/models/retry/schedule.ts`), counted from when the last was put: a
// program that asked somebody has waited already. A person's answer is never paced, and nothing here ends the asking.
//
// **A host that others wait for keeps its place for a question only as long as for a hold** (t1131 H-3; `../hosts/`): the
// question stands until the nearer of the program's time and the host's allowance, and a run nobody got past its question
// once the allowance is spent gives its place back as a held run does, so it ends `waiting_for_person` with its resume
// handle, set aside. A question the work does not wait for (`parks: false`) sets nothing aside. A local host gives no
// allowance, and the program's time is all there is.
//
// **What an answer means to the ask:** `done` takes a person-only check's Continue, grants a
// permission or confirmation, and is the note for an open question; `declined` presses Stop on the
// check, or refuses.

import type { AutomationStudioAsk, AutomationStudioAskAnswer } from "../../../../../runtime/automation-parking/index.ts";
import { AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION, AUTOMATION_STUDIO_PERSON_NEEDED_STOP_OPTION } from "../../../../../runtime/automation-parking/index.ts";
import type { AutomationStudioAnswerFirstPersonAskSink } from "../../flow-bootstrap-commands/index.ts";
import { automationStudioLlmModelWait, automationStudioLlmModelWaitMs } from "../../../../../runtime/models/retry/index.ts";
import { automationStudioExplicitSetting } from "../../../../../runtime/run-settings/index.ts";
import type { FluxNodeRun } from "../fluxnode-run.ts";
import { FluxNodeUnansweredWait } from "../hosts/index.ts";

const NO_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu;
const MOST_REASON = 4000;
const ANSWERED_BY = "fluxnode.program";

export function fluxNodePersonSink(run: FluxNodeRun, waitMs: number, now: () => number): AutomationStudioAnswerFirstPersonAskSink {
  /** The latest question a program answered: when it was put. Nothing where a person answered it, or nobody did. */
  let byProgramAt: number | undefined;
  const unanswered = new FluxNodeUnansweredWait();
  return {
    raised: () => undefined,
    answer: async (ask, wait: { expiresAtMs?: number; signal?: AbortSignal; standing?: number }) => {
      const from = now();
      const left = ask.parks === false ? undefined : unanswered.left(wait.standing !== undefined);
      if (wait.standing !== undefined && byProgramAt !== undefined) await automationStudioLlmModelWait(automationStudioLlmModelWaitMs(wait.standing - 1) - (now() - byProgramAt), wait.signal);
      const putAt = now();
      byProgramAt = undefined;
      // An explicit `deadlines.personWaitMs` (from the file/server, panel, client, FluxNode or run layer) governs over an expiry an ask carries of its own; with none given, the nearer wins. A person-only check and an attempt's permission question carry none (t1131 finding 16), so for them the program's time is all there is. Either way the run pauses for the person; no ask is skipped.
      const explicitWaitMs = automationStudioExplicitSetting<number>("deadlines.personWaitMs");
      const effectiveWaitMs = typeof explicitWaitMs === "number" && Number.isFinite(explicitWaitMs) ? explicitWaitMs : waitMs;
      const given = explicitWaitMs !== undefined;
      const programs = given ? putAt + effectiveWaitMs : Math.min(putAt + effectiveWaitMs, wait.expiresAtMs ?? Number.POSITIVE_INFINITY);
      const allowed = left ? from + left.ms : Number.POSITIVE_INFINITY;
      const until = Math.min(programs, allowed);
      let by: "person" | "program" | undefined;
      const said = until <= putAt && allowed <= putAt ? undefined : await run.waitFor({ type: "person_needed", eventId: run.nextEventId(), need: needOf(ask), reason: reasonOf(ask), waitUntil: Math.floor(until) }, until, (byPerson) => {
        by = byPerson ? "person" : "program";
        byProgramAt = byPerson ? undefined : putAt;
      });
      if (left) unanswered.waited(now() - from, by);
      if (left && by === undefined && allowed <= until && !run.stopRequested && run.result === undefined && wait.signal?.aborted !== true) left.host.over();
      if (said?.type !== "person_answer") return undefined;
      return answerTo(ask, said.outcome, said.note, now());
    }
  };
}

function needOf(ask: AutomationStudioAsk): "human_check" | "confirm" | "other" {
  if (isPersonOnlyCheck(ask)) return "human_check";
  return ask.kind === "permission" || ask.kind === "confirm" ? "confirm" : "other";
}

function reasonOf(ask: AutomationStudioAsk): string {
  const text = ask.text.replace(NO_CONTROL, " ").trim();
  return [...(text || "A person is needed for this run to go on.")].slice(0, MOST_REASON).join("");
}

function answerTo(ask: AutomationStudioAsk, outcome: "done" | "declined", note: string | undefined, at: number): AutomationStudioAskAnswer {
  const base = { askId: ask.askId, answeredAt: at, actorId: ANSWERED_BY };
  if (isPersonOnlyCheck(ask)) return { ...base, kind: "choice", value: outcome === "done" ? AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION : AUTOMATION_STUDIO_PERSON_NEEDED_STOP_OPTION };
  if (outcome === "declined") return { ...base, kind: "deny", value: null };
  if (ask.kind === "open") return { ...base, kind: "text", value: note ?? "Done." };
  const first = ask.options?.[0];
  if (ask.kind === "choice" && first) return { ...base, kind: "choice", value: first.id };
  return { ...base, kind: "grant", value: null };
}

function isPersonOnlyCheck(ask: AutomationStudioAsk): boolean {
  return (ask.options ?? []).some((option) => option.id === AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION);
}
