// The ladder: what one loop does about what the detector finds, each step only
// if the last did not work.
//
// 1. **Steer.** The first finding of an incident: the model is told, and the
//    person sees it as a step. The call that showed it has already run.
// 2. **Refuse.** A further finding, or the next call that continues the one it
//    was about, is refused before it runs, through the same path as the repeat
//    guard's refusals (`../../decision-handlers/refused-repeat.ts`), so it counts
//    in the same run of refusals.
// 3. **Change approach.** It needs a caller that can start a fresh context, so
//    it is only a typed signal (`./types.ts`), raised when refusing has not
//    worked. Every fresh approach goes on the attempt's record with what it
//    repeated, which the next round is steered off. It is the last rung, however
//    often it comes, while keeping the starting model
//    (`../../decision-handlers/loop-signal.ts`); at the top a loop that comes back
//    is stopped and steered again until the purse ends it. The watch never asks
//    the person on its own (t962, run-mwo3dp11-a47a032d: an "ask the person" rung
//    here was raised nine times while the attempt looped on one model for 34 minutes).
//
// **The model decides** (user, 2026-11-19). Where the loop offers `core.loop_decision`
// (`../../loop-decision/`), a steer asks the model to decide how to go on, told what
// it repeated, how often and what each repeat came back with (`cameBack`), and the
// loop carries its decision out (`decided`): `continue` ends the incident, so the
// repeat may run and a further catch asks again with the count; `change_approach`
// keeps the repeat refused; `finish_with_best` end the incident.
//
// **A change of approach on looks is held to its kind (t1008).** The refusal that
// stands covers only the repeated call, so a model that changed approach after
// going round the same looks could carry on with other looks, and did for the
// rest of its round (run-mwufisf0-5535f5f5, 0079 onwards). Where every counted
// call since the last progress was a look, each further look that brings nothing,
// run or answered from memory, counts as a refusal does, so the ladder's next
// rung comes as it would for a refused repeat. Any act or edit is another kind of
// step and ends that; progress ends the incident.
//
// **A lasting act done again is refused only on the new path.** A caller with no
// `loopSignal` has no way to act on what a refusal leads to, and a task may really
// ask for repeats, so there it is told and never refused (`refuseActs`). On the new
// path it is refused, up to what the caller's `askedRepeats` says the task asks for.
//
// **A repeat that never runs is on the ladder all the same (t1096).** The same call
// on the same page answered from memory, or refused by the repeat guard, makes a
// near repeat from its second time as one that ran does, and climbs the same
// rungs. Before, such calls were only counted: a manual build asked one look
// twelve times, answered from memory each time, and nothing was told until the
// window of no progress stood at 16. Its caller gives the steer (`steerOwed`):
// a rung climbed is a rung told, or the steer a later finding is owed would
// already be spent. No count is added or changed, and nothing new ends a round.
//
// Progress ends the incident: the ladder starts again from nothing. An act that
// lands, a row or a page never seen, and a draft never stood at are what tell
// working from repeating, so a run that recovers is treated as one that recovered.
//
// The ladder adds refusals and notes and never removes one. It gives nothing
// leave to run that would not have run, so no permission gate, retry or lasting
// act's refusal is touched: anything it lets through goes on to all of them.

import type { JsonObject } from "../../../../core/index.ts";
import { resolveAutomationStudioLlmRepeatPolicy, type AutomationStudioLlmRepeatPolicyInput, type AutomationStudioLlmResolvedRepeatPolicy } from "../policy.ts";
import type { AutomationStudioLlmEvidenceTimingOf } from "../timing-free.ts";
import { automationStudioLlmLoopAttemptRecord, type AutomationStudioLlmLoopAttemptRecord } from "./attempt-record.ts";
import { automationStudioLlmLoopDetector } from "./detector.ts";
import { AUTOMATION_STUDIO_LLM_LOOP_REFUSALS_BEFORE_CHANGE } from "./limits.ts";
import { AUTOMATION_STUDIO_LLM_LOOP_PATTERNS, type AutomationStudioLlmLoopAmendment, type AutomationStudioLlmLoopAskedRepeats, type AutomationStudioLlmLoopCall, type AutomationStudioLlmLoopCameBack, type AutomationStudioLlmLoopFinding, type AutomationStudioLlmLoopPattern, type AutomationStudioLlmLoopSignal } from "./types.ts";

/** Calls remembered for what they came back with: more than any finding's repeats. */
const CAME_BACK_KEPT = 24;

/** What the ladder has done so far in one loop: the count the run reports, by pattern. */
export type AutomationStudioLlmLoopTally = {
  /** Incidents caught, by the pattern that first showed each. */
  caught: Record<AutomationStudioLlmLoopPattern, number>;
  steered: number;
  refused: number;
  changeApproach: number;
  askPerson: number;
};

export type AutomationStudioLlmLoopWatch = {
  /** Before a call runs: the finding to refuse it on, or nothing. */
  check(toolId: string, input: JsonObject, context: string | undefined, state: string | undefined, targetWords?: () => string | undefined): AutomationStudioLlmLoopFinding | undefined;
  /** Before an edit runs: the finding to refuse it on, or nothing. */
  checkAmendment(key: string, draftBefore: string | undefined): AutomationStudioLlmLoopFinding | undefined;
  /** A call ran: the finding to steer on, or nothing. */
  ran(call: AutomationStudioLlmLoopCall, guarded?: boolean): AutomationStudioLlmLoopFinding | undefined;
  /** An edit settled: the finding to steer on, or nothing. */
  amended(amendment: AutomationStudioLlmLoopAmendment): AutomationStudioLlmLoopFinding | undefined;
  /** The repeat guard refused this call unrun: its own first case. Answers the finding to steer on, or nothing, as `ran` does. */
  guardRefused(toolId: string, input: JsonObject, context: string | undefined, state: string | undefined): AutomationStudioLlmLoopFinding | undefined;
  /** The loop answered a call from memory: one more without progress. Answers the finding to steer on, or nothing, as `ran` does. */
  answered(toolId: string, input: JsonObject, context: string | undefined, state: string | undefined): AutomationStudioLlmLoopFinding | undefined;
  /** The steer the last call refused unrun or answered from memory found, still to be given: its caller hands it to `caught`, which gives it once and puts nothing on the ladder again. */
  steerOwed(): AutomationStudioLlmLoopFinding | undefined;
  moved(): void;
  /** The model tried to complete: replays of the Flow count from nothing (`./detector.ts`, "A replay again"). */
  completionTried(): void;
  /** Refusing has not worked, whether or not they came in a row: the signal now due, or nothing. */
  due(): AutomationStudioLlmLoopSignal | undefined;
  /** A finding made outside the detector, from what the loop already counts (a run of looks, t1008): put on the ladder as the detector's own are. Answers the finding to steer on, or nothing where it counts as a refusal. */
  caught(finding: AutomationStudioLlmLoopFinding): AutomationStudioLlmLoopFinding | undefined;
  /** The round is about to stall on refusals in a row: the signal for it, always. */
  stalling(): AutomationStudioLlmLoopSignal;
  /** The caller went on after a signal: refusals count from nothing, the ladder stays where it is. */
  signalAnswered(): void;
  /** Whether an incident stands: a steer given still applies. */
  engaged(): boolean;
  /** The finding standing, where an incident does. */
  standing(): AutomationStudioLlmLoopFinding | undefined;
  /** What each of the calls a finding is about came back with, oldest first. */
  cameBack(finding: AutomationStudioLlmLoopFinding): AutomationStudioLlmLoopCameBack[];
  /** The model decided how to go on (`../../decision-handlers/loop-decision.ts`): `change_approach` keeps the repeat refused; `finish_with_best` keeps it refused until the completion check accepts the result (t1011); `continue` ends the incident. */
  decided(decision: "continue" | "change_approach" | "finish_with_best"): void;
  /** Clears repeat memory for one tool id after a reset or change of approach. */
  clearTool?(toolId: string): void;
  tally(): AutomationStudioLlmLoopTally;
  readonly record: AutomationStudioLlmLoopAttemptRecord;
};

export function automationStudioLlmLoopWatch(options: {
  record?: AutomationStudioLlmLoopAttemptRecord | undefined;
  holds?: ((toolId: string, input: JsonObject, state: string) => boolean) | undefined;
  /** Whether a lasting act done again is refused: on the new path, never with no `loopSignal`. */
  refuseActs?: boolean | undefined;
  askedRepeats?: AutomationStudioLlmLoopAskedRepeats | undefined;
  /** The parameters a node declares as timing (`../timing-free.ts`, R6): no part of what a call asks. */
  timingOf?: AutomationStudioLlmEvidenceTimingOf | undefined;
  /** Repeat-policy thresholds and mode (`"strict"` by default). */
  policy?: AutomationStudioLlmRepeatPolicyInput | AutomationStudioLlmResolvedRepeatPolicy | undefined;
  /** Identifies actions declared legitimately repeatable on an unchanged view. */
  isRepeatable?: ((toolId: string, input: JsonObject) => boolean) | undefined;
} = {}): AutomationStudioLlmLoopWatch {
  const policy = resolveAutomationStudioLlmRepeatPolicy(options.policy);
  const off = policy.mode === "off";
  const record = options.record ?? automationStudioLlmLoopAttemptRecord();
  const detector = automationStudioLlmLoopDetector({ record, holds: options.holds, askedRepeats: options.askedRepeats, judgesWithNoPage: options.refuseActs, timingOf: options.timingOf, policy, isRepeatable: options.isRepeatable });
  const caught = Object.fromEntries(AUTOMATION_STUDIO_LLM_LOOP_PATTERNS.map((pattern) => [pattern, 0])) as Record<AutomationStudioLlmLoopPattern, number>;
  const tally = { steered: 0, refused: 0, changeApproach: 0, askPerson: 0 };
  // `clear`: nothing standing. `steered`: told, and it has not yet been seen whether that worked. `refusing`: it did not.
  let rung: "clear" | "steered" | "refusing" = "clear";
  let strikes = 0;
  let standing: AutomationStudioLlmLoopFinding | undefined;
  // The guard has refused since the last progress: one incident of its own, which the guard's own run of refusals stalls as it always has.
  let guardStanding = false;
  const came: AutomationStudioLlmLoopCameBack[] = [];
  // The kinds of the counted calls since the last progress, and whether the model changed approach on a stretch of looks
  // alone: then a further look that brings nothing is the same way round, and counts as a refusal does (t1008, header).
  const sinceProgress = new Set<AutomationStudioLlmLoopCall["effect"]>();
  let looksOnly = false;
  // This call was already counted as a run of looks (`caught`), so it is not counted twice.
  let caughtOutside = false;
  // The steer a call refused unrun or answered from memory found, already on the ladder, until its caller gives it (`steerOwed`).
  let owed: AutomationStudioLlmLoopFinding | undefined;

  const found = (finding: AutomationStudioLlmLoopFinding): AutomationStudioLlmLoopFinding | undefined => {
    standing = finding;
    record.noted(finding);
    // A lasting act done again is always told, wherever the ladder stands.
    if (finding.pattern === "same_act") {
      caught.same_act += 1;
      if (rung === "clear") rung = "steered";
      tally.steered += 1;
      return finding;
    }
    if (rung === "clear") {
      caught[finding.pattern] += 1;
      rung = "steered";
      tally.steered += 1;
      return finding;
    }
    if (rung === "steered") {
      rung = "refusing";
      tally.steered += 1;
      return finding;
    }
    // Refusing has not stopped it: this was another way round, and it counts as much as a refusal does.
    strikes += 1;
    return undefined;
  };
  const refusing = (finding: AutomationStudioLlmLoopFinding): AutomationStudioLlmLoopFinding => {
    standing = finding;
    rung = "refusing";
    strikes += 1;
    tally.refused += 1;
    return finding;
  };
  const cleared = (): void => {
    if (rung !== "clear") record.clearAwaiting?.();
    rung = "clear";
    strikes = 0;
    standing = undefined;
    guardStanding = false;
    sinceProgress.clear();
    looksOnly = false;
  };
  const signal = (finding: AutomationStudioLlmLoopFinding): AutomationStudioLlmLoopSignal => {
    tally.changeApproach += 1;
    record.stopped(finding);
    return { ...finding, kind: "change_approach", approaches: record.approachChanged() };
  };
  return {
    record,
    check(toolId, input, context, state, targetWords) {
      if (off) return undefined;
      // A lasting act already told about is refused whatever else has moved: progress elsewhere does not make doing it again new work.
      const act = options.refuseActs === true ? detector.actRepeats(toolId, input, context, targetWords ?? (() => undefined)) : undefined;
      if (act) return refusing(act);
      const repeating = detector.repeating(toolId, input, context, state);
      return repeating && rung !== "clear" ? refusing(repeating) : undefined;
    },
    checkAmendment(key, draftBefore) {
      if (off) return undefined;
      const repeating = detector.amendmentRepeats(key, draftBefore);
      return repeating && rung !== "clear" ? refusing(repeating) : undefined;
    },
    ran(call, guarded) {
      owed = undefined;
      if (off) return undefined;
      came.push({ callId: call.callId, toolId: call.toolId, came: call.resultCode ?? (call.refused ? "refused" : call.effectApplied ? "applied" : "changed_nothing") });
      if (came.length > CAME_BACK_KEPT) came.shift();
      const failedCall = call.refused || (call.effect === "mutate" && !call.effectApplied);
      const skipRepeatable = !failedCall && (call.repeatable !== undefined ? call.repeatable : options.isRepeatable?.(call.toolId, call.input) === true);
      const { finding, progressed } = detector.ran(call, guarded);
      if (progressed && !finding) cleared();
      else if (call.exempt !== true && !skipRepeatable) {
        sinceProgress.add(call.effect);
        // After a change of approach on looks alone, another look that brought nothing is no new way; any other kind of call is.
        if (looksOnly && call.effect !== "observe") looksOnly = false;
        else if (looksOnly && !finding && !caughtOutside) strikes += 1;
      }
      caughtOutside = false;
      return finding ? found(finding) : undefined;
    },
    amended(amendment) {
      if (off) return undefined;
      const { finding, progressed } = detector.amended(amendment);
      if (progressed && !finding) cleared();
      else looksOnly = false;
      return finding ? found(finding) : undefined;
    },
    guardRefused(toolId, input, context, state) {
      if (off) return undefined;
      const finding = detector.unrun(toolId, input, context, state);
      if (!guardStanding) caught.exact_repeat += 1;
      guardStanding = true;
      tally.refused += 1;
      // A near repeat refused unrun climbs the ladder as one that ran does, and is steered by the caller (t1096); `found` counts the strike where refusing stands.
      owed = finding ? found(finding) : undefined;
      // Refused again while an incident is being refused: another way round it, as a further finding is (t870: a read asked again between two repeats).
      if (!finding && rung === "refusing") strikes += 1;
      return owed;
    },
    answered(toolId, input, context, state) {
      if (off) return undefined;
      const finding = detector.unrun(toolId, input, context, state, true);
      // A look asked again and answered from memory, after a change of approach on looks alone: the same way round; counted once where it is also a finding.
      if (looksOnly && !finding) strikes += 1;
      owed = finding ? found(finding) : undefined;
      return owed;
    },
    steerOwed: () => (off ? undefined : owed),
    moved() {
      owed = undefined;
      detector.moved();
      cleared();
    },
    completionTried() {
      detector.completionTried();
    },
    due() {
      if (off || policy.refusalsBeforeChange <= 0 || strikes < policy.refusalsBeforeChange || !standing) return undefined;
      return signal(standing);
    },
    caught(finding) {
      if (off) return undefined;
      // The steer an unrun call found is on the ladder already: given once, never found twice.
      if (finding === owed) {
        owed = undefined;
        return finding;
      }
      caughtOutside = true;
      return found(finding);
    },
    stalling() {
      const repeats = policy.refusalsBeforeChange > 0 ? policy.refusalsBeforeChange : AUTOMATION_STUDIO_LLM_LOOP_REFUSALS_BEFORE_CHANGE;
      return signal(standing ?? { pattern: "exact_repeat", repeats, toolIds: [], unchanged: ["page"] });
    },
    signalAnswered() {
      strikes = 0;
    },
    engaged: () => rung !== "clear",
    standing: () => standing,
    cameBack: (finding) => came.filter((call) => finding.toolIds.includes(call.toolId)).slice(-Math.max(1, finding.repeats)).map((call) => ({ ...call })),
    decided(decision) {
      if (decision === "continue") return cleared();
      rung = "refusing";
      strikes = 0;
      if (decision === "change_approach") {
        looksOnly = sinceProgress.size > 0 && !sinceProgress.has("mutate");
        detector.clearTool?.("core.set_result_processing");
      }
    },
    clearTool(toolId) {
      detector.clearTool?.(toolId);
      if (standing?.toolIds.includes(toolId)) standing = undefined;
      if (owed?.toolIds.includes(toolId)) owed = undefined;
    },
    tally: () => ({ caught: { ...caught }, ...tally })
  };
}
