// Whether a loop's calls are getting anywhere, read from facts and never from
// how many calls there were.
//
// **Progress first.** A call made progress when it brought a page state this
// loop has not seen, a row whose digest it has not seen, an act that landed and
// moved the page for the first time from this page, a plan or revision accepted
// for the first time, a draft or a build key it has not stood at. Working through rows or pages does exactly that on every
// pass, so it never reaches the patterns below, however many calls it takes. A
// call whose effect landed where no page is reported cannot be told from real
// work, so it counts as progress: the doubt falls on not firing.
//
// **The patterns, each over the calls that made no progress.**
//
// - A near repeat is one call, free text out (`./meaningful-input.ts`) and the
//   wait bounds its node declares as timing out (`../timing-free.ts`, R6), on one
//   page, that twice came to nothing, whether it ran, was refused unrun or was
//   answered from memory (t1096: asks answered from memory never reached this
//   rule, and twelve of them went by untold). The repeat guard's own lifts stay lifts: a
//   call whose exact form the guard stopped refusing -- a handle since shown, a
//   precondition since met -- starts again from nothing here (`holds`).
// - A cycle is the last block of calls equal to the block before it, up to four
//   calls long and across pages, with nothing new in its last pass.
// - No progress is a window of such calls, whatever they were.
// - A success again is one call (same tool, same input as above) that went through and
//   came back with the same result as the last time, with no new row read since: a replay
//   that ends normally every time and gets nowhere (t969, run-mwoi785f-ebe09067, `core.run_flow`
//   seven times). Nothing refuses a call that succeeds, and each lands an act or a page, so
//   by the facts above it looks like work; the same result is what says it is not. The same
//   result is the same answer, or the same ending on the same page with the same code, and it
//   is told only where the work stands at the same place each time (another product's page is
//   another target, as for a lasting act). A
//   result that changed (a new row, a new page) starts it again, and it is told as a near
//   repeat of a success (`succeeded`), never refused unless the model decided to change approach.
// - A replay again is a replay of the Flow's own steps (`replay`) from whichever step, that neither
//   changed the result nor reached the Flow's end for the first time since the result last changed,
//   counted across starting steps until a completion is tried (t973, run-mworaue7-5a56f19a:
//   `core.run_flow` thirteen times from steps 29, 33, 34 and 38, never completing). A success again
//   keys on one input, so a model that varied the starting step was never caught; and the steps it
//   added between replays each stood at a new draft, which cleared every other pattern. So only what
//   a replay is for counts here: the result changing, the end reached anew, or a completion tried. It
//   is told as a near repeat (`replays`) and never refused unless the model decided to change approach.
// - The same fix is a Flow the draft already stood at, come back by an edit, or a
//   submission already made. It is read off the attempt's record, so it still
//   holds after a fresh context (`./attempt-record.ts`).
//
// **A lasting act is not progress for moving the page.** Adding one more to a cart
// changes the page every time, so by every fact above it looks like work. The same
// stated-lasting act (`lasting`) on the same target, landing again with no new row
// read since, is `same_act`, whatever the page did: never progress, told on the
// first repeat and refused from then on, whatever else has moved. A new row
// identity starts it again, as does the task's own row binding (`rowBound`) or an
// undo of the build's act. This is the rule that a lasting act is never repeated
// meeting the detector. A task that really asks for repeats says so through its
// caller (`askedRepeats`, from the act record): up to that many landings are simply
// work, and words in the model's reply never lift it. Whether it is refused at all
// is the ladder's to say (`./watch.ts`).
//
// The same target is the same fingerprint at the same place. A fingerprint alone
// is not enough: the replay found 18 of 22 firings in passed runs were one "Add to
// cart" on different products' pages (the report has the table). With no place to
// go on, it is the same call as written.
//
// **A target is its fingerprint where there is one.** A handle names a control only
// while its page stands, and one reload renumbers it, so a call that says what it
// really ran with (`ranAs`) is keyed on that. Before a call runs only its handle is
// known, so what a handle ran as is remembered per page; a handle not seen yet runs
// once, and is known from then on.
//
// **What it cannot see it does not judge.** A call on a page the loop cannot name,
// that is keyed on nothing else either, says nothing either way, as with the
// repeat guard, which records nothing with no page seen. A loop whose tools report
// no state is watched only for the same fix and the same act. On the new path only
// (`judgesWithNoPage`), a call that did nothing and says what it stands for (`ranAs`) is
// keyed on that, so it is judged: the act gate above the domain answers with no page, by
// the act it refused, and a fresh round has seen none when it first asks
// (`../../../answer-first/act-record/gate/act-gate.ts`, t870). Another mode's unpaged
// calls are judged as they always were. Those calls are also counted by act alone, across
// pages: a clock on the page makes every read a new state, which is no progress on the act,
// and only a new row or an act that landed starts that count again.
//
// **What it never does.** It reads no words, holds no value, refuses nothing
// itself (`./watch.ts` is the ladder) and lifts nothing the guard refuses.

import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioLlmLoopAttemptRecord } from "./attempt-record.ts";
import { AUTOMATION_STUDIO_LLM_LOOP_MAX_CYCLE_PERIOD, AUTOMATION_STUDIO_LLM_LOOP_NO_PROGRESS_WINDOW } from "./limits.ts";
import { automationStudioLlmEvidenceDatasetIdFree } from "../dataset-id-free.ts";
import { resolveAutomationStudioLlmRepeatPolicy, type AutomationStudioLlmRepeatPolicyInput, type AutomationStudioLlmResolvedRepeatPolicy } from "../policy.ts";
import { automationStudioLlmEvidenceTimingFree, type AutomationStudioLlmEvidenceTimingOf } from "../timing-free.ts";
import { automationStudioLlmLoopCallKey, automationStudioLlmLoopDigest, automationStudioLlmLoopRanKey } from "./meaningful-input.ts";
import type { AutomationStudioLlmLoopAmendment, AutomationStudioLlmLoopAskedRepeats, AutomationStudioLlmLoopCall, AutomationStudioLlmLoopFinding, AutomationStudioLlmLoopUnchanged } from "./types.ts";

/** Nothing new of any kind, which is what every finding over calls means. */
const NOTHING_NEW: readonly AutomationStudioLlmLoopUnchanged[] = Object.freeze(["page", "rows", "acts", "draft"] as const);

/** One call as the cycle reads it. */
type Token = { key: string; state: string; toolId: string; progressed: boolean; callId: string; look: boolean };

/** One call on one page that came to nothing, and how often. */
type NearEntry = { runs: number; toolId: string; look: boolean; answer: string | undefined; guarded: JsonObject[]; callId: string | undefined };

/** A caller's count, only as a whole number of at least one. */
function wholeCount(value: number | undefined): number | undefined {
  return value !== undefined && Number.isInteger(value) && value >= 1 ? value : undefined;
}

export type AutomationStudioLlmLoopDetector = {
  /** Asked before a call runs: drops what the guard has lifted since, and answers the finding this call would continue, if it is one of the calls a finding stands on. */
  repeating(toolId: string, input: JsonObject, context: string | undefined, state: string | undefined): AutomationStudioLlmLoopFinding | undefined;
  /** Asked before a call runs: whether it would do again a lasting act already told about, whatever has moved since. `targetWords` asks the domain for its target's name, only when that decides it. */
  actRepeats(toolId: string, input: JsonObject, context: string | undefined, targetWords: () => string | undefined): AutomationStudioLlmLoopFinding | undefined;
  /** A call ran. `guarded` says the repeat guard now holds an outcome for its exact form. Answers the pattern that now stands, or nothing. */
  ran(call: AutomationStudioLlmLoopCall, guarded?: boolean): { finding?: AutomationStudioLlmLoopFinding; progressed: boolean };
  /** A call was refused unrun, or answered from memory (`answered`, which is a look asked again and goes when looks go): one more without progress. Answers the near repeat it now makes, or nothing. */
  unrun(toolId: string, input: JsonObject, context: string | undefined, state: string | undefined, answered?: boolean): AutomationStudioLlmLoopFinding | undefined;
  /** Whether this edit, on this draft, already led where it leads: refused before it runs once the ladder is refusing. */
  amendmentRepeats(key: string, draftBefore: string | undefined): AutomationStudioLlmLoopFinding | undefined;
  /** An `amend_draft` decision settled. */
  amended(amendment: AutomationStudioLlmLoopAmendment): { finding?: AutomationStudioLlmLoopFinding; progressed: boolean };
  /** Something moved the page unseen (a dry run): nothing the calls before it did says anything about the calls after it. */
  moved(): void;
  /** The model tried to complete: what replays were for has been tried, so a replay again counts from nothing (header). */
  completionTried(): void;
  /** Clears recorded loop state for one tool id after row/approach resets. */
  clearTool?(toolId: string): void;
};

/**
 * `holds` asks the repeat guard whether it still refuses this exact call on this
 * page (`../outcomes.ts`). `record` is the attempt's, shared by its loops.
 */
export function automationStudioLlmLoopDetector(options: {
  record: AutomationStudioLlmLoopAttemptRecord;
  holds?: ((toolId: string, input: JsonObject, state: string) => boolean) | undefined;
  askedRepeats?: AutomationStudioLlmLoopAskedRepeats | undefined;
  /** A call that did nothing and says what it stands for is judged with no page (header): the caller can act on what that leads to. */
  judgesWithNoPage?: boolean | undefined;
  /** The parameters a node declares as timing: no part of what a call asks (header). */
  timingOf?: AutomationStudioLlmEvidenceTimingOf | undefined;
  /** Repeat-policy thresholds and mode (`"strict"` by default). */
  policy?: AutomationStudioLlmRepeatPolicyInput | AutomationStudioLlmResolvedRepeatPolicy | undefined;
  /** Identifies actions declared legitimately repeatable on an unchanged view. */
  isRepeatable?: ((toolId: string, input: JsonObject) => boolean) | undefined;
}): AutomationStudioLlmLoopDetector {
  const { record, holds, askedRepeats, judgesWithNoPage } = options;
  const policy = resolveAutomationStudioLlmRepeatPolicy(options.policy);
  const off = policy.mode === "off";
  const successWindow = policy.noProgressWindow > 0 ? policy.noProgressWindow : AUTOMATION_STUDIO_LLM_LOOP_NO_PROGRESS_WINDOW;
  const tokenHistory = Math.max(AUTOMATION_STUDIO_LLM_LOOP_MAX_CYCLE_PERIOD * 3, policy.singleCycleAt + 1);
  const isCallRepeatable = (toolId: string, input: JsonObject, explicit?: boolean): boolean =>
    explicit !== undefined ? explicit : options.isRepeatable?.(toolId, input) === true;
  // What a call asks, as written or as it ran: free text, declared timing, and cosmetic recordOutput.datasetId out.
  const callKey = (toolId: string, input: JsonObject, context: string | undefined): string => automationStudioLlmLoopCallKey(toolId, automationStudioLlmEvidenceTimingFree(toolId, automationStudioLlmEvidenceDatasetIdFree(toolId, input), options.timingOf).asks, context);
  const ranKey = (toolId: string, ranAs: JsonObject, node: JsonObject[string] | undefined, context: string | undefined): string => automationStudioLlmLoopRanKey(toolId, automationStudioLlmEvidenceTimingFree(toolId, automationStudioLlmEvidenceDatasetIdFree(toolId, ranAs), options.timingOf, ranAs.node ?? node).asks, context);
  const visited = new Set<string>();
  const landed = new Set<string>();
  const rowsSeen = new Set<string>();
  const viewLinesSeen = new Set<string>();
  let lastViewLineCount: number | undefined;
  let viewProgressCount = 0;
  const draftsStoodAt = new Set<string>();
  const contextsSeen = new Map<string, Set<string>>();
  const near = new Map<string, NearEntry>();
  const amendmentsLed = new Map<string, string>();
  // Each call that succeeded, by how it was asked: how often with the same result, where the rows and drafts stood, and when it last ran.
  const successes = new Map<string, { runs: number; answer: string | undefined; code: string | undefined; after: string | undefined; place: string | undefined; rowsAt: number; viewAt: number; draftsAt: number; tick: number; toolId: string; callId: string }>();
  let tick = 0;
  // Replays of the Flow's own steps since the result last changed or a completion was tried, from any step; and whether one has reached the end since (header, "A replay again").
  let replays: { runs: number; ended: boolean; toolId: string; callId: string } | undefined;
  // What a call as written ran as, by where it was written; and each lasting act, by what it ran as and by how it was written.
  const ranAsHere = new Map<string, string>();
  /** Calls that did nothing and said which act they stand for, by act, whatever page they came from: a page that moves by itself is no way round one (header). */
  const heldActs = new Map<string, { runs: number; rowsAt: number }>();
  const acts = new Map<string, { times: number; rowsAt: number; viewAt: number; toolId: string; callId: string; asked: number | undefined }>();
  const actsWritten = new Map<string, { act: string; targetWords: string | undefined; place: string | undefined }>();
  // Where the work stands, as the last call that said left it.
  let place: string | undefined;
  // What was already in the record when this loop began: a Flow it names came back from an earlier context.
  const fromEarlier = new Set(record.data().tried.map((entry) => entry.key));
  let startingDraft: string | undefined;
  let last: string | undefined;
  let tokens: Token[] = [];
  let window: { count: number; at: Set<string>; toolIds: Set<string>; callId: string | undefined } = { count: 0, at: new Set(), toolIds: new Set(), callId: undefined };
  // The keys of the cycle standing, and the same fix standing: what a further such call continues.
  let cycleKeys: { keys: ReadonlySet<string>; finding: AutomationStudioLlmLoopFinding } | undefined;
  let draftReturns = 0;
  // The submission a trial would judge.
  let lastSubmission: string | undefined;

  const at = (key: string, state: string | undefined): string => `${key}@${state ?? ""}`;
  const progress = (): void => {
    window = { count: 0, at: new Set(), toolIds: new Set(), callId: undefined };
    cycleKeys = undefined;
    // A look asked again once the work has moved on is a fresh look; a call that failed on this page still failed here.
    for (const [where, entry] of near) if (entry.look) near.delete(where);
  };
  const counted = (key: string, state: string | undefined, toolId: string): void => {
    window.count += 1;
    window.at.add(at(key, state));
    window.toolIds.add(toolId);
  };
  const lifted = (key: string, state: string | undefined, toolId: string): boolean => {
    const entry = near.get(at(key, state));
    if (!holds || !entry?.guarded.length) return false;
    if (entry.guarded.every((input) => holds(toolId, input, state ?? ""))) return false;
    near.delete(at(key, state));
    return true;
  };
  const nearFinding = (entry: NearEntry): AutomationStudioLlmLoopFinding => ({ pattern: "near_repeat", repeats: entry.runs, toolIds: [entry.toolId], unchanged: NOTHING_NEW, ...(entry.callId ? { callId: entry.callId } : {}) });
  const windowFinding = (): AutomationStudioLlmLoopFinding => ({ pattern: "no_progress", repeats: window.count, toolIds: [...window.toolIds], unchanged: NOTHING_NEW, ...(window.callId ? { callId: window.callId } : {}) });

  const successFinding = (entry: { runs: number; toolId: string; callId: string }): AutomationStudioLlmLoopFinding => ({ pattern: "near_repeat", repeats: entry.runs, toolIds: [entry.toolId], unchanged: ["page", "rows"], callId: entry.callId, succeeded: true });
  const replayFinding = (entry: { runs: number; toolId: string; callId: string }): AutomationStudioLlmLoopFinding => ({ pattern: "near_repeat", repeats: entry.runs, toolIds: [entry.toolId], unchanged: ["rows"], callId: entry.callId, replays: true });

  /** The longest-standing block at the tail of the calls, whose last pass brought nothing. */
  const cycle = (): { finding: AutomationStudioLlmLoopFinding; keys: ReadonlySet<string> } | undefined => {
    if (policy.singleCycleAt <= 0) return undefined;
    // One call again and again from page to page: a toggle. On one page that is a near repeat.
    let single = 0;
    for (let index = tokens.length - 1; index >= 0 && tokens[index]!.key === tokens[tokens.length - 1]?.key && !tokens[index]!.progressed; index -= 1) single += 1;
    if (single >= policy.singleCycleAt && new Set(tokens.slice(-single).map((token) => token.state)).size > 1) {
      const last = tokens[tokens.length - 1]!;
      return { finding: { pattern: "cycle", repeats: single, toolIds: [last.toolId], unchanged: NOTHING_NEW, callId: last.callId }, keys: new Set([last.key]) };
    }
    for (let period = 2; period <= AUTOMATION_STUDIO_LLM_LOOP_MAX_CYCLE_PERIOD; period += 1) {
      if (tokens.length < period * 2) break;
      const block = tokens.slice(-period);
      const before = tokens.slice(-period * 2, -period);
      if (new Set(block.map((token) => token.key)).size < 2) continue;
      if (block.some((token) => token.progressed)) continue;
      if (!block.every((token, index) => token.key === before[index]!.key)) continue;
      // What keeps a cycle going is its acts: a look in it costs nothing and may be what the page needs after a reload, so it is only refused when the cycle is all looks.
      const acts = block.filter((token) => !token.look);
      let passes = 2;
      while (tokens.length >= period * (passes + 1) && tokens.slice(-period * (passes + 1), -period * passes).every((token, index) => token.key === block[index]!.key)) passes += 1;
      return { finding: { pattern: "cycle", repeats: passes, toolIds: [...new Set(block.map((token) => token.toolId))], unchanged: NOTHING_NEW, callId: block.at(-1)!.callId }, keys: new Set(acts.length ? acts.map((token) => token.key) : block.map((token) => token.key)) };
    }
    return undefined;
  };

  return {
    actRepeats(toolId, input, context, targetWords) {
      if (off || policy.sameActAt <= 0) return undefined;
      const written = actsWritten.get(callKey(toolId, input, context));
      const act = written ? acts.get(written.act) : undefined;
      if (!written || !act || act.times < Math.max(policy.sameActAt, act.asked ?? 0) || act.rowsAt !== rowsSeen.size || act.viewAt !== viewProgressCount) return undefined;
      // This is another place, or the domain now names something else under this handle: another target.
      if (place !== written.place) return undefined;
      const named = written.targetWords === undefined ? undefined : targetWords();
      if (named !== undefined && named !== written.targetWords) return undefined;
      return { pattern: "same_act", repeats: act.times, toolIds: [act.toolId], unchanged: ["rows"], callId: act.callId };
    },
    repeating(toolId, input, context, state) {
      if (off) return undefined;
      const page = state ?? last;
      const written = callKey(toolId, input, context);
      const key = ranAsHere.get(at(written, page)) ?? written;
      const succeeded = successes.get(key);
      if (policy.sameSuccessAt > 0 && succeeded && succeeded.runs >= policy.sameSuccessAt && succeeded.rowsAt === rowsSeen.size && succeeded.viewAt === viewProgressCount && succeeded.draftsAt === draftsStoodAt.size && tick - succeeded.tick < successWindow) return successFinding(succeeded);
      // Another replay, from whichever step, while replays have stood still: the finding it would continue.
      if (policy.sameSuccessAt > 0 && replays && replays.runs >= policy.sameSuccessAt && toolId === replays.toolId) return replayFinding(replays);
      if (lifted(key, page, toolId)) return undefined;
      const entry = near.get(at(key, page));
      if (policy.nearRepeatAt > 0 && entry && entry.runs >= policy.nearRepeatAt) return nearFinding(entry);
      if (policy.singleCycleAt > 0 && cycleKeys?.keys.has(key)) return cycleKeys.finding;
      if (policy.noProgressWindow > 0 && window.count >= policy.noProgressWindow && window.at.has(at(key, page))) return windowFinding();
      return undefined;
    },
    ran(call, guarded) {
      if (off) return { progressed: false };
      const failedCall = call.refused || (call.effect === "mutate" && !call.effectApplied);
      const skipRepeatable = !failedCall && isCallRepeatable(call.toolId, call.input, call.repeatable);
      const state = call.stateBefore ?? last;
      const written = callKey(call.toolId, call.input, call.context);
      const key = call.ranAs ? ranKey(call.toolId, call.ranAs, call.input.node, call.context) : written;
      ranAsHere.set(at(written, state), key);
      const here = at(key, state);
      if (call.stateBefore !== undefined) visited.add(call.stateBefore);
      if (call.stateAfter !== undefined) last = call.stateAfter;
      // A look that came to nothing says nothing after an act that landed: a reload leaves the same page with its handles to show again. An act that reports no page moved it unseen, as a trial's replay does.
      const landedAct = call.effect === "mutate" && call.effectApplied;
      if (landedAct) for (const [where, entry] of near) if (entry.look) near.delete(where);
      if (landedAct && call.stateAfter === undefined && visited.size > 0) last = undefined;
      const newState = call.stateAfter !== undefined && !visited.has(call.stateAfter);
      if (call.stateAfter !== undefined) visited.add(call.stateAfter);
      const newRows = (call.rows ?? []).filter((row) => !rowsSeen.has(row)).length > 0;
      for (const row of call.rows ?? []) rowsSeen.add(row);
      const incomingViewLines = call.viewLines ?? [];
      const unseenViewLines = !call.refused && call.effectApplied ? incomingViewLines.filter((line) => !viewLinesSeen.has(line)).length : 0;
      const viewGrew = !call.refused && call.effectApplied && incomingViewLines.length > 0 && lastViewLineCount !== undefined
        && (unseenViewLines >= 2 || (incomingViewLines.length > lastViewLineCount && unseenViewLines >= 1));
      const viewAdvanceProgress = viewGrew && call.explicitLasting !== true;
      if (viewAdvanceProgress) viewProgressCount += 1;
      if (!call.refused && incomingViewLines.length > 0) {
        for (const line of incomingViewLines) viewLinesSeen.add(line);
        lastViewLineCount = incomingViewLines.length;
      }
      const newDraft = call.draftKey !== undefined && !draftsStoodAt.has(call.draftKey) && draftsStoodAt.size > 0;
      if (call.draftKey !== undefined) {
        startingDraft ??= call.draftKey;
        draftsStoodAt.add(call.draftKey);
      }
      const contexts = contextsSeen.get(call.toolId);
      const newContext = call.context !== undefined && contexts !== undefined && !contexts.has(call.context);
      if (call.context !== undefined) contextsSeen.set(call.toolId, (contexts ?? new Set()).add(call.context));
      const moved = call.stateAfter === undefined || call.stateAfter !== state;
      const look = call.effect === "observe" && call.rows === undefined;
      const newAct = call.effect === "mutate" && !call.refused && ((call.effectApplied && moved) || call.accepted === true) && !landed.has(here);
      if (newAct) {
        landed.add(here);
        heldActs.clear();
      }
      let sameAct: AutomationStudioLlmLoopFinding | undefined;
      if (call.undo === true && call.effectApplied) {
        acts.clear();
        actsWritten.clear();
      } else if (call.lasting === true && call.effectApplied && !call.refused && call.exempt !== true && call.rowBound !== true && !skipRepeatable && policy.sameActAt > 0) {
        const act = automationStudioLlmLoopDigest([key, place ?? written]);
        if (viewAdvanceProgress) {
          acts.delete(act);
          actsWritten.delete(written);
        } else {
          const earlier = acts.get(act);
          const again = earlier !== undefined && earlier.rowsAt === rowsSeen.size && earlier.viewAt === viewProgressCount;
          const times = again ? earlier.times + 1 : 1;
          // Read at the target's first landing and kept: a later call naming another act does not raise it.
          const asked = earlier ? earlier.asked : wholeCount(askedRepeats?.({ toolId: call.toolId, input: call.input, ...(call.act !== undefined ? { act: call.act } : {}) }));
          acts.set(act, { times, rowsAt: rowsSeen.size, viewAt: viewProgressCount, toolId: call.toolId, callId: call.callId, asked });
          actsWritten.set(written, { act, targetWords: call.targetWords, place });
          if (times >= policy.sameActAt && times > (asked ?? 0)) sameAct = { pattern: "same_act", repeats: times, toolIds: [call.toolId], unchanged: ["rows"], callId: call.callId };
        }
      }
      if (call.placeAfter !== undefined) place = call.placeAfter;
      // A success again: counted over every call that went through, progress or not, because what makes it work look like progress is the very act or page it landed (header).
      tick += 1;
      for (const [where, entry] of successes) if (tick - entry.tick >= successWindow) successes.delete(where);
      let sameSuccess: AutomationStudioLlmLoopFinding | undefined;
      if (call.refused || call.exempt === true || look || call.fix === true || call.answer === undefined || skipRepeatable || policy.sameSuccessAt <= 0) successes.delete(key);
      else {
        const before = successes.get(key);
        const same = before !== undefined && !newRows && !viewAdvanceProgress && before.rowsAt === rowsSeen.size && before.viewAt === viewProgressCount && before.draftsAt === draftsStoodAt.size && before.place === call.placeAfter
          && (before.answer === call.answer || (call.stateAfter !== undefined && before.after === call.stateAfter && before.code === call.resultCode));
        const entry = { runs: same ? before.runs + 1 : 1, answer: call.answer, code: call.resultCode, after: call.stateAfter, place: call.placeAfter, rowsAt: rowsSeen.size, viewAt: viewProgressCount, draftsAt: draftsStoodAt.size, tick, toolId: call.toolId, callId: call.callId };
        successes.set(key, entry);
        if (entry.runs >= policy.sameSuccessAt) sameSuccess = successFinding(entry);
      }
      // A replay again: counted across starting steps, whatever else moved, because the steps added and the page each replay leaves look like work (header).
      let replayAgain: AutomationStudioLlmLoopFinding | undefined;
      if (call.replay && !call.refused && call.exempt !== true && !skipRepeatable && policy.sameSuccessAt > 0) {
        const id = { toolId: call.toolId, callId: call.callId };
        if (call.replay.changed || newRows) replays = { runs: 0, ended: call.replay.reachedEnd, ...id };
        else if (call.replay.reachedEnd && replays?.ended !== true) replays = { runs: 0, ended: true, ...id };
        else {
          replays = { runs: (replays?.runs ?? 0) + 1, ended: replays?.ended ?? false, ...id };
          if (replays.runs >= policy.sameSuccessAt) replayAgain = replayFinding(replays);
        }
      }
      // A success again of the same replay is the same finding, told once.
      if (replayAgain) sameSuccess = undefined;
      const progressed = !sameAct && !sameSuccess && !replayAgain && (newState || newRows || viewAdvanceProgress || newDraft || newContext || newAct);
      let sameFix: AutomationStudioLlmLoopFinding | undefined;
      if (call.fix === true) {
        // Only a submission known not to have worked: one accepted and never judged may well come back.
        const known = record.known(key);
        if (known?.outcome === "failed") sameFix = { pattern: "same_fix", repeats: known.times + 1, toolIds: [call.toolId], unchanged: ["draft"], callId: call.callId };
        record.tried({ kind: "fix", key, toolId: call.toolId, outcome: call.refused ? "failed" : "applied" });
        lastSubmission = key;
      }
      if (call.judges === true && call.refused && call.effectApplied && lastSubmission !== undefined) record.failed(lastSubmission);
      if (progressed) {
        near.delete(here);
        if (newRows) {
          for (const [entryKey, entry] of near) if (entry.toolId === "core.set_result_processing") near.delete(entryKey);
          for (const [entryKey, entry] of successes) if (entry.toolId === "core.set_result_processing") successes.delete(entryKey);
        }
        progress();
        tokens.push({ key, state: state ?? "", toolId: call.toolId, progressed: true, callId: call.callId, look });
        tokens = tokens.slice(-tokenHistory);
        return { progressed: true, ...(sameFix ? { finding: sameFix } : {}) };
      }
      if (sameSuccess) {
        record.tried({ kind: "call", key, toolId: call.toolId, outcome: "applied" });
        record.caught(key, "near_repeat");
        return { progressed: false, finding: sameSuccess };
      }
      if (replayAgain) {
        record.tried({ kind: "call", key, toolId: call.toolId, outcome: call.effectApplied ? "applied" : "changed_nothing" });
        record.caught(key, "near_repeat");
        return { progressed: false, finding: replayAgain };
      }
      // Told, and no other pattern's to count: what refuses it, where anything does, is the ladder's reading of this one.
      if (sameAct) {
        record.tried({ kind: "call", key, toolId: call.toolId, outcome: "applied" });
        record.caught(key, "same_act");
        return { progressed: false, finding: sameAct };
      }
      const standsForItself = judgesWithNoPage === true && call.ranAs !== undefined && !call.effectApplied;
      const keyedOnNothing = state === undefined && call.context === undefined && !standsForItself;
      if (call.exempt === true || keyedOnNothing || skipRepeatable) return { progressed: false, ...(sameFix ? { finding: sameFix } : {}) };
      counted(key, state, call.toolId);
      window.callId = call.callId;
      tokens.push({ key, state: state ?? "", toolId: call.toolId, progressed: false, callId: call.callId, look });
      tokens = tokens.slice(-tokenHistory);
      const earlier = near.get(here);
      // A look that answered differently on the same page is not the same look again; a read that kept no new row, or a call that failed or changed nothing, is.
      const sameAgain = !look || call.refused || earlier?.answer === undefined || earlier.answer === call.answer;
      const entry: NearEntry = { runs: sameAgain ? (earlier?.runs ?? 0) + 1 : 1, toolId: call.toolId, look, answer: call.answer, guarded: [...(sameAgain ? earlier?.guarded ?? [] : []), ...(guarded ? [call.input] : [])], callId: call.callId };
      near.set(here, entry);
      if (!call.effectApplied || call.refused) record.tried({ kind: "call", key, toolId: call.toolId, outcome: call.refused ? "failed" : "changed_nothing" });
      if (sameFix) {
        record.caught(key, "same_fix");
        return { progressed: false, finding: sameFix };
      }
      if (policy.nearRepeatAt > 0 && entry.runs >= policy.nearRepeatAt) {
        record.caught(key, "near_repeat");
        return { progressed: false, finding: nearFinding(entry) };
      }
      if (standsForItself) {
        const held = heldActs.get(key);
        const runs = held && held.rowsAt === rowsSeen.size ? held.runs + 1 : 1;
        heldActs.set(key, { runs, rowsAt: rowsSeen.size });
        if (policy.nearRepeatAt > 0 && runs >= policy.nearRepeatAt) {
          record.caught(key, "near_repeat");
          return { progressed: false, finding: { ...nearFinding(entry), repeats: runs } };
        }
      }
      const cycled = cycle();
      if (cycled) {
        for (const member of cycled.keys) record.caught(member, "cycle");
        cycleKeys = { keys: cycled.keys, finding: cycled.finding };
        return { progressed: false, finding: cycled.finding };
      }
      return { progressed: false, ...(policy.noProgressWindow > 0 && window.count >= policy.noProgressWindow ? { finding: windowFinding() } : {}) };
    },
    unrun(toolId, input, context, state, answered) {
      if (off) return undefined;
      const key = callKey(toolId, input, context);
      const page = state ?? last;
      if (page === undefined && context === undefined) return undefined;
      counted(key, page, toolId);
      const earlier = near.get(at(key, page));
      const entry: NearEntry = { runs: (earlier?.runs ?? 0) + 1, toolId, look: earlier?.look ?? answered === true, answer: earlier?.answer, guarded: earlier?.guarded ?? [], callId: earlier?.callId };
      near.set(at(key, page), entry);
      // Unrun, it is the same call on the same page again all the same: a near repeat from the run it reaches it at, as from `ran` (t1096).
      if (policy.nearRepeatAt <= 0 || entry.runs < policy.nearRepeatAt) return undefined;
      record.caught(key, "near_repeat");
      return nearFinding(entry);
    },
    amendmentRepeats(key, draftBefore) {
      if (off) return undefined;
      const asked = automationStudioLlmLoopDigest([key, draftBefore ?? ""]);
      const leads = amendmentsLed.get(asked);
      if (leads !== undefined) return { pattern: "same_fix", repeats: record.known(leads)?.times ?? 2, toolIds: ["amend_draft"], unchanged: ["draft"] };
      // An edit that changed nothing on this very draft twice (`amended`, below) changes nothing a third time: the draft
      // is the same, so it is refused before it runs once the ladder stands, as a repeated call is (t1078).
      const nothing = record.known(asked);
      return nothing?.outcome === "changed_nothing" && nothing.times >= 2 ? { pattern: "same_fix", repeats: nothing.times, toolIds: ["amend_draft"], unchanged: ["draft"] } : undefined;
    },
    amended(amendment) {
      if (off) return { progressed: false };
      const { key, draftBefore, draftAfter, applied, undone, changes } = amendment;
      counted(key, draftBefore, "amend_draft");
      if (draftBefore !== undefined) {
        startingDraft ??= draftBefore;
        draftsStoodAt.add(draftBefore);
        if (!record.known(draftBefore)) record.tried({ kind: "fix", key: draftBefore, toolId: "amend_draft", outcome: "applied" });
      }
      if (draftAfter === undefined || draftAfter === draftBefore || !applied) {
        const unchanged = record.tried({ kind: "fix", key: automationStudioLlmLoopDigest([key, draftBefore ?? ""]), toolId: "amend_draft", outcome: "changed_nothing", ...(changes ? { changes } : {}) });
        return { progressed: false, ...(unchanged.times >= 2 ? { finding: { pattern: "same_fix" as const, repeats: unchanged.times, toolIds: ["amend_draft"], unchanged: ["draft" as const] } } : {}) };
      }
      const cameBack = draftsStoodAt.has(draftAfter);
      const fromEarlierContext = !cameBack && fromEarlier.has(draftAfter) && draftAfter !== startingDraft;
      if (cameBack) draftReturns += 1;
      draftsStoodAt.add(draftAfter);
      amendmentsLed.set(automationStudioLlmLoopDigest([key, draftBefore ?? ""]), draftAfter);
      const stood = record.tried({ kind: "fix", key: draftAfter, toolId: "amend_draft", outcome: undone ? "undone" : "applied", ...(changes ? { changes } : {}) });
      if (!cameBack && !fromEarlierContext) {
        draftReturns = 0;
        progress();
        return { progressed: true };
      }
      // Twice in a row back to a draft is the same fix only if an edit has led to this one before. A draft only ever
      // built by running its steps, dropped back to, has not been tried: taking steps out edit by edit is not a fix
      // coming back, and telling the model it "did not work" would not be true (t867, bigbox-run6's decision 23).
      if ((draftReturns < 2 || stood.times < 2) && !fromEarlierContext) return { progressed: false };
      return { progressed: false, finding: { pattern: "same_fix", repeats: stood.times, toolIds: ["amend_draft"], unchanged: ["draft"] } };
    },
    moved() {
      successes.clear();
      replays = undefined;
      last = undefined;
      tokens = [];
      progress();
    },
    completionTried() {
      replays = undefined;
    },
    clearTool(toolId) {
      for (const [entryKey, entry] of near) if (entry.toolId === toolId) near.delete(entryKey);
      for (const [entryKey, entry] of successes) if (entry.toolId === toolId) successes.delete(entryKey);
      if (cycleKeys?.finding.toolIds.includes(toolId)) cycleKeys = undefined;
    }
  };
}
