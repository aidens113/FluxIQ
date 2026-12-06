// The attempt's one result, fed as the attempt goes (lane t905, design (d) phase 2 wiring): the ledger
// (`../result/port.ts`) is the only thing that says which read rows are the answer. The row sink still stores every
// read's rows (`../rows/`); this decides which of them the answer is, the judge reads and the person gets.
//
// **What feeds it, and from where.**
// - **A call** (`../attempt/call-chain.ts`, `called`): a read's rows as the sink stored them. What the latest decision
//   said of it decides what it is (`expect`, from `../attempt/decide.ts`): a call made with `add` is a draft step's page
//   (lead decision D1), a rerun of a kept read is that step's page under its new version, and any other read is a look,
//   which never changes the result. Its answer carries the line `record` gives (the change line, or a look's line).
// - **A run's pass** (`passed`, the forward run's report, `../attempt/round.ts`): the read the chain just stored is that
//   draft step's page; a step that moves a paging loop's list on says that list's paging (`moved`, or `ended` with the
//   words it said).
// - **A move of a list the model ran itself** (`called`, a call that read nothing): its answer's `listMove` names the
//   list by its `listKey`, and every draft read step of that list gets the verdict on its latest page (`./list-move.ts`,
//   t1013), so the header says a page follows, the list ended, or it is not yet checked.
// - **A list the domain found** (`called`, a call that read nothing): its answer's `listPaging` says, per list by its
//   `listKey`, whether the list shows a way to another page (`./list-pager.ts`, t1032), so the header says a list with
//   no pager holds one page instead of its paging being not yet checked.
// - **A saved Flow's run** (`batches`, `../flow-run/flow-run.ts`): each record batch is a page of its node's draft step.
// - **The draft** (`draft`, before every decision and before the save): each kept read step as it now reads, a look the
//   draft took (`take`, or `add` of a look's step), and a read step that left. A draft step's ledger id is the call that
//   first ran it, kept across its reruns (`standsFor`), so a call's page and the draft's step meet under one id.
// - **A carry-on** (`carried`): the rows an earlier segment found, as the output step's page, marked carried.
//
// **Steps appending to one named output are one answer** (`../result/output-group.ts`): the output step's pages after
// theirs, as a run of the saved Flow fills that output. Each keeps its own pages, version and coverage.
//
// **A row repeated whole is one row** in the answer (a feed that pins one row to every page), as the store's default
// processing dedupes a run's rows: never a cut, only the same row once.
//
// **A read's declared processing shapes the answer** as a saved run's record output would (t869, run-mw37vz9n): the
// output step's own `recordOutput.process` (a sort, a where, a limit), read against the answer's columns, orders and
// bounds its rows. This holds under a declared task too (t994): the data stage (`./stage.ts`) evaluates the read's
// process with the task's declaration over it, never the declaration alone, and there a read's process the contract
// does not accept, or one over a column the answer does not hold, shapes nothing. On the legacy path (no declared
// task) a merged processing that cannot be applied withholds the answer instead (`processed`, since t984).
//
// **And the result's own processing over it (t970).** What `core.set_result_processing` set
// (`../attempt/result-processing.ts`), or on the automatic path the task's declaration, is merged over the output
// step's declaration, key by key, by the one rule both paths share (`./merged-processing.ts`), and shapes
// the answer the same way, with the pages' whole rows as it reads them: a mark read only to filter by is
// tested there and is no column of the answer. What it did -- the counts, and per filter the rows it alone
// left out -- goes to the judge in `evidence().processing`, so the judge checks the filtering rather than
// trusting it; `collected` is the rows it works on, before it, which the tool answers with. Beside the counts goes each
// kept row with the values the processing read on it -- a sort key or a filter's field the asked columns leave out --
// so the judge checks the order and the conditions on the rows themselves (`./kept-key-rows.ts`, t1072).
//
// Lines said away from a call (a run's passes, the draft's own changes) are told once, with the header, in the next
// request's fixed slot (`slot`). Nothing here caps or cuts: every page holds every row its read kept.
import { automationStudioRecordCapturedFields, automationStudioRecordRowIdentity, parseAutomationStudioRecordProcessing, type AutomationStudioRecordProcessing, type AutomationStudioRecordProcessingAccount, type AutomationStudioRecordSchema } from "@fluxiq/contracts/automation";
import { lowerDerivedColumnsForContract, projectDerivedColumnRows, resolveRequestedDerivedColumns } from "../../../../../runtime/flow-authoring/bootstrap/authoring/result-processing/index.ts";
import type { JsonObject, JsonValue } from "../../../../../core/index.ts";
import { stableJson } from "../../stable-json.ts";
import type { AutomationStudioRecordBatch } from "../../../../../engine/automation/contracts.ts";
import { automationStudioFlowDraftStepId, automationStudioFlowDraftStepIsAction, type AutomationStudioFlowDraftStep } from "../../../../../runtime/flow-authoring/draft/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../runtime/llm/index.ts";
import type { AutomationStudioFlowLessSummary, AutomationStudioResultEvidenceBundle, AutomationStudioResultEvidencePage, AutomationStudioResultEvidenceProcessing, AutomationStudioResultEvidenceSourceRef } from "../../../../../runtime/result-verification/index.ts";
import { automationStudioAnswerFirstResultCoverage } from "../result/index.ts";
import { automationStudioAnswerFirstResultPort, automationStudioAnswerFirstResultStepHolder, type AutomationStudioAnswerFirstResultEvent, type AutomationStudioAnswerFirstResultPort, type AutomationStudioAnswerFirstResultRead, type AutomationStudioAnswerFirstResultStepRef } from "../result/index.ts";
import { automationStudioAnswerFirstProcessedRows, automationStudioAnswerFirstReadSchema, type AutomationStudioAnswerFirstRowCall, type AutomationStudioAnswerFirstRowsStored, type AutomationStudioAnswerFirstRowsSummary } from "../rows/index.ts";
import { automationStudioAnswerFirstResultIntermediate, automationStudioAnswerFirstResultReadOfBatch, automationStudioAnswerFirstResultReadOfCall, automationStudioAnswerFirstResultVersionOf } from "./read-of.ts";
import { automationStudioAnswerFirstStoredDatasetId } from "../rows/index.ts";
import { automationStudioAnswerFirstResultWritesOf } from "./writes-of.ts";
import type { AutomationStudioAnswerFirstProcessingDeclaration } from "../result-processing/index.ts";
import { automationStudioAnswerFirstDataStage } from "./stage.ts";
import { automationStudioAnswerFirstMergedProcessing } from "./merged-processing.ts";
import { automationStudioAnswerFirstKeptKeyRows } from "./kept-key-rows.ts";
import { automationStudioAnswerFirstRenamedRow } from "./asked-view.ts";
import { automationStudioAnswerFirstResultSchema } from "./schema.ts";
import type { AutomationStudioAnswerFirstResultReadiness } from "./readiness.ts";
import { automationStudioAnswerFirstResultSourceState } from "./source-state.ts";
import { automationStudioAnswerFirstResultReplacements } from "./replacements.ts";
import { readAutomationStudioAnswerFirstResultEvidence } from "./read-evidence.ts";
import { automationStudioAnswerFirstListContinuation, automationStudioAnswerFirstListMoveOf, automationStudioAnswerFirstListMovePaging } from "./list-move.ts";
import { automationStudioAnswerFirstListPagerEvents } from "./list-pager.ts";
import { automationStudioAnswerFirstReadPlaces } from "./place-of.ts";
import { automationStudioAnswerFirstLeftReads } from "./left-reads.ts";
import { automationStudioAnswerFirstReturnedPages } from "./returned-pages.ts";
import { automationStudioAnswerFirstSharedFields } from "./shared-fields.ts";
import { automationStudioDatasetCaptureData } from "../../../../../engine/automation/records/source/index.ts";

/** What the latest decision says its call is: a step the draft adds as it runs, or a rerun of a kept step. Absent: a look. */
export type AutomationStudioAnswerFirstResultIntent =
  | { kind: "add"; position: number; intermediate: boolean }
  | { kind: "rerun"; step: AutomationStudioFlowDraftStep };

type ReadPages = NonNullable<AutomationStudioFlowLessSummary["readPages"]>;
/** A run pass's answer, as the forward run reports it (`runtime/llm/node-tools/replay/forward.ts`). */
type PassAnswer = Pick<AutomationStudioLlmEvidenceToolExecutionResult, "evidence" | "effectApplied" | "resultCode">;

export type AutomationStudioAnswerFirstResultFeed = {
  readonly port: AutomationStudioAnswerFirstResultPort;
  /** What the decision just made says its call is (header). */
  expect(intent: AutomationStudioAnswerFirstResultIntent | undefined): void;
  /** One call through the chain, with what the sink stored of it (`undefined`: not a read). Answers the line its answer carries. */
  called(call: AutomationStudioAnswerFirstRowCall, answer: AutomationStudioLlmEvidenceToolExecutionResult, stored: AutomationStudioAnswerFirstRowsStored | undefined): string | undefined;
  /** A run's pass of `step` answered, within the draft `steps`. */
  passed(step: AutomationStudioFlowDraftStep, steps: readonly AutomationStudioFlowDraftStep[], answer: PassAnswer): void;
  /** A saved Flow's run's batches, each with the draft step its node stands for, where one does. */
  batches(entries: readonly { batch: AutomationStudioRecordBatch; step: AutomationStudioFlowDraftStep | undefined }[]): void;
  /** Rows an earlier segment of this attempt found, carried on into this one. */
  carried(steps: readonly AutomationStudioFlowDraftStep[], rows: readonly JsonObject[], datasetId: string | undefined): void;
  /** Restore only the original contributing evidence pages and their copied retained schemas. */
  restored(entries: readonly { step: AutomationStudioFlowDraftStep; read: AutomationStudioAnswerFirstResultRead; version: number; schema: AutomationStudioRecordSchema; datasetId?: string; leftOut?: AutomationStudioResultEvidencePage["leftOut"] }[], sourceReplacements?: AutomationStudioResultEvidenceBundle["sourceReplacements"]): void;
  sourceUnavailable(reason: string, originalEvidence?: AutomationStudioResultEvidenceBundle | undefined): void;
  /** Internal forward-walk receipt: a complete fresh collection may supersede unavailable originals. */
  collectionReplaced(receipt: { from: number; to: number; callIds: readonly string[]; readSince: number; steps: readonly AutomationStudioFlowDraftStep[] }): JsonObject | undefined;
  /** The draft as it now stands. */
  draft(steps: readonly AutomationStudioFlowDraftStep[]): void;
  /** The fixed slot's words for the next request: the header, and what changed since the last request away from a call. */
  slot(): string;
  /** The answer, as the completion check, the attempt's row and the ending read it. */
  rows(): AutomationStudioAnswerFirstRowsSummary;
  /** The result's pages (the output step's, after those of the steps appending to its output), as the judge is told them. */
  readPages(): ReadPages;
  /** Every contributing page, its current conditions and coverage, the sure column contract and working evidence. */
  evidence(): AutomationStudioResultEvidenceBundle;
  /** Exact current contributing identities; absence or several matches must remain unknown to consumers. */
  sourceRefs(source: string): readonly AutomationStudioResultEvidenceSourceRef[];
  /** Current source authority only. Does not evaluate automatic processing or historical fallback pages. */
  sourceProof(): Pick<AutomationStudioResultEvidenceBundle, "pages" | "sourceReplacements">;
  /** The empty result's refusal, where a look holds rows the draft could take; `undefined` otherwise. */
  emptyRefusal(): string | undefined;
  /** The ledger id of a draft step. */
  idOf(step: AutomationStudioFlowDraftStep): string;
  /** The result processing `core.set_result_processing` holds (header); `undefined` clears it. */
  setProcessing(declared: AutomationStudioRecordProcessing | undefined): void;
  /** Clears stale processing bindings (for example after a row reset or `change_approach`). */
  clearProcessing?(): void;
  /** Valid read row handles currently recorded in this attempt. */
  rowHandles?(): string[];
  /** Clears recorded row handles across round resets or run-scope release so stale handles are never advertised. */
  clearRowHandles?(): void;
  /** The rows the answer is made from, before any processing, with their schema: what the result processing reads (header). */
  collected(): { datasetId: string; schema: AutomationStudioRecordSchema; rows: JsonObject[]; completeCoverage?: boolean } | undefined;
  readiness(): AutomationStudioAnswerFirstResultReadiness;
  processingDeclaration(): AutomationStudioAnswerFirstProcessingDeclaration | undefined;
  boundProcessing(): AutomationStudioRecordProcessing | undefined;
  /** Canonical saved configuration, retaining only explicit input value bindings. */
  storedProcessing(): JsonObject | undefined;
  amendProcessing(process: JsonValue, why: string | undefined, options?: { allowClearToActionOnly?: boolean | undefined }): { ok: true; changed: boolean } | { ok: false; reason: string };
  /** Promote an undeclared task declaration to action-only (`task: null`, next revision) after judged confirmation. */
  acceptActionOnly(): boolean;
  /** Whether the task explicitly requires data/records output rather than a prose answer. */
  requiresDataOutput?(): boolean;
  /** Output-column alias mappings (`asked` != stored `field`) from the latest evaluation. */
  columnAliases?(): ReadonlyArray<{ asked: string; field: string }>;
  /** Where the rows hold the request's columns, said to the model (`./column-names.ts`, t1074); absent where nothing needs saying. */
  columnNames(): string | undefined;
};

const EMPTY: AutomationStudioAnswerFirstRowsSummary = { totalRows: 0, truncated: false, columns: [], rows: [] };
const CARRIED_SOURCE = "carried";
const PUBLICATION_TRACKING_MISSING = "The attempt's pending-publication metadata is unavailable. Restore the exact private record before publishing an answer; a later read cannot prove which earlier answer publications need retirement. The original source records and processing reference are preserved.";

export function automationStudioAnswerFirstResultFeed(input: { instructionText: string; readRowsKey: string | undefined; processing?: AutomationStudioAnswerFirstProcessingDeclaration | undefined; processingReferenceTimeMs?: number | null | undefined; requiresDataOutput?: true | undefined; inputs?: Readonly<Record<string, JsonValue>> | undefined; publicationTrackingComplete?: boolean | undefined; sourceRecorded?: ((refs: readonly AutomationStudioResultEvidenceSourceRef[], call?: AutomationStudioAnswerFirstRowCall) => void) | undefined }): AutomationStudioAnswerFirstResultFeed {
  /** Every page that left the ledger, kept as the judge's evidence (`./left-reads.ts`, t1067): every change to the ledger goes through this port. */
  const left = automationStudioAnswerFirstLeftReads();
  const ledgerPort = automationStudioAnswerFirstResultPort(input.instructionText);
  const port: AutomationStudioAnswerFirstResultPort = { ...ledgerPort, record: (events, counts) => {
    const before = ledgerPort.ledger();
    const line = ledgerPort.record(events, counts);
    left.changed(before, ledgerPort.ledger());
    return line;
  } };
  const stage = automationStudioAnswerFirstDataStage(input.processing, input.processingReferenceTimeMs, input.requiresDataOutput === true, input.inputs);
  const reference = input.processingReferenceTimeMs ?? Date.now();
  let legacyRefusal: string | undefined;
  const replacements = automationStudioAnswerFirstResultReplacements();
  /** A place for every read the pager named none for, from the page it ran on and the moves its list has made (`./place-of.ts`). */
  const places = automationStudioAnswerFirstReadPlaces();
  const carriedLeftOut = new Map<string, AutomationStudioResultEvidencePage["leftOut"]>();
  const carriedVersions = new Map<string, number>();
  const workingOnlySteps = new Set<string>();
  const rowHandles = new Set<string>();
  /** A draft step's chain (its own id, or the step it stands for) to its ledger id. */
  const ids = new Map<string, string>();
  /** Each page's source to the dataset the sink stored it under, and the sources whose read was cut by the schema's limit. */
  const datasets = new Map<string, string>();
  const schemas = new Map<string, AutomationStudioRecordSchema>();
  const sourceState = automationStudioAnswerFirstResultSourceState((from, to) => { replacements.page(from, to, schemas.get(to.source)); });
  const truncated = new Set<string>();
  /** Each step's declared processing, by its ledger id, as its latest read or its draft input said it. */
  const processes = new Map<string, unknown>();
  const declare = (id: string, input: JsonObject): void => {
    const process = declaredProcess(input);
    if (process === undefined) processes.delete(id);
    else processes.set(id, process);
  };
  /** The result processing the tool holds, merged over the output step's own (header). */
  let held: AutomationStudioRecordProcessing | undefined;
  /** What the latest processing of the answer did, for the judge (header); absent where nothing was declared. */
  let account: ProcessedAccount | undefined;
  let intent: AutomationStudioAnswerFirstResultIntent | undefined;
  let nonPagingMutated = false;
  const continuation = automationStudioAnswerFirstListContinuation();
  /** The latest pass's read, for the forward run's report of it (`passed`). */
  let pass: { read?: AutomationStudioAnswerFirstResultRead; call?: AutomationStudioAnswerFirstRowCall } | undefined;
  const said: string[] = [];
  const told = (line: string | undefined): void => { if (line) said.push(line); };

  const groupColumns = (group: readonly ReturnType<typeof port.outputGroup>[number][]): ReadonlySet<string> => {
    const fieldKeys = group.flatMap((step) => Object.keys(step.reads.fields));
    if (fieldKeys.length > 0) return new Set(fieldKeys);
    const schemaFields = group.flatMap((step) => step.pages.flatMap((page) => schemas.get(page.source)?.fields.filter((f) => f.handling !== "exclude").map((f) => f.id) ?? []));
    if (schemaFields.length > 0) return new Set(schemaFields);
    return new Set(group.flatMap((step) => step.pages.flatMap((page) => page.kept.flatMap((row) => Object.keys(row)))));
  };
  const readColumns = (read: AutomationStudioAnswerFirstResultRead, schema?: AutomationStudioRecordSchema): ReadonlySet<string> => {
    const fieldKeys = Object.keys(read.version.fields);
    if (fieldKeys.length > 0) return new Set(fieldKeys);
    if (schema?.fields.length) return new Set(schema.fields.filter((f) => f.handling !== "exclude").map((f) => f.id));
    return new Set(read.kept.flatMap((row) => Object.keys(row)));
  };
  const latestGroupWhere = (group: readonly ReturnType<typeof port.outputGroup>[number][]): string | undefined => {
    let latest: { seq: number; where?: string | undefined } | undefined;
    for (const step of group) for (const page of step.pages) if (latest === undefined || page.seq > latest.seq) latest = page;
    return latest?.where;
  };

  const idOf = (step: AutomationStudioFlowDraftStep): string => {
    const chain = step.standsFor ?? step.id ?? `p${step.position}`;
    // The step's own id first: a step the ledger already met keeps its ledger id when it later comes to stand for
    // another. That is a hand fix put in a broken saved step's place at the ending (`../flow-run/stand-in.ts`), whose
    // pages are its own call's; through the chain it would take the broken step's id, and its pages would drop out of
    // the result. A rerun is a new step the ledger has not met, so it still takes the id of the step it reran.
    const id = (step.id === undefined ? undefined : ids.get(step.id)) ?? ids.get(chain) ?? step.callId ?? chain;
    ids.set(chain, id);
    if (step.id !== undefined) ids.set(step.id, id);
    return id;
  };
  const isWorkingStep = (step: AutomationStudioFlowDraftStep): boolean => {
    const id = idOf(step);
    return workingOnlySteps.has(id) || (step.callId !== undefined && workingOnlySteps.has(step.callId));
  };
  const refOf = (step: AutomationStudioFlowDraftStep): AutomationStudioAnswerFirstResultStepRef => withWrites({ id: idOf(step), position: step.position, intermediate: isWorkingStep(step) || automationStudioAnswerFirstResultIntermediate(step.input) }, step.input);
  const clearProcessing = (): void => {
    held = undefined;
    account = undefined;
    legacyRefusal = undefined;
    stage.clear();
  };
  const isIncompatibleFollowUp = (now: Extract<AutomationStudioAnswerFirstResultIntent, { kind: "add" }>, call: AutomationStudioAnswerFirstRowCall, read: AutomationStudioAnswerFirstResultRead): boolean => {
    if (now.intermediate) return false;
    const priorGroup = port.outputGroup();
    const priorOutput = priorGroup.at(-1);
    const priorCaptures = priorGroup.flatMap((step) => step.pages);
    if (!priorOutput || !priorCaptures.some((entry) => entry.kept.length > 0)) return false;
    const incomingWrites = withWrites({ id: call.callId, position: now.position, intermediate: now.intermediate }, call.value).writes;
    const priorCols = new Set([
      ...priorGroup.flatMap((step) => Object.keys(step.reads.fields)),
      ...priorCaptures.flatMap((entry) => entry.kept.flatMap((row) => Object.keys(row)))
    ]);
    const incomingCols = new Set([
      ...Object.keys(read.version.fields),
      ...read.kept.flatMap((row) => Object.keys(row))
    ]);
    if (read.version.listKey === undefined) {
      if (incomingWrites !== undefined) return false;
      const priorRowsCount = priorCaptures.reduce((sum, entry) => sum + entry.kept.length, 0);
      const scalarIncoming = read.kept.length <= 1 && incomingCols.size <= 1;
      return (priorRowsCount > 1 || priorCols.size > 1) && scalarIncoming;
    }
    const sameOutput = (incomingWrites?.datasetId ?? undefined) === (priorOutput.writes?.datasetId ?? undefined);
    if (!(sameOutput || incomingWrites?.append === true)) return false;
    if (incomingWrites?.datasetId !== undefined && !incomingWrites.append) return false;
    if (!priorGroup.some((step) => step.reads.listKey !== undefined)) return false;
    if (priorGroup.some((step) => step.reads.listKey === read.version.listKey)) return false;
    const overlap = [...priorCols].some((col) => incomingCols.has(col));
    const contractCols = port.ledger().contract.sure ? port.ledger().contract.columns : [];
    const processingCols = stage.processing()?.columns ?? [];
    const required = [...contractCols, ...processingCols].filter((col) => priorCols.has(col));
    const missingRequired = required.some((col) => !incomingCols.has(col));
    return !overlap || missingRequired || read.kept.length === 0;
  };
  const isLook = (source: string | undefined): boolean => source !== undefined && port.ledger().looks.some((look) => look.source === source);
  /**
   * A kept step that reads a list: one the ledger met, one written with a read's columns, a look the draft took, one the
   * model named the result (so the header names the step the draft does, t1085), or one whose pages left the ledger
   * with it and come back with it (`./returned-pages.ts`).
   */
  const isReadStep = (step: AutomationStudioFlowDraftStep): boolean => step.disposition === "kept" && step.effect === "observe" && automationStudioFlowDraftStepIsAction(step)
    && (automationStudioAnswerFirstResultStepHolder(port.ledger(), idOf(step)) !== undefined || Object.keys(automationStudioAnswerFirstResultVersionOf(step.input).fields).length > 0 || automationStudioAnswerFirstResultWritesOf(step.input) !== undefined || isLook(step.callId)
      || step.result === true || left.reads().some((gone) => gone.step.id === idOf(step)));
  const stored = (source: string, datasetId: string | undefined, cut: boolean, schema?: AutomationStudioRecordSchema): void => {
    carriedLeftOut.delete(source);
    carriedVersions.delete(source);
    if (datasetId !== undefined) datasets.set(source, datasetId);
    if (cut) truncated.add(source);
    if (schema !== undefined) schemas.set(source, structuredClone(schema));
  };
  const retainedSchema = () => automationStudioAnswerFirstResultSchema(port.outputGroup().flatMap((step) => step.pages).map((page) => ({ source: page.source, schema: schemas.get(page.source) })));
  const refreshed = (step: string, read: AutomationStudioAnswerFirstResultRead): void => {
    if (!schemas.has(read.source)) return;
    const holder = automationStudioAnswerFirstResultStepHolder(port.ledger(), step)?.id ?? step;
    const version = sourceState.replace(holder, read, datasets.get(read.source));
    if (version !== undefined) carriedVersions.set(read.source, version);
  };

  const rows = (): AutomationStudioAnswerFirstRowsSummary => {
      account = undefined;
      legacyRefusal = undefined;
      if (input.publicationTrackingComplete === false) return EMPTY;
      if (sourceState.reason() !== undefined && stage.active()) return EMPTY;
      // The output step, after the steps appending to its output before it (`../result/output-group.ts`).
      const group = port.outputGroup();
      const output = group.at(-1);
      if (!output) {
        stage.evaluate({ rows: [], columns: [] });
        return EMPTY;
      }
      const answer = port.answer();
      const pages = group.flatMap((step) => step.pages);
      const sources = pages.map((page) => page.source);
      const datasetId = automationStudioAnswerFirstStoredDatasetId("step", output.id, output.version);
      if (!sources.length) {
        stage.evaluate({ rows: [], columns: [] });
        return EMPTY;
      }
      // A row repeated whole on two pages is one row, as the store's default processing counts it.
      const columns = answer.columns.length ? answer.columns : [...new Set(group.flatMap((step) => Object.keys(step.reads.fields)))];
      const schema = retainedSchema();
      // Pages read by several extractions of one list are deduped on the fields they all hold (`./shared-fields.ts`, t1091),
      // unless their schemas declare a primary key, which is the identity they already agree on.
      const identity = schema.ok && schema.schema.primaryKey?.length ? undefined : automationStudioAnswerFirstSharedFields(pages.map((page) => schemas.get(page.source)));
      if (stage.active()) {
        sourceState.validate(baseEvidence(false), datasets);
        if (sourceState.reason() !== undefined) return EMPTY;
        const evaluated = stage.evaluate({ ...(schema.ok ? { schema: schema.schema } : { schemaIssues: schema.issues }), rows: group.flatMap((step) => step.pages.flatMap((page) => {
          // What this page's own read captured, from its own schema: a captured field the item does not show is a definite
          // "not shown", never missing evidence (t993). A page with no schema of its own captured nothing knowable.
          const own = schemas.get(page.source);
          const captured = own === undefined ? undefined : automationStudioRecordCapturedFields(own);
          return page.kept.map((values) => ({ values, nodeId: step.id, batchKey: page.source, ...(captured === undefined ? {} : { captured }) }));
        })), columns, askedColumns: port.ledger().contract.sure ? port.ledger().contract.columns : undefined, own: processes.get(output.id), renamed: renamedOf(group), identity });
        // Each kept row with the values the processing read on it, beside the asked columns (`./kept-key-rows.ts`, t1072),
        // read from the stored rows and shown under the answer's names (`./asked-view.ts`, t1074).
        const renames = evaluated.renames ?? new Map<string, { id: string; label: string }>();
        const storedColumns = evaluated.summary?.columns.map((column) => [...renames].find(([, to]) => to.id === column.id)?.[0] ?? column.id);
        const keptRows = evaluated.processing && evaluated.storedRows && storedColumns ? automationStudioAnswerFirstKeptKeyRows(evaluated.storedRows, evaluated.processing, storedColumns, reference)?.map((row) => automationStudioAnswerFirstRenamedRow(row, renames)) : undefined;
        if (evaluated.processing && evaluated.account) account = { declared: evaluated.processing, account: evaluated.account, ...(keptRows ? { keptRows } : {}) };
        return evaluated.summary ? { datasetId, totalRows: evaluated.summary.rows.length, truncated: sources.some((source) => truncated.has(source)), ...evaluated.summary } : EMPTY;
      }
      const shaped = processed(pages.flatMap((page) => page.kept), columns, automationStudioAnswerFirstMergedProcessing(processes.get(output.id), held), schema.ok ? schema.schema : undefined, reference, identity);
      account = shaped.account;
      legacyRefusal = shaped.refusal;
      return { datasetId, totalRows: shaped.rows.length, truncated: sources.some((source) => truncated.has(source)), columns: shaped.columns, rows: shaped.rows };
  };
  const record = (events: readonly AutomationStudioAnswerFirstResultEvent[], before = rows().totalRows, call?: AutomationStudioAnswerFirstRowCall): string | undefined => {
    const line = port.record(events, { before, after: () => rows().totalRows });
    const current = baseEvidence(false);
    replacements.observed(current, schemas);
    const sources = new Set(events.flatMap((event) => event.kind === "page" ? [event.read.source] : []));
    if (sources.size) input.sourceRecorded?.(current.pages.filter((page) => sources.has(page.source)).map((page) => ({ source: page.source, step: page.step, version: page.version, ...(page.datasetId === undefined ? {} : { datasetId: page.datasetId }) })), call);
    return line;
  };
  /** What the answer's processing did, as the judge is shown it (header); nothing where none was declared. */
  const processingEvidence = (): { processing?: AutomationStudioResultEvidenceProcessing } => {
    rows();
    return account ? { processing: automationStudioAnswerFirstProcessingEvidence(account) } : {};
  };

  const baseEvidence = (processed = true): AutomationStudioResultEvidenceBundle => {
    const ledger = port.ledger();
    // Every step whose pages are the answer, each page and coverage under its own step and version.
    const group = port.outputGroup();
    const page = (read: AutomationStudioAnswerFirstResultRead, step: string, version: number, position?: number): AutomationStudioResultEvidencePage => {
      const leftOut = carriedLeftOut.get(read.source) ?? read.leftOut;
      const result: AutomationStudioResultEvidencePage = { source: read.source, ...(datasets.has(read.source) ? { datasetId: datasets.get(read.source)! } : {}), step, version: carriedVersions.get(read.source) ?? version, ...(position === undefined ? {} : { position }), conditions: read.version.conditions, fields: read.version.fields, ...(read.version.listKey === undefined ? {} : { listKey: read.version.listKey }), ...(read.where === undefined ? {} : { where: read.where }), ...(read.place === undefined ? {} : { place: read.place }), kept: read.kept.length, rows: read.kept, ...(read.invalidCount === undefined ? {} : { invalidCount: read.invalidCount }), ...(leftOut === undefined ? {} : { leftOut }), ...(read.carried ? { carried: true } : {}) };
      if (read.sourceCapture !== undefined) result.sourceCapture = read.sourceCapture;
      if (read.sourceStage !== undefined) result.sourceStage = read.sourceStage;
      automationStudioDatasetCaptureData.stage(result, automationStudioDatasetCaptureData.stageOf(read));
      return result;
    };
    return {
      pages: group.flatMap((output) => output.pages.map((read) => page({ ...read, version: output.reads }, output.id, output.version, output.position))),
      coverage: group.map((output) => {
        const coverage = automationStudioAnswerFirstResultCoverage(output);
        return { step: output.id, version: output.version, places: coverage.places, first: coverage.first, ...(coverage.last ? { last: { place: coverage.last.place, ...(coverage.last.paging ? { paging: coverage.last.paging } : {}) } } : {}) };
      }),
      ...(ledger.contract.sure && ledger.contract.columns.length ? { answerContract: { columns: ledger.contract.columns } } : {}),
      // A working read goes with its rows, page by page, as a page of the answer and a look do (t1048): run-mwvgjb8c-5a1f2ae3's
      // first read kept the right row and reached the judge as a count, so the judge passed a dearer row it could see. A
      // working step that has read no page yet is said by its count. Every read that ran and left the draft follows, page by
      // page, under the step and version it was read under (`./left-reads.ts`, t1067): the draft decides the Flow, not what
      // the judge may see. A step that left holds no position in the draft.
      working: [
        ...ledger.steps.filter((step) => !group.includes(step)).flatMap((step): AutomationStudioResultEvidenceBundle["working"][number][] => step.pages.length
          ? step.pages.map((read) => page({ ...read, version: step.reads }, step.id, step.version, step.position))
          : [{ step: step.id, position: step.position, ...(step.reads.listKey === undefined ? {} : { listKey: step.reads.listKey }), kept: 0 }]),
        ...left.reads().map((gone) => page({ ...gone.page, version: gone.step.reads }, gone.step.id, gone.step.version))
      ],
      looks: ledger.looks.map((read) => page(read, "look", 1)),
      ...(processed ? processingEvidence() : {})
    };
  };
  /**
   * The header with the answer's row count and, where it holds rows, the columns processing left it: the header then
   * says which columns the request names that the rows do not hold (`../result/header.ts`, t1032). `answerRows` is the
   * caller's count where it gives one, which is the same answer's.
   */
  const answerHeader = (answerRows?: number): string => {
    const now = rows();
    return port.header(answerRows ?? now.totalRows, now.totalRows > 0 && now.columns.length ? now.columns.map((column) => column.id) : undefined);
  };

  return {
    // Every header said through the feed carries the answer's own columns, the refused completion's included (`../attempt/round.ts`).
    port: { ...port, header: (answerRows, answerColumns) => (answerColumns === undefined ? answerHeader(answerRows) : port.header(answerRows, answerColumns)) },
    idOf,
    processingDeclaration: stage.declaration,
    requiresDataOutput: () => input.requiresDataOutput === true,
    columnAliases: () => (stage.naming()?.asked?.held ?? []).filter(({ asked, field }) => asked !== field).map(({ asked, field }) => ({ asked, field })),
    columnNames: () => stage.naming()?.text,
    sourceUnavailable(reason, originalEvidence) {
      const current = baseEvidence();
      const original = readAutomationStudioAnswerFirstResultEvidence(originalEvidence ?? current);
      if (original) {
        replacements.restore(original.sourceReplacements);
        replacements.remember(original.pages);
      }
      sourceState.hold(reason, originalEvidence ?? current, current, originalEvidence !== undefined, datasets);
    },
    collectionReplaced(receipt) {
      if (!stage.active()) return undefined;
      const pending = sourceState.reason() !== undefined;
      const refuse = (said: string): JsonObject => ({ replaced: false, code: "answer_first.collection_replacement_incomplete", said });
      const group = port.outputGroup();
      const pages = group.flatMap((step) => step.pages);
      const invoked = new Set(receipt.callIds);
      if (!Number.isSafeInteger(receipt.readSince) || receipt.readSince < 0 || !pages.length || pages.some((page) => page.seq < receipt.readSince || !invoked.has(page.source) || page.carried || page.invalidCount !== 0 || !schemas.has(page.source))) return refuse("A replacement needs actual fresh read occurrences from this one forward invocation, each with its full retained schema and known zero rejected originals. Older reads, even with reused call ids, cannot supply it.");
      if (!retainedSchema().ok) return refuse("The fresh collection's complete retained schemas are unavailable or disagree.");
      const members = receipt.steps.filter((step) => step.disposition === "kept" && group.some((held) => automationStudioAnswerFirstResultStepHolder(port.ledger(), idOf(step))?.id === held.id));
      if (group.some((held) => !members.some((step) => automationStudioAnswerFirstResultStepHolder(port.ledger(), idOf(step))?.id === held.id))) return refuse("A contributing read is not identified in this actual kept forward draft.");
      const positions = members.map((step) => step.position);
      for (const step of members) {
        if (step.routing?.kind !== "repeat") continue;
        const through = step.routing.through;
        const end = receipt.steps.find((item) => automationStudioFlowDraftStepId(item) === through);
        if (!end) return refuse("The collection's declared paging boundary is unavailable.");
        positions.push(end.position);
      }
      if (!positions.length || positions.some((position) => position < receipt.from || position > receipt.to)) return refuse("The successful forward range must include the contributing reads and their declared paging boundaries.");
      const current = baseEvidence(false);
      if (current.coverage.length !== group.length || current.coverage.some((coverage) => coverage.first !== "read" || coverage.last?.paging?.verdict !== "ended")) return refuse("A finished walk is not a complete collection. Re-read from the actual first place the list starts and observe the list ending for each contributing group. An opaque/unplaced start remains unknown; a data limit with global ordering does not prove collection completeness.");
      if (pending && !sourceState.supersede(current)) return refuse("The complete fresh collection does not match the known original source/list identity. Do not substitute an unrelated collection.");
      const minted = replacements.collection(current, schemas);
      if (!pending && !minted) return undefined;
      told("A complete fresh collection superseded earlier source evidence; it was collected now.");
      return { replaced: true, kind: "fresh_collection", sources: pages.map((page) => page.source), readSince: receipt.readSince };
    },
    boundProcessing() {
      rows();
      return input.publicationTrackingComplete !== false && sourceState.reason() === undefined ? stage.processing() : undefined;
    },
    storedProcessing() {
      rows();
      return input.publicationTrackingComplete !== false && sourceState.reason() === undefined ? stage.storedProcessing() : undefined;
    },
    readiness() {
      rows();
      const missing = sourceState.reason();
      return input.publicationTrackingComplete === false ? { state: "missing-evidence", code: "answer_first.publication_tracking_missing", reason: PUBLICATION_TRACKING_MISSING } : missing !== undefined && stage.active() ? { state: "missing-evidence", code: "answer_first.processing_source_missing", reason: missing } : legacyRefusal === undefined ? stage.readiness() : { state: "missing-evidence", code: "answer_first.processing_invalid", reason: legacyRefusal };
    },
    amendProcessing(process, why, options) {
      const schema = retainedSchema();
      const group = port.outputGroup();
      const naming = { rows: group.flatMap((step) => step.pages).flatMap((page) => page.kept), asked: port.ledger().contract.sure ? port.ledger().contract.columns : undefined, renamed: renamedOf(group) };
      return stage.amend(process, why, schema.ok ? schema.schema : undefined, naming, options);
    },
    acceptActionOnly() {
      return stage.acceptActionOnly();
    },
    setProcessing(declared) {
      held = declared;
    },
    clearProcessing,
    rowHandles() {
      return [...rowHandles];
    },
    clearRowHandles() {
      rowHandles.clear();
    },
    collected() {
      const group = port.outputGroup();
      const output = group.at(-1);
      const rows = group.flatMap((step) => step.pages).flatMap((page) => page.kept.map((row) => ({ ...row })));
      const actual = retainedSchema();
      const schema = actual.ok ? actual.schema : stage.active() ? undefined : rows.length ? automationStudioAnswerFirstReadSchema(rows) : undefined;
      const completeCoverage = group.length > 0 && group.every((step) => step.pages.length > 0 && step.pages.every((page) => page.completeCoverage === true));
      return output && schema ? { datasetId: automationStudioAnswerFirstStoredDatasetId("step", output.id, output.version), schema, rows, ...(completeCoverage ? { completeCoverage: true } : {}) } : undefined;
    },
    expect(next) {
      intent = next;
    },
    called(call, answer, storedRows) {
      const before = rows().totalRows;
      const beforeOutput = port.outputGroup().at(-1);
      const read = storedRows && !storedRows.failure ? automationStudioAnswerFirstResultReadOfCall(call, answer, storedRows.rows, input.readRowsKey, undefined, storedRows.invalidCount) : undefined;
      if (read) {
        stored(call.callId, storedRows?.datasetId, storedRows?.truncated === true, storedRows?.schema);
        if (isObject(answer.evidence) && isObject(answer.evidence.data) && typeof answer.evidence.data.run === "string") {
          rowHandles.add(answer.evidence.data.run);
        }
      }
      if (typeof call.value.replay === "string") {
        if (call.value.replay !== "reset") pass = read ? { read, call } : {};
        return undefined;
      }
      if (!read) {
        // A move of a list on its own page settles that list's paging (`./list-move.ts`), and a list the domain found says
        // whether it shows a pager at all (`./list-pager.ts`); any other call that read nothing changes nothing.
        const rawMove = automationStudioAnswerFirstListMoveOf(answer.evidence);
        let move = rawMove;
        if (rawMove?.verdict === "moved") {
          const group = port.outputGroup();
          const canonicalKey = continuation.moved(rawMove.listKey, group, nonPagingMutated, groupColumns(group), latestGroupWhere(group));
          move = { ...rawMove, listKey: canonicalKey };
          places.moved(move.listKey);
        } else if (rawMove) {
          move = { ...rawMove, listKey: continuation.canonical(rawMove.listKey) ?? rawMove.listKey };
        } else if (answer.effectApplied === true && answer.draft?.effect !== "observe") {
          nonPagingMutated = true;
          continuation.clearPending();
        }
        const pagers = automationStudioAnswerFirstListPagerEvents(answer.evidence).map((event) => ({
          ...event,
          listKey: continuation.canonical(event.listKey) ?? event.listKey
        }));
        const paging = [...(move ? automationStudioAnswerFirstListMovePaging(port.ledger(), move) : []), ...pagers];
        return paging.length ? record(paging, before) : undefined;
      }
      const now = intent;
      intent = undefined;
      const appliesToDraft = now?.kind === "rerun" || (now?.kind === "add" && !now.intermediate);
      const resetPriorSlices = appliesToDraft && nonPagingMutated;
      if (appliesToDraft) nonPagingMutated = false;
      const requiredColumns = [...(port.ledger().contract.sure ? port.ledger().contract.columns : []), ...(stage.processing()?.columns ?? [])];
      const continued = continuation.resolveRead(
        read.version.listKey,
        read.where,
        readColumns(read, storedRows?.schema),
        read.kept.length,
        now?.kind === "add" && !now.intermediate && !resetPriorSlices,
        requiredColumns
      );
      if (appliesToDraft) continuation.clearPending();
      const effectiveRead = continued.listKey === read.version.listKey ? read : { ...read, version: { ...read.version, ...(continued.listKey === undefined ? {} : { listKey: continued.listKey }) } };
      const whereLinks: AutomationStudioAnswerFirstResultEvent[] = continued.whereLink ? [{ kind: "where_link", from: continued.whereLink.from, to: continued.whereLink.to }] : [];
      const scopedRead = resetPriorSlices ? { ...effectiveRead, resetPriorSlices: true } : effectiveRead;
      if (now?.kind === "rerun") {
        workingOnlySteps.delete(idOf(now.step));
        if (now.step.callId !== undefined) workingOnlySteps.delete(now.step.callId);
        refreshed(idOf(now.step), effectiveRead);
      }
      if (now?.kind === "add") {
        if (isIncompatibleFollowUp(now, call, effectiveRead)) {
          workingOnlySteps.add(call.callId);
          told(`Incompatible read ${call.callId}${effectiveRead.version.listKey ? ` (${effectiveRead.version.listKey})` : ""} did not match prior result shape; preserved prior accumulated rows and kept this read as working only.`);
          return record([{ kind: "page", step: withWrites({ id: call.callId, position: now.position, intermediate: true }, call.value), read: places.spotted(effectiveRead, call.callId) }], before, call);
        }
        declare(call.callId, call.value);
        const line = record([...whereLinks, { kind: "page", step: withWrites({ id: call.callId, position: now.position, intermediate: now.intermediate }, call.value), read: places.spotted(scopedRead, call.callId) }], before, call);
        const afterOutput = port.outputGroup().at(-1);
        const outputReset = beforeOutput !== undefined && (afterOutput === undefined || afterOutput.id !== beforeOutput.id || afterOutput.version !== beforeOutput.version);
        if (outputReset && stage.active()) {
          rows();
          const readiness = stage.readiness();
          if (readiness.state === "missing-evidence" && readiness.code === "answer_first.processing_binding_missing") clearProcessing();
        }
        return line;
      }
      if (now?.kind === "rerun") declare(idOf(now.step), call.value);
      if (now?.kind === "rerun") return record([...whereLinks, { kind: "page", step: refOf(now.step), read: places.spotted(scopedRead, idOf(now.step)) }], before, call);
      return record([{ kind: "look", read: effectiveRead }], before);
    },
    passed(step, steps, answer) {
      const held = pass;
      pass = undefined;
      if (held?.read) {
        // A pass reads its step's list: where its answer names none (a replay's `readRows` carries no `listKey`), the list is
        // the one the step reads, never another, so the replay of the step on the page it read is that page again
        // (`./place-of.ts`). Run-mwv5m906-5e999159's replay of step 6 named no list, took another spot, and came back as
        // a second page, "unplaced read 1", beside offset=0: one page of 8 rows counted as 2 pages of 16 (t1032).
        const listKey = held.read.version.listKey ?? automationStudioAnswerFirstResultStepHolder(port.ledger(), idOf(step))?.reads.listKey;
        const read = places.spotted({ ...held.read, version: automationStudioAnswerFirstResultVersionOf(step.input, listKey) }, idOf(step));
        refreshed(idOf(step), read);
        told(record([{ kind: "page", step: refOf(step), read }], undefined, held.call));
        return;
      }
      const loop = steps.find((each) => each.disposition === "kept" && each.routing?.kind === "repeat" && each.routing.while !== undefined && each.routing.while === step.id);
      if (!loop || !automationStudioAnswerFirstResultStepHolder(port.ledger(), idOf(loop))) return;
      const ended = endedWords(answer);
      if (ended !== undefined) told(record([{ kind: "paging", stepId: idOf(loop), paging: { verdict: "ended", reason: ended } }]));
      else if (answer.effectApplied) {
        places.moved(automationStudioAnswerFirstResultStepHolder(port.ledger(), idOf(loop))?.reads.listKey);
        told(record([{ kind: "paging", stepId: idOf(loop), paging: { verdict: "moved" } }]));
      }
    },
    batches(entries) {
      const before = rows().totalRows;
      const events: AutomationStudioAnswerFirstResultEvent[] = [];
      for (const { batch, step } of entries) {
        if (!step) continue;
        declare(idOf(step), step.input);
        stored(batch.batchKey, batch.datasetId, batch.truncated, batch.schema);
        const read = places.spotted(automationStudioAnswerFirstResultReadOfBatch(batch, step), idOf(step), batch.batchKey);
        refreshed(idOf(step), read);
        events.push({ kind: "page", step: refOf(step), read });
      }
      if (events.length) told(record(events, before));
    },
    carried(steps, rows, datasetId) {
      if (stage.active()) return; // Projected legacy previews are not original automatic evidence.
      const kept = steps.filter((step) => step.disposition === "kept" && step.effect === "observe" && automationStudioFlowDraftStepIsAction(step) && !automationStudioAnswerFirstResultIntermediate(step.input));
      const step = kept.filter((each) => each.reads !== undefined || Object.keys(automationStudioAnswerFirstResultVersionOf(each.input).fields).length > 0).at(-1) ?? kept.at(-1);
      if (!step || !rows.length) return;
      stored(CARRIED_SOURCE, datasetId, false);
      told(record([{ kind: "page", step: refOf(step), read: { source: CARRIED_SOURCE, version: automationStudioAnswerFirstResultVersionOf(step.input), kept: rows.map((row) => ({ ...row })), carried: true } }]));
    },
    restored(entries, sourceReplacements) {
      replacements.restore(sourceReplacements);
      const events: AutomationStudioAnswerFirstResultEvent[] = [];
      for (const entry of entries) {
        stored(entry.read.source, entry.datasetId, false, entry.schema);
        if (entry.leftOut !== undefined) carriedLeftOut.set(entry.read.source, entry.leftOut);
        carriedVersions.set(entry.read.source, entry.version);
        declare(idOf(entry.step), entry.step.input);
        events.push({ kind: "page", step: refOf(entry.step), read: { ...entry.read, kept: entry.read.kept.map((row) => ({ ...row })), carried: true } });
      }
      if (events.length) told(record(events));
    },
    draft(steps) {
      const before = rows().totalRows;
      const ledger = port.ledger();
      const reads = steps.filter(isReadStep);
      const live = new Set(reads.map(idOf));
      const events: AutomationStudioAnswerFirstResultEvent[] = ledger.steps.flatMap((step) => [step.id, ...step.folded.map((folded) => folded.id)]).filter((id) => !live.has(id)).map((stepId) => ({ kind: "dropped", stepId }));
      for (const step of reads) {
        const ref = refOf(step);
        declare(ref.id, step.input);
        if (step.callId !== undefined && !automationStudioAnswerFirstResultStepHolder(ledger, ref.id) && isLook(step.callId)) events.push({ kind: "take", source: step.callId, step: ref });
        const version = automationStudioAnswerFirstResultVersionOf(step.input);
        events.push({ kind: "step", step: ref, version });
        // A read step back in the draft has the pages it read before it left: its rows stay credited to it (`./returned-pages.ts`, t1085).
        events.push(...automationStudioAnswerFirstReturnedPages(ledger, left.reads(), ref, version));
      }
      if (events.length) told(record(events, before));
    },
    slot() {
      const lines = said.splice(0);
      const header = answerHeader();
      const sourceMissing = sourceState.reason();
      const readiness = input.publicationTrackingComplete === false ? { state: "missing-evidence", reason: PUBLICATION_TRACKING_MISSING } : sourceMissing ? { state: "missing-evidence", reason: sourceMissing } : legacyRefusal ? { state: "missing-evidence", reason: legacyRefusal } : stage.readiness();
      const missing = readiness.state === "missing-evidence" ? ` Data processing needs evidence: ${readiness.reason}` : "";
      return `${header}${lines.length ? ` Changed since your last decision: ${lines.join(" ")}` : ""}${missing}`;
    },
    rows,
    readPages() {
      return port.outputGroup().flatMap((step) => step.pages).map((page) => ({
        ...(page.where === undefined ? {} : { where: page.where }),
        ...(page.place === undefined ? {} : { place: page.place }),
        kept: page.kept.length,
        ...(page.kept.length ? { rows: page.kept.map((row) => ({ ...row })) } : {}),
        ...(page.leftOut ? { leftOut: page.leftOut } : {}),
      }));
    },
    emptyRefusal() {
      return port.ledger().looks.some((look) => look.kept.length > 0) ? port.emptyRefusal() : undefined;
    },
    evidence() { return replacements.evidence(sourceState.evidence(baseEvidence())); },
    sourceRefs(source) {
      return baseEvidence(false).pages.filter((page) => page.source === source).map((page) => ({ source: page.source, step: page.step, version: page.version, ...(page.datasetId === undefined ? {} : { datasetId: page.datasetId }) }));
    },
    sourceProof() {
      const current = replacements.evidence(baseEvidence(false));
      return { pages: current.pages, ...(current.sourceReplacements === undefined ? {} : { sourceReplacements: current.sourceReplacements }) };
    },
  };
}

/** `ref` with the named output `input` writes, where it names one (`./writes-of.ts`). */
function withWrites(ref: AutomationStudioAnswerFirstResultStepRef, input: JsonObject): AutomationStudioAnswerFirstResultStepRef {
  const writes = automationStudioAnswerFirstResultWritesOf(input);
  return writes ? { ...ref, writes } : ref;
}

/** What a pass that moves a list on said when there was nothing more: the domain answers `route: "ended"` with its words. */
function endedWords(answer: PassAnswer): string | undefined {
  const evidence = answer.evidence;
  if (typeof evidence !== "object" || evidence === null || Array.isArray(evidence) || evidence.route !== "ended") return undefined;
  return typeof evidence.said === "string" && evidence.said.trim() ? evidence.said.trim() : "the step that moves the list on answered ended";
}

/** The `process` a read's record output declares, as written (`recordOutput.process` on its parameters or itself). */
function declaredProcess(input: JsonObject): unknown {
  const parameters = isObject(input.parameters) ? input.parameters : undefined;
  const output = isObject(parameters?.recordOutput) ? parameters.recordOutput : isObject(input.recordOutput) ? input.recordOutput : undefined;
  return output?.process;
}

/**
 * The answer's rows as the declared processing shapes them (header), or as they are, and what the processing did. A
 * declaration naming its `columns` shows those, in its order, where they are the answer's; else the answer's columns.
 */
/**
 * Each old key the output steps' reads renamed, to the column it is now (t1074): a read's `fields` map a column to the
 * key it is read from, so a declaration written over the keys an earlier read held still binds (`./column-names.ts`).
 */
function renamedOf(group: readonly { reads: { fields: JsonObject } }[]): Record<string, string> {
  const renamed: Record<string, string> = {};
  for (const step of group) for (const [column, key] of Object.entries(step.reads.fields)) if (typeof key === "string" && key !== column) renamed[key] = column;
  return renamed;
}

function processed(rows: readonly JsonObject[], columns: readonly string[], declared: unknown, retainedSchema: AutomationStudioRecordSchema | undefined, now: number, identity?: readonly string[]): { rows: JsonObject[]; columns: { id: string; label: string }[]; account?: ProcessedAccount; refusal?: string } {
  const schema = retainedSchema ?? automationStudioAnswerFirstReadSchema(rows);
  const lowered = declared === undefined ? undefined : lowerDerivedColumnsForContract(declared);
  const parsed = schema && lowered ? parseAutomationStudioRecordProcessing(lowered.process, schema) : undefined;
  if (declared !== undefined && (!schema || !parsed?.ok)) return { rows: [], columns: [], refusal: `The saved data processing cannot be applied to the retained schema: ${parsed && !parsed.ok ? parsed.issues.join(", ") : "captured schema missing"}. Repair the field binding or capture the missing evidence; no unfiltered answer has been substituted.` };
  // Rows read by several extractions of one list are one row on the fields they share, or the asked columns among them
  // (`./shared-fields.ts`, t1091), where no dedupe was declared; the declaration as the judge is shown it stays the model's.
  const keyed = (process: AutomationStudioRecordProcessing): AutomationStudioRecordProcessing => {
    if (!identity?.length || process.dedupe !== undefined) return process;
    const by = process.columns?.length && process.columns.every((id) => identity.includes(id)) ? process.columns : identity;
    return { ...process, dedupe: { by: [...by] } };
  };
  const made = declared !== undefined && schema && parsed?.ok ? automationStudioAnswerFirstProcessedRows(rows, schema, keyed(parsed.processing), now) : undefined;
  const effectiveColumns = parsed?.ok && schema ? resolveRequestedDerivedColumns(lowered?.requestedColumns, parsed.processing, schema) : undefined;
  const effectiveProcessing = parsed?.ok && effectiveColumns ? { ...parsed.processing, columns: [...effectiveColumns] } : parsed?.ok ? parsed.processing : undefined;
  const shaped = made
    ? (effectiveColumns ? projectDerivedColumnRows({ rows: made.rows, retainedRows: made.retainedRows, derive: parsed!.ok ? parsed!.processing.derive : undefined, columns: effectiveColumns, now }) : made.rows)
    : identity?.length ? onceBy(rows, columns.length && columns.every((id) => identity.includes(id)) ? columns : identity) : wholeOnce(rows);
  const asked = effectiveColumns ?? (made && parsed?.ok && parsed.processing.columns ? parsed.processing.columns : undefined);
  const shown = asked ?? columns;
  // Dedupe compares the original whole rows before narrowing the answer. Two listings differing in an unasked
  // column remain two listings; a declared dedupe (including false) and sort run against those full rows too.
  // The kept rows' own values that processing read stay beside the asked columns for the judge (`./kept-key-rows.ts`, t1072).
  const keptRows = made && effectiveProcessing ? automationStudioAnswerFirstKeptKeyRows(made.retainedRows, effectiveProcessing, shown, now) : undefined;
  return {
    rows: shaped.map((row) => Object.fromEntries(shown.filter((column) => Object.hasOwn(row, column)).map((column) => [column, row[column]!]))),
    columns: shown.map((id) => ({ id, label: id })),
    ...(made && effectiveProcessing ? { account: { declared: effectiveProcessing, account: made.account, ...(keptRows ? { keptRows } : {}) } } : {})
  };
}

/** What the answer's processing did: the declaration as bound, the store's account, and each kept row with the values it read (`./kept-key-rows.ts`). */
type ProcessedAccount = { declared: AutomationStudioRecordProcessing; account: AutomationStudioRecordProcessingAccount; keptRows?: JsonObject[] };

/**
 * The account as the judge is shown it (`AutomationStudioResultEvidenceProcessing`): the counts, per filter its words and
 * the rows it alone left out, by label, each kept row with the values the processing read on it, and each sort key the
 * asked columns leave out as the processor read it, `inOrder` among it (t1072).
 */
function automationStudioAnswerFirstProcessingEvidence({ declared, account, keptRows }: ProcessedAccount): AutomationStudioResultEvidenceProcessing {
  const filters = [...(account.conditions ?? []), ...(account.filters ?? [])].map((filter) => ({ condition: filter.condition, leftOut: filter.rejected, leftOutOnlyByThis: filter.leftOutOnlyByThis.map((row) => row.label) }));
  return { declared: JSON.parse(JSON.stringify(declared)) as JsonObject, collected: account.collected, leftOut: account.filteredOut, repeats: account.duplicates, cut: account.cut, kept: account.kept, filters, ...(keptRows?.length ? { keptRows: keptRows.map((row) => ({ ...row })) } : {}), ...(account.hiddenSortKeys?.length ? { hiddenSortKeys: account.hiddenSortKeys.map((key) => ({ ...key, ...(key.readings ? { readings: [...key.readings] } : {}) })) } : {}) };
}

/** Rows without a row repeated whole, the first of each where it was. */
function wholeOnce(rows: readonly JsonObject[]): JsonObject[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = stableJson(row);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Rows without a second row of one identity under the fields `by` (the data layer's row identity), the first of each where it was. */
function onceBy(rows: readonly JsonObject[], by: readonly string[]): JsonObject[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = automationStudioRecordRowIdentity(row, by);
    if (key === undefined) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
