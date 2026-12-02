// What a judge of a build's test is asked and what it answers: its spend, the
// record counts a judged test stored, its verdict and its one question. The
// judge itself, which asked the runtime result verification of the older
// evidence-guided build's tests, went with that build (t1114 B8b); the verdict's
// shape stays for the readers that still carry it.

import { type AutomationStudioResultVerification, type AutomationStudioRunResultSummary } from "../contracts/index.ts";
import { type AutomationStudioRequestRowsNamed } from "../request-rows/index.ts";
import type { AutomationStudioResultStandingNoRecord } from "../standing-no/index.ts";
import { type AutomationStudioBuildTestTaskChecklist } from "./task-checklist.ts";

/** What the judge's calls cost. */
export type AutomationStudioBuildTestJudgeSpend = {
  inputTokens: number; outputTokens: number; totalTokens: number; estimatedCostUsd: number;
  /** Provider calls made: verify asks once, and again after any first answer the model gave, yes included (one intervention each). A build counts them with its other calls outside the loop. */
  calls: number;
};

/**
 * What a judged test stored, from the summary it was judged on: rows stored,
 * rows refused, and stored rows missing a required value, across every record
 * set (`AutomationStudioRunResultSummary`). A build measures a repair's progress
 * by them (t240): fewer refused or incomplete rows, or rows where none were.
 */
export type AutomationStudioBuildTestRecordCounts = { stored: number; refused: number; missingRequired: number };

/**
 * The judge's verdict on a build's test.
 *
 * Structurally `AutomationStudioFlowBootstrapTestVerdict`
 * (`flow-bootstrap/unfinished-build/contracts.ts`, t195-w25 section 4.1),
 * declared here so the two could be written at once.
 * TODO(t195 lead): unify with that type at integration.
 */
export type AutomationStudioBuildTestVerdict =
  | {
    verdict: "yes"; spent: AutomationStudioBuildTestJudgeSpend;
    /**
     * Whether the verification said its yes was first-ask confirmed
     * (`AutomationStudioResultVerification.firstAskConfirmed`, t677): the fact
     * the playback hold reads, where `spent.calls` counts every ask, a retry
     * after a temporary fault included. Always set by this judge; absent only
     * on a verdict made elsewhere.
     */
    firstAskConfirmed?: boolean;
  }
  | {
    verdict: "unknown" | "not_judged"; why: string; untestedCarried?: number[];
    /**
     * Only on an `unknown` two checks did not settle, where one call judged the
     * test not to do what was asked: that call's expected, observed and advice
     * (`AutomationStudioResultVerification.unconfirmedReading`). One judge's
     * reading the other call did not confirm -- never a `no`. With
     * `recordContradicts` where Core's own record refutes all of it (`whole`)
     * or some of it (`part`), as the verification marks it (t641).
     */
    unconfirmedReading?: { expected?: string; observed?: string; advice?: string; recordContradicts?: "whole" | "part" | undefined };
    /**
     * Only on an `unknown` two calls reached: Core's own record of the judged
     * test (`AutomationStudioResultVerification.standingNo`, `../standing-no/`,
     * t652), for the gate that keeps the build's trials to keep the conditions
     * it vindicated. Core-only, never model-facing; absent where none was kept.
     */
    standingNo?: AutomationStudioResultStandingNoRecord;
    /**
     * Only on an `unknown` whose two calls split (`model_disagreed`): what the
     * call that said yes compared (`AutomationStudioResultVerification.answeredReading`),
     * so the build is shown both readings and the evidence each relied on (t477).
     * And on a `not_judged` beside `changeAdvised` (t636): what the held yes
     * compared, and in `advice` the change it named.
     */
    answeredReading?: { expected?: string; observed?: string; advice?: string };
    /**
     * Only on an `unknown` whose two calls disagreed because one said the test
     * does what was asked (`model_disagreed`): the pair, never its words. What a
     * build measured a repair after a `no` by (live run run-musp4h2f-72e8ed99).
     */
    oneCallSaidYes?: true;
    /**
     * Only on an `unknown` where one call could not tell because of pages
     * Core's record says were all read (`AutomationStudioResultVerification.contradictedUnsure`,
     * t503), of rows merged by a dedupe Core's record says removed none
     * (t628), or of a step choosing an option the request does not name where
     * the option is the request's own words (t655): Core's sentence naming that call, the record and what the re-ask
     * answered. A doubt the record contradicts is no evidence against the Flow.
     */
    doubtContradicted?: string;
    /**
     * Only on an `unknown` where a no, asked once more to list each defect,
     * still named none Core can find in its record of the test
     * (`AutomationStudioResultVerification.unsupportedNo`, t752): the fact,
     * never read off `why`'s words. Such a no is no evidence against the Flow;
     * its reading rides in `unconfirmedReading`, labelled so.
     */
    unsupportedNo?: true;
    /** Core-issued, current-test allegations requiring inspection, never a finding or repair authority. */
    unconfirmedInspection?: AutomationStudioResultVerification["unconfirmedInspection"];
    /**
     * Only on a `not_judged` whose every call answered yes and Core held the
     * yes for the exclusion evidence it lacked
     * (`AutomationStudioResultVerification.yesUnconfirmed`, t611): the fact,
     * never read off `why`'s words. No call said no; nothing was confirmed.
     */
    yesUnconfirmed?: true;
    /**
     * Only on a `not_judged` where Core held a yes for the exclusion evidence
     * it lacked and a yes said the Flow needs a change
     * (`AutomationStudioResultVerification.changeAdvised`, t636): the fact, in
     * place of `yesUnconfirmed`. No call said no; nothing was confirmed.
     */
    changeAdvised?: true;
    spent: AutomationStudioBuildTestJudgeSpend;
  }
  | {
    verdict: "no"; expected?: string; observed?: string; advice?: string; stillAchievable?: "yes" | "no" | "unknown"; findings: string[];
    /**
     * Core's fix lines for the rows a yes passed over, one per condition, naming
     * the condition, the item and each row (`../repair-directive.ts`). Absent
     * when there are none.
     */
    fix?: string[];
    /**
     * Core's lines on the rows the judgement names, or that a yes passed over
     * (the repair directive's `checked`, `../request-rows/`): Core's words,
     * never the judge's. Absent when there are none.
     */
    checked?: string[];
    /**
     * The rows `checked` names as left out by one condition of one read, in
     * structured form: per read, the condition and the labels Core matched.
     * What a repair compares a rerun of that read with (live run
     * `run-mux6naez-6c20f26e`, R3-3). Absent when the lines name none.
     */
    checkedRows?: AutomationStudioRequestRowsNamed[];
    /**
     * Core's own record of this no (`AutomationStudioResultVerification.standingNo`,
     * `../standing-no/`, t633): for the gate that keeps the build's trials to
     * hold a later no to. Core-only: a trial passes it on outside its feedback,
     * and no model is shown it. Absent where the verification kept none.
     */
    standingNo?: AutomationStudioResultStandingNoRecord;
    records: AutomationStudioBuildTestRecordCounts; spent: AutomationStudioBuildTestJudgeSpend;
  };

/** One question to the judge: the test's summary, and what the build has left to spend. */
export type AutomationStudioBuildTestJudgeInput = {
  summary: AutomationStudioRunResultSummary;
  budget?: { maxCostUsd?: number | undefined } | undefined;
  /**
   * A project build's task checklist (`./task-checklist.ts`, unit A9): sent
   * beside the instructions as a labelled supplementary section, never in
   * their place. Absent, the judge is sent the summary exactly as given.
   */
  taskChecklist?: AutomationStudioBuildTestTaskChecklist | undefined;
};
