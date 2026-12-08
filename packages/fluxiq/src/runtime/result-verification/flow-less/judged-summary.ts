// What an attempt got, made sendable and put in today's summary's places, so that
// what today's judge is told of a record set and an end view, and how its yes is
// checked against stored cells, hold here too.
//
// Rows come off a medium Core does not know, so they are screened as a finished
// run's are (`../result-summary.ts`): a denied or credential-shaped column carries
// no values, a value shaped like a credential is replaced by a marker, and a view
// holding either is not sent. `withheld` says so, so the judge is never shown a
// screened picture that reads as a whole one.
//
// **Two copies.** `read` is a full summary for Core's readers of a verdict, which
// expect `flowShape`, here empty. `sent` is what the model sees, which leaves that
// key out and adds the acts, the model's words, the witnesses, what looks found after the acts
// (screened again, `lookedShown`, and never cut), on a repeat the person asked
// for, what that means (`./asked-again.ts`), the declared result's provenance (`resultEvidence`,
// `../result-evidence/`, t905), and, first after the question, the trail of everything the
// attempt did (`../run-trail/`, t963): the summary's type
// has no field for those and the channel carries it whole
// (`../../llm/harness/context-packet.ts`), so it is cast at this one place.

import type { JsonObject, JsonValue } from "../../../core/index.ts";
import { screenAutomationStudioLlmEvidence } from "../../llm/index.ts";
import type { AutomationStudioResultRecordSetSummary, AutomationStudioRunResultSummary } from "../contracts/index.ts";
import { automationStudioResultEndView } from "../result-summary.ts";
import { automationStudioResultEvidenceScreen } from "../result-evidence/index.ts";
import { automationStudioResultRunTrail } from "../run-trail/index.ts";
import { automationStudioJudgeCriteriaText, automationStudioOverriddenText } from "../../run-overrides/index.ts";
import { AUTOMATION_STUDIO_FLOW_LESS_ASKED_AGAIN } from "./asked-again.ts";
import { AUTOMATION_STUDIO_FLOW_LESS_QUESTION } from "./question.ts";
import { automationStudioFlowLessReadPagesShown } from "./read-pages-shown.ts";
import { automationStudioFlowLessScreenedWords } from "./screened-words.ts";
import type { AutomationStudioFlowLessSummary } from "./types.ts";
import { automationStudioJudgeEvidenceCapability, type AutomationStudioJudgeEvidenceProjector } from "../../llm/harness-options/index.ts";
import { automationStudioResultJudgeSummary } from "../judge-evidence/index.ts";
import { AutomationStudioJudgeEvidenceRetry } from "../judge-evidence/index.ts";
import { AutomationStudioJudgeWitnessPages } from "../judge-evidence/index.ts";

/** Stands in for a value that may not be sent, as a finished run's rows say it. */
const WITHHELD_VALUE = "[withheld]";
/** Words the screen dropped whole. */
const WITHHELD_WORDS = "(withheld)";
const ANSWER_NOTE = "The model's own words, not evidence.";

/** The rows' one record set has no dataset id here: the writer's result names the real one. */
const SET_ID = "result";

export function automationStudioFlowLessJudgedSummary(summary: AutomationStudioFlowLessSummary, deniedEvidenceKeys: readonly string[], semantic?: { projectJudgeEvidence?: AutomationStudioJudgeEvidenceProjector | undefined; judgeEvidenceVersion?: 1 | undefined }): { read: AutomationStudioRunResultSummary; sent: AutomationStudioRunResultSummary } {
  const rows = summary.rows ? screenedSet(summary.rows, deniedEvidenceKeys) : undefined;
  const ended = summary.endView ? automationStudioResultEndView(summary.endView, deniedEvidenceKeys) : { withheld: false };
  const before = witness(summary.witnesses?.before, deniedEvidenceKeys);
  const after = witness(summary.witnesses?.after, deniedEvidenceKeys);
  const answer = summary.answerText === undefined ? { withheld: false } : automationStudioFlowLessScreenedWords(summary.answerText);
  const acts = summary.acts.map((act) => ({ what: words(act.what), where: words(act.where), classes: [...act.classes], state: act.state }));
  const looked = lookedShown(summary.looked ?? []);
  const readPages = automationStudioFlowLessReadPagesShown(summary, words, deniedEvidenceKeys);
  // The declared result's own pages, coverage, working reads and looks (`../result-evidence/`, t905): the final data's provenance, screened value by value.
  const compactedEvidence = summary.resultEvidence ? summarizeSupersededWorkingReads(summary.resultEvidence, semantic?.judgeEvidenceVersion === 1) : undefined;
  const resultEvidence = compactedEvidence ? withScreenedPagePreviews(automationStudioResultEvidenceScreen(compactedEvidence, deniedEvidenceKeys), readPages.pages, readPages.rowMarkers) : undefined;
  // Everything the attempt did, each step with what the site answered, screened member by member (`../run-trail/`, t963).
  const trail = automationStudioResultRunTrail(summary.trail, deniedEvidenceKeys);
  const withheld = (rows?.withheld ?? false) || ended.withheld || before.withheld || after.withheld || answer.withheld || acts.some((act) => act.what.withheld || act.where.withheld) || looked.withheld || readPages.withheld || resultEvidence?.withheld === true || trail.withheld;
  const read: AutomationStudioRunResultSummary = {
    schemaVersion: "automation-studio.run-result-summary.v1",
    totalRecordCount: rows?.set.recordCount ?? 0,
    totalRefusedCount: 0,
    totalRowsMissingRequired: 0,
    recordSetCount: rows ? 1 : 0,
    recordSets: rows ? [rows.set] : [],
    flowShape: [],
    withheld,
    ...(ended.endView ? { endView: ended.endView } : {})
  };
  const { flowShape: _notShown, ...shown } = read;
  // A run's extra criteria follow the question as a list, and are there only when the run has some.
  const criteria = automationStudioJudgeCriteriaText();
  // The question is an open section (`judge.question`): a run may add to it or put its own in its place.
  const question = automationStudioOverriddenText("prompt", "judge.question", AUTOMATION_STUDIO_FLOW_LESS_QUESTION);
  // The trail right after the question (t965): the same bytes from one check of an attempt to the next while the attempt only adds to it,
  // so the provider reads it back from cache (`../../models/providers/anthropic/trail-cache-content.ts`); what changes comes after it.
  const sent = {
    question: criteria ? `${question}\n\n${criteria}` : question,
    ...(summary.askedAgain ? { askedAgain: AUTOMATION_STUDIO_FLOW_LESS_ASKED_AGAIN } : {}),
    ...(trail.trail ? { trail: trail.trail } : {}),
    ...shown,
    ...(rows?.columnLabels ? { columnLabels: rows.columnLabels } : {}),
    acts: acts.map((act) => ({ ...act, what: act.what.text, where: act.where.text })),
    ...(answer.text ? { answerText: { author: "model", note: ANSWER_NOTE, text: answer.text } } : {}),
    ...(before.view || after.view ? { witnesses: { ...(before.view ? { before: before.view } : {}), ...(after.view ? { after: after.view } : {}), ...(summary.witnesses?.association === undefined ? {} : { association: summary.witnesses.association }) } } : {}),
    ...(looked.looks.length ? { looked: looked.looks } : {}),
    ...(readPages.pages.length ? { readPages: readPages.pages } : {}),
    ...(resultEvidence ? { resultEvidence: resultEvidence.value } : {})
  };
  const sendable = jsonForm(sent) as unknown as AutomationStudioRunResultSummary;
  const projected = automationStudioResultJudgeSummary(sendable, { ...automationStudioJudgeEvidenceCapability(semantic), projectJudgeEvidence: semantic?.projectJudgeEvidence, deniedEvidenceKeys });
  return { read: { ...read, ...(projected.evidenceProjection === undefined ? {} : { evidenceProjection: projected.evidenceProjection }) }, sent: projected };
}

/**
 * What is sent, as the JSON the request carries (t974, F22). Every part above comes from values held in memory -- a read's
 * account, a page's view, the trail -- and a value JSON has no form for, left anywhere in the summary, has the provider
 * refuse the whole request before it is sent (`../../llm/provider-task/unbounded-json.ts`): an `undefined` array item in
 * `resultEvidence` did, and every completion of three live runs was then "not judged" with no judge call. So the summary
 * leaves here in the form JSON gives it, the form the store and the step log already show: an `undefined` or function
 * member left out, an array item with no JSON form `null`, a number that is not finite `null`. Nothing is cut or reordered.
 */
function jsonForm(value: unknown, holding: Set<object> = new Set()): JsonValue | undefined {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "object" || holding.has(value)) return undefined;
  holding.add(value);
  try {
    if (Array.isArray(value)) return Array.from(value, (item) => jsonForm(item, holding) ?? null);
    const shown: JsonObject = {};
    for (const [key, member] of Object.entries(value)) {
      const kept = jsonForm(member, holding);
      if (kept !== undefined) shown[key] = kept;
    }
    AutomationStudioJudgeEvidenceRetry.carry(value, shown);
    // A witness's page kept in memory beside it goes with the copy, for the judge's page views (`../judge-evidence/witness-pages.ts`).
    AutomationStudioJudgeWitnessPages.carry(value, shown);
    return shown;
  } finally {
    holding.delete(value);
  }
}

function words(text: string): { text: string; withheld: boolean } {
  const screened = automationStudioFlowLessScreenedWords(text);
  return { text: screened.text ?? WITHHELD_WORDS, withheld: screened.withheld };
}

/**
 * What looks found after the first lasting act (`./types.ts`, `looked`), screened again here whatever
 * screened it before, because this is what leaves for the model: every distinct look, whole (size is
 * handled only by `./window-fitting.ts`, which names what it summarised), and an
 * address or a line of what was found that a screen dropped is said as withheld, here or earlier.
 */
function lookedShown(looks: readonly { where: string; found: string; callId?: string }[]): { looks: { where: string; found: string; callId?: string }[]; withheld: boolean } {
  let withheld = false;
  const line = (text: string): string => {
    if (!text.trim()) return text;
    const screened = words(text);
    if (screened.withheld || screened.text === WITHHELD_WORDS) withheld = true;
    return screened.text;
  };
  const shown = looks.map((look) => ({ where: line(look.where), found: look.found.split("\n").map(line).join("\n"), ...(look.callId === undefined ? {} : { callId: line(look.callId) }) }));
  return { looks: shown, withheld };
}

function witness(view: JsonObject | undefined, denied: readonly string[]): { view?: JsonObject; withheld: boolean } {
  if (view === undefined) return { withheld: false };
  const screened = automationStudioResultEndView({ view }, denied);
  return { ...(screened.endView ? { view } : {}), withheld: screened.withheld };
}

/**
 * The rows as a record set, by the smallest copy of `screenedRows`, which
 * `../result-summary.ts` keeps private: with a column's label too, and a column that
 * cannot be sent dropped, because a provider refuses a summary with a credential
 * anywhere in it, a column list included.
 */
function screenedSet(rows: NonNullable<AutomationStudioFlowLessSummary["rows"]>, denied: readonly string[]): { set: AutomationStudioResultRecordSetSummary; columnLabels?: Record<string, string>; withheld: boolean } {
  const declared = rows.columns.length ? rows.columns : [...new Set(rows.rows.flatMap((row) => Object.keys(row)))].map((id) => ({ id, label: id }));
  const sendable = declared.filter((column) => {
    const found = screenAutomationStudioLlmEvidence({ [column.id]: column.label }, denied);
    return !found.deniedKey && !found.secretShaped;
  });
  let withheld = rows.truncated || sendable.length < declared.length;
  const sampleRows = rows.rows.map((row) => {
    const carried: JsonObject = {};
    for (const { id } of sendable) {
      if (!Object.hasOwn(row, id)) continue;
      const value = row[id]!;
      const found = screenAutomationStudioLlmEvidence(value, denied);
      if (found.deniedKey || found.secretShaped || (typeof value === "number" && !Number.isFinite(value))) {
        carried[id] = WITHHELD_VALUE;
        withheld = true;
      } else carried[id] = value;
    }
    return carried;
  });
  const set: AutomationStudioResultRecordSetSummary = {
    datasetId: SET_ID,
    recordCount: Number.isSafeInteger(rows.totalRows) && rows.totalRows >= 0 ? rows.totalRows : sampleRows.length,
    refusedCount: 0,
    truncated: rows.truncated,
    columns: sendable.map((column) => column.id),
    columnsWithheld: false,
    rowsChecked: 0,
    rowsMissingRequired: 0,
    missingRequiredColumns: [],
    ...(sampleRows.length ? { sampleRows } : {})
  };
  const named = sendable.filter((column) => column.label !== column.id);
  return { set, ...(named.length ? { columnLabels: Object.fromEntries(named.map((column) => [column.id, column.label])) } : {}), withheld };
}

function summarizeSupersededWorkingReads(
  evidence: NonNullable<AutomationStudioFlowLessSummary["resultEvidence"]>,
  compactAllWorking = false
): NonNullable<AutomationStudioFlowLessSummary["resultEvidence"]> {
  if (!evidence.working.length || (!compactAllWorking && !evidence.pages.length)) return evidence;
  const hasNonCarriedActive = evidence.pages.some((page) => !page.carried);
  const replacedSources = new Set<string>();
  const replacedSteps = new Set<string>();
  const replacedDatasets = new Set<string>();
  if (evidence.sourceReplacements && typeof evidence.sourceReplacements === "object") {
    for (const receipt of evidence.sourceReplacements.receipts) {
      for (const prior of receipt.from) {
        replacedSources.add(prior.source);
        replacedSteps.add(prior.step);
        if (prior.datasetId) replacedDatasets.add(prior.datasetId);
      }
    }
  }
  const activeDatasetIds = new Set(evidence.pages.flatMap((page) => (page.datasetId === undefined ? [] : [page.datasetId])));
  const activeSources = new Set(evidence.pages.map((page) => page.source));
  let changed = false;
  const working = evidence.working.map((entry) => {
    if (!("rows" in entry) || !Array.isArray(entry.rows) || entry.rows.length === 0) return entry;
    const page = entry;
    const isReplaced = replacedSources.has(page.source) || replacedSteps.has(page.step) || (page.datasetId !== undefined && replacedDatasets.has(page.datasetId));
    const isStaleCarried = page.carried === true && hasNonCarriedActive;
    const isOlderSameStep = evidence.pages.some((active) => active.step === page.step && active.version > page.version)
      || evidence.working.some((other) => "rows" in other && other.step === page.step && other.version > page.version);
    const isSupersededDataset = page.datasetId !== undefined && activeDatasetIds.has(page.datasetId) && !activeSources.has(page.source);
    const superseded = isReplaced || isStaleCarried || isOlderSameStep || isSupersededDataset;
    if (!compactAllWorking && !superseded) return entry;
    changed = true;
    return {
      step: page.step,
      ...(page.position === undefined ? {} : { position: page.position }),
      ...(page.listKey === undefined ? {} : { listKey: page.listKey }),
      ...(page.place === undefined ? {} : { place: page.place }),
      ...(page.where === undefined ? {} : { where: page.where }),
      kept: page.kept,
      ...(page.carried ? { carried: true } : {}),
      ...(superseded ? { superseded: true as const } : {}),
      rowsOmitted: page.rows.length
    };
  });
  return changed ? { ...evidence, working } : evidence;
}

function withScreenedPagePreviews(
  screened: { value: JsonObject; withheld: boolean },
  readPages: readonly { where?: string; place?: string; kept: number; keptRows?: string[] }[],
  rowMarkers?: readonly (Record<string, JsonValue> | undefined)[][]
): { value: JsonObject; withheld: boolean } {
  const pages = Array.isArray(screened.value.pages) ? screened.value.pages : undefined;
  if (!pages?.length || !readPages.length) return screened;
  const used = new Set<number>();
  let changed = false;
  const enriched = pages.map((raw, pageIndex) => {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return raw;
    const page = raw as JsonObject;
    const preview = page.sourcePreview;
    if (typeof preview !== "object" || preview === null || Array.isArray(preview) || (preview as JsonObject).requiresInspection !== true) return raw;
    if (!Array.isArray(page.rows) || page.rows.length > 0 || typeof page.kept !== "number" || page.kept <= 0) return raw;
    const matchIndex = findMatchingReadPage(readPages, used, page, pageIndex);
    const keptRows = matchIndex >= 0 ? readPages[matchIndex]?.keptRows : undefined;
    if (!keptRows?.length) return raw;
    const markersForPage = matchIndex >= 0 ? rowMarkers?.[matchIndex] : undefined;
    if (matchIndex >= 0) used.add(matchIndex);
    changed = true;
    return {
      ...page,
      rowPreviews: keptRows.map((label, index) => {
        const markers = markersForPage?.[index];
        return { index: index + 1, label, ...(markers && Object.keys(markers).length ? { markers } : {}) };
      })
    };
  });
  return changed ? { value: { ...screened.value, pages: enriched }, withheld: screened.withheld } : screened;
}

function findMatchingReadPage(
  readPages: readonly { where?: string; place?: string; kept: number; keptRows?: string[] }[],
  used: ReadonlySet<number>,
  page: JsonObject,
  pageIndex: number
): number {
  const sameWhereAndPlace = readPages.findIndex((read, index) => !used.has(index) && read.keptRows?.length && read.place === page.place && read.where === page.where && read.kept === page.kept);
  if (sameWhereAndPlace >= 0) return sameWhereAndPlace;
  const samePlace = readPages.findIndex((read, index) => !used.has(index) && read.keptRows?.length && read.place !== undefined && read.place === page.place && read.kept === page.kept);
  if (samePlace >= 0) return samePlace;
  const atIndex = readPages[pageIndex];
  if (!used.has(pageIndex) && atIndex?.keptRows?.length && atIndex.kept === page.kept) return pageIndex;
  return readPages.findIndex((read, index) => !used.has(index) && read.keptRows?.length && read.kept === page.kept);
}
