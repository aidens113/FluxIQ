// What each call did on the page it found, so the same call on the same page is
// not made again when it failed or changed nothing.
//
// **The failure this closes (user, 2026-10-01: "the model isnt just being
// called again and again trying the same action and failing").** The loop let
// the model repeat a call that had already failed, or already changed nothing,
// on a page nothing had touched since:
//
// - `run-muq310ht-ab80eed0` (t227): the cookie banner's close button pressed 20
//   times and refused 20 times, eleven of them the domain's
//   `answered_the_same_again`; then one list read rerun eight times on an
//   unchanged page.
// - `run-muq3ubys-4b4dbf5b` (t193, run 36): a press refused `target_covered`
//   five times, and one `keep` amendment sent seven times.
//
// Each was a paid decision. Nothing refused the repeat, because a press that
// fails still counts as an attempt, so the repeat policy (`../repeat-policy.ts`)
// sees every repeat as a new request; a rerun is exempt from that policy
// altogether; and the domain only marks an identical refusal
// (`answered_the_same_again`, `repeatedAnswer`), because ending the build is
// Core's job.
//
// **The rule.** Every call is recorded by its key: the tool, its whole input
// (canonical JSON, so key order does not matter) and the page it found -- the
// domain's own `stateDigests.before`, or else the last state the loop saw. A
// call whose key matches an earlier call that failed (a refusal) or changed
// nothing (no effect applied, or the page after it the same as before) is
// refused before it runs (`../decision-handlers/refused-repeat.ts`), and the
// model is told what happened then and what to do instead.
//
// **A call that goes where it went before is no progress either.** Lane D's
// run 37 (t195) navigated its repair to the same address eight times. Each
// navigation succeeded and moved the page, so it was neither failed nor a call
// that changed nothing, and nothing here counted it. A call made again from the
// same page that ends on the same page as the identical call before it did
// (`same_result`) is recorded like one that changed nothing: the next identical
// call from that page is refused. The second one still runs -- the first time
// a call is repeated, nothing yet says it will end the same way.
//
// **A look that answered the same on the same page is answered from memory.**
// Lane A's crossborder build asked `find_on_page "Voltbay"` 29 times on the
// unchanged home page, each "0 matches": a refused press between finds reopened
// every look to the repeat policy. A look made again on the same page that
// answered exactly as the identical look before it (`same_answer`, from
// `answer`) is refused like an action repeat: the next identical look there is
// not run, the model is pointed at the answer it already has, and three refused
// in a row stall the round. Looks in a row of any kind are counted as well
// (`./searching.ts`).
//
// **A look the domain refused is a failed call, not a fresh look.** Lane C
// round 10 (`run-mv5uu9g1-9d80deea`, steps 0034-0044) sent one detection on a
// stale handle four times on one page, each refused `target_unobserved`. A
// refused look kept no answer, so no outcome was stored for its key and the
// identical refused look ran again every time; and each one counted as one
// more look in a row, so the run of looks (`./searching.ts`) ended the build
// while a revision with two retests left stood untested. A refused look is now
// recorded like any refused call: `failed` on its page, so the identical look
// there is refused unrun and counts in `refusedAgain`, with the
// `HANDLE_UNSHOWN` lifting as for any call; and it leaves the run of looks as
// it was, since it looked at nothing.
//
// **A call that runs the draft is keyed on the draft too.** In
// `run-musr9pv3-f4bf6256` (t195) the model sent `core.run_flow {from: 15, to: 16}`
// about twenty times from step 0066 to 0178, between unchanged `complete`s the
// plan check refused, on one unchanged draft and page: every run passed with
// the same answer, and round 0 ran to its 64-decision bound. Nothing here
// refused it: the part run reported no page states, and it counted as applied
// because the read it replayed did -- though it pressed nothing, its press only
// checked. A part run now applies only what its changing steps did
// (`../node-tools/run-flow-part.ts`), and a tool whose answer is the draft run
// again (`draftOf`) is keyed on the draft's Flow signature as well as the page
// (`./draft-key.ts`): the same call on the same draft and page that changed
// nothing (`same_draft`) is refused unrun, and the model is told to change the
// draft first. Once the draft changes it is a new call, so the first run of a
// part, and a run after an amendment, run as they always did. An unchanged
// completion refused again over the same draft counts in the same run of
// refusals (`../evidence-loop.ts`, `unusable`), so that run stalls after two
// refused part runs, not twenty.
//
// **A rerun is keyed where it runs.** A rerun runs from the page its step
// started on (`../node-tools/step-place.ts`), not from the page the last call
// left, so it is checked against that page (`blocks(..., at)`).
//
// **A call that failed on a handle not yet shown runs again once handles were
// shown.** Lane t194's run-musp39u8 (debug cause C-B1) read a list by an
// extraction handle no detect had minted yet: `handle_not_in_packet`. The
// detect that minted it ran next, on the same page, and the identical read was
// then refused four times as "failed before" and the round stalled. The
// failure was about the evidence the model had, not the call: a failure whose
// reason says the handle it names was never shown (`HANDLE_UNSHOWN`) is lifted
// on that page as soon as a later call there ran and answered something new --
// a look, a detect, a find, anything not refused and not answering exactly as
// before. Until then it is refused like any failure, and the note says the
// handle was never shown and which call shows it (`./feedback.ts`). Any other
// failure stays refused while the page is unchanged, looks or not, but for a
// refusal that names a precondition (below).
//
// **A submission refused on a handle not yet shown is lifted the same way
// (t594).** A submission's refusal names its handles inside its issues, not in
// its reason: on A8 launch 7 (crossborder, brief-1, 0029-0033) a builder's
// script was refused `web.handle.unknown` for a list's extraction handle with
// no `resultReason`, the detect that minted the handle ran next on the same
// page, and the identical script, which would now have passed, was refused as
// a repeat. A refusal whose issue codes name an unknown handle
// (`<domain>.handle.unknown`, with or without a `:<where>` suffix) counts as
// one on a handle not yet shown (`UNSHOWN_ISSUE`).
//
// **A refusal that named a missing precondition is lifted once a call meets
// it, whatever the page digest says (t587).** Launch 6 of A8
// (`run-mv85vjqo-4c022aec`, brief-2, steps 31-43): a prepared builder's search
// was refused `not_at_start_location` (reason `start_location_not_reached`).
// The builder then navigated to the start, as the refusal told it to, and the
// navigation reloaded a page byte-identical to the one before: the digest
// leaves out how a page was reached. So the now-valid search was keyed on the
// same page as its failure and refused three times as a repeat, and the round
// stalled. The failure was about the build's state -- arrived or not -- which
// no page digest holds. A failure whose code or reason names such a
// precondition (`PRECONDITIONS`) is lifted, on every page, as soon as a later
// call that meets it ran and applied its effect; and that call is not recorded
// as one that changed nothing even when it left the page as it found it, since
// it changed the build's state. For the start location the call that meets it
// is any act that ran: the domain refuses every act but the move there until
// the build has arrived, so an act that ran is the arrival or came after it.
//
// **A trial refused until the site is put back is lifted by any later call
// that ran (office r2).** Live run `run-mvfq94ff-c8c21493` (rows 0096-0110 and
// 0151-0161): a trial was refused unrun, `candidate.trial_reset_required` or
// `candidate.trial_reset_unproved`, until the build had settled its acts; the
// read that settles one is a look on the same page, so the digest the refusal
// was keyed on did not move. Whether a trial may run is the reset ledger's
// state, which no page digest holds. A refusal whose code or reason names
// `trial_reset_required`, `trial_reset_unproved` or `trial_start_differs`
// (`candidate.` or `project.`) is lifted, on every page, by any later call that
// ran and was not refused -- a look included -- so the identical trial reaches
// the ledger again, which answers it afresh. So is `subflow.trial_from_step_first`
// (t849): the run from the step that clears it is the same tool with another
// input, its gate's answers report no page, and whether a repair is checked is
// the gate's state, which no page digest holds. A refused call meets nothing, and
// with no call between, the identical trial is still refused. Meeting it
// changes nothing the page could show, so the call that met it is recorded as
// any call is. Every trial gate today also answers these refusals with the
// reason `retry_allowed` (`../../flow-bootstrap/candidate/trial-gate.ts`,
// `../../flow-bootstrap/subflow-candidate/subflow-trial-gate.ts`,
// `../../project-agents/supervisor/tool-answer.ts`). That wording grants no
// retry exemption; the precondition is lifted only once a call meets it.
// The loop's own memory of a
// refused action is the other layer (`../refused-action-retest.ts`).
//
// **A refusal about the build is keyed on the build (t849).** A project
// supervisor's own tools report no page, and a builder moves the target without
// its loop seeing it, so after one look the page in the key stood still. A
// `project.dispatch` refused `project.brief_repeated`, `project.repair_unchanged`
// or `project.reset_repeated` was told what to do first, did it, and was refused
// unrun here though Core's own check would have sent it. Such a tool names what
// its refusals read through `requestContextKey` (`draftOf` here,
// `../../project-agents/supervisor/request-keys/`), as a part run names its
// draft: once that changes it is a new call, and until then it is refused as any
// repeat. `project.assemble` is keyed the same way, on the returns it assembles.
// No refusal is exempt and no answer's words are read.
//
// **A rerun that changed nothing is keyed on the decision and the draft, not
// the page.** Live run `run-muwaobm2-882cadd9` (lane A, iterations 17-24) sent
// one `amend_draft` -- step 14 `rerun` as the Spain press beside `add` or
// `keep` act a1.origin -- six times. Each rerun reset the page and replayed six
// clicks before its press, put an identical step back with the same result,
// and left the Flow's signature (`./draft-key.ts`) as it was; the act part was
// refused `act_already_named` each time. Nothing here refused one, for three
// reasons: the first identical call from a page always runs and only the third
// is refused (`same_result` needs the second to end where the first did);
// every reset reloads the page, and the web domain's state digest moved with
// each reload (the rerun answers differ only in `[frame 10]`, `[frame 11]`,
// `[frame 12]`: the digest includes each element's frame id), so no rerun ever
// started on a page already keyed; and the loop's own check of the rerun's
// call looked at the page the last press left, not at the rerun's place. So
// once a decision that ran a rerun has settled, what it came to is recorded
// here by the decision's signature and the draft it left (`amended`): a rerun
// that took its step's place and changed neither the Flow nor what the step
// observed changed nothing, and one that ran and did not work left the Flow as
// it was: the same reset and replay on the same draft fails the same way, as
// an identical failed call on the same page does. The identical decision sent
// on that same draft is refused before anything of it runs -- no reset, no
// replay, no press
// (`amendmentBlocks`, `same_amendment`) -- and counted in the same run of
// refusals as any repeat (`../decision-handlers/amendment.ts`). Once the draft
// changes it is a new decision and runs, as a call does once its page changes.
//
// **A rerun sent as a check is not an attempt of its input.** Live run
// `run-mux74k5q-1c3c2127` (lane A round 3, C3, steps 0059-0068): step 12 had
// done the lasting add-to-cart act, so its rerun `rerun.12.6` was sent as the
// dry run's check (`replay: "verify"`, `../node-tools/rerun-check.ts`) and
// answered `core.replay.present`: it acted on nothing, and so applied nothing.
// Recorded here as a press that did not work, it made the model's plain call
// with the same input on the same page (the digest after the put-back equal to
// the live one) a repeat of a failure, refused twice, which ended the round.
// A call the loop reports as `checked` still moves the last page seen and ends
// a run of looks, but records no outcome for its key: the identical plain
// call is the first attempt of that input there, and runs.
//
// **A rerun whose place could not be reached is not an attempt of its input
// either.** Live run `run-mwc60eal-4c9fdf6f` (steps 0054-0060): the put-back
// before `rerun.9` was refused (`../node-tools/step-place.ts`), so the rerun
// was answered `rerun_place_unreachable` and its input -- the step's navigate
// with the model's new address -- never reached the target. Recorded here as a
// failed attempt of that input, it made the model's identical call by hand on
// the same page a repeat of a failure, refused twice; three in a row end the
// round. A call the loop reports as `unrun` is treated as a check is: it moves
// the last page seen and ends a run of looks, and records no outcome for its
// key. The decision that asked for the rerun is still recorded on its own
// (`amended`, `same_amendment`): the same placement on the same draft fails
// the same way, and is refused there.
//
// **A written step is not an attempt of its input (t707 D1).** An install
// build's builders wrote steps with `core.run_node` `write: true`, each
// answered `core.run_node.written` ("Added to the Flow, not run yet"). A
// written step is a `mutate` with no effect applied by design, so it was
// recorded here as `failed`, and every identical call after it on that page was
// refused "it was already tried exactly this way and did not work" until the
// builder stalled. The step had gone into the Flow; nothing failed. A call the
// host answered as written (`./written-call.ts`) records no outcome under its
// key, as a check does (below): the identical write runs, is checked again, and
// the Flow's own second-copy rule keeps it out, telling the model which step
// already does it (`../../flow-draft/second-copy.ts`, `second_copy`) -- or, if
// that step was dropped since, it joins again. Running the step now is another
// input (no `write`), so it was never keyed with the write. A write the host
// refused is a refused call, recorded as any is.
//
// (Candidate submissions, `core.submit_candidate`, were once keyed on their Flow
// and the revision standing, and their refusal's issues and standing revision
// kept for the note that answered them again. No loop offers that tool since
// the candidate build went, t1114 B16, so none of that is kept.)
//
// **A refusal that invites its own resend admits it once (t650).** A8 frozen
// pair 4 (`run-mva446jf-926a3c72`, 0044-0050): t641's
// `candidate.kept_condition_dropped` refusal told the model the same change
// sent again is accepted, so the resend was refused unrun here three times and
// the build ended. A refusal whose own JSON marks it (`diagnostics.resend`,
// `./resend-admission.ts`) records no failure under its key the first time,
// so the identical call runs once more; a second refusal there is recorded as
// any refusal is. Nothing else about a refusal is read as an invitation.
//
// **A call the words alone got past this guard is the loop detector's.** This
// guard keys a call on its whole input, so a call whose `reason` or `summary` was
// reworded is new to it. `./loop-detection/` keys on what the call asks, and its
// ladder refuses through the same path. It lifts nothing refused here, and what
// this guard has lifted starts again from nothing there.
//
// **How long a node waits is no part of what it asks (run-mwc6ut8u-52e3c1b3,
// R6).** A press refused `same_result` ran again thirteen times with only its
// `timeoutMs` changed, each landing where the last had: the key held the whole
// input. A `core.run_node` call is keyed without the parameters its node
// declares as timing (`./timing-free.ts`, `timingOf`), so the same press with
// another wait is the same call. After a call that timed out, the timing it ran
// with is kept with its outcome (`timedOutWith`), and the same call with another
// wait runs: waiting longer is then the change that may get it through.
//
// **What still runs.**
//
// - Anything after the page changed: the key holds the page.
// - A look that ran, which changes nothing by nature: looks stay with the
//   repeat policy, which answers one asked again from memory and runs one after
//   an attempt. A look the domain refused is a failed call (above).
// - A call with a validated temporary, retryable, unacted failure and actual
//   execution facts that confirm it did not act (`./retry-later.ts`).
// - A trial that ran and may be tested again: it acted, and the gate that
//   answered it owns how often it runs (`ownRetestBound`, typed on its answer
//   because t826 ended the reading of `retry_allowed`, which left every re-test
//   on a page the loop had seen refused). A call that did nothing never gets
//   this, whatever it claims. Past the gate's bound its answer no longer says so.
// - A call that threw: nothing answered it, so it is not a repeat.
// - A step written and not run (`core.run_node.written`): it was added, not
//   tried (above).
// - The judgement's and the repair's replays: they go through the dry-run gate
//   (`../node-tools/dry-run-gate.ts`), not through the loop's calls. A replay
//   moves the page without the loop seeing it, so the last state seen is
//   forgotten (`moved`), and nothing is refused until the page is seen again.

import { createHash } from "node:crypto";
import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";
import type { JsonObject, JsonValue } from "../../../core/index.ts";
import { automationStudioLlmEvidenceCanonicalJson } from "../evidence-loop-decision.ts";
import { automationStudioLlmEvidenceDatasetIdFree } from "./dataset-id-free.ts";
import { automationStudioLlmEvidenceRepeatPermissionRefused } from "./permission-refused.ts";
import { resolveAutomationStudioLlmRepeatPolicy, type AutomationStudioLlmRepeatPolicyInput, type AutomationStudioLlmResolvedRepeatPolicy } from "./policy.ts";
import { automationStudioLlmEvidenceResendAdmission } from "./resend-admission.ts";
import { automationStudioLlmEvidenceRetriesLater, automationStudioLlmFailureIsViewNotSettled } from "./retry-later.ts";
import { automationStudioLlmEvidenceSearchStreak, type AutomationStudioLlmEvidenceSearchStreak } from "./searching.ts";
import { automationStudioLlmEvidenceTimingFree, type AutomationStudioLlmEvidenceTimingOf } from "./timing-free.ts";
import { automationStudioLlmEvidenceCallWritten } from "./written-call.ts";


/**
 * Reasons that say the call named a handle no call had shown or minted yet on
 * this page: the call may work once one has. A handle that was shown and has
 * since gone (`handle_no_longer_on_page`, `stale_handle`) is not one of them.
 */
const HANDLE_UNSHOWN = /^(?:handle[_-]?not[_-]?in[_-]?packet|handle[_-]?not[_-]?issued|unknown[_-]?handle)$/iu;

/** An issue code a submission's refusal names a handle no view showed by (header, t594): `web.handle.unknown`, `web.handle.unknown:target`; never `unknown_field`. */
const UNSHOWN_ISSUE = /^[a-z0-9_-]+\.handle\.unknown(?::.*)?$/iu;

/** A precondition a refusal can name, and the call that meets it (header, t587). */
type AutomationStudioLlmEvidencePrecondition = {
  /** Matched against a refused call's result code (its last dotted segment) and its reason. */
  names: RegExp;
  /** Whether a call that ran meets it. */
  met(call: AutomationStudioLlmEvidenceCallOutcome): boolean;
  /** Whether the call that meets it changed the build's state, so it is not recorded as one that changed nothing. */
  changesState: boolean;
};

/** Refusals about the build's state rather than the page, lifted by the call that meets them (header). */
const PRECONDITIONS: readonly AutomationStudioLlmEvidencePrecondition[] = [
  {
    // `not_at_start_location` / `start_location_not_reached`: every act but the move there is refused until the build arrives.
    names: /^(?:not[_-]?at[_-]?start[_-]?location|start[_-]?location[_-]?not[_-]?reached)$/iu,
    met: (call) => call.effect === "mutate" && !call.refused && call.effectApplied,
    changesState: true
  },
  {
    // `trial_starts_in_end_state` (t775), `trial_from_step_first` (t804, t849) and the retired `trial_reset_required` / `trial_reset_unproved` / `trial_start_differs`: the trial waits on what this build has done since, a look included (header, office r2).
    names: /^(?:trial[_-]?starts[_-]?in[_-]?end[_-]?state|trial[_-]?from[_-]?step[_-]?first|trial[_-]?reset[_-]?required|trial[_-]?reset[_-]?unproved|trial[_-]?start[_-]?differs)$/iu,
    met: (call) => !call.refused,
    changesState: false
  }
];

/** The preconditions a refused call's code or reason names. */
function namedPreconditions(call: AutomationStudioLlmEvidenceCallOutcome): AutomationStudioLlmEvidencePrecondition[] {
  if (!call.refused) return [];
  const words = [call.resultCode?.split(".").at(-1), call.resultReason].filter((word): word is string => word !== undefined && word !== "");
  return PRECONDITIONS.filter((precondition) => words.some((word) => precondition.names.test(word)));
}

/** How an earlier call went, as the model is told it. */
export type AutomationStudioLlmEvidenceRepeatedOutcome = {
  /** The call that already did it. */
  callId: string;
  /**
   * `failed`: it was refused or did not work. `changed_nothing`: it ran and the
   * page was as before. `same_result`: it ran again from the same page and
   * ended on the same page as the identical call before it. `same_answer`: a
   * look that answered on this page exactly as the identical look before it.
   * `same_draft`: a call that runs the draft ran on this same draft and page
   * and changed nothing (`core.run_flow`, run-musr9pv3-f4bf6256).
   * `same_amendment`: the same `amend_draft` decision ran its rerun on this same
   * draft and changed nothing (`run-muwaobm2-882cadd9`), or its rerun did not
   * work (`rerunFailed`); `callId` is that rerun's call.
   * `near_repeat`, `cycle`, `no_progress`, `same_fix`, `same_act`: refused by the loop
   * detector's ladder (`./loop-detection/`), not by this guard's own memory.
   */
  outcome: "failed" | "changed_nothing" | "same_result" | "same_answer" | "same_draft" | "same_amendment" | "near_repeat" | "cycle" | "no_progress" | "same_fix" | "same_act";
  /** A loop's pattern only (`./loop-detection/`): how many times, and which tools; never a value. */
  repeats?: number;
  toolIds?: readonly string[];
  resultCode?: string;
  resultReason?: string;
  /** It failed only because a handle it names was never shown on this page; a later call that shows handles lifts it. */
  handleUnshown?: true;
  /** `same_amendment` only: the decision's rerun ran and did not work, rather than putting back an identical step. */
  rerunFailed?: true;
  /** The call timed out: the timing it ran with, in canonical form (empty for none), so the same call with another wait runs (header, R6). */
  timedOutWith?: string;
  /** `blocks` only: the call refused carried timing its node declares, left out of its key (header, R6), so the model is told a changed wait is no new call. */
  timingLeftOut?: true;
};

/** One call as it ran, for the record. */
export type AutomationStudioLlmEvidenceCallOutcome = {
  callId: string;
  toolId: string;
  input: JsonObject;
  /** The page the call found and left, when either was observed. */
  stateBefore?: string | undefined;
  stateAfter?: string | undefined;
  effect: "observe" | "mutate";
  /** Whether the call proposed a step (a read the Flow could hold) rather than only looking. */
  proposes: boolean;
  effectApplied: boolean;
  /** The result was a refusal (`ok: false`). */
  refused: boolean;
  resultCode?: string | undefined;
  resultReason?: string | undefined;
  /** Validated control facts, independent of the actual execution fields. */
  failure?: AutomationStudioFailureRecord | undefined;
  personNeeded?: true | undefined;
  /** The gate that answered this trial owns how often it runs again (see the header). Counts only with `effectApplied`. */
  ownRetestBound?: true | undefined;
  /** What the call answered, as the model was shown it: compared for a look only. */
  answer?: string | undefined;
  /** A rerun sent as the dry run's check (`../node-tools/rerun-check.ts`): it acted on nothing, so it is no attempt of its input (see the header). */
  checked?: boolean | undefined;
  /** A rerun whose place could not be reached (`../node-tools/step-place.ts`): its input never reached the target, so it is no attempt of it (see the header). */
  unrun?: boolean | undefined;
  /** Normalized non-empty lines currently visible in the view, used to avoid flagging growing advances as unchanged. */
  viewLines?: readonly string[] | undefined;
  /** True only when the call explicitly declared lasting consequences in its input/declaration. */
  explicitLasting?: boolean | undefined;
  /** True when the action is declared legitimately repeatable on an unchanged view. */
  repeatable?: boolean | undefined;
};

/** The loop's record of what its calls did. */
export type AutomationStudioLlmEvidenceRepeatGuard = AutomationStudioLlmEvidenceSearchStreak & {
  /** A call reported the page as `state`. */
  seen(state: string): void;
  /** The page as the loop last saw it, when it has seen one since anything moved it unseen. */
  state(): string | undefined;
  /** Something moved the page without the loop seeing it (a dry run): nothing is refused until it is seen again. */
  moved(): void;
  /** A call ran, and this is how. */
  recorded(call: AutomationStudioLlmEvidenceCallOutcome): void;
  /** The earlier outcome that makes this call a repeat to refuse, or undefined when it may run; `at` is the page it would run on, when not the last one seen. */
  blocks(toolId: string, input: JsonObject, at?: string): AutomationStudioLlmEvidenceRepeatedOutcome | undefined;
  /** Decision `iteration` was refused as a repeat; returns how many decisions in a row have been, this one included. */
  refusedAgain(iteration: number): number;
  /**
   * A loop at the top of loop detection's ladder goes on instead of ending
   * (`../decision-handlers/refused-repeat.ts`): the runs of refused repeats
   * and of looks start again from nothing.
   */
  stallRecovered(): void;
  /**
   * An `amend_draft` decision whose rerun ran has settled: `signature` is the
   * decision's (`../decision-context/signature.ts`), `draft` the draft's key
   * after it (`./draft-key.ts`), `changed` whether it changed the Flow or what
   * the step observed, `failed` whether the rerun did not work (and so left the
   * Flow as it was), and `callId` the rerun's call.
   */
  amended(outcome: {
    signature: string; draft: string; changed: boolean; failed?: boolean | undefined; callId: string;
    resultCode?: string | undefined; resultReason?: string | undefined;
    failure?: AutomationStudioFailureRecord | undefined; effectApplied?: boolean | undefined; personNeeded?: true | undefined;
  }): void;
  /** The earlier outcome that makes this `amend_draft` decision, on the draft whose key is `draft`, a repeat to refuse before any of it runs. */
  amendmentBlocks(signature: string, draft: string): AutomationStudioLlmEvidenceRepeatedOutcome | undefined;
  /** Clears remembered refusals/outcomes for one tool id (for example `core.set_result_processing` after a reset or change of approach). */
  clearTool?(toolId: string): void;
  /** Consecutive identical `environment.view_not_settled` failures recorded on the current unchanged view digest. */
  viewNotSettledStreak?(): number;
};

/**
 * `draftOf` names the draft, by its key (`./draft-key.ts`), for a tool whose
 * answer depends on the current draft (`core.run_flow`) or an accepted proposal's
 * backend revision. Such a call is keyed on that target as well as its page.
 */
export function automationStudioLlmEvidenceRepeatGuard(options: {
  draftOf?: ((toolId: string) => string | undefined) | undefined;
  /** The parameters a node declares as timing (header, R6): left out of a node call's key. */
  timingOf?: AutomationStudioLlmEvidenceTimingOf | undefined;
  /** Repeat-policy thresholds and mode (`"strict"` by default). */
  policy?: AutomationStudioLlmRepeatPolicyInput | AutomationStudioLlmResolvedRepeatPolicy | undefined;
  /** Identifies actions declared legitimately repeatable on an unchanged view. */
  isRepeatable?: ((toolId: string, input: JsonObject) => boolean) | undefined;
} = {}): AutomationStudioLlmEvidenceRepeatGuard {
  const policy = resolveAutomationStudioLlmRepeatPolicy(options.policy);
  const outcomes = new Map<string, AutomationStudioLlmEvidenceRepeatedOutcome>();
  const counts = new Map<string, number>();
  // Where each call that changed something left the page, and what each look answered, by its key.
  const endedOn = new Map<string, string>();
  const answered = new Map<string, string>();
  // Failures on a handle not yet shown, by key, with the page each is on: lifted when a later call there shows something new.
  const unshown = new Map<string, string>();
  // Failures that named a precondition, by key, with what they named: lifted on every page once a call meets it (header, t587).
  const awaiting = new Map<string, AutomationStudioLlmEvidencePrecondition[]>();
  // Failures where an action moved the view (`afterViewDigest !== beforeViewDigest`, e.g. a mid-action overlay appeared), keyed with the before-view digest so an intervening dismissal restoring that digest clears them.
  const failedWithViewChange = new Map<string, string>();
  const clearChangedFailures = (restoredState: string): void => {
    for (const [at, on] of failedWithViewChange) {
      if (on !== restoredState) continue;
      failedWithViewChange.delete(at);
      outcomes.delete(at);
      counts.delete(at);
    }
  };
  // Lifts every failure a call that ran meets; answers whether it lifted one whose meeting changed the build's state.
  const met = (call: AutomationStudioLlmEvidenceCallOutcome): boolean => {
    let changedState = false;
    for (const [at, named] of awaiting) {
      const meeting = named.filter((precondition) => precondition.met(call));
      if (!meeting.length) continue;
      awaiting.delete(at);
      if (outcomes.get(at)?.outcome === "failed") {
        outcomes.delete(at);
        counts.delete(at);
      }
      if (meeting.some((precondition) => precondition.changesState)) changedState = true;
    }
    return changedState;
  };
  const showed = (state: string): void => {
    for (const [at, on] of unshown) {
      if (on !== state) continue;
      unshown.delete(at);
      if (outcomes.get(at)?.handleUnshown) {
        outcomes.delete(at);
        counts.delete(at);
      }
    }
  };
  const isRepeatable = (call: AutomationStudioLlmEvidenceCallOutcome): boolean =>
    call.repeatable !== undefined ? call.repeatable : options.isRepeatable?.(call.toolId, call.input) === true;
  const searching = automationStudioLlmEvidenceSearchStreak();
  // Keys whose refusal invited its resend, each admitted once (header, t650).
  const resends = automationStudioLlmEvidenceResendAdmission();
  const seenViewLines = new Set<string>();
  let lastViewLineCount: number | undefined;
  let latest: string | undefined;
  let refusedInARow = 0;
  let lastRefused = Number.NEGATIVE_INFINITY;
  let unsettledStreak: { state: string; count: number } | undefined;
  // What a call is answered against besides its page: the draft a part run runs.
  const against = (toolId: string): string => options.draftOf?.(toolId) ?? "";
  const normalizedAsks = (toolId: string, input: JsonObject): JsonObject =>
    automationStudioLlmEvidenceTimingFree(toolId, automationStudioLlmEvidenceDatasetIdFree(toolId, input), options.timingOf).asks;
  const key = (toolId: string, input: JsonObject, state: string): string => `${toolId}\u0000${state}\u0000${against(toolId)}\u0000${automationStudioLlmEvidenceCanonicalJson(normalizedAsks(toolId, input))}`;
  // The timing a call ran with, in canonical form, empty for none (header, R6).
  const timingOf = (toolId: string, input: JsonObject): string => automationStudioLlmEvidenceTimingFree(toolId, input, options.timingOf).timing ?? "";
  // A decision is keyed on the draft it was sent on, which a call key never starts with (a call's starts with its tool id, never empty).
  const amendmentKey = (signature: string, draft: string): string => `\u0000amend_draft\u0000${draft}\u0000${signature}`;
  return {
    ...searching,
    seen(state) {
      latest = state;
      if (unsettledStreak && unsettledStreak.state !== state) unsettledStreak = undefined;
    },
    moved() {
      latest = undefined;
      unsettledStreak = undefined;
    },
    state() {
      return latest;
    },
    viewNotSettledStreak() {
      return unsettledStreak?.count ?? 0;
    },
    recorded(call) {
      const state = call.stateBefore ?? latest;
      if (call.stateAfter !== undefined) latest = call.stateAfter;
      const incomingLines = call.viewLines ?? [];
      const unseenLines = !call.refused && call.effectApplied ? incomingLines.filter((line) => !seenViewLines.has(line)).length : 0;
      const viewGrew = !call.refused && call.effectApplied && incomingLines.length > 0 && lastViewLineCount !== undefined
        && (unseenLines >= 2 || (incomingLines.length > lastViewLineCount && unseenLines >= 1));
      const firstViewAdvance = !call.refused && call.effectApplied && !call.proposes && incomingLines.length > 0 && lastViewLineCount === undefined;
      const viewAdvance = (viewGrew || firstViewAdvance) && call.explicitLasting !== true;
      if (!call.refused && incomingLines.length > 0) {
        for (const line of incomingLines) seenViewLines.add(line);
        lastViewLineCount = incomingLines.length;
      }
      const repeatable = isRepeatable(call);
      const look = call.effect === "observe" && !call.proposes;
      // A look seen to leave the page as it found it is one more look in a row; anything else -- a look whose page was not seen
      // included, since nothing says it did not move -- ends the run (`./searching.ts`). A refused look looked at nothing and
      // leaves the run as it was: it is a failed call, refused unrun if sent again here (header, `run-mv5uu9g1-9d80deea`).
      const counted = !(look && call.refused);
      if (counted && look && !repeatable && !viewAdvance && state !== undefined && call.stateAfter === state) searching.looked({ callId: call.callId, toolId: call.toolId, input: call.input });
      else if (counted) searching.acted();
      // A check ran nothing: no outcome of its input to record (run `run-mux74k5q-1c3c2127`, C3).
      // Nor did a rerun whose place could not be reached: its input never reached the target (run `run-mwc60eal-4c9fdf6f`).
      if (call.checked === true || call.unrun === true) return;
      const unchangedView = state !== undefined && (call.stateAfter === undefined || call.stateAfter === state);
      if (unchangedView && automationStudioLlmFailureIsViewNotSettled(call)) {
        unsettledStreak = unsettledStreak?.state === state ? { state, count: unsettledStreak.count + 1 } : { state, count: 1 };
      } else {
        unsettledStreak = undefined;
      }
      // A call that met a precondition an earlier refusal named lifted it, wherever that refusal was keyed (header, t587).
      const metPrecondition = !call.refused && met(call);
      if (state === undefined) return;
      // A written step was added, never performed: nothing failed or changed nothing under its key (header, t707 D1).
      if (automationStudioLlmEvidenceCallWritten(call)) {
        const at = key(call.toolId, call.input, state);
        outcomes.delete(at);
        counts.delete(at);
        return;
      }
      if (look && !call.refused) {
        const at = key(call.toolId, call.input, state);
        const answer = call.answer === undefined ? undefined : createHash("sha256").update(call.answer).digest("hex");
        if (repeatable) {
          outcomes.delete(at);
          counts.delete(at);
          if (answer !== undefined && answered.get(at) !== answer) {
            answered.set(at, answer);
            showed(state);
          }
          return;
        }
        if (answer !== undefined && answered.get(at) === answer) {
          counts.set(at, (counts.get(at) ?? 0) + 1);
          outcomes.set(at, { callId: call.callId, outcome: "same_answer", ...(call.resultCode ? { resultCode: call.resultCode } : {}) });
        } else if (answer !== undefined) {
          answered.set(at, answer);
          counts.delete(at);
          outcomes.delete(at);
          showed(state);
        }
        return;
      }
      // A part run that acted on nothing did not fail: it ran the draft and changed nothing (`same_draft`).
      const runsDraft = options.draftOf?.(call.toolId) !== undefined;
      const failed = call.refused || (call.effect === "mutate" && !call.effectApplied && !runsDraft);
      // A call that met a precondition changed the build's state, whatever its page digest says (header, t587).
      // Likewise, a non-lasting advance action that added unseen lines to the view moved the viewport forward.
      const changedNothing = !viewAdvance && (!call.effectApplied || (!metPrecondition && call.stateAfter !== undefined && call.stateAfter === state));
      const retryLater = automationStudioLlmEvidenceRetriesLater(call, { consecutiveUnchangedViewNotSettled: unsettledStreak?.count });
      const at = key(call.toolId, call.input, state);
      // A refusal that invites its resend, the first under this key: no failure, so the identical call runs once more (header, t650).
      if (call.refused && resends.admits(at, call.answer)) {
        outcomes.delete(at);
        counts.delete(at);
        failedWithViewChange.delete(at);
        unshown.delete(at);
        awaiting.delete(at);
        return;
      }
      if (!call.refused) {
        showed(state);
        if (call.stateAfter !== undefined) clearChangedFailures(call.stateAfter);
      }
      const sameResult = !viewAdvance && !failed && !changedNothing && call.stateAfter !== undefined && endedOn.get(at) === call.stateAfter;
      if (!failed && !changedNothing && call.stateAfter !== undefined) endedOn.set(at, call.stateAfter);
      const allowSameViewRepeat = !failed && !runsDraft && (repeatable || (policy.allowSameViewActionRepeat && call.effect === "mutate" && call.explicitLasting !== true));
      if ((!failed && !changedNothing && !sameResult) || allowSameViewRepeat || retryLater || (call.ownRetestBound === true && call.effectApplied)) {
        outcomes.delete(at);
        counts.delete(at);
        failedWithViewChange.delete(at);
        return;
      }
      if (failed && call.stateAfter !== undefined && call.stateAfter !== state) failedWithViewChange.set(at, state);
      else failedWithViewChange.delete(at);
      const handleUnshown = failed && (HANDLE_UNSHOWN.test(call.resultReason ?? "") || (call.refused && namesUnshownHandle(call.answer)));
      if (handleUnshown) unshown.set(at, state);
      else unshown.delete(at);
      const preconditions = namedPreconditions(call);
      if (preconditions.length) awaiting.set(at, preconditions);
      else awaiting.delete(at);
      const timedOut = failed && timedOutCall(call);
      counts.set(at, (counts.get(at) ?? 0) + 1);
      outcomes.set(at, {
        callId: call.callId,
        outcome: failed ? "failed" : !changedNothing ? "same_result" : runsDraft ? "same_draft" : "changed_nothing",
        ...(call.resultCode ? { resultCode: call.resultCode } : {}),
        ...(call.resultReason ? { resultReason: call.resultReason } : {}),
        ...(handleUnshown ? { handleUnshown: true as const } : {}),
        ...(timedOut ? { timedOutWith: timingOf(call.toolId, call.input) } : {})
      });
    },
    blocks(toolId, input, at) {
      const state = at ?? latest;
      if (state === undefined) return undefined;
      const atKey = key(toolId, input, state);
      const earlier = outcomes.get(atKey);
      // A call that timed out runs again with another wait (header, R6).
      if (earlier === undefined) return undefined;
      if (!automationStudioLlmEvidenceRepeatPermissionRefused(earlier)) {
        if (policy.mode === "off" || policy.exactRepeatLimit <= 0) return undefined;
        if ((counts.get(atKey) ?? 0) < policy.exactRepeatLimit) return undefined;
      }
      const timing = timingOf(toolId, input);
      if (earlier.timedOutWith !== undefined && earlier.timedOutWith !== timing) return undefined;
      return timing === "" ? earlier : { ...earlier, timingLeftOut: true };
    },
    amended(outcome) {
      const at = amendmentKey(outcome.signature, outcome.draft);
      // As for a call: progress, or validated temporary failure of an unacted call, is not a repeat to refuse.
      if (outcome.changed || automationStudioLlmEvidenceRetriesLater(outcome)) {
        outcomes.delete(at);
        counts.delete(at);
        return;
      }
      counts.set(at, (counts.get(at) ?? 0) + 1);
      outcomes.set(at, {
        callId: outcome.callId,
        outcome: "same_amendment",
        ...(outcome.resultCode ? { resultCode: outcome.resultCode } : {}),
        ...(outcome.resultReason ? { resultReason: outcome.resultReason } : {}),
        ...(outcome.failed ? { rerunFailed: true as const } : {})
      });
    },
    amendmentBlocks(signature, draft) {
      if (policy.mode === "off" || policy.exactRepeatLimit <= 0) return undefined;
      const at = amendmentKey(signature, draft);
      const earlier = outcomes.get(at);
      if (earlier === undefined || (counts.get(at) ?? 0) < policy.exactRepeatLimit) return undefined;
      return earlier;
    },
    refusedAgain(iteration) {
      // In a row means one decision after another: anything else decided between breaks the run.
      refusedInARow = iteration === lastRefused + 1 ? refusedInARow + 1 : 1;
      lastRefused = iteration;
      return refusedInARow;
    },
    stallRecovered() {
      refusedInARow = 0;
      lastRefused = Number.NEGATIVE_INFINITY;
      searching.acted();
    },
    clearTool(toolId) {
      const prefix = `${toolId}\u0000`;
      for (const entryKey of outcomes.keys()) if (entryKey.startsWith(prefix)) outcomes.delete(entryKey);
      for (const entryKey of counts.keys()) if (entryKey.startsWith(prefix)) counts.delete(entryKey);
      for (const entryKey of failedWithViewChange.keys()) if (entryKey.startsWith(prefix)) failedWithViewChange.delete(entryKey);
      for (const entryKey of endedOn.keys()) if (entryKey.startsWith(prefix)) endedOn.delete(entryKey);
      for (const entryKey of awaiting.keys()) if (entryKey.startsWith(prefix)) awaiting.delete(entryKey);
      for (const entryKey of unshown.keys()) if (entryKey.startsWith(prefix)) unshown.delete(entryKey);
    }
  };
}

/** A timeout's closed words (`AutomationStudioFailureRecord.category`, or a code's or reason's last segment). */
const TIMED_OUT = /^(?:timeout|timed[_-]?out)$/iu;

/** Whether a call failed by running out of time: its validated failure says so, or its code or reason is a timeout's own word (header, R6). */
function timedOutCall(call: AutomationStudioLlmEvidenceCallOutcome): boolean {
  if (call.failure?.category === "timeout") return true;
  return [call.resultCode?.split(".").at(-1), call.resultReason].some((word) => word !== undefined && TIMED_OUT.test(word));
}

/** The issues a refusal listed, as it gave them: its `diagnostics.issues`, or else its own `issues`; nothing when it listed none. */
function refusalIssues(answer: string | undefined): JsonValue[] | undefined {
  // An answer in plain words, not JSON, listed none.
  const value = parsed(answer);
  if (!isObject(value)) return undefined;
  const issues = isObject(value.diagnostics) && Array.isArray(value.diagnostics.issues) ? value.diagnostics.issues : value.issues;
  return Array.isArray(issues) && issues.length > 0 ? issues as JsonValue[] : undefined;
}

/** Whether a refusal's issue codes -- its `issueCodes`, or its issues' own codes -- name a handle no view showed (header, t594). */
function namesUnshownHandle(answer: string | undefined): boolean {
  const value = parsed(answer);
  if (!isObject(value)) return false;
  const listed = Array.isArray(value.issueCodes) ? value.issueCodes : [];
  const issues = refusalIssues(answer) ?? [];
  const codes = [...listed, ...issues.map((issue) => isObject(issue) ? issue.code : undefined)];
  return codes.some((code) => typeof code === "string" && UNSHOWN_ISSUE.test(code));
}

/** An answer read as JSON; nothing for an answer in plain words. */
function parsed(answer: string | undefined): unknown {
  if (answer === undefined) return undefined;
  try {
    return JSON.parse(answer);
  } catch (error) {
    // The one failure that means "not JSON": an answer in plain words. Anything else is rethrown.
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
