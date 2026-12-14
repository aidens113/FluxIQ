// A `complete` decision, checked against what the attempt really got (plan D9): the Flow-less
// judge in place of a Flow's test. Order, each stopping there:
//
//   nothing at all to judge            refused, no model call: no row, no act, no answer, and no state a
//                                      replay found already shown for something to check (`./states-held.ts`, t1130)
//   rows asked for, no read run        refused, no model call: rows come only from a read
//   the same evidence as the last no   refused, no model call: new evidence is what it needs
//   the caller's check, where given    no model call (`./caller-check.ts`)
//     no                               refused with its reason, as a judge's no; the digest is kept
//     pass, judge not `always`         accepted, confirmed by the check, and the attempt is achieved
//   judge `off` and no check           taken as it is, unverified: the rounds end, nothing confirmed
//   a replay that ran as saved         accepted on its own record, no model call (`./replay-stands.ts`):
//                                      counted as one check, of the record; nothing is judged again
//   rows that cannot be the table      refused, no model call (`./asked-table.ts`, t1034): the request
//     the request names                names columns the rows hold nothing for, so no yes could stand
//   one judge call
//     yes                              accepted, and the attempt is achieved
//     no, unsure                       refused with the screened reason; the digest is kept
//     not judged                       refused, the digest not kept: no answer came back. Another in a row
//                                      waits first, longer each time, so no check is asked in a tight loop (t1131)
//     refused for a person to put      thrown as the refusal it is (a key rejected, an unknown model, a provider that
//     right                            said to come back later): the round ends and the run waits for them, as at a
//                                      decision (t1131)
//     refused by the purse             thrown, so the round ends as a budget-out
//
// **The caller's confirmation** (`confirm`, from `AutomationStudioAnswerFirstCallerOptions`;
// fluxnode-plan N4) is absent on a chat attempt, which is then exactly the judge alone. Its judge is
// `auto` (only where there is no check), `always` (after a passing check too) or `off`. A check's
// answer counts in `timesChecked` as a judge's does, since it is what a confirmed or refuted label
// stands on. `off` with no check takes the result unverified (`takenUnverified`), never confirmed:
// the shared contract lets only a confirmed result be `achieved` (`../attempt/ending.ts`).
//
// The summary is built from Core's records, never the model's: rows from the store, acts from
// the act record, the page from a fresh look, and whether a person's Run again started it. `answer`
// is the one thing of the model's, and it
// is marked as its words wherever it is shown. A judge emits nothing to the chat itself, so
// this says the check, start and end.
//
// **A refusal of the same evidence is free to the purse only in the judge's call.** The model's
// decision that sent it was a whole context, so `refusedAgain` counts them and the caller climbs
// the ladder on it (`../loop-signal/completion-refused-again.ts`). New evidence starts it again.
//
// **The same evidence is any the check already refused, not only the last.** Each refusal's digest
// is kept for the attempt. Run `run-mwa19obz-abd5d558` (0068-0078) completed four times over one
// unchanged page and one set of rows, with an answer, then without it, then without it again: the
// third matched the first, not the second, so it was judged again and paid for, and the ladder's
// count started over each time. Evidence that comes back after something else in between is still
// evidence already refused, and the words given are that refusal's.
//
// **A look after the acts is evidence (lane B, run-mw4dsh8i-3fb9dc39).** A check said unsure and
// named what it could not see; the model opened that page, searched it and found it, and every
// completion after was refused as the same evidence, because the summary held no look. So what the
// attempt's looks found after the first lasting act (`looked`, from Core's record of each call's
// answer, `../attempt/call-chain.ts`) is in the summary, and so in its digest: a look that found
// something new is new evidence, and the same look again is not. The judge is given every
// distinct look, each whole -- a look cut short is one a judge cannot take as seen (run-mwbkuxqt-c57f42cb:
// a line the read returned whole reached the judge only as a cut, so every check said unsure) -- and
// screened line by line as a judge's own words are, so a credential-shaped line never reaches the
// judge and the rest of what was found still does.
//
// **The judge sees everything the attempt did (t963; user, 2026-11-19: "the judge is supposed to see
// everything that happened during the run to get the final data, then make a judgement off that and
// the final data").** Run `run-mwo3dp11-a47a032d`'s 19 checks were each shown seven rows, one end page
// and the reads' labels, and refused right rows 14 times for what the attempt had done and they could
// not see: the site's own sort, where paging ended, a condition shown beside every kept row. So the
// summary carries the trail (`trail`): every call the attempt's chain answered, in order, each with the
// domain's whole answer, and every step a saved Flow's run made (`../attempt/call-chain.ts`,
// `../flow-run/flow-run.ts`, `runtime/result-verification/run-trail/`), held across a resume
// (`../trail/`). It is not in the digest itself: what in it bears on the result reaches the digest
// through the rows, the reads' accounts, the acts and the looks after an act, so a throwaway look
// between two identical completions is not new evidence (`summary-digest.ts` there).
//
// **A no says what it found wrong (t1011).** Run `run-mwug2xjw-41f62603` (0116-0131): a best result
// was judged no with a list of defects -- kept rows over the request's own limit, a column it asks
// about that no row held -- and the model was shown only the check's prose, whose last clause was
// about paging; it went back to looking for a next page it had already looked for. So a judge's no
// carries its screened defects and Core's check of the rows they name (`defects`, `checkedRows`,
// `runtime/result-verification/flow-less/judged-no-found.ts`) beside its words, and the words say
// what each kind of defect is fixed by (`./refused-words.ts`). The same evidence again is shown
// them again. A caller's own check and an unsure name no defects, so they read as before.
//
// **A no or an unsure says which columns the rows lack (t1032).** Run `run-mwv5m906-5e999159` (0081, 0094): the request
// named the columns of a table, the result was a read of another list with other columns, and two refusals said only
// the check's prose. Where the request's named columns (read sure) are not all held by the rows the check read, every
// refusal of a judge or a caller's check, and a refusal of the same evidence again, says which ones the rows lack and
// how a read of the asked table becomes the result (`./result-columns.ts`). These words refuse nothing themselves; the
// judge's yes over such rows is refused where it is weighed (`runtime/result-verification/cited-yes/records-yes.ts`).
//
// **Why the 0.8 yes at 0094 was held unsure (t1032).** Not for those rows. The judge's yes, no defects, came back
// through `runtime/result-verification/verdict/result-verdict.ts`, which holds any yes unsure while the summary's
// `evidenceProjection` names a gap (`semanticEvidenceMissing`). Every judge of that run, and all seven of
// run-mwuxd2v9-33928ea3, carried gaps the web domain's projector made for calls it did not recognise: each structure
// detection, and Core's own `core.set_result_processing` and `core.recall_result`. No act or read could clear them, so
// no yes could stand, and the model was told only "could not tell". Now the web projector reads a detection, Core never
// hands its own calls to a host (`runtime/result-verification/judge-evidence/core-call.ts`), a held yes says why
// (`flow-less/judge.ts`), and a yes over rows that are not the table the request names is refused, never taken (`records-yes.ts`).
//
// **Nothing that decides the verdict changed is compared by what the judge is shown (t1036, plan D14).** Runs
// `run-mwuxd2v9-33928ea3` (0163, 0182) and `run-mwv5m906-5e999159` (0081) paid a judge over a summary identical,
// as the judge is shown it, to one just refused: the digest hashed the page's raw reading, which is read afresh and
// never shown. `./deciding-digest.ts` says what now counts; the refusal of the same evidence is the stored no, its
// reasons and its defects, and no judge call. An unreadable judge reply is no refusal, so it is asked again as before.
//
// **Rows that cannot be the table asked for are refused before a judge (t1034,** `./asked-table.ts`): run-mwveg5ls-0266dfe0
// paid 11 judges over such rows, where a yes is refused anyway. A refusal of that evidence, so the same rows again are.

import type { AutomationStudioAttemptAct } from "@fluxiq/contracts/automation";
import type { JsonObject } from "../../../../../core/index.ts";
import { automationStudioAnswerFirstKeepBackJudge } from "../../../../../runtime/answer-first/attempt-purse/index.ts";
import { automationStudioLlmStepLogNote, type AutomationStudioLlmEvidenceCompletionCheck } from "../../../../../runtime/llm/index.ts";
import { AutomationStudioLlmProviderError } from "../../../../../runtime/models/failures/index.ts";
import { AutomationStudioLlmModelPacing, automationStudioLlmModelWait, automationStudioLlmModelWaitMs } from "../../../../../runtime/models/retry/index.ts";
import { automationStudioAnswerFirstRefusedRequest } from "../../../../../runtime/answer-first/keep-going/index.ts";
import { flowBootstrapHarnessFailure } from "../../../../../runtime/flow-authoring/bootstrap/generation-failure/index.ts";
import { automationStudioFlowLessJsonDigest, automationStudioFlowLessScreenedWords, type AutomationStudioFlowLessFound, type AutomationStudioFlowLessJudgement, type AutomationStudioFlowLessSummary, type AutomationStudioResultEndView, type AutomationStudioResultTrailStep } from "../../../../../runtime/result-verification/index.ts";
import type { AutomationStudioAnswerFirstCallerCheck } from "../../flow-bootstrap-commands/index.ts";
import type { AutomationStudioAnswerFirstRowsSummary } from "../rows/index.ts";
import { automationStudioAnswerFirstScreenedNote } from "../task-memory/index.ts";
import { automationStudioAnswerFirstCallerCheckAnswer } from "./caller-check.ts";
import { automationStudioAnswerFirstDecidingDigest, type AutomationStudioAnswerFirstShownSummary } from "./deciding-digest.ts";
import { AUTOMATION_STUDIO_ANSWER_FIRST_REFUSED_WORDS as WORDS } from "./refused-words.ts";
import { AUTOMATION_STUDIO_ANSWER_FIRST_ON_RECORD_WORDS } from "./on-record.ts";
import { automationStudioAnswerFirstReadShapeOf } from "./read-shape.ts";
import type { AutomationStudioAnswerFirstReplayRecord } from "./replay-record.ts";
import { automationStudioAnswerFirstReplayStands, type AutomationStudioAnswerFirstReplayDeviation } from "./replay-stands.ts";
import { automationStudioAnswerFirstReplayVerdictNote } from "./replay-verdict.ts";
import { automationStudioAnswerFirstStatesHeld } from "./states-held.ts";
import { automationStudioAnswerFirstResultColumnsWords } from "./result-columns.ts";
import { automationStudioAnswerFirstNotAskedTable } from "./asked-table.ts";
import type { AutomationStudioAnswerFirstResultReadiness } from "../result-feed/index.ts";

/** A check that gave no answer: nothing was refused, so its words when it comes again differ (`AUTOMATION_STUDIO_ANSWER_FIRST_REFUSED_WORDS`). */
export const AUTOMATION_STUDIO_ANSWER_FIRST_NOT_JUDGED_CODE = "answer_first.not_judged";
const NOTHING = "answer_first.nothing_to_judge";
/** A result with no rows while reads outside the draft kept some: only the draft's reads are the result (`../result/empty-refusal.ts`). */
const EMPTY_RESULT = "answer_first.result_empty";
/** A completion over what the check last refused: the code the ladder climbs on. */
export const AUTOMATION_STUDIO_ANSWER_FIRST_SAME_EVIDENCE_CODE = "answer_first.same_evidence";
const SAME = AUTOMATION_STUDIO_ANSWER_FIRST_SAME_EVIDENCE_CODE;
const JUDGED_NO = "answer_first.judged_no";
const JUDGED_UNSURE = "answer_first.judged_unsure";
const NOT_JUDGED = AUTOMATION_STUDIO_ANSWER_FIRST_NOT_JUDGED_CODE;
/** Rows that cannot be the table the request names, refused before any judge (header, `./asked-table.ts`). */
const NOT_ASKED_TABLE = "answer_first.not_asked_table";
/** The caller's own check said no (header). */
const CHECKED_NO = "answer_first.check_no";
/** What a result the caller's check passed was checked by, in a person's words. */
const BY_CALLER_CHECK = "The caller's own check of the result.";

/** Rows are the summary's own shape, and a rough four characters to a token sizes the judge's hold. */
const CHARS_PER_TOKEN = 4;
/** Stands in for a line, or an address, the screen dropped whole. */
const WITHHELD = "(withheld)";

type Look = { where: string; found: string; callId?: string };

/** The purse would not pay for the check: the round ends as a budget-out, not as a refusal the model is asked again over. */
export class AutomationStudioAnswerFirstJudgeRefusedByPurse extends Error {
  readonly name = "AutomationStudioAnswerFirstJudgeRefusedByPurse";
}

/** Where the completion stands, for the ending to read. */
export type AutomationStudioAnswerFirstCompletionState = {
  achieved: boolean;
  /** What confirmed `achieved`, where a caller set its own confirmation: its check, or the judge. */
  confirmedBy?: "check" | "judge" | undefined;
  /** The caller turned the judge off and gave no check, so the latest completion was taken as it was: the rounds end, and nothing calls it confirmed (header). */
  takenUnverified?: true | undefined;
  /** Checks that came back with an answer: the judge's calls, and the caller's own check. */
  timesChecked: number;
  checkedWhat?: string | undefined;
  /** The latest completion's own words; none when it gave none (see where it is set). */
  answerText?: string | undefined;
  /** True when the latest completion answered a prose-only question without declared tabular outputs. */
  proseAnswer?: true | undefined;
  /** The model's notes for the next attempt at this task, screened; never given to the judge. */
  notes?: { worked?: string; failed?: string; quirks?: string } | undefined;
  /** The no or unsure that stands: the last one, or the earlier one whose evidence came back (header); its digest, its words and, on a judge's no, what it found wrong (header). */
  refused?: { verdict: "no" | "unsure"; digest: string; reason: string; found?: AutomationStudioFlowLessFound | undefined } | undefined;
  /** Completions refused in a row over exactly what `refused` refused, each a whole paid decision. New evidence puts it back to nothing. */
  refusedAgain: number;
  /** What the result held at the latest check, for the model's refusal and the person's question. */
  held?: { rows: AutomationStudioAnswerFirstRowsSummary; acts: number } | undefined;
  purseRefused: boolean;
  /** The latest completion held only states a replay found already shown (`./states-held.ts`): a yes over it says the task is done, and nothing of the Flow's press. */
  statesAlone?: true | undefined;
  /** A replay accepted on its own record, with no judge call (`./replay-stands.ts`). */
  onRecord?: true | undefined;
  /** Why the latest replay offered was judged rather than taken on its record. */
  deviation?: AutomationStudioAnswerFirstReplayDeviation | undefined;
};

export type AutomationStudioAnswerFirstCompletionCheck = {
  check(result: JsonObject, options?: { finishWithBest?: boolean }): Promise<AutomationStudioLlmEvidenceCompletionCheck>;
  state: AutomationStudioAnswerFirstCompletionState;
};

export function automationStudioAnswerFirstCompletionCheck(input: {
  instructions: string;
  rows(): Promise<AutomationStudioAnswerFirstRowsSummary>;
  acts(): readonly AutomationStudioAttemptAct[];
  /** Why a result with no rows is refused where a look holds rows the draft could take (`../result-feed/feed.ts`); `undefined` where it is not. Absent, never. */
  emptyResult?: (() => string | undefined) | undefined;
  /** Declared data tasks must have a current processed answer before any success path. Action-only tasks explicitly report N/A. */
  processingReadiness?: (() => AutomationStudioAnswerFirstResultReadiness | Promise<AutomationStudioAnswerFirstResultReadiness>) | undefined;
  /** Whether any read ran and answered during this attempt; prevents the undeclared action-only shortcut. */
  readsRan?: (() => boolean) | undefined;
  /** Promote an undeclared task declaration to `task: null` once confirmed by the judge. */
  acceptActionOnly?: (() => void) | undefined;
  endView(): Promise<AutomationStudioResultEndView | undefined>;
  witnesses(): { before?: JsonObject; after?: JsonObject };
  /** What the attempt's looks found after the first lasting act, oldest first (header). Absent, none. */
  looked?: (() => readonly Look[]) | undefined;
  /** Every call the attempt's chain answered, in order, with the domain's answer (header, `../attempt/call-chain.ts`). Absent, none. */
  trail?: (() => readonly AutomationStudioResultTrailStep[]) | undefined;
  /** The reads the result's rows came from, with where each read and how many rows it kept (`../rows/sink-type.ts`, `readPages`). Absent, none. */
  readPages?: (() => NonNullable<AutomationStudioFlowLessSummary["readPages"]>) | undefined;
  resultEvidence?: (() => NonNullable<AutomationStudioFlowLessSummary["resultEvidence"]>) | undefined;
  /** The person pressed Run again: the judge is told it is a repeat they asked for, and judges this attempt's own change. */
  askedAgain?: boolean | undefined;
  /** What the judge is shown of a summary (`./shown-summary.ts`), so a completion is compared by that and not by the page's raw reading (header, t1036). Absent, the summary's own digest. */
  shown?: AutomationStudioAnswerFirstShownSummary | undefined;
  /** The draft the attempt holds now, a plain value that changes when the draft does: an amendment is a change since the verdict (`./deciding-digest.ts`). Absent, none. */
  draft?: (() => unknown) | undefined;
  judge(summary: AutomationStudioFlowLessSummary): Promise<AutomationStudioFlowLessJudgement>;
  /** The caller's own confirmation (header). Absent, the judge alone, as the chat has it. */
  confirm?: { judge: "auto" | "always" | "off"; check?: AutomationStudioAnswerFirstCallerCheck | undefined } | undefined;
  purse: Parameters<typeof automationStudioAnswerFirstKeepBackJudge>[0];
  say(title: string, text: string): void;
  seed?: Pick<AutomationStudioAnswerFirstCompletionState, "timesChecked"> | undefined;
  /** The replay this completion closes, when it is a saved Flow's run (`./replay-record.ts`). Absent, or undefined when asked, the judge decides as before. */
  replay?: (() => AutomationStudioAnswerFirstReplayRecord | undefined) | undefined;
}): AutomationStudioAnswerFirstCompletionCheck {
  const state: AutomationStudioAnswerFirstCompletionState = { achieved: false, timesChecked: input.seed?.timesChecked ?? 0, refusedAgain: 0, purseRefused: false };
  // Checks in a row that came back with no answer (header).
  let notJudgedInARow = 0;
  // Every refusal of this attempt, by its full digest (including answerText) and by its evidence-only digest once an answerText was refused.
  const refusals = new Map<string, NonNullable<AutomationStudioAnswerFirstCompletionState["refused"]>>();
  const answeredRefusals = new Map<string, NonNullable<AutomationStudioAnswerFirstCompletionState["refused"]>>();
  const unreadyRefusals = new Map<string, { reason: string; digest: string }>();
  const refuse = (
    refusal: NonNullable<AutomationStudioAnswerFirstCompletionState["refused"]>,
    evidenceDigest?: string,
    hasAnswer = false
  ): void => {
    state.refused = refusal;
    refusals.set(refusal.digest, refusal);
    if (hasAnswer && evidenceDigest !== undefined) answeredRefusals.set(evidenceDigest, refusal);
  };
  return {
    state,
    check: async (result, options) => {
      const answerText = typeof result.answer === "string" && result.answer.trim() ? result.answer.trim() : undefined;
      // This completion's own words, or none: a refused completion's answer is never shown as the one a later result
      // was checked with (run-mwa19obz-abd5d558 told the person "could not be finished because a robot check appeared"
      // beside rows a judge had confirmed, from completion 0074, refused, when the accepted 0128 gave no answer).
      state.answerText = answerText;
      const notes = automationStudioAnswerFirstScreenedNote(result.notes as { worked?: unknown; failed?: unknown; quirks?: unknown } | undefined);
      if (notes) state.notes = notes;
      const rows = await input.rows();
      const acts = input.acts();
      // A state a whole replay found already shown is evidence for what checks below, and nothing where nothing does (`./states-held.ts`).
      const replayRecord = input.replay?.();
      const unchecked = input.confirm?.judge === "off" && !input.confirm.check;
      const rawStatesHeld = automationStudioAnswerFirstStatesHeld(replayRecord);
      const statesHeld = unchecked ? 0 : rawStatesHeld;
      // A saved Flow whose non-lasting action steps ran whole from start to end performed real work even when no
      // lasting act or data row was emitted; exclude replays that relied on `already_in_state` skips so
      // unchecked states-held replays still refuse (`./states-held.ts`).
      const replayStepsPassed =
        replayRecord?.reachedEnd === true &&
        !replayRecord.repaired &&
        rawStatesHeld === 0 &&
        replayRecord.steps.length > 0 &&
        replayRecord.steps.some((step) => step.ran === "passed") &&
        replayRecord.steps.every(
          (step) =>
            step.ran === "passed" ||
            (step.ran === "skipped" && (step.skipped === "already_done" || step.skipped === "absent" || step.skipped === "not_arisen"))
        );
      const nothingDone = acts.length === 0 && statesHeld === 0 && !replayStepsPassed;
      state.held = { rows, acts: acts.length };
      const readiness = await input.processingReadiness?.();
      const undeclaredActOnly = readiness?.state === "missing-evidence"
        && readiness.undeclared === true
        && !input.readsRan?.()
        && rows.totalRows === 0
        && acts.some((act) => act.state === "landed")
        && input.confirm?.judge !== "off";
      // A ready declared empty dataset has real source/schema evidence and explicitly permits zero rows. Its normal caller/judge check still decides task success.
      // Whether the task asks for rows is its declaration (`core.set_result_processing`), never the words of the request (t1144).
      const asksRows = !undeclaredActOnly && (readiness?.state === "ready" || readiness?.state === "missing-evidence");
      const readyData = readiness?.state === "ready" && rows.datasetId !== undefined;
      state.statesAlone = statesHeld > 0 && acts.length === 0 && rows.totalRows === 0 && answerText === undefined && !readyData ? true : undefined;
      // Which columns the request names that the rows the check reads lack, and how the asked table becomes the result (header, t1032).
      const columns = automationStudioAnswerFirstResultColumnsWords(input.instructions, rows);
      const unreadyRefuse = (code: string, reason: string) => {
        const key = automationStudioFlowLessJsonDigest({
          code,
          reason,
          totalRows: rows.totalRows,
          datasetId: rows.datasetId ?? null,
          acts: acts.map((each) => [each.id, each.state]),
          draft: input.draft?.() ?? null,
          processing: input.resultEvidence?.() ?? null
        });
        const prior = unreadyRefusals.get(key);
        if (prior) {
          state.refused = { verdict: "no", digest: key, reason: prior.reason };
          state.refusedAgain += 1;
          return { ok: false as const, issueCodes: [SAME, code], feedback: { code: SAME, instruction: WORDS.sameEvidence("no", prior.reason, false, columns) } };
        }
        unreadyRefusals.set(key, { reason, digest: key });
        state.refusedAgain = 0;
        return refused(code, reason);
      };
      // Rows a look kept are not the result: the model is told which, and the one call that makes one a draft step (lane t905, D1).
      // A result whose own pages kept no row is refused for that first: no data declaration can be applied without a page,
      // so its processing refusal ("no retained schema") would name a consequence and hide the take (t993).
      const empty = !readyData && rows.totalRows === 0 && (asksRows || (nothingDone && answerText === undefined)) ? input.emptyResult?.() : undefined;
      const allowFinishWithBestBypass = options?.finishWithBest === true && (answerText !== undefined || rows.totalRows > 0 || acts.length > 0 || statesHeld > 0);
      if (!allowFinishWithBestBypass && readiness?.state === "missing-evidence" && !undeclaredActOnly) {
        state.achieved = false;
        state.proseAnswer = undefined;
        state.takenUnverified = undefined;
        state.onRecord = undefined;
        state.confirmedBy = undefined;
        return empty !== undefined ? unreadyRefuse(EMPTY_RESULT, empty) : unreadyRefuse(readiness.code, readiness.reason);
      }
      if (!allowFinishWithBestBypass && empty !== undefined) return unreadyRefuse(EMPTY_RESULT, empty);
      if (!readyData && rows.totalRows === 0 && nothingDone && answerText === undefined) return unreadyRefuse(NOTHING, "You have nothing to check yet: no read has returned a row, no lasting act is on the record, and you gave no answer. Get the result first, and complete when you have it.");
      const proseAnswer = answerText !== undefined && readiness?.state === "not-applicable" && !input.resultEvidence?.()?.answerContract?.columns?.length;
      state.proseAnswer = proseAnswer ? true : undefined;
      const summary = await summaryOf(input, rows, acts, answerText, proseAnswer);
      const { answerText: _omitted, ...evidenceSummary } = summary;
      const digest = automationStudioAnswerFirstDecidingDigest({ summary, shown: input.shown, draft: input.draft?.() });
      const evidenceDigest = automationStudioAnswerFirstDecidingDigest({ summary: evidenceSummary, shown: input.shown, draft: input.draft?.() });
      const earlier = refusals.get(digest) ?? (answerText !== undefined ? answeredRefusals.get(evidenceDigest) : undefined);
      if (earlier) {
        state.refused = earlier;
        state.refusedAgain += 1;
        return refused(SAME, WORDS.sameEvidence(earlier.verdict, earlier.reason, earlier.found !== undefined, columns), earlier.found);
      }
      state.refusedAgain = 0;
      const confirm = input.confirm;
      if (confirm?.check) {
        const checked = await automationStudioAnswerFirstCallerCheckAnswer(confirm.check, summary);
        state.timesChecked += 1;
        state.checkedWhat = BY_CALLER_CHECK;
        if (!checked.pass) {
          refuse({ verdict: "no", digest, reason: checked.reason }, evidenceDigest, answerText !== undefined);
          input.say("Not there yet", "The check did not pass this yet, so I am carrying on.");
          return refused(CHECKED_NO, WORDS.judged(checked.reason, false, columns));
        }
        if (confirm.judge !== "always" && !undeclaredActOnly) {
          state.achieved = true;
          state.confirmedBy = "check";
          state.refused = undefined;
          input.say("Checked", "It passed the check it was given.");
          return { ok: true };
        }
      } else if (confirm?.judge === "off") {
        state.takenUnverified = true;
        state.refused = undefined;
        input.say("Not checked", "Checking is turned off for this task, so this is the result as it is, unchecked.");
        return { ok: true };
      }
      // A replay that ran exactly as its judged whole run did is that result again (`./replay-stands.ts`).
      const replay = input.replay?.();
      if (replay && !undeclaredActOnly) {
        const shape = automationStudioAnswerFirstReadShapeOf(rows);
        const read = automationStudioAnswerFirstReplayStands(replay, { shape, judge: confirm?.judge, askedAgain: input.askedAgain === true });
        if (read.stands) {
          state.timesChecked += 1;
          state.checkedWhat = AUTOMATION_STUDIO_ANSWER_FIRST_ON_RECORD_WORDS;
          state.achieved = true;
          state.onRecord = true;
          state.deviation = undefined;
          state.refused = undefined;
          input.say("Ran as accepted", "Every step ran exactly as the run you accepted, so no check was needed.");
          // The verdict is kept on the attempt's row too (`./replay-verdict.ts`); the step files say it here.
          automationStudioLlmStepLogNote(automationStudioAnswerFirstReplayVerdictNote({ stood: true }));
          return { ok: true };
        }
        state.deviation = read.deviation;
        automationStudioLlmStepLogNote(automationStudioAnswerFirstReplayVerdictNote({ stood: false, deviation: read.deviation }));
      }
      // Rows that cannot be the table the request names are refused before a judge is paid for (`./asked-table.ts`, t1034).
      const notTable = allowFinishWithBestBypass ? undefined : automationStudioAnswerFirstNotAskedTable(input.instructions, rows);
      if (notTable) {
        const reason = WORDS.notAskedTable(notTable.asked, notTable.lacking, columns);
        refuse({ verdict: "no", digest, reason }, evidenceDigest, answerText !== undefined);
        input.say("Not there yet", "What I hold is not yet the table you asked for, so I am carrying on.");
        return refused(NOT_ASKED_TABLE, reason);
      }
      automationStudioAnswerFirstKeepBackJudge(input.purse, { summaryInputTokens: Math.ceil(JSON.stringify(summary).length / CHARS_PER_TOKEN) });
      input.say("Checking the result", "Checking what I have against what you asked for.");
      const judged = await input.judge(summary);
      if (judged.refusedByPurse) {
        state.purseRefused = true;
        throw new AutomationStudioAnswerFirstJudgeRefusedByPurse(judged.reason);
      }
      // An empty balance ends the attempt as a budget-out, as it does at a decision (`../attempt/decide.ts`); read as "not judged" it would be asked again for ever.
      if (judged.emptyBalance) throw new AutomationStudioLlmProviderError("llm.provider_balance_exhausted", judged.reason);
      if (judged.verdict === "not_judged") {
        // Only a person can get past it: thrown on, as a decision's is (`../attempt/rounds.ts`), so the check is asked once and the run waits for them.
        const refusal = judged.failedCall ? flowBootstrapHarnessFailure(judged.failedCall) : undefined;
        if (refusal && automationStudioAnswerFirstRefusedRequest(refusal)) throw refusal;
        input.say("The check did not answer", judged.reason);
        notJudgedInARow += 1;
        if (notJudgedInARow > 1 && AutomationStudioLlmModelPacing.current()) await automationStudioLlmModelWait(automationStudioLlmModelWaitMs(notJudgedInARow - 2));
        return refused(NOT_JUDGED, `${judged.reason} Complete again when you are ready, or carry on if there is more to get.`);
      }
      notJudgedInARow = 0;
      state.timesChecked += 1;
      state.checkedWhat = judged.checkedWhat;
      if (judged.verdict === "yes") {
        if (undeclaredActOnly) input.acceptActionOnly?.();
        state.achieved = true;
        state.refused = undefined;
        if (confirm) state.confirmedBy = "judge";
        input.say("Checked", `It is what you asked for, checked ${state.timesChecked === 1 ? "once" : `${state.timesChecked} times`}.`);
        return { ok: true };
      }
      // What a no found wrong goes back with its words, and with them again if the same evidence comes back (header, t1011).
      const found = judged.verdict === "no" ? judged.found : undefined;
      refuse({ verdict: judged.verdict, digest, reason: judged.reason, ...(found ? { found } : {}) }, evidenceDigest, answerText !== undefined);
      input.say(judged.verdict === "no" ? "Not there yet" : "Could not confirm it yet", "The check did not confirm this yet, so I am carrying on.");
      return refused(judged.verdict === "no" ? JUDGED_NO : JUDGED_UNSURE, WORDS.judged(judged.reason, found !== undefined, columns), found);
    }
  };
}

async function summaryOf(input: Parameters<typeof automationStudioAnswerFirstCompletionCheck>[0], rows: AutomationStudioAnswerFirstRowsSummary, acts: readonly AutomationStudioAttemptAct[], answerText: string | undefined, proseAnswer = false): Promise<AutomationStudioFlowLessSummary> {
  const endView = await input.endView();
  const witnesses = input.witnesses();
  const looked = shownLooks(input.looked?.() ?? []);
  const readPages = input.readPages?.() ?? [];
  const trail = input.trail?.() ?? [];
  const resultEvidence = input.resultEvidence?.();
  return {
    instructions: input.instructions,
    ...(rows.datasetId !== undefined ? { rows: { totalRows: rows.totalRows, truncated: rows.truncated, columns: rows.columns, rows: rows.rows } } : {}),
    acts,
    ...(answerText !== undefined ? { answerText } : {}),
    ...(proseAnswer && !resultEvidence?.answerContract?.columns?.length ? { proseAnswer: true as const } : {}),
    ...(endView ? { endView } : {}),
    ...(Object.keys(witnesses).length ? { witnesses } : {}),
    ...(looked.length ? { looked } : {}),
    ...(rows.datasetId !== undefined && readPages.length ? { readPages } : {}),
    ...(resultEvidence ? { resultEvidence } : {}),
    ...(trail.length ? { trail: [...trail] } : {}),
    ...(input.askedAgain === true ? { askedAgain: true as const } : {})
  };
}

/** Every distinct look, each whole and screened (header). A look already shown keeps its place, so seeing it again changes nothing. */
function shownLooks(looks: readonly Look[]): Look[] {
  const kept = new Map<string, Look>();
  for (const look of looks) {
    const shown = { where: screened(look.where), found: look.found.split("\n").map(screened).join("\n"), ...(look.callId === undefined ? {} : { callId: screened(look.callId) }) };
    const key = JSON.stringify([shown.where, shown.found]);
    if (!kept.has(key)) kept.set(key, shown);
  }
  return [...kept.values()];
}

/** One line through the screen a judge's own words pass: a credential-shaped line is dropped whole, a locator in one rewritten. */
function screened(line: string): string {
  if (!line.trim()) return line;
  return automationStudioFlowLessScreenedWords(line).text ?? WITHHELD;
}

/** A refusal as the model is shown it; a judge's no carries what it found wrong beside its words (`defects`, `checkedRows`, header). */
function refused(code: string, instruction: string, found?: AutomationStudioFlowLessFound): AutomationStudioLlmEvidenceCompletionCheck {
  return { ok: false, issueCodes: [code], feedback: { code, instruction, ...(found ? foundShown(found) : {}) } };
}

/** What a no found wrong, as JSON the model reads: the defects are the check's own words, Core's lines its own. */
function foundShown(found: AutomationStudioFlowLessFound): JsonObject {
  return {
    ...(found.defects?.length ? { defects: found.defects.map((defect) => ({ ...defect })) } : {}),
    ...(found.checkedRows?.length ? { checkedRows: [...found.checkedRows] } : {})
  };
}
