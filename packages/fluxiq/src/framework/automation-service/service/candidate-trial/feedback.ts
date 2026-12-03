// What the model is told about a trial, and the verdict it is bound to.
//
// Bounded JSON, written from Core's own codes and the judge's reading: which
// step failed and how (its failure code, never its message, which can quote
// the page), what the run stored, and what the judge expected and observed.
// Exploration evidence is never in it: the trial gate's contract
// (`../../flow-bootstrap/candidate/contracts.ts`) says the feedback is about
// the trial alone.
//
// **Each step says what it acted on and what happened (t356, C4).** Lane A
// round 4 (`run-muyrpbnk-fef374e7`, 0032 and 0048) told the model only "step 2,
// web.output.dom-click, failed, web.target.not_found" and then
// "web.action.rate_limited": no control, nothing to say the second may pass when
// tried again. A step now carries `control`, the words of the element its node
// targets (the identity the domain resolved from its handle at submission,
// already screened there: the same words the model's own step was bound to;
// a read of words an earlier step may change is named by what it read, t748);
// `happened`, Core's plain sentence for the failure's category; `retryable`, the
// producer's word that the same act unchanged may pass; and the producer's
// `expected`/`actual`, which its contract keeps free of page content. The
// failure's free-text message is still never shown.
//
// **Nothing says how a control was found (t426).** The producer's
// `expected`/`actual` pass through the model-facing screen
// (`../../llm/model-facing/failure-text.ts`): none for a failure about
// finding the step's target, and otherwise only a text with no locator, score
// or word for the finding in it. The model names elements by handle only.
//
// **A failed check says what it waited for (t368).** A failed wait or assert
// adds what it waited for, whether the domain found that text hidden or absent,
// the visible text most like it, and that a check which only confirms the act
// before it is not needed (`./check-step.ts`, from lane A round 7). The
// snippets are page text the extension screened by its sensitive-value rules
// before they left the browser, bounded again here.
//
// **A step says what it got past (t378).** A refusal the run waited out and
// tried again is no longer folded into `attempts: 2` alone: the step lists it
// under `absorbed` (`./absorbed.ts`), and the paces the run learned from a site
// asking it to slow down are said once under `paces`.
//
// **A control still on the page says so (t420).** A step that could not find
// its control where it was saved, where the domain measured one like it still
// on the page, says that plainly, that the script need not change, and is
// retryable (`./target-on-page.ts`); the trial gate reads its
// `targetOnPage` to tell the model to test again rather than look for it.
//
// **A control on the page but not shown says so (t661).** Where the domain
// measured the step's control on the page but not shown, the step says that,
// and that a step before it must show it, never that it is right and to test
// again (`./target-on-page.ts`, `targetNotShown`).
//
// **A step says what the run closed over the page, and by which control (t470).**
// A layer the client closed while a step ran -- a slow-down notice, a
// promotion -- is listed under `interruptions`, with the handle of the way out
// it pressed when the domain could name it (`./interruptions.ts`), so a
// dismissing step is written against that control and no look-alike.
//
// **A refused step says what its node refused (t489, F3).** A failed step lists
// `issues`, its node's own codes with the field refused and the names it can
// use where the node gives them (`./step-issues.ts`), and its `happened` says
// the step was refused as written rather than that its node cannot run
// (`./happened.ts`). Lane D round 13 (`run-mv66sc3c-c47e74b8`) resubmitted one
// script three times because the feedback said only the latter.
//
// **A read says what it saw and kept (t466).** A judged trial lists each list
// read with the rows it saw, kept and each condition rejected (`./reads.ts`).
// A read that kept no rows is a valid ending -- the loop over it ran no passes,
// which the executor no longer fails as unvisited steps
// (`../../executor/graph-navigation/zero-pass-loop.ts`) -- and is said as one,
// never as a fault in the Flow's connections.
//
// **What was stored names the rows the saved answer's processing dropped
// (t493).** Live run `run-mv6bg8d8-1a461436`'s `recordOutput.process.where`
// left out rows the request asked for, and the feedback said only how many rows
// were stored. A judged trial's `stored.processedOut` names, per processing
// condition, the rows it alone left out (`./processed-out.ts`).
//
// **A failed run says what its reads kept too, and blames no wiring a loop
// with no passes explains (t474).** Lane D round 9 (`run-mv5q4j2n-25784472`,
// revs 5 to 15) split one condition that accepts either form into two that
// must both hold, so its listing kept 0 of 8 rows. Seven trials were failed
// `executor.graph.unvisited_nodes` (the exemption above did not yet hold on
// the compiled graph), and each was told only "check the Flow's connections",
// with no `reads`: the model rewired its loop instead of fixing the condition.
// An execution-failed trial now carries the same read account a judged one
// does (`reads`, from the run's own read accounts), and its graph ending reads
// the run's loops: where every step it never reached lies inside a loop that
// ran no passes, it says so and does not ask for the connections to change;
// where a loop ran no passes and some other step was not reached, it says the
// loop's steps are not the ones owed.
//
// **A split judge shows both readings (t477).** Lane C round 10
// (`run-mv5uu9g1-9d80deea`, trial of rev 3) was judged by two calls that split:
// one said no, reading the start view's pagination as the read's page; the
// other said yes, reading "14 of 14 results" and no pagination in the end view.
// Only the no reached the model, which then hunted for pages that did not
// exist. An unsure trial whose calls split now carries the yes's reading too
// (`answeredReading`), beside the no's (`unconfirmedReading`), with a note
// saying neither was confirmed and how to weigh them. Where the other call
// gave no reading of a defect -- it could not tell, as in lane C round 11
// (`run-mv5yaapy-8c34bf34`, trial 3) -- the note names only the yes's reading
// and says the other named no defect, rather than a no it does not carry (t480).
//
// **A read that paged says how its paging ended (t498).** Live run
// `run-mv6ff44s-01def7f6`, trial 1: one judge said no because the read "stopped
// after page 5" while the listing went on, which Core's own read account -- the
// list ended, the step moving it on found no page after page 5 -- contradicted.
// The judges were shown that account; the model was not, took the no's reading,
// invented a cause and chased it. Each read that paged, or was written to, now
// carries `pagesRead`, its closed `stop` word and `paging`, the very sentence
// the judges are shown (`automationStudioResultSummaryWithPagingWords`), and
// the feedback says once (`pagingNote`), and a split's note again, that this
// record stands against a reading about pages. The judges' own copy is
// result-verification's and is unchanged.
//
// **A yes Core held is carried as a fact (t611).** A `not_judged` whose every
// judge call answered yes, Core holding that yes for the exclusion evidence it
// lacked, carries `yesUnconfirmed: true` beside `why`
// (`AutomationStudioBuildTestVerdict`). The subflow trial gate reads it to tell
// a builder not to rewrite what the judges accepted
// (`../../flow-bootstrap/subflow-candidate/subflow-trial-gate.ts`); before, it
// matched the words of `why`. Every other `not_judged` is as it was.
//
// **A held yes that advised a change says so, with its reading (t636).** A yes
// that said the Flow needs a change (`patchNeeded`) and lacked its exclusion
// evidence is held, never a no (`../../result-verification/verdict/`); the
// judge's `not_judged` then carries `changeAdvised` and that yes's
// `answeredReading`, with the change it named in `advice`. The feedback says
// it as `changeAdvised` -- Core's code first, then Core's short words -- beside
// `answeredReading`, so the builder can weigh the change instead of seeing a
// bare not-judged. It is never `yesUnconfirmed`: the judge did not accept the
// Flow as it is. Without the field the feedback is as it was.
//
// **A reading Core's record wholly refutes shows what it observed, never its
// advice (t687).** A8 cost round `run-mvblov2i-abb7d82e`: a no's reading came
// labelled "contradicted by Core's record", and the builder followed its advice
// anyway, dropping a condition the request asks for. A judged no's `advice`,
// and an unsure's `unconfirmedReading.advice`, now leave out each call's part
// whose label says Core's record wholly refutes that reading, saying so in its
// place (`automationStudioResultAdviceShown`,
// `../../result-verification/agreement/refuted-labelled.ts`); its `observed`
// is shown as it was, with Core's findings in its label. A reading Core refutes
// in part, and every other, is shown as it was.
//
// **A yes says whether the converse question confirmed it (t692).** A judged
// yes carries the judge's `firstAskConfirmed` (t691: its confirming call asked
// the converse, each stored row against the request's words, and both said
// yes), the fact the builder's gate reads for a read Core flagged as keeping
// every item it saw (`../../flow-bootstrap/subflow-candidate/subflow-trial-gate.ts`).
//
// **A read of one part of a list that goes on says so (F8).** Live run
// `run-mveaaqxn-d0be9888`: a judged-no trial's read saw 5 items of a longer list
// and kept 1; the feedback said only `result.counts_look_right`, and three
// revisions repeated the read. Where a read that was not asked to page saw its
// list go on past it, its entry carries `listContinues`, Core's sentence naming
// its step (`../../result-verification/read-account/list-continues.ts`), under
// every verdict; and a no says `result.read_list_continues` in place of the
// counts looking right, with the fix line naming the step. A read whose list
// ended is said as it was.
//
// **A run longer than the listing still names the step it stopped at (S5).**
// Social rerun round 4 (`run-mvgw3ve5-294881b5`, 0089): a repeat over 17 rows
// took 86 steps, the feedback listed the first 40, and the step that stopped the
// run was never shown. A run whose steps do not fit the model-view allowance
// (`runtime/model-presentation/view-allowance.ts`; every step is listed while
// they do) now lists the first steps that fit and then the last step it ran, with its
// real step number and what it said; `stepsLeftOut` counts the steps between them, and
// `stepsLeftOutSaid` says so in words.
//
// **What was stored also names the answer set's rows (t752).** `stored.rows`
// sums every record set the run stored, a working read's included. A trial
// that stored a few wrong answer rows beside a large unconditioned working set
// outnumbered a later trial whose answer was exactly right, and the repair was
// seeded from the earlier one. `stored.answerRows` is the row count of the set
// the Flow answers with: the set written by the run's last storing step, in run
// order (`flowShape`), or the last set listed where the run order names none.
//
// **Beside a noted list of values, the mark to test instead (t790).** Run
// `run-mvswewhy-e4e469d4`: both judges advised a literal list, Core's note said
// so, and the builder kept the list. Where the advice a no or an unsure carries
// has that note, the feedback says `rowMark`, Core's suggestion from the rows it
// holds (`./row-mark.ts`): the column of the read that marks the rows the listed
// values pick out, or, where none does, where to look in the read's structure.
//
// **Each judged item says whose finding it is (P5b).** A judged trial's feedback
// carries `provenance`, a map from each field it holds to `judge_said` (a judge's
// reading, which can be mistaken: `judge`, `unconfirmedReading`,
// `answeredReading`) or `core_found` (Core's own finding in its record, which
// stands: `findings`, `fix`, `checked`, `rowMark`, `why`, `doubtContradicted`,
// `changeAdvised`). A no Core made itself, with no judge asked (a computed fact
// that fails, its standing-no record marked `source: "core"`), has even its
// `judge` fields `core_found`. Only the fields present are listed; a yes and an
// execution failure carry none.
//
// **A step a pass never ran is said, per pass (t796).** Run
// `run-mvtdn37t-e1e4d0a7` wrote its act step `only after:` an optional step whose
// control was absent on every pass, so a guard went past the act on all 21
// passes, and the step list, which names each step that ran, never named it.
// `notRun` lists, from the trial's act ledger (`./act-ledger.ts`, `./not-run.ts`),
// each step a guard routed past and each lasting step a pass never reached:
// its node, label, why (`guarded`, with the guard step's label as `after`, or
// `unreached`), the passes it was not run on and of how many (absent outside a
// repeat), whether it does a lasting act, and Core's sentence
// (`../../executor/step-skip/not-run-said.ts`), which for a lasting step says
// that what it does was not done. Every one is listed while they fit the
// allowance; past it `notRunLeftOut` counts the rest. A trial whose every step ran says nothing.
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioFlowArtifact, AutomationStudioFlowNode } from "../../../../flows/authoring/model/index.ts";
import { automationStudioZeroPassLoopBodies } from "../../../../engine/automation/graph-navigation/index.ts";
import { automationStudioStepNotRunSaid } from "../../executor/step-skip/index.ts";
import type { AutomationStudioGraphExecutionTrace, AutomationStudioNodeAttemptTrace } from "../../executor/index.ts";
import type { AutomationStudioCandidateTrialVerdict } from "../../../../runtime/flow-authoring/bootstrap/candidate/index.ts";
import { automationStudioAttemptSettled } from "../../../../runtime/adaptation/flow-change/index.ts";
import { automationStudioModelFacingFailureText } from "../../../../runtime/llm/model-facing/index.ts";
import { automationStudioResultAdviceShown } from "../../../../runtime/result-verification/agreement/index.ts";
import { AUTOMATION_STUDIO_RESULT_REPAIR_FINDING_CODES, automationStudioResultReadListContinues, automationStudioResultSummaryWithPagingWords, type AutomationStudioBuildTestVerdict, type AutomationStudioResultReadAccount, type AutomationStudioRunResultSummary } from "../../../../runtime/result-verification/index.ts";
import { MODEL_VIEW_ALLOWANCE_TOKENS, MODEL_VIEW_LEFT_OUT_SAID_TOKENS, modelViewAllowance, modelViewFirst, modelViewFirstAndLast, modelViewLeftOutSaid, modelViewTokens, type ModelViewAllowance } from "../../../../runtime/model-presentation/index.ts";
import { automationStudioTrialAbsorbedFeedback } from "./absorbed.ts";
import { automationStudioTrialActLedger } from "./act-ledger.ts";
import { automationStudioTrialCheckStepFeedback } from "./check-step.ts";
import { automationStudioTrialExecutedSteps } from "./executed-steps.ts";
import { automationStudioTrialFailureHappened } from "./happened.ts";
import { automationStudioTrialInterruptions } from "./interruptions.ts";
import { automationStudioTrialNotRun } from "./not-run.ts";
import { automationStudioTrialProcessedOutFeedback } from "./processed-out.ts";
import { automationStudioTrialReadsFeedback } from "./reads.ts";
import { automationStudioTrialRowMark } from "./row-mark.ts";
import { automationStudioTrialStepControl } from "./step-control.ts";
import { automationStudioTrialStepIssues } from "./step-issues.ts";
import { automationStudioTrialTargetOnPage } from "./target-on-page.ts";

/** The handle the domain named each pressed way out by, keyed by the client's reference (`./interruptions.ts`). */
type WayOutHandles = Readonly<Record<string, string>>;

/** How to weigh a split's readings, said after which readings it carries (header, t477). */
const WEIGH_NOTE = "a start view is the page before the Flow's first step, and a list read ran on the page its own steps reached. ";

/** What the model is told when one judge call said no and the other yes (header, t477). */
const SPLIT_NOTE = "The two judge calls disagreed and neither was confirmed: unconfirmedReading is what the call that said no compared, answeredReading what the call that said yes compared. "
  + `Weigh each by the evidence it names against this trial's own reads, steps and stored rows: ${WEIGH_NOTE}`
  + "Change the Flow only for what that evidence supports; where it supports the yes, test this same revision again.";

/**
 * What the model is told when one call said yes and the other gave no reading
 * of a defect (header, t480): it could not tell, or said no without saying what
 * was wrong. Lane C round 11 (`run-mv5yaapy-8c34bf34`, trial 3) split unknown
 * against yes, and the note spoke of a no and an `unconfirmedReading` the
 * feedback did not carry.
 */
const UNREAD_SPLIT_NOTE = "The two judge calls disagreed and neither was confirmed: answeredReading is what the call that said yes compared; the other call named no defect, so it gives no evidence to weigh. "
  + `Weigh answeredReading by the evidence it names against this trial's own reads, steps and stored rows: ${WEIGH_NOTE}`
  + "Where that evidence supports it, test this same revision again; change the Flow only for a defect that evidence shows.";

/** Added to a split's note when one call's doubt about pages contradicts Core's record (t503, `run-mv6lgqi6-4bfab2e1`). */
const DOUBT_NOTE = " doubtContradicted is Core's record against the other call's doubt about pages: that doubt is no evidence against the Flow, so where answeredReading's evidence holds, test this same revision again rather than change the Flow's paging.";

/** Said instead when the yes's reading is not carried (a yes whose confirmation could not tell). */
const DOUBT_ALONE_NOTE = "One judge call said yes and the other could not tell. doubtContradicted is Core's record against the other call's doubt about pages: that doubt is no evidence against the Flow, so test this same revision again rather than change the Flow's paging.";

/** Said once when a read carries its paging account (header, t498). */
const PAGING_NOTE = "Each read's pagesRead, stop and paging are Core's own record of how that read's paging ended, the same words the judges were shown: a judge's reading that says otherwise about pages is mistaken, so weigh it by that record, never change the Flow's paging on the reading alone.";

/** Added to a split's note when a read carries its paging account (header, t498). */
const PAGING_SPLIT_NOTE = " Where a reading speaks of pages, each read's paging is Core's own record of how its paging ended, and it stands against that reading.";

/** Core's code and words for a held yes that advised a change (header, t636). Generic words. */
const CHANGE_ADVISED = Object.freeze({
  code: "candidate.trial_yes_change_advised",
  said: "A judge call said this trial does what was asked but also that the Flow needs a change, and Core held that yes because it did not quote the request's words for the rows a condition left out. "
    + "answeredReading is what that call compared, and its advice the change it named. Weigh that advice against this trial's own reads, steps and stored rows: make the change where that evidence supports it; otherwise test this same revision again."
});

/** Whose finding a feedback field is (header, P5b). */
type Provenance = "judge_said" | "core_found";

/** `feedback` with `provenance` for each field of `claims` it holds (header, P5b). */
function withProvenance(feedback: JsonObject, claims: Record<string, Provenance>): JsonObject {
  const held: JsonObject = {};
  for (const [field, whose] of Object.entries(claims)) if (feedback[field] !== undefined) held[field] = whose;
  return { ...feedback, provenance: held };
}

/** A trial's verdict for the model, from the judge's verdict on the trial run. */
export const automationStudioCandidateTrialFeedback = Object.freeze({
  /** The run did not reach its end: no judge was asked. `reads` are the run's own read accounts, as a judged trial's summary carries them. */
  executionFailed(input: { code: string; trialRunId?: string | undefined; trace?: AutomationStudioGraphExecutionTrace | undefined; graph?: AutomationStudioFlowArtifact | undefined; start: string; wayOuts?: WayOutHandles; reads?: readonly AutomationStudioResultReadAccount[] | undefined }): { verdict: AutomationStudioCandidateTrialVerdict; feedback: JsonObject } {
    const graphFailure = input.trace?.failure?.code;
    const graphEnding = graphFailure === "executor.graph.unvisited_nodes"
      ? unvisitedEnding(graphFailure, input.trace, input.graph)
      : graphFailure === "executor.graph.unmatched_route"
        ? { code: graphFailure, happened: "The last step chose a route with no matching outgoing edge.", instruction: "Connect the step's settled route to the intended next step, then resubmit and test the new revision." }
        : undefined;
    // What each list read saw, kept and rejected, as a judged trial says it (`./reads.ts`).
    // With how each read's paging ended, in the judges' words (header, t498).
    // And a read of one part of a list that goes on past it says so (header, F8).
    const reads = withContinuation(withPaging(automationStudioTrialReadsFeedback(input.reads, input.graph), input.reads), input.reads);
    return { verdict: "execution_failed", feedback: { code: input.code, ...(input.trialRunId ? { trialRunId: input.trialRunId } : {}), start: input.start, ...(graphEnding ? { graphEnding } : {}), ...(reads.length ? { reads, ...pagingNote(reads) } : {}), ...steps(input.trace, input.graph, input.wayOuts) } };
  },

  /** The judge's verdict, read as the trial gate's. */
  judged(input: { verdict: AutomationStudioBuildTestVerdict; summary: AutomationStudioRunResultSummary; trialRunId: string; trace?: AutomationStudioGraphExecutionTrace | undefined; graph?: AutomationStudioFlowArtifact | undefined; start: string; wayOuts?: WayOutHandles }): { verdict: AutomationStudioCandidateTrialVerdict; code?: string; feedback: JsonObject } {
    const judged = input.verdict;
    // What each list read saw, kept and rejected: a read that kept no rows is said as a valid outcome of its conditions (`./reads.ts`, t466).
    // With how each read's paging ended, in the judges' words, so a reading about pages can be held to it (header, t498).
    // And a read of one part of a list that goes on past it says so (header, F8).
    const reads = withContinuation(withPaging(automationStudioTrialReadsFeedback(input.summary.reads, input.graph), input.summary.reads), input.summary.reads);
    const paged = reads.some((read) => read.paging !== undefined);
    // The rows the saved answer's processing alone left out, by label (`./processed-out.ts`, t493).
    const processedOut = automationStudioTrialProcessedOutFeedback(input.summary);
    // With the answer set's rows beside every set's sum (header, t752).
    const answerRows = answerSetRows(input.summary);
    const stored: JsonObject = { rows: input.summary.totalRecordCount, ...(answerRows !== undefined ? { answerRows } : {}), refused: input.summary.totalRefusedCount, missingRequired: input.summary.totalRowsMissingRequired, ...(processedOut ? { processedOut } : {}) };
    const common: JsonObject = { trialRunId: input.trialRunId, start: input.start, stored, ...(reads.length ? { reads, ...pagingNote(reads) } : {}), ...steps(input.trace, input.graph, input.wayOuts) };
    // Whether the yes was confirmed by the converse question (t691), the fact a gate's row check reads (t692).
    if (judged.verdict === "yes") return { verdict: "yes", feedback: { ...common, judge: "The trial was judged twice to do what the instruction asks.", ...(judged.firstAskConfirmed !== undefined ? { firstAskConfirmed: judged.firstAskConfirmed } : {}) } };
    if (judged.verdict === "no") {
      // A read of one part of a list that goes on is said as that, never as counts that look right (header, F8).
      const findings = continuedNo(judged.findings, judged.fix, input.summary.reads);
      const advice = automationStudioResultAdviceShown(judged.advice);
      // The mark to test in place of a noted list of values (header, t790).
      const rowMark = automationStudioTrialRowMark(advice, input.summary);
      const whose: Provenance = judged.standingNo?.source === "core" ? "core_found" : "judge_said";
      return { verdict: "no", code: "candidate.trial_judged_no", feedback: withProvenance({ ...common, code: "candidate.trial_judged_no", judge: compact({ expected: judged.expected, observed: judged.observed, advice, stillAchievable: judged.stillAchievable }), ...(rowMark ? { rowMark } : {}), ...findings, ...(judged.checked?.length ? { checked: [...judged.checked] } : {}) },
        { judge: whose, findings: "core_found", fix: "core_found", checked: "core_found", rowMark: "core_found" }) };
    }
    if (judged.verdict === "unknown") {
      const split = judged.answeredReading !== undefined;
      // A doubt about pages Core's record contradicts, in Core's words, and how to weigh it (t503).
      const doubt = judged.doubtContradicted;
      const advice = judged.unconfirmedReading ? automationStudioResultAdviceShown(judged.unconfirmedReading.advice) : undefined;
      // The mark to test in place of a noted list of values (header, t790).
      const rowMark = automationStudioTrialRowMark(advice, input.summary);
      return { verdict: "unsure", code: "candidate.trial_unconfirmed", feedback: withProvenance({ ...common, code: "candidate.trial_unconfirmed", why: judged.why, ...(judged.unconfirmedReading ? { unconfirmedReading: compact({ ...judged.unconfirmedReading, advice }) } : {}), ...(rowMark ? { rowMark } : {}),
        ...(doubt ? { doubtContradicted: doubt } : {}),
        ...(split ? { answeredReading: compact({ ...judged.answeredReading }), readings: (judged.unconfirmedReading ? SPLIT_NOTE : UNREAD_SPLIT_NOTE) + (paged ? PAGING_SPLIT_NOTE : "") + (doubt ? DOUBT_NOTE : "") } : doubt ? { readings: DOUBT_ALONE_NOTE } : {}) },
        { why: "core_found", unconfirmedReading: "judge_said", answeredReading: "judge_said", rowMark: "core_found", doubtContradicted: "core_found", readings: "core_found" }) };
    }
    // A not_judged whose every judge call answered yes, Core holding the yes, says so as a field a gate reads (header, t611).
    // A held yes that advised a change, with that yes's reading and the change it named (header, t636).
    const advised = judged.changeAdvised ? { changeAdvised: { ...CHANGE_ADVISED }, ...(judged.answeredReading ? { answeredReading: compact({ ...judged.answeredReading }) } : {}) } : {};
    return { verdict: "not_judged", code: "candidate.trial_not_judged", feedback: withProvenance({ ...common, code: "candidate.trial_not_judged", why: judged.why, ...(judged.yesUnconfirmed ? { yesUnconfirmed: true } : {}), ...advised },
      { why: "core_found", changeAdvised: "core_found", answeredReading: "judge_said" }) };
  }
});

/**
 * The rows of the set the Flow answers with (header, t752): the set whose
 * latest writing step ran last, by the run order; where no set's step is in it,
 * the last set listed. Undefined when the run stored no set.
 */
function answerSetRows(summary: AutomationStudioRunResultSummary): number | undefined {
  const order = new Map(summary.flowShape.map((step, index) => [step.nodeId, index]));
  let answer: { at: number; rows: number } | undefined;
  for (const set of summary.recordSets) {
    const at = Math.max(-1, ...(set.processing?.passes ?? []).map((pass) => order.get(pass.node) ?? -1));
    if (!answer || at >= answer.at) answer = { at, rows: set.recordCount };
  }
  return answer?.rows;
}

/**
 * Each read's feedback with how its paging ended, for a read that paged or was
 * written to: its page count, its closed stop word and the judges' own
 * sentence (header, t498). `told` is `reads` said one for one, in order
 * (`./reads.ts`). A read that never pages is left as it was.
 */
function withPaging(told: JsonObject[], reads: readonly AutomationStudioResultReadAccount[] | undefined): JsonObject[] {
  if (!reads?.length) return told;
  // Only the reads are read; the rest of a summary is the shape the sentence's maker takes.
  const worded = automationStudioResultSummaryWithPagingWords({ schemaVersion: "automation-studio.run-result-summary.v1", totalRecordCount: 0, totalRefusedCount: 0, totalRowsMissingRequired: 0, recordSetCount: 0, recordSets: [], flowShape: [], withheld: false, reads: [...reads] }).reads ?? [];
  return told.map((entry, index) => {
    const read = reads[index];
    const paging = (worded[index] as { paging?: unknown } | undefined)?.paging;
    if (!read || typeof paging !== "string" || !pages(read)) return entry;
    return { ...entry, pagesRead: read.pagesRead, ...(read.stop !== undefined ? { stop: read.stop } : {}), paging };
  });
}

/** Each read's feedback with Core's sentence for a read of one part of a list that goes on past it (header, F8); `told` is `reads` one for one. */
function withContinuation(told: JsonObject[], reads: readonly AutomationStudioResultReadAccount[] | undefined): JsonObject[] {
  return told.map((entry, index) => {
    const read = reads?.[index];
    const continued = read ? automationStudioResultReadListContinues(read) : undefined;
    return continued ? { ...entry, listContinues: continued.said } : entry;
  });
}

/**
 * A no's findings and fix lines (header, F8): where a read of one part of a list
 * saw it go on, `result.read_list_continues` stands in place of
 * `result.counts_look_right`, once, and each such read's fix line, naming its
 * step, follows the no's own. Otherwise as the no carried them.
 */
function continuedNo(findings: readonly string[], fix: readonly string[] | undefined, reads: readonly AutomationStudioResultReadAccount[] | undefined): { findings?: string[]; fix?: string[] } {
  const codes = AUTOMATION_STUDIO_RESULT_REPAIR_FINDING_CODES;
  const lines = (reads ?? []).flatMap((read) => automationStudioResultReadListContinues(read)?.fix ?? []);
  const said = lines.length ? [...new Set([...(findings.includes(codes.countsLookRight) ? [] : [codes.readListContinues]), ...findings.map((code) => (code === codes.countsLookRight ? codes.readListContinues : code))])] : [...findings];
  const fixes = [...(fix ?? []), ...lines.filter((line) => !(fix ?? []).includes(line))];
  return { ...(said.length ? { findings: said } : {}), ...(fixes.length ? { fix: fixes } : {}) };
}

/** Whether a read paged, or was written to: more than one page, a stop word, a loop's passes, or paging authored. */
function pages(read: AutomationStudioResultReadAccount): boolean {
  return read.pagesRead > 1 || read.stop !== undefined || read.keptPerPage !== undefined || read.paginates === true;
}

/** The note that the paging record stands, once, when any read carries one (header, t498). */
function pagingNote(reads: readonly JsonObject[]): JsonObject {
  return reads.some((read) => read.paging !== undefined) ? { pagingNote: PAGING_NOTE } : {};
}

/**
 * Why a run that reached a terminal step left steps behind, and what to change
 * (header). The steps it never reached are the Flow's nodes no attempt ran;
 * those inside a loop that ran no passes are the loop's body
 * (`automationStudioZeroPassLoopBodies`).
 */
function unvisitedEnding(code: string, trace: AutomationStudioGraphExecutionTrace | undefined, graph: AutomationStudioFlowArtifact | undefined): JsonObject {
  const attempts = trace?.attempts ?? [];
  const emptyLoops = graph ? new Set(automationStudioZeroPassLoopBodies(graph, attempts)) : new Set<string>();
  if (!emptyLoops.size) {
    return { code, happened: "The run reached a terminal step while required graph nodes remained unvisited.", instruction: "Check the Flow's connections and required steps. Continue to those steps, or use an explicit End only where the instruction is complete. This is a graph-level failure; no displayed successful step needs retrying." };
  }
  const ran = new Set(attempts.map((attempt) => attempt.nodeId));
  const notReached = (graph?.nodes ?? []).filter((node) => !ran.has(node.id));
  if (notReached.every((node) => emptyLoops.has(node.id))) {
    return { code, happened: "The run ended with steps it never reached, and every one of them is inside a loop that ran no passes: the list the loop walks had no rows.",
      instruction: "A loop that runs no passes is a valid ending, not a fault in the Flow's connections: do not rewire it. If the request wants rows the list did not keep, a condition of the read that made the list is wrong; reads says what each read kept and what each condition rejected." };
  }
  return { code, happened: "The run reached a terminal step while required graph nodes remained unvisited. A loop in this run ran no passes, because the list it walks had no rows; the steps inside it are not the ones the run still owed.",
    instruction: "Check the connections to the steps outside that loop that the run never reached. Continue to those steps, or use an explicit End only where the instruction is complete. No displayed successful step needs retrying." };
}

/**
 * Each step that ran, in order: its definition, the control it acted on, its
 * final status, how many attempts it took, what it absorbed on the way
 * (`./absorbed.ts`) and, for a failure, what happened. Then the paces the run
 * learned, once each, and the steps a pass never ran (header, t796).
 */
function steps(trace: AutomationStudioGraphExecutionTrace | undefined, graph: AutomationStudioFlowArtifact | undefined, wayOuts: WayOutHandles | undefined): JsonObject {
  const ran = automationStudioTrialExecutedSteps(trace?.attempts ?? []);
  if (!ran.length) return { steps: [] };
  const nodes = new Map((graph?.nodes ?? []).map((node) => [node.id, node]));
  // One step's entry. Its words draw in order on `allowance`; the entries are then fitted to the section's one allowance below (header, t1131 finding 11).
  const entryOf = (index: number, allowance: ModelViewAllowance): JsonObject => {
    const { attempt, attempts, absorbed, pass } = ran[index]!;
    const node = nodes.get(attempt.nodeId);
    const failure = attempt.failure;
    const control = automationStudioTrialStepControl(node, attempt, allowance);
    // A control the step could not find where it was saved, though the domain measured one like it on the page (t420).
    const onPage = failure && !attempt.stateHeld ? automationStudioTrialTargetOnPage({ step: index + 1, node, control, attempt, earlier: absorbed.map((entry) => entry.failed), allowance }) : undefined;
    const step = compact({
      step: index + 1, definitionId: attempt.definitionId, label: node?.label, control, status: automationStudioAttemptSettled(attempt).status,
      attempts: attempts > 1 ? attempts : undefined,
      ...(attempt.skipped ? { skipped: skippedSaid(attempt.skipped) } : {}),
      // Done, though its try failed: the page already showed what the step does (`stateHeld`).
      ...(attempt.stateHeld ? { stateHeld: "The step's try failed, but the page already showed what the step does, so the run went on without doing it again." } : {}),
      failureCode: failure?.code, happened: failure ? automationStudioTrialFailureHappened(failure.category, failure.code) : undefined,
      ...(failure ? automationStudioModelFacingFailureText(failure) : {})
    });
    // What the step's own node said was wrong with it: codes, the field refused and the names it can use (`./step-issues.ts`, t489).
    const issues = failure && !attempt.stateHeld ? automationStudioTrialStepIssues(attempt.outputs, allowance) : [];
    // What the run closed over the page while the step ran, and the handle of the way out it pressed when the domain named one (t470).
    // A layer the domain marks as opened by this run is said as the nearest earlier step's that acted (t661).
    const interruptions = automationStudioTrialInterruptions([...absorbed.map((entry) => entry.failed), attempt], wayOuts, openerBefore(ran, index), allowance);
    const told = { ...step, ...(issues.length ? { issues } : {}), ...(absorbed.length ? { absorbed: automationStudioTrialAbsorbedFeedback({ absorbed, pass, targetOnPage: onPage?.targetOnPage === true, targetNotShown: onPage?.targetNotShown === true, targetOtherRecord: onPage?.targetOtherRecord === true, allowance }) } : {}), ...(interruptions.length ? { interruptions } : {}) };
    // A step whose state already held is done: no retry or check advice for a failure the run went past.
    return failure && !attempt.stateHeld ? { ...told, retryable: failure.retryable === true, ...automationStudioTrialCheckStepFeedback(node, attempt, allowance), ...onPage } : told;
  };
  const entries = ran.map((_, index) => entryOf(index, modelViewAllowance()));
  // Every step is listed while they fit the model-view allowance beside `notRun` and the sentence that may say what was left out; past it, the first steps that fit and always the step the run stopped at, by its real number, shortened to fit when it alone is too large (header, S5, t1131 finding 11).
  const notRun = notRunOf(trace, graph);
  const room = Math.max(0, MODEL_VIEW_ALLOWANCE_TOKENS - modelViewTokens(notRun) - MODEL_VIEW_LEFT_OUT_SAID_TOKENS);
  const last = ran.length - 1;
  const { shown, leftOut, lastLeftOut } = modelViewFirstAndLast(entries, room, modelViewTokens, (_, tokens) => shortenedEntry(entryOf, last, tokens));
  const paces = learnedPaces(trace, nodes);
  return {
    steps: shown,
    ...(leftOut ? { stepsLeftOut: leftOut, stepsLeftOutSaid: modelViewLeftOutSaid(leftOut, "steps between the first listed and the last one") } : {}),
    ...(lastLeftOut ? { lastStepLeftOutSaid: `The step the run stopped at, step ${ran.length}, is too large to show within the allowance for this view (an estimated ${MODEL_VIEW_ALLOWANCE_TOKENS} tokens).` } : {}),
    ...(paces.length ? { paces } : {}),
    ...notRun
  };
}


/**
 * The step the run stopped at, made to fit `tokens`: built again with what is left of the allowance once the
 * entry's own bookkeeping is paid; where its own fields alone are too large, only its number, status and code.
 */
function shortenedEntry(entryOf: (index: number, allowance: ModelViewAllowance) => JsonObject, index: number, tokens: number): JsonObject {
  const own = modelViewTokens(entryOf(index, modelViewAllowance(0)));
  // A text drawn once can be printed twice in one entry (a quote of it beside the field), so the share is halved until the entry fits.
  for (let share = Math.max(0, tokens - own); share > 0; share = Math.floor(share / 2)) {
    const rebuilt = entryOf(index, modelViewAllowance(share));
    if (modelViewTokens(rebuilt) <= tokens) return rebuilt;
  }
  const whole = entryOf(index, modelViewAllowance(0));
  return compact({ step: index + 1, status: whole.status as string | undefined, failureCode: whole.failureCode as string | undefined, said: "The step's details were too large to show within the allowance for this view." });
}

/** Each step a guard routed past, or a lasting step a pass never reached, with Core's sentence (header, t796); nothing when every step ran. */
function notRunOf(trace: AutomationStudioGraphExecutionTrace | undefined, graph: AutomationStudioFlowArtifact | undefined): JsonObject {
  const notRun = automationStudioTrialNotRun(automationStudioTrialActLedger(trace, graph));
  if (!notRun.length) return {};
  const entries = notRun.map(({ nodeId, label, reason, after, passes, of, lasting }) => ({
    nodeId, label, reason, ...(after !== undefined ? { after } : {}), passes: [...passes], ...(of !== undefined ? { of } : {}), lasting,
    said: automationStudioStepNotRunSaid({ reason, after, passes, of, lasting })
  }));
  const { shown, leftOut } = modelViewFirst(entries);
  return { notRun: shown, ...(leftOut ? { notRunLeftOut: leftOut, notRunLeftOutSaid: modelViewLeftOutSaid(leftOut, "steps a pass did not run") } : {}) };
}

/** The number of the nearest step listed before `index` that acted: it succeeded, and was neither skipped nor done by state. */
function openerBefore(ran: ReturnType<typeof automationStudioTrialExecutedSteps>, index: number): number | undefined {
  for (let earlier = Math.min(index, ran.length) - 1; earlier >= 0; earlier -= 1) {
    const { attempt } = ran[earlier]!;
    if (attempt.status === "succeeded" && !attempt.skipped && !attempt.stateHeld) return earlier + 1;
  }
  return undefined;
}

/**
 * Why a step was passed over, in one sentence. A step that does a lasting act
 * and was passed over says the act was not done, never only that it was
 * skipped (r4b F4, `../../executor/step-skip/act-not-done.ts`).
 */
function skippedSaid(skipped: NonNullable<AutomationStudioNodeAttemptTrace["skipped"]>): string {
  if (skipped.reason === "already_in_state") return "Its control already showed the asked state, so it was not pressed.";
  if (skipped.reason !== "target_absent") return "The page was already at another step, so the run went on from there.";
  return skipped.notDone
    ? "Its control was not on the page, so the step was skipped and what it does was not done. If the instruction asks for it, the step must not be optional."
    : "Its control was not on the page, so the step was skipped.";
}

/** Each pace the run learned from a site asking it to slow down, with the step it holds, said once. */
function learnedPaces(trace: AutomationStudioGraphExecutionTrace | undefined, nodes: ReadonlyMap<string, AutomationStudioFlowNode>): JsonObject[] {
  return (trace?.pace ?? []).filter((pace) => pace.learnedMs !== undefined).map((pace) => {
    const node = nodes.get(pace.nodeId);
    return compact({ definitionId: node?.definitionId, label: node?.label, control: automationStudioTrialStepControl(node, undefined), paceMs: pace.paceMs,
      said: `The run learned to start this step at most once every ${(pace.paceMs / 1_000).toFixed(1)} s after the site asked it to slow down${pace.raisedCount > 1 ? ` ${pace.raisedCount} times` : ""}, and held every later pass to it.` });
  });
}

function compact(value: Record<string, string | number | undefined>): JsonObject {
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string | number] => entry[1] !== undefined && entry[1] !== ""));
}
