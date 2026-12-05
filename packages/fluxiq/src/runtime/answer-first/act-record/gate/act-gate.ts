// The act record's gate on an evidence executor (plan D6): every tool call of an
// attempt goes through it, a forward pass among them, since a forward run sends each
// pass through the loop's executor (`S/runtime/llm/node-tools/replay/forward.ts`).
//
//   before dispatch   `foresee` asks what the domain says the call would be, and `admit`
//                     reads that beside the call. A refusal dispatches nothing. `already_done`
//                     is told as a result, not a failure: it happened, carry on. So a call the
//                     model made by hand answers it without `ok: false`, which says the page
//                     refused it, and names the act as what it really ran as (`ranWith`): the
//                     same act is one call to loop detection, whatever handle it was asked by
//                     (`S/runtime/llm/repeat-guard/loop-detection/`), and three in a row would
//                     otherwise only stall the round, which never asks the person. A forward
//                     pass answers as ever: a walker reads that, and leaves the row out.
//                     Where several rows fit, it says what would help instead. `look_first`
//                     says to look where its effect would show, and only a look after that
//                     opens the act: one before it, the round's own opening look among them,
//                     does not (`../record.ts`). That refusal invites its own resend
//                     (`diagnostics.resend`), since the loop's repeat guard would otherwise
//                     refuse the identical press on a page the look left as it was, and the
//                     way this refusal offers would be one it could never take. A lasting act
//                     whose effect is not known is refused every time instead (`unknown`), with
//                     no resend: no look opens it (`../record.ts`). A lasting
//                     call is then `begun`,
//                     and this waits for that write: from here until its answer it is on
//                     the persisted record as may have landed (`../record.ts`), so a
//                     process that dies mid-press leaves it held to a look. A write that
//                     fails sends nothing, and says so as a refusal the call may retry.
//   after dispatch    an act is `settled` from what the call answered, never from the
//                     model's words; an observation is `looked`; rows are noted. A declared
//                     call that only read goes back off the record as if never begun.
//   when it throws    a lasting act whose call threw may have happened: nothing else can
//                     be said of a call whose answer was lost, so it is held to a look.
//
// **Admitted where it is sent (`admitsAtSend`).** A call may be handed over before anything can say what it acts on: its
// client away, its target not there yet. What it would be, asked then, is a guess, and a call that waits and is sent
// after it was admitted was admitted as something else. So where the domain says a call asks at the point it sends its
// act, it is not admitted before dispatch: it is handed `admitAct`, and once it knows its targets and is permitted it
// asks with the form it will be sent in and the classes it was gated on. That is admitted, begun and written exactly as
// above, with that form and those classes, and only then sent. A call that never asks sent nothing, so nothing of it goes
// on the record unless its own answer says it did something. What it settles as is what it was gated on and what its
// answer says it ran as, never what was read off the call before. Asked again in the same call it is answered the same.
// Asked after the gate has its answer (a call nobody waits for any more) it is refused.
//
// **The act that comes first (`beforeSend`).** Whoever declared it: told right before the first send of each call let
// through, with whether the act lasts as the record reads it, so what must come before a lasting act comes before it.
//
// **A control with other inputs.** A look-first refusal of an act that landed is one of `../targets/other-inputs.ts`, and
// says so: what landed, and that the call may be made after a look.
//
// **A person's words for an act are asked once.** A lasting call asks before it is sent, with
// no answer in hand, since the crash this guards against leaves no later chance. A call that
// declares nothing asks only when its answer puts it on the record.
//
// Refusals here are worded for any environment, and say nothing of this one's: they name no kind of place (a page, a
// screen), only where an act's effect would show, so no environment's own words are needed to say them.

import type { AutomationStudioAttemptAct } from "@fluxiq/contracts/automation";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import type { AutomationStudioLlmActAdmission, AutomationStudioLlmEvidenceToolExecutionResult } from "../../../llm/index.ts";
import type { AutomationStudioLlmEvidenceResendInvitation } from "../../../llm/repeat-guard/index.ts";
import type { AutomationStudioAttemptActCall, AutomationStudioAttemptActForeseen } from "../contracts.ts";
import type { AutomationStudioAttemptActRecord } from "../record.ts";
import { automationStudioAttemptActAnswerRead, type AutomationStudioAttemptActAnswerRead } from "./read-answer.ts";
import { automationStudioAttemptActCallRead } from "./read-call.ts";

const ALREADY_DONE_CODE = "attempt.act_already_done";
const LOOK_FIRST_CODE = "attempt.act_look_first";
const ALREADY_DONE_SAID = "This act already happened in this task, so it was not done again. Count it as done and carry on with what is left.";
const ROW_UNCLEAR_CODE = "attempt.act_row_unclear";
const ROW_UNCLEAR_SAID = "This may be a row that is already done: more than one row fits it and nothing yet tells them apart, so it was not done again, since doing it twice cannot be taken back. Pressing it again will not help. Read something that tells these rows apart and act on the one you mean, or say what you have and what you could not tell.";
const LOOK_FIRST_SAID = "This act may already have happened, so it was not done again. Read where its effect would show, with a call that only reads: if its effect is there, count it as done; if it is not, it may be made again.";
const TWIN_SAID = "An act like this already happened in this task on a control that reads just like this one, and nothing shows the two are for different things, so it was not done again. If they are the same thing, count it as done and carry on. If this one is for something else, read what tells the two apart and act on the one that stands with it, or say what you have and what you could not tell.";
const EFFECT_UNKNOWN_CODE = "attempt.act_effect_unknown";
const EFFECT_UNKNOWN_SAID = "This act was sent before and whether it took effect is not known, so it may already have happened. It will not be done again in this task, since doing it twice cannot be taken back. Read where its effect would show: if it is there, count it as done and carry on. If it is not, say so in your answer, and that it was not done again.";
const LANDED_LOOK_SAID = "An act of this kind already happened in this task on this very control, sent with other inputs, so this one was not sent yet. If it is the same act said another way, count it as done. If the task asks for this one as well, read what the first one left, with a call that only reads, and then make it again: it will be let through.";
/** The refusals that say a call's act is held done or maybe done, which a forward run counts as a row left out (`./forward.ts`). */
export const AUTOMATION_STUDIO_ATTEMPT_ACT_HELD_CODES: ReadonlySet<string> = new Set([ALREADY_DONE_CODE, ROW_UNCLEAR_CODE, LOOK_FIRST_CODE, EFFECT_UNKNOWN_CODE]);
/** A look-first refusal's one resend, read by the repeat guard (`S/runtime/llm/repeat-guard/resend-admission.ts`). */
const RESEND_ONCE: AutomationStudioLlmEvidenceResendInvitation = "accepted_once";
const NOT_RECORDED_CODE = "attempt.act_not_recorded";
const NOT_RECORDED_SAID = "This act was not done, because the record of what this task did could not be saved first. Nothing was sent, and it may be tried again.";

/** One call as the loop hands it to an executor. */
export type AutomationStudioAttemptActToolCall = { callId: string; toolId: string; value: JsonObject; signal?: AbortSignal; referenceNow?: number };
type Answer = JsonValue | AutomationStudioLlmEvidenceToolExecutionResult;
type Words = { what?: string; where?: string } | undefined;

/** The executor wrapped by the gate (header). */
export function automationStudioAttemptActGate<Call extends AutomationStudioAttemptActToolCall, Result extends Answer>(input: {
  record: AutomationStudioAttemptActRecord;
  /** The call carried out; `admitAct`, for a call admitted where it is sent (header). */
  executeTool: (call: Call, admitAct?: AutomationStudioLlmActAdmission) => Promise<Result>;
  /** Whether the call asks to be admitted where it sends its act (header). Absent, every call is admitted before it is handed over. */
  admitsAtSend?: ((call: Call) => boolean) | undefined;
  /** Told right before the first send of a call that was let through (header). */
  beforeSend?: (call: Call, act: { lasting: boolean }) => Promise<void>;
  /** A person's words for an act; generic words by class stand in for what it does not give, and for what the contract's screen refuses. */
  wordsOf?: (call: Call, answer: Result | undefined) => Words;
  /** Where the domain's read keeps its rows (`design.md`, `readRowsKey`). */
  readRowsKey?: string;
  /** What the domain says this call would be, before it is sent. Must not throw: the caller answers nothing instead. */
  foresee?: (call: Call) => AutomationStudioAttemptActForeseen | undefined;
  /** The actual settlement's identities; correspondence only, never a claim about state. */
  settled?: (ref: { callId: string; actId: string }) => void;
}): (call: Call) => Promise<Result | AutomationStudioLlmEvidenceToolExecutionResult> {
  const { record } = input;
  const settled = (callId: string, act: AutomationStudioAttemptAct | undefined): void => {
    if (act === undefined) return;
    try { input.settled?.({ callId, actId: act.id }); }
    catch { /* best-effort: Evidence observers cannot change an act's actual outcome. */ }
  };
  return async (call) => {
    const read = automationStudioAttemptActCallRead(call);
    let begunWords: { what: string; where: string } | undefined;
    /** Nobody waits for this call any more. */
    let over = false;
    /** What the record says against `act`, as its answer. */
    const refused = (act: AutomationStudioAttemptActCall): AutomationStudioLlmEvidenceToolExecutionResult | undefined => {
      const admission = record.admit(act);
      const twin = admission.kind === "already_done" && record.targets.isTwin(act, admission.act.id);
      if (admission.kind === "already_done" && act.stage !== "exploration") return refusal(ALREADY_DONE_CODE, twin ? TWIN_SAID : ALREADY_DONE_SAID, admission.act);
      if (admission.kind === "already_done") return alreadyDone(act.actionId, admission, twin);
      if (admission.kind === "look_first" && admission.unknown) return refusal(EFFECT_UNKNOWN_CODE, EFFECT_UNKNOWN_SAID, admission.act);
      if (admission.kind === "look_first") return refusal(LOOK_FIRST_CODE, admission.act.state === "landed" ? LANDED_LOOK_SAID : LOOK_FIRST_SAID, admission.act, { diagnostics: { resend: RESEND_ONCE } });
      return undefined;
    };
    /** Why `act` may not be sent, as its answer; nothing once it may be, and a lasting one is on the persisted record. */
    const held = async (act: AutomationStudioAttemptActCall, words: () => Words): Promise<AutomationStudioLlmEvidenceToolExecutionResult | undefined> => {
      const before = refused(act);
      if (before) return before;
      const lasting = record.lasting(act);
      await input.beforeSend?.(call, { lasting });
      if (over) return notRecorded();
      // Another call may have been sent while this one waited, so it is begun on what the record says now.
      const now = input.beforeSend && refused(act);
      if (now) return now;
      if (!lasting) return undefined;
      const begun = wordsFor(words());
      begunWords = begun;
      if (await record.begun(act, begun) === "on_record") return undefined;
      begunWords = undefined;
      return notRecorded();
    };
    const atSend = read.kind === "act" && input.admitsAtSend?.(call) === true ? sendAdmission(read.act, held, { target: () => input.foresee?.(call)?.words, named: () => input.wordsOf?.(call, undefined), isOver: () => over }) : undefined;
    if (read.kind === "act" && !atSend) {
      const foreseen = input.foresee?.(call);
      if (foreseen) read.act.foreseen = foreseen;
      // What the environment says the call lastingly does holds whatever the call declared.
      read.act.consequences = record.targets.consequencesOf(read.act);
      const answer = await held(read.act, () => input.wordsOf?.(call, undefined));
      if (answer) return answer;
    }
    let answer: Result;
    try {
      answer = await input.executeTool(call, atSend?.admitAct);
    } catch (error) {
      over = true;
      if (read.kind === "act" && (begunWords || !atSend && read.act.consequences.length > 0)) settled(call.callId, record.settled(read.act, { effectApplied: false, uncertain: true, words: begunWords ?? wordsFor(input.wordsOf?.(call, undefined)) }));
      try { await record.flushed(); }
      catch (storageError) { throw new AggregateError([error, storageError], "The act's dispatch and settlement persistence both failed."); }
      throw error;
    }
    over = true;
    if (read.kind === "pass") return answer;
    const said = automationStudioAttemptActAnswerRead(answer, input.readRowsKey);
    const asked = atSend?.state();
    const did = said.applied || said.uncertain;
    // Refused where it would have been sent: its answer is the refusal, and the record stands as it did.
    if (asked === "refused" && !did) return answer;
    if (read.kind === "act" && asked) read.act.consequences = [...new Set([...(asked === "admitted" ? read.act.consequences : []), ...(said.consequences ?? [])])];
    const sent = asked !== "never_asked" || did;
    if (read.kind === "act" && begunWords && !recordable(record, read.act, said)) record.withdrawn(read.act);
    for (const rows of said.reads) record.noteReadRows(rows);
    if (read.kind === "look" ? said.looked || !said.applied : said.looked) record.looked();
    if (read.kind === "act") {
      if (sent && recordable(record, read.act, said)) settled(call.callId, record.settled(read.act, {
        // A press may only say what it pressed once it has answered, so words still blank are asked for again with the answer in hand.
        effectApplied: said.applied, uncertain: said.uncertain, words: begunWords?.what ? begunWords : wordsFor(input.wordsOf?.(call, answer)),
        ...(said.ranWith ? { ranWith: said.ranWith } : {}), ...(said.actedOn !== undefined ? { actedOn: said.actedOn } : {}), ...(said.card !== undefined ? { card: said.card } : {}), ...(said.changedState ? { changedState: true } : {})
      }));
      const url = read.act.parameters.url;
      record.notePlace({ ...(said.location !== undefined ? { location: said.location } : {}), ...(typeof url === "string" ? { url } : {}), ...(said.actedOn !== undefined ? { actedOn: said.actedOn } : {}) });
    }
    // Settlement queues its write; do not expose evidence to the next model call before that write commits.
    await record.flushed();
    return answer;
  };
}

/**
 * Whether the call goes on the record: never one that only read, whatever it declared; a
 * declared one whatever it answered, as `settled` reads that; one that declared nothing
 * only when it pressed something that took effect, since a move to an address or a press
 * the answer says changed nothing has nothing to disclose.
 */
function recordable(record: AutomationStudioAttemptActRecord, act: AutomationStudioAttemptActCall, said: AutomationStudioAttemptActAnswerRead): boolean {
  if (said.observe) return false;
  if (act.consequences.length > 0 || act.instructedAct !== undefined) return true;
  return said.applied && !said.pageUnchanged && record.targets.hasTarget(act);
}

function wordsFor(words: Words): { what: string; where: string } {
  // Blank is never person words, so the record's screen says each by its generic line.
  return { what: words?.what ?? "", where: words?.where ?? "" };
}

/** The record could not say this call began, so it was not sent. */
function notRecorded(): AutomationStudioLlmEvidenceToolExecutionResult {
  return {
    kind: "llm_evidence_tool_execution",
    evidence: { ok: false, code: NOT_RECORDED_CODE, instruction: NOT_RECORDED_SAID },
    effectApplied: false,
    targetsUnchanged: true,
    resultCode: NOT_RECORDED_CODE
  };
}

/** The admission of one call that asks for it where it sends its act (header): answered once, and refused once the call is over. */
function sendAdmission(act: AutomationStudioAttemptActCall, held: (act: AutomationStudioAttemptActCall, words: () => Words) => Promise<AutomationStudioLlmEvidenceToolExecutionResult | undefined>, call: { target(): string | undefined; named(): Words; isOver(): boolean }) {
  type Answered = Awaited<ReturnType<AutomationStudioLlmActAdmission>>;
  let asked: Promise<Answered> | undefined;
  let state: "never_asked" | "admitted" | "refused" = "never_asked";
  const ask = async (sent: Parameters<AutomationStudioLlmActAdmission>[0]): Promise<Answered> => {
    const words = call.target();
    act.foreseen = { ...(words === undefined ? {} : { words }), parameters: sent.parameters };
    act.consequences = sent.consequences;
    const refused = await held(act, () => ({ ...call.named(), ...(sent.what === undefined ? {} : { what: sent.what }), ...(sent.where === undefined ? {} : { where: sent.where }) }));
    state = refused ? "refused" : "admitted";
    return refused ? { admitted: false, answer: refused } : { admitted: true };
  };
  return {
    admitAct: (async (sent) => {
      const answered = call.isOver() ? undefined : await (asked ??= ask(sent));
      return answered === undefined || call.isOver() ? { admitted: false, answer: notRecorded() } : answered;
    }) satisfies AutomationStudioLlmActAdmission,
    /** What the call was told. */
    state: () => state
  };
}

/** A by-hand call of an act already done: no dispatch, nothing changed, and said as what happened (header). */
function alreadyDone(actionId: string, { act, rowsUnclear }: { act: AutomationStudioAttemptAct; rowsUnclear?: true }, twin: boolean): AutomationStudioLlmEvidenceToolExecutionResult {
  const code = rowsUnclear ? ROW_UNCLEAR_CODE : ALREADY_DONE_CODE;
  return {
    kind: "llm_evidence_tool_execution",
    evidence: { code, instruction: rowsUnclear ? ROW_UNCLEAR_SAID : twin ? TWIN_SAID : ALREADY_DONE_SAID, act: { what: act.what, where: act.where, state: act.state } },
    effectApplied: false,
    targetsUnchanged: true,
    resultCode: code,
    draft: { actionId, effect: "mutate", proposes: false, ranWith: { act: act.id } }
  };
}

/** A refusal: no dispatch, nothing changed, the act named by its screened words. */
function refusal(code: string, instruction: string, act: { what: string; where: string; state: string }, more: JsonObject = {}): AutomationStudioLlmEvidenceToolExecutionResult {
  return {
    kind: "llm_evidence_tool_execution",
    evidence: { ok: false, code, instruction, act: { what: act.what, where: act.where, state: act.state }, ...more },
    effectApplied: false,
    targetsUnchanged: true,
    resultCode: code
  };
}
