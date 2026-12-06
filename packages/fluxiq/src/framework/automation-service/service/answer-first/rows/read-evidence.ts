// The read's display location and its own account of rows its conditions left out.
// The ledger alone decides identity, place, current conditions and result membership.
//
// **And what its own conditions left out (`leftOut`), for the judge of the result its rows make**
// (`runtime/result-verification/flow-less/read-left-out.ts` says why: run-mwaknxf9-7549d126, where a site
// listing one product as an ad and again as not was judged by name, twice refusing the right rows and then
// passing a list that had lost the non-ad card). A read answers with the rows its conditions turned down,
// beside the rows it kept, in one of two shapes, and nothing else is read; none in either shape is none:
//
// - **A replayed read's `readRows`**, Core's own contract (`AUTOMATION_STUDIO_BUILD_TEST_READ_ROWS_KEY`,
//   `runtime/result-verification/build-test/read-rows.ts`): `leftOutOnlyByThis`, per condition its 0-based
//   `conditionIndex` and the rows it removed by itself, each `{ label, tested? }`, with `observations`, what it
//   read on each; and `leftOutTogether`, rows several conditions left out, under their `conditionIndexes`. It
//   is read at the answer's top, where a replay puts it, or beside the kept rows.
// - **An exploring read's `rejectedRows`**, beside its kept rows under the declared rows key's holder, which the
//   web domain writes (`domain/src/runtime/llm-evidence/node-run/rejected-rows.ts`): `fields`, the column names
//   once; `conditions`, each with its 0-based `where` and `rowsAlone` (or `rows` from a page that did not say
//   which were alone); `rowsWithOthers`, per set of conditions it `failed`, its rows; each row its values in the
//   order of `fields`. What each condition read on the items it left out is the read's own account's
//   `extraction.rejectedObservations`, per condition, which `SVC/summaries/extraction-summary.ts` already reads.
//
// The conditions are worded from the call that asked for the read (its `where` and columns, found as a run's
// are, `runtime/result-verification/read-account/read-parameters.ts`), never from words in the answer. Nothing
// of it is screened here: the judge's copy screens every label and value it says (`flow-less/read-pages-shown.ts`).
//
// **And a saved Flow's own run (run-mwaudvnh-c208d32c).** Its reads reach the result as record batches, not calls,
// and a batch carries the read's own account beside its rows where the answer held one (`AutomationStudioRecordBatch.leftOut`,
// `engine/automation/records/read/left-out.ts`). `automationStudioAnswerFirstBatchLeftOut` reads it by the parser a run's
// reads are read by (`SVC/summaries/extraction-summary.ts`): each condition's `aloneRows` is an `alone` set,
// `togetherRows` a `together` set, `aloneObservations` what each condition found, and the conditions and columns are the
// ones the read was dispatched with. Without it the judge was told what a Flow's read kept and never what it left out,
// and refused a right replay twice over the ad cards it had rightly left out (judges 0131, 0182).
//
import type { JsonObject, JsonValue } from "../../../../../core/index.ts";
import type { AutomationStudioRecordBatch } from "../../../../../engine/automation/contracts.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../runtime/llm/index.ts";
import { AUTOMATION_STUDIO_BUILD_TEST_READ_ROWS_KEY, automationStudioResultReadParameters, type AutomationStudioFlowLessReadLeftOut } from "../../../../../runtime/result-verification/index.ts";
import { extractionSummaryFromOutputs } from "../../summaries/index.ts";
import { automationStudioAnswerFirstAddressSplit } from "./address-split.ts";
import type { AutomationStudioAnswerFirstReadEvidence } from "./read-evidence-type.ts";
import type { AutomationStudioAnswerFirstRowCall } from "./rows-call.ts";

/** The member of an exploring read that holds the rows its conditions turned down. The web domain writes the same word. */
const REJECTED_ROWS_KEY = "rejectedRows";

type LeftOutSet = AutomationStudioFlowLessReadLeftOut["sets"][number];

export function automationStudioAnswerFirstReadEvidenceOf(call: AutomationStudioAnswerFirstRowCall, answer: AutomationStudioLlmEvidenceToolExecutionResult, readRowsKey: string | undefined): AutomationStudioAnswerFirstReadEvidence {
  const live = addressIn(answer, readRowsKey);
  const address = live ?? (isObject(call.value.from) && typeof call.value.from.location === "string" ? call.value.from.location : undefined);
  const list = address === undefined ? undefined : automationStudioAnswerFirstAddressSplit(address);
  const leftOut = leftOutOf(call, answer, readRowsKey);
  return { ...(list ? { list: list.view } : {}), ...(leftOut ? { leftOut } : {}) };
}

function addressIn(answer: AutomationStudioLlmEvidenceToolExecutionResult, readRowsKey: string | undefined): string | undefined {
  const evidence = answer.evidence;
  if (!isObject(evidence)) return undefined;
  const holder = readRowsKey?.split(".")[0];
  const read = holder === undefined ? undefined : evidence[holder];
  const from = answer.draft?.replay?.from;
  const route = isObject(answer.routeState) ? answer.routeState : undefined;
  const routePage = isObject(route?.page) ? route.page : undefined;
  const routeContext = isObject(route?.context) ? route.context : undefined;
  for (const said of [isObject(read) ? read.url : undefined, evidence.location, from?.location, routePage?.location, routeContext?.url, routeContext?.location]) {
    if (typeof said === "string" && said) return said;
  }
  return undefined;
}

/** What the read's conditions left out, as its answer said it (header), or `undefined` when it said none. */
function leftOutOf(call: AutomationStudioAnswerFirstRowCall, answer: AutomationStudioLlmEvidenceToolExecutionResult, readRowsKey: string | undefined): AutomationStudioFlowLessReadLeftOut | undefined {
  const evidence = isObject(answer.evidence) ? answer.evidence : undefined;
  if (!evidence) return undefined;
  const holder = readRowsKey?.split(".")[0];
  const read = holder ? objectAt(evidence, holder) : undefined;
  const asked = automationStudioResultReadParameters(isObject(call.value.parameters) ? call.value.parameters : undefined);
  const where = Array.isArray(asked?.where) ? asked.where : undefined;
  const columns = isObject(asked?.fields) ? asked.fields : undefined;
  const replayed = objectAt(evidence, AUTOMATION_STUDIO_BUILD_TEST_READ_ROWS_KEY) ?? (read ? objectAt(read, AUTOMATION_STUDIO_BUILD_TEST_READ_ROWS_KEY) : undefined);
  const rejected = read ? objectAt(read, REJECTED_ROWS_KEY) : undefined;
  const said = replayed ? fromReadRows(replayed) : rejected ? fromRejectedRows(rejected, where, columns, read) : undefined;
  if (!said?.sets.length) return undefined;
  return { ...(where ? { where } : {}), ...(columns ? { columns } : {}), ...(said.found.some((values) => values !== undefined) ? { found: said.found } : {}), sets: said.sets };
}

/** What a saved Flow's read left out, as its record batch carries it (header), or `undefined` where it carries none or none was left out. */
export function automationStudioAnswerFirstBatchLeftOut(carried: AutomationStudioRecordBatch["leftOut"]): AutomationStudioFlowLessReadLeftOut | undefined {
  if (!carried) return undefined;
  const conditions = objectAt(extractionSummaryFromOutputs({ result: { extraction: carried.extraction } }), "conditions");
  if (!conditions) return undefined;
  const asked = automationStudioResultReadParameters(carried.parameters);
  const where = Array.isArray(asked?.where) ? asked.where : undefined;
  const columns = isObject(asked?.fields) ? asked.fields : undefined;
  const sets: LeftOutSet[] = [];
  arrayAt(conditions, "aloneRows").forEach((rows, index) => {
    const tested = testedColumn(where?.[index], columns);
    const said = (Array.isArray(rows) ? rows : []).flatMap((row) => labelled(row, tested));
    if (said.length) sets.push({ kind: "alone", conditions: [index], rows: said });
  });
  for (const entry of arrayAt(conditions, "togetherRows")) {
    if (!isObject(entry)) continue;
    const failed = arrayAt(entry, "failed").filter(isIndex);
    const rows = arrayAt(entry, "rows").flatMap((row) => labelled(row, undefined));
    if (failed.length && rows.length) sets.push({ kind: "together", conditions: failed, rows });
  }
  if (!sets.length) return undefined;
  const found: (string[] | undefined)[] = [];
  arrayAt(conditions, "aloneObservations").forEach((observations, index) => addFound(found, index, Array.isArray(observations) ? observations : []));
  return { ...(where ? { where } : {}), ...(columns ? { columns } : {}), ...(found.some((values) => values !== undefined) ? { found } : {}), sets };
}

/** A row the parser led by its label, as a replay sends it: its label and, where it holds it, the value the condition tested. */
function labelled(row: JsonValue, tested: string | undefined): JsonObject[] {
  if (!isObject(row)) return [];
  const [first] = Object.entries(row);
  if (!first || typeof first[1] !== "string") return [];
  const value = tested !== undefined && tested !== first[0] ? row[tested] : undefined;
  return [{ [first[0]]: first[1], ...(typeof value === "string" && value ? { [tested!]: value } : {}) }];
}

/** A replayed read's `readRows` (header). */
function fromReadRows(readRows: JsonObject): { sets: LeftOutSet[]; found: (string[] | undefined)[] } {
  const sets: LeftOutSet[] = [];
  const found: (string[] | undefined)[] = [];
  for (const entry of arrayAt(readRows, "leftOutOnlyByThis")) {
    if (!isObject(entry) || !isIndex(entry.conditionIndex)) continue;
    const rows = arrayAt(entry, "rows").filter(isObject);
    if (rows.length) sets.push({ kind: "alone", conditions: [entry.conditionIndex], rows });
    addFound(found, entry.conditionIndex, arrayAt(entry, "observations"));
  }
  for (const entry of arrayAt(readRows, "leftOutTogether")) {
    if (!isObject(entry)) continue;
    const conditions = arrayAt(entry, "conditionIndexes").filter(isIndex);
    const rows = arrayAt(entry, "rows").filter(isObject);
    if (conditions.length && rows.length) sets.push({ kind: "together", conditions, rows });
  }
  return { sets, found };
}

/** An exploring read's `rejectedRows`, its rows made `{ label, tested? }` as a replay sends them (header). */
function fromRejectedRows(rejected: JsonObject, where: readonly JsonValue[] | undefined, columns: JsonObject | undefined, read: JsonObject | undefined): { sets: LeftOutSet[]; found: (string[] | undefined)[] } {
  const fields = arrayAt(rejected, "fields").filter((field): field is string => typeof field === "string");
  const sets: LeftOutSet[] = [];
  if (!fields.length) return { sets, found: [] };
  const row = (values: JsonValue, tested?: string): JsonObject[] => {
    if (!Array.isArray(values)) return [];
    const label = values[0];
    if (typeof label !== "string") return [];
    const at = tested === undefined ? -1 : fields.indexOf(tested);
    const value = at > 0 ? values[at] : undefined;
    return [{ [fields[0]!]: label, ...(typeof value === "string" ? { [tested!]: value } : {}) }];
  };
  for (const entry of arrayAt(rejected, "conditions")) {
    if (!isObject(entry) || !isIndex(entry.where)) continue;
    const tested = testedColumn(where?.[entry.where], columns);
    const alone = arrayAt(entry, "rowsAlone").flatMap((values) => row(values, tested));
    if (alone.length) sets.push({ kind: "alone", conditions: [entry.where], rows: alone });
    const unsplit = arrayAt(entry, "rows").flatMap((values) => row(values, tested));
    if (unsplit.length) sets.push({ kind: "unsplit", conditions: [entry.where], rows: unsplit });
  }
  for (const entry of arrayAt(rejected, "rowsWithOthers")) {
    if (!isObject(entry)) continue;
    const conditions = arrayAt(entry, "failed").filter(isIndex);
    const rows = arrayAt(entry, "rows").flatMap((values) => row(values));
    if (conditions.length && rows.length) sets.push({ kind: "together", conditions, rows });
  }
  const found: (string[] | undefined)[] = [];
  const account = read ? objectAt(read, "extraction") : undefined;
  arrayAt(account, "rejectedObservations").forEach((observations, index) => addFound(found, index, Array.isArray(observations) ? observations : []));
  return { sets, found };
}

/** The column a condition tests: its `field` where that is a column, or the column whose read that field is. */
function testedColumn(condition: JsonValue | undefined, columns: JsonObject | undefined): string | undefined {
  if (!isObject(condition) || typeof condition.field !== "string") return undefined;
  const field = condition.field;
  return columns ? Object.entries(columns).find(([key, read]) => key === field || read === field)?.[0] : undefined;
}

/** The distinct values a condition read on the items it left out, in the order first read, added at its place. */
function addFound(found: (string[] | undefined)[], index: number, observations: readonly JsonValue[]): void {
  const values = observations.flatMap((observation) => (isObject(observation) && observation.state === "present" && typeof observation.value === "string" && observation.value.trim() ? [observation.value] : []));
  if (!values.length) return;
  while (found.length < index) found.push(undefined);
  found[index] = [...new Set([...(found[index] ?? []), ...values])];
}

function objectAt(holder: JsonObject | undefined, key: string): JsonObject | undefined {
  const value = holder?.[key];
  return isObject(value) ? value : undefined;
}

function arrayAt(holder: JsonObject | undefined, key: string): JsonValue[] {
  const value = holder?.[key];
  return Array.isArray(value) ? value : [];
}

function isIndex(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
