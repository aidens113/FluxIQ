import { randomUUID } from "node:crypto";
import type { JsonObject } from "../../../../core/index.ts";
import {
  AUTOMATION_STUDIO_DATASET_RUN_STATUSES,
  AUTOMATION_STUDIO_RECORD_OUTPUT_LIMITS,
  AUTOMATION_STUDIO_RECORD_WRITE_MODES,
  AUTOMATION_STUDIO_RUN_DATASET_EXPORT_FORMATS,
  parseAutomationStudioRecordProcessing,
  automationStudioRecordProcessingAccountWithoutEvidence,
  type AutomationStudioDatasetRunStatus,
  type AutomationStudioDatasetRunSummary,
  type AutomationStudioDatasetRunSummaryPage,
  type AutomationStudioProjectDatasetSummary,
  type AutomationStudioProjectDatasetSummaryPage,
  type AutomationStudioRecordProcessing,
  type AutomationStudioRecordProcessingAccount,
  type AutomationStudioRecordSchema,
  type AutomationStudioRecordWriteMode,
  type AutomationStudioRunDatasetExportFormat,
  type AutomationStudioRunDatasetPage,
  type AutomationStudioRunDatasetSummary
} from "@fluxiq/contracts/automation";
import { AUTOMATION_STUDIO_PROJECT_ADMINISTRATION_MIGRATIONS } from "./administration.ts";
import type { AutomationStudioProjectDatabaseLease, AutomationStudioProjectDatabasePool, AutomationStudioSqlExecutor } from "./database.ts";
import { automationStudioFilterHash, automationStudioPageLimit, decodeAutomationStudioPageCursor, encodeAutomationStudioPageCursor } from "../paging.ts";
import { AutomationStudioSchemaMigrationRunner } from "../schema-migrations.ts";
import { automationStudioRecordSchemaOfColumns, automationStudioRunDatasetAnswer, automationStudioRunDatasetProcessingReference, automationStudioRunDatasetRowOfColumns, type AutomationStudioRunDatasetCollectedRow, type AutomationStudioRunDatasetRowInsert } from "./run-dataset-answer/index.ts";
import { automationStudioRunDatasetBatchReceipt, automationStudioRunDatasetCapturedFieldsJson, readAutomationStudioRunDatasetSchema as storedSchema, reconcileAutomationStudioRunDatasetSchema, serializedAutomationStudioRunDatasetRows as serializedRows } from "./run-dataset-schema/index.ts";
import { serializeAutomationStudioRecordJson, type AutomationStudioRecordSourceLineage } from "@fluxiq/contracts/records";
import { archiveAutomationStudioRunDatasetSource, readAutomationStudioRunDatasetSource, refreshAutomationStudioRunDatasetSource, verifiedAutomationStudioRunDatasetSource } from "./run-dataset-source/index.ts";

/** One stored row: a JSON object keyed by the stored schema's field ids. */
export type AutomationStudioRunDatasetRow = AutomationStudioRunDatasetPage["rows"][number];

export type AutomationStudioRunDatasetAuditEventType = "exported" | "export_truncated" | "export_failed" | "deleted";

/** A typed audit event. It carries ids and counts only, so no row value can reach it. */
export type AutomationStudioRunDatasetAuditEvent = {
  eventId: string;
  eventType: AutomationStudioRunDatasetAuditEventType;
  runId: string;
  datasetId?: string;
  actorId?: string;
  format?: AutomationStudioRunDatasetExportFormat;
  rowCount: number;
  byteCount: number;
  createdAt: number;
};

export type AutomationStudioRunDatasetAuditEventInput = {
  eventType: AutomationStudioRunDatasetAuditEventType;
  runId: string;
  datasetId?: string | undefined;
  actorId?: string | undefined;
  format?: AutomationStudioRunDatasetExportFormat | undefined;
  rowCount?: number | undefined;
  byteCount?: number | undefined;
  now?: number | undefined;
};

/** One capture's rows for one dataset, already validated against `schema` by the caller. */
export type AutomationStudioRunDatasetBatch = {
  source?: AutomationStudioRecordSourceLineage | undefined;
  /** Private source provenance, atomically replaced with the batch; never part of an exported row. */
  evidence?: JsonObject | undefined;
  runId: string;
  datasetId: string;
  label?: string | undefined;
  nodeId: string;
  /** Kept with the rows for reference. It repeats across Call Flow children, so it never identifies a batch. */
  attemptId: string;
  /**
   * Identifies the batch within the run: the executor's nested Call Flow attempt
   * path joined with the attempt id (`AutomationStudioRecordBatch.batchKey`). A
   * batch with a key already stored for this dataset replaces that batch.
   */
  batchKey: string;
  schema: AutomationStudioRecordSchema;
  schemaDigest: string;
  writeMode: AutomationStudioRecordWriteMode;
  /**
   * The record output's `process` declaration (absent means none). The latest
   * batch's is the dataset's: one that changes it keeps every collected row
   * (t970).
   */
  process?: AutomationStudioRecordProcessing | undefined;
  rows: readonly AutomationStudioRunDatasetRow[];
  invalidCount: number;
  truncated: boolean;
  now?: number | undefined;
  /**
   * This batch is the dataset's first in a pass that replaces every earlier pass
   * of the run: a repair's re-run of the whole Flow, kept under the same run id.
   * What the earlier passes stored leaves first, with their schema and `process`
   * declaration, since a repair may have changed either.
   */
  startsOver?: boolean | undefined;
};

/** Rows read for streaming, with the ordinal to continue after. */
export type AutomationStudioRunDatasetRowBatch = { rows: AutomationStudioRunDatasetRow[]; lastOrdinal: number; hasMore: boolean };

export type AutomationStudioRunDatasetDeletion = { datasetCount: number; rowCount: number };

const STREAM_READ_LIMIT = 500;
const AUDIT_LIST_LIMIT = 500;
const ROW_INSERT_CHUNK = 200;
const SEARCH_MAX_LENGTH = 200;
const NODE_KEY_MAX_LENGTH = 1_000;
const BATCH_KEY_MAX_LENGTH = 4_000;
const ID_PATTERN = /^[A-Za-z0-9._:-]{1,200}$/u;
const AUDIT_EVENT_TYPES: readonly AutomationStudioRunDatasetAuditEventType[] = ["exported", "export_truncated", "export_failed", "deleted"];
const SUMMARY_COLUMN_NAMES = ["run_id", "dataset_id", "flow_id", "label", "schema_digest", "node_ids_json", "record_count", "invalid_count", "truncated", "updated_at_ms", "processing_json", "source_state", "source_capture_count"] as const;
const SUMMARY_COLUMNS = SUMMARY_COLUMN_NAMES.join(", ");
const DATASET_RUN_COLUMNS = SUMMARY_COLUMN_NAMES.map((name) => `d.${name}`).join(", ");
const CATALOG_LATEST_COLUMNS = ["label", "latest_run_id", "latest_updated_at_ms", "latest_record_count", "latest_truncated", "schema_digest"] as const;
// latest_* follow the run written most recently: a later updated_at_ms wins, and on a tie the smaller
// run_id, which is the row `order by updated_at_ms desc, run_id` puts first in recomputeCatalog and
// listDatasetRuns. SQLite evaluates every assignment against the row as it was before the update.
const CATALOG_NEWER = "(excluded.latest_run_id = run_dataset_catalog.latest_run_id or excluded.latest_updated_at_ms > run_dataset_catalog.latest_updated_at_ms or (excluded.latest_updated_at_ms = run_dataset_catalog.latest_updated_at_ms and excluded.latest_run_id < run_dataset_catalog.latest_run_id))";
const CATALOG_UPSERT_LATEST = CATALOG_LATEST_COLUMNS.map((column) => `${column} = case when ${CATALOG_NEWER} then excluded.${column} else run_dataset_catalog.${column} end`).join(", ");

// record_count counts the collected rows; processing_json, set only while the answer is current, holds the account.
type RunDatasetSummaryRow = { run_id: string; dataset_id: string; flow_id: string; label: string | null; schema_digest: string; node_ids_json: string; record_count: number; invalid_count: number; truncated: number; updated_at_ms: number; processing_json: string | null; source_state: AutomationStudioRecordSourceLineage["sourceState"]; source_capture_count: number };
type RunDatasetDetailRow = RunDatasetSummaryRow & { schema_json: string; process_json: string | null; processed_at_ms: number | null; excluded_field_digests_json: string | null; answer_rows_retained: number };
type DatasetRunRow = RunDatasetSummaryRow & { run_status: string; run_started_at_ms: number | null };
type CatalogRow = { flow_id: string; dataset_id: string; label: string | null; latest_run_id: string; latest_updated_at_ms: number; run_count: number; latest_record_count: number; latest_truncated: number; schema_digest: string };
type AuditRow = { event_id: string; event_type: AutomationStudioRunDatasetAuditEventType; run_id: string; dataset_id: string | null; actor_id: string | null; format: AutomationStudioRunDatasetExportFormat | null; row_count: number; byte_count: number; created_at_ms: number };
type BatchCountsRow = { row_count: number; invalid_count: number; truncated: number };
type StoredRow = { ordinal: number; row_json: string };
type RowsTable = "run_dataset_rows" | "run_dataset_answer_rows";
const DETAIL_COLUMNS = `${SUMMARY_COLUMNS}, schema_json, process_json, processed_at_ms, excluded_field_digests_json, answer_rows_retained`;
/**
 * The rows runs capture per dataset, stored raw in `project.sqlite` (CD16) and
 * kept as long as the project unless deleted (CD17), with the project catalog
 * of tables per Flow (CD21) and typed audit events (CD20).
 */
export class AutomationStudioProjectRunDatasetStore {
  private constructor(private readonly lease: AutomationStudioProjectDatabaseLease) {}

  /** Opens the project database and brings its schema up to date; throws when the store cannot be opened. */
  static async open(input: { pool: AutomationStudioProjectDatabasePool; projectId: string }): Promise<AutomationStudioProjectRunDatasetStore> {
    const lease = await input.pool.acquire(input.projectId);
    try {
      await new AutomationStudioSchemaMigrationRunner({ database: lease.database, migrations: AUTOMATION_STUDIO_PROJECT_ADMINISTRATION_MIGRATIONS }).migrate();
      return new AutomationStudioProjectRunDatasetStore(lease);
    } catch (error) {
      await lease.release();
      throw error;
    }
  }

  close(): Promise<void> {
    return this.lease.release();
  }

  /**
   * Stores one capture's rows in one transaction, updates the table's catalog
   * entry, and returns the dataset's summary. `replace` clears the dataset's
   * rows and batches first. `append` continues after the highest ordinal; a
   * batch whose `batchKey` is already stored for this dataset replaces that
   * batch, removing its rows and subtracting its row and invalid counts, so a
   * retry is counted once. All validated rows are retained. Throws, writing nothing, when the
   * schema digest differs from the one stored for this run, when a row holds a
   * key outside the stored schema, or when the run has no `runtime_runs` row.
   * A `startsOver` batch clears the dataset as `replace` does and also takes on
   * its own schema and declaration, so neither is compared with the earlier pass's.
   * A batch with another `process` declaration makes it the dataset's, keeping
   * every collected row (t970); until then a changed one threw.
   */
  async appendBatch(input: AutomationStudioRunDatasetBatch): Promise<AutomationStudioRunDatasetSummary> {
    const runId = requiredId(input.runId, "run");
    const datasetId = requiredDatasetId(input.datasetId);
    const nodeId = requiredText(input.nodeId, "node ID", NODE_KEY_MAX_LENGTH);
    const attemptId = requiredText(input.attemptId, "attempt ID", NODE_KEY_MAX_LENGTH);
    const batchKey = requiredText(input.batchKey, "batch key", BATCH_KEY_MAX_LENGTH);
    const label = optionalLabel(input.label);
    const schema = storedSchema(input.schema);
    reconcileAutomationStudioRunDatasetSchema({ schema: input.schema, schemaDigest: input.schemaDigest });
    const writeMode = requiredWriteMode(input.writeMode);
    const invalidCount = nonNegativeInteger(input.invalidCount, "Run dataset invalid count");
    if (typeof input.truncated !== "boolean") throw new Error("Run dataset truncated flag must be a boolean.");
    const now = nonNegativeInteger(input.now ?? Date.now(), "Run dataset timestamp");
    const rows = serializedRows(input.rows, schema);
    const startsOver = input.startsOver === true;
    return this.lease.database.transaction(async (sql) => {
      const source = await verifiedAutomationStudioRunDatasetSource(sql, input.source);
      const receipt = automationStudioRunDatasetBatchReceipt({ schema: input.schema, process: input.process, rows, label, nodeId, attemptId, invalidCount, truncated: input.truncated, evidence: input.evidence, source: input.source === undefined ? undefined : source });
      const existing = await sql.get<RunDatasetDetailRow>(`select ${DETAIL_COLUMNS} from run_datasets where run_id = ? and dataset_id = ?`, [runId, datasetId]);
      const reconciled = reconcileAutomationStudioRunDatasetSchema({ schema: input.schema, schemaDigest: input.schemaDigest, existing, startsOver });
      const schemaDigest = reconciled.schemaDigest;
      const processJson = processDeclarationJson(input.process, reconciled.schema);
      const repeated = existing && !startsOver && writeMode === "append" ? await sql.get<BatchCountsRow & { attempt_id: string; node_id: string; evidence_json: string | null; receipt_digest: string | null }>("select attempt_id, node_id, row_count, invalid_count, truncated, evidence_json, receipt_digest from run_dataset_batches where run_id = ? and dataset_id = ? and batch_key = ?", [runId, datasetId, batchKey]) : undefined;
      if (existing && repeated?.receipt_digest === receipt && existing.schema_digest === schemaDigest && existing.excluded_field_digests_json === reconciled.excludedFieldDigestsJson) return summaryFromRow(existing);
      if (existing && repeated?.receipt_digest === null && existing.schema_digest === schemaDigest && existing.process_json === processJson
        && existing.excluded_field_digests_json === reconciled.excludedFieldDigestsJson && repeated.attempt_id === attemptId && repeated.node_id === nodeId && repeated.invalid_count === invalidCount
        && repeated.evidence_json === (input.evidence === undefined ? null : JSON.stringify(input.evidence))) {
        const priorRows = await sql.all<{ row_json: string }>("select row_json from run_dataset_rows where run_id = ? and dataset_id = ? and batch_key = ? order by ordinal", [runId, datasetId, batchKey]);
        if (priorRows.length <= rows.length && repeated.truncated === (input.truncated || rows.length > priorRows.length ? 1 : 0)
          && priorRows.every((row, index) => canonicalJson(JSON.parse(row.row_json)) === canonicalJson(JSON.parse(rows[index]!)))) return summaryFromRow(existing);
      }
      if (existing && !startsOver && (existing.schema_digest !== schemaDigest || existing.excluded_field_digests_json !== reconciled.excludedFieldDigestsJson)) await sql.run("update run_datasets set schema_json = ?, schema_digest = ?, excluded_field_digests_json = ? where run_id = ? and dataset_id = ?", [JSON.stringify(reconciled.schema), schemaDigest, reconciled.excludedFieldDigestsJson, runId, datasetId]);
      // A changed declaration is the dataset's from now on (t970): the collected rows are kept, and the answer is made again from them under it.
      if (existing && !startsOver && existing.process_json !== processJson) await sql.run("update run_datasets set process_json = ? where run_id = ? and dataset_id = ?", [processJson, runId, datasetId]);
      if (existing && startsOver) await sql.run("update run_datasets set schema_json = ?, schema_digest = ?, process_json = ?, excluded_field_digests_json = ? where run_id = ? and dataset_id = ?", [JSON.stringify(schema), schemaDigest, processJson, reconciled.excludedFieldDigestsJson, runId, datasetId]);
      if (!existing) {
        // flow_id is the run's Flow. For an unknown run it would be null, but the run_id guard aborts first.
        await sql.run(
          `insert into run_datasets (run_id, dataset_id, flow_id, label, schema_json, schema_digest, node_ids_json, record_count, invalid_count, truncated, created_at_ms, updated_at_ms, process_json, excluded_field_digests_json)
           values (?, ?, (select flow_id from runtime_runs where run_id = ?), ?, ?, ?, '[]', 0, 0, 0, ?, ?, ?, ?)`,
          [runId, datasetId, runId, label, JSON.stringify(schema), schemaDigest, now, now, processJson, reconciled.excludedFieldDigestsJson]
        );
      }
      const sourceJson = await archiveAutomationStudioRunDatasetSource(sql, { runId, datasetId, batchKey, source, now });
      // The answer is stale once the collected rows change, until the dataset is processed again.
      await sql.run("delete from run_dataset_answer_rows where run_id = ? and dataset_id = ?", [runId, datasetId]);
      let recordCount = existing?.record_count ?? 0;
      let invalidTotal = existing?.invalid_count ?? 0;
      let truncated = existing?.truncated === 1;
      let recomputeTruncated = false;
      if (writeMode === "replace" || startsOver) {
        await sql.run("delete from run_dataset_rows where run_id = ? and dataset_id = ?", [runId, datasetId]);
        await sql.run("delete from run_dataset_batches where run_id = ? and dataset_id = ?", [runId, datasetId]);
        recordCount = 0;
        invalidTotal = 0;
        truncated = false;
      } else {
        // A batch key already stored is a retry: the earlier batch's rows and counts leave before the new ones arrive.
        const previous = await sql.get<BatchCountsRow>("select row_count, invalid_count, truncated from run_dataset_batches where run_id = ? and dataset_id = ? and batch_key = ?", [runId, datasetId, batchKey]);
        if (previous) {
          await sql.run("delete from run_dataset_rows where run_id = ? and dataset_id = ? and batch_key = ?", [runId, datasetId, batchKey]);
          recordCount = Math.max(0, recordCount - previous.row_count);
          invalidTotal = Math.max(0, invalidTotal - previous.invalid_count);
          recomputeTruncated = previous.truncated === 1;
        }
      }
      const highest = await sql.get<{ ordinal: number | null }>("select max(ordinal) as ordinal from run_dataset_rows where run_id = ? and dataset_id = ?", [runId, datasetId]);
      const kept = rows;
      const batchTruncated = input.truncated;
      const firstOrdinal = (highest?.ordinal ?? 0) + 1;
      await insertRows(sql, "run_dataset_rows", runId, datasetId, kept.map((rowJson, index) => ({ ordinal: firstOrdinal + index, attemptId, batchKey, rowJson })));
      await sql.run(
        `insert into run_dataset_batches (run_id, dataset_id, batch_key, attempt_id, node_id, row_count, invalid_count, truncated, created_at_ms, updated_at_ms, evidence_json, receipt_digest, captured_fields_json, source_json)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         on conflict(run_id, dataset_id, batch_key) do update set attempt_id = excluded.attempt_id, node_id = excluded.node_id, row_count = excluded.row_count,
           invalid_count = excluded.invalid_count, truncated = excluded.truncated, updated_at_ms = excluded.updated_at_ms, evidence_json = excluded.evidence_json, receipt_digest = excluded.receipt_digest, captured_fields_json = excluded.captured_fields_json, source_json = excluded.source_json`,
        [runId, datasetId, batchKey, attemptId, nodeId, kept.length, invalidCount, batchTruncated ? 1 : 0, now, now, input.evidence === undefined ? null : JSON.stringify(input.evidence), receipt, automationStudioRunDatasetCapturedFieldsJson(schema), sourceJson]
      );
      recordCount += kept.length;
      invalidTotal += invalidCount;
      if (recomputeTruncated) {
        // The replaced batch was the one that marked the dataset truncated, or one of several; ask the batches.
        const flagged = await sql.get<{ truncated: number }>("select exists(select 1 from run_dataset_batches where run_id = ? and dataset_id = ? and truncated = 1) as truncated", [runId, datasetId]);
        truncated = flagged?.truncated === 1;
      } else {
        truncated = truncated || batchTruncated;
      }
      await sql.run(
        "update run_datasets set label = coalesce(?, label), node_ids_json = ?, record_count = ?, invalid_count = ?, truncated = ?, updated_at_ms = max(updated_at_ms, ?), processing_json = null, processed_at_ms = null, answer_rows_retained = 0 where run_id = ? and dataset_id = ?",
        [label, JSON.stringify(withNodeId(startsOver ? undefined : existing?.node_ids_json, nodeId)), recordCount, invalidTotal, truncated ? 1 : 0, now, runId, datasetId]
      );
      await refreshAutomationStudioRunDatasetSource(sql, runId, datasetId);
      const saved = await sql.get<RunDatasetSummaryRow>(`select ${SUMMARY_COLUMNS} from run_datasets where run_id = ? and dataset_id = ?`, [runId, datasetId]);
      if (!saved) throw new Error(`Run dataset ${datasetId} was not persisted.`);
      await upsertCatalog(sql, saved, existing ? 0 : 1);
      return summaryFromRow(saved);
    });
  }

  /**
   * Removes the named batches of a run, in one transaction: a unit an in-run repair
   * replaced does not stay in the answer. Each dataset they were in goes back to
   * what its other batches hold and is unprocessed until it is processed again; a
   * dataset left with no batch is removed, so the repair may store a different
   * schema under its id. Keys no batch holds are ignored.
   */
  async discardBatches(runId: string, batchKeys: readonly string[]): Promise<void> {
    const run = requiredId(runId, "run");
    if (!batchKeys.length) return;
    await this.lease.database.transaction(async (sql) => {
      const placeholders = batchKeys.map(() => "?").join(", ");
      const hit = await sql.all<{ dataset_id: string }>(`select distinct dataset_id from run_dataset_batches where run_id = ? and batch_key in (${placeholders})`, [run, ...batchKeys]);
      for (const { dataset_id: datasetId } of hit) {
        await sql.run(`delete from run_dataset_rows where run_id = ? and dataset_id = ? and batch_key in (${placeholders})`, [run, datasetId, ...batchKeys]);
        await sql.run(`delete from run_dataset_batches where run_id = ? and dataset_id = ? and batch_key in (${placeholders})`, [run, datasetId, ...batchKeys]);
        await sql.run("delete from run_dataset_answer_rows where run_id = ? and dataset_id = ?", [run, datasetId]);
        const left = await sql.all<BatchCountsRow & { node_id: string }>("select node_id, row_count, invalid_count, truncated from run_dataset_batches where run_id = ? and dataset_id = ? order by created_at_ms, batch_key", [run, datasetId]);
        if (!left.length) {
          const dataset = await sql.get<{ flow_id: string }>("select flow_id from run_datasets where run_id = ? and dataset_id = ?", [run, datasetId]);
          await sql.run("delete from run_datasets where run_id = ? and dataset_id = ?", [run, datasetId]);
          if (dataset) await recomputeCatalog(sql, dataset.flow_id, datasetId);
          continue;
        }
        await sql.run(
          "update run_datasets set node_ids_json = ?, record_count = ?, invalid_count = ?, truncated = ?, processing_json = null, processed_at_ms = null, answer_rows_retained = 0 where run_id = ? and dataset_id = ?",
          [JSON.stringify([...new Set(left.map((batch) => batch.node_id))]), left.reduce((sum, batch) => sum + batch.row_count, 0), left.reduce((sum, batch) => sum + batch.invalid_count, 0), left.some((batch) => batch.truncated === 1) ? 1 : 0, run, datasetId]
        );
        await refreshAutomationStudioRunDatasetSource(sql, run, datasetId);
        const saved = await sql.get<RunDatasetSummaryRow>(`select ${SUMMARY_COLUMNS} from run_datasets where run_id = ? and dataset_id = ?`, [run, datasetId]);
        if (saved) await upsertCatalog(sql, saved, 0);
      }
    });
  }

  /**
   * Turns each of the run's datasets' collected rows into its answer with
   * `processAutomationStudioRecordRows`, under the declaration its first batch
   * stored (none = the default), one transaction per dataset. Replaces the
   * answer rows, stores the account and `processed_at_ms`, and moves the
   * catalog's latest record count to the answer's. From then on every reader
   * reads the answer, until the next append. Processing again is idempotent:
   * it always starts from the collected rows. Returns the run's summaries.
   */
  async processRunDatasets(runId: string, options: { now?: number | undefined } = {}): Promise<AutomationStudioRunDatasetSummary[]> {
    const run = requiredId(runId, "run");
    const now = nonNegativeInteger(options.now ?? Date.now(), "Run dataset timestamp");
    const datasets = await this.lease.database.all<{ dataset_id: string }>("select dataset_id from run_datasets where run_id = ? order by dataset_id", [run]);
    for (const dataset of datasets) {
      await this.lease.database.transaction((sql) => processDataset(sql, run, dataset.dataset_id, now, options.now !== undefined));
    }
    return runDatasetSummariesForRun(this.lease.database, run);
  }

  /**
   * Makes `process` the dataset's declaration without storing a row (t970): the
   * result processing a model set or changed while the run went on. It is read
   * against the stored schema and refused, writing nothing, when it does not
   * parse. The collected rows stay; a dataset already processed is processed
   * again from them at once, under the run's own `now` as `processRunDatasets`
   * measures it, so every reader reads the new answer. Returns the dataset's
   * summary, or null when the run stored no such dataset.
   */
  async setProcess(input: { runId: string; datasetId: string; process: AutomationStudioRecordProcessing | undefined; now?: number | undefined }): Promise<AutomationStudioRunDatasetSummary | null> {
    const runId = requiredId(input.runId, "run");
    const datasetId = requiredDatasetId(input.datasetId);
    const now = nonNegativeInteger(input.now ?? Date.now(), "Run dataset timestamp");
    return this.lease.database.transaction(async (sql) => {
      const dataset = await sql.get<RunDatasetDetailRow>(`select ${DETAIL_COLUMNS} from run_datasets where run_id = ? and dataset_id = ?`, [runId, datasetId]);
      if (!dataset) return null;
      const processJson = processDeclarationJson(input.process, JSON.parse(dataset.schema_json) as AutomationStudioRecordSchema);
      if (dataset.process_json !== processJson) {
        await sql.run("update run_datasets set process_json = ? where run_id = ? and dataset_id = ?", [processJson, runId, datasetId]);
        if (dataset.processed_at_ms !== null) await processDataset(sql, runId, datasetId, now, input.now !== undefined);
      }
      const saved = await sql.get<RunDatasetSummaryRow>(`select ${SUMMARY_COLUMNS} from run_datasets where run_id = ? and dataset_id = ?`, [runId, datasetId]);
      return saved ? summaryFromRow(saved) : null;
    });
  }

  /** Every dataset the run stored, most recently written first. */
  listDatasets(runId: string): Promise<AutomationStudioRunDatasetSummary[]> {
    return runDatasetSummariesForRun(this.lease.database, runId);
  }

  /** Source evidence survives processing and restart. A missing member explicitly marks a legacy/unrecorded batch. */
  async readBatchEvidence(runId: string): Promise<Array<{ datasetId: string; batchKey: string; nodeId: string; invalidCount: number; evidence?: JsonObject; source: AutomationStudioRecordSourceLineage }>> {
    const rows = await this.lease.database.all<{ dataset_id: string; batch_key: string; node_id: string; invalid_count: number; evidence_json: string | null; source_json: string | null }>("select dataset_id, batch_key, node_id, invalid_count, evidence_json, source_json from run_dataset_batches where run_id = ? order by created_at_ms, rowid", [requiredId(runId, "run")]);
    return rows.map((row) => {
      const evidence: unknown = row.evidence_json === null ? undefined : JSON.parse(row.evidence_json);
      if (evidence !== undefined && (typeof evidence !== "object" || evidence === null || Array.isArray(evidence))) throw new Error("Run dataset batch evidence is invalid.");
      if (typeof row.node_id !== "string" || !row.node_id.trim() || !Number.isSafeInteger(row.invalid_count) || row.invalid_count < 0) throw new Error("Run dataset source validation provenance is invalid.");
      return { datasetId: row.dataset_id, batchKey: row.batch_key, nodeId: row.node_id, invalidCount: row.invalid_count, source: readAutomationStudioRunDatasetSource(row.source_json), ...(evidence === undefined ? {} : { evidence: evidence as JsonObject }) };
    });
  }

  /** `listDatasets` with each processing account whole, its tested cells included: the result check's evidence, and no public read's (t841). */
  async listDatasetsForVerification(runId: string): Promise<AutomationStudioRunDatasetSummary[]> {
    const rows = await this.lease.database.all<RunDatasetSummaryRow>(`select ${SUMMARY_COLUMNS} from run_datasets where run_id = ? order by updated_at_ms desc, dataset_id`, [requiredId(runId, "run")]);
    return rows.map((row) => (row.processing_json === null ? summaryFromRow(row) : { ...summaryFromRow(row), processing: JSON.parse(row.processing_json) as AutomationStudioRecordProcessingAccount }));
  }

  /**
   * One page of a dataset's rows in ordinal order, or null when the run stored
   * no such dataset. A processed dataset pages its answer, with the schema
   * narrowed to its declared `columns` in their order.
   */
  async getPage(input: { runId: string; datasetId: string; limit?: unknown; cursor?: unknown; retained?: "collected" | "answer" }): Promise<(AutomationStudioRunDatasetPage & { displayColumns?: { id: string; label: string }[] }) | null> {
    const runId = requiredId(input.runId, "run");
    const datasetId = requiredDatasetId(input.datasetId);
    const limit = automationStudioPageLimit(input.limit);
    const owner = `run-dataset:${runId}:${datasetId}`;
    const filterHash = automationStudioFilterHash(input.retained === undefined ? {} : { retained: input.retained });
    const cursor = decodeAutomationStudioPageCursor<{ ordinal: number }>(input.cursor, { owner, filterHash, validate: (values) => isOrdinal(values.ordinal) });
    return this.lease.database.execute(async (sql): Promise<AutomationStudioRunDatasetPage | null> => {
      const dataset = await sql.get<RunDatasetDetailRow>(`select ${DETAIL_COLUMNS} from run_datasets where run_id = ? and dataset_id = ?`, [runId, datasetId]);
      if (!dataset) return null;
      if (input.retained === "answer" && (dataset.processed_at_ms === null || dataset.answer_rows_retained !== 1)) throw new Error("Run dataset retained answer is not ready; process collected rows first.");
      const stored = await sql.all<StoredRow>(`select ordinal, row_json from ${input.retained === "collected" ? "run_dataset_rows" : rowsTable(dataset)} where run_id = ? and dataset_id = ? and ordinal > ? order by ordinal limit ?`, [runId, datasetId, cursor?.ordinal ?? 0, limit + 1]);
      const pageRows = stored.slice(0, limit);
      const last = pageRows.at(-1);
      const schema = JSON.parse(dataset.schema_json) as AutomationStudioRecordSchema;
      const columns = dataset.processed_at_ms === null ? undefined : processDeclaration(dataset.process_json)?.columns;
      const viewSchema = columns === undefined ? schema : automationStudioRecordSchemaOfColumns(schema, columns);
      return {
        summary: summaryFromRow(dataset),
        schema: input.retained === undefined ? viewSchema : schema,
        rows: pageRows.map((row) => automationStudioRunDatasetRowOfColumns(rowFromStored(row), input.retained === undefined ? columns : undefined)),
        ...(input.retained === "answer" ? { displayColumns: viewSchema.fields.map(({ id, label }) => ({ id, label })) } : {}),
        nextCursor: stored.length > limit && last ? encodeAutomationStudioPageCursor({ owner, filterHash, values: { ordinal: last.ordinal } }) : null
      };
    });
  }

  /** Up to 500 rows after `afterOrdinal`, in ordinal order, for streaming an export: the answer's once the dataset is processed. */
  async readRows(input: { runId: string; datasetId: string; afterOrdinal?: unknown; limit?: unknown }): Promise<AutomationStudioRunDatasetRowBatch> {
    const runId = requiredId(input.runId, "run");
    const datasetId = requiredDatasetId(input.datasetId);
    const afterOrdinal = clampInteger(input.afterOrdinal, 0, Number.MAX_SAFE_INTEGER, 0);
    const limit = clampInteger(input.limit, 1, STREAM_READ_LIMIT, STREAM_READ_LIMIT);
    const { stored, columns } = await this.lease.database.execute(async (sql) => {
      const dataset = await sql.get<{ processed_at_ms: number | null; process_json: string | null }>("select processed_at_ms, process_json from run_datasets where run_id = ? and dataset_id = ?", [runId, datasetId]);
      return { stored: await sql.all<StoredRow>(`select ordinal, row_json from ${rowsTable(dataset)} where run_id = ? and dataset_id = ? and ordinal > ? order by ordinal limit ?`, [runId, datasetId, afterOrdinal, limit + 1]), columns: dataset?.processed_at_ms === null || !dataset ? undefined : processDeclaration(dataset.process_json)?.columns };
    });
    const batch = stored.slice(0, limit);
    return { rows: batch.map((row) => automationStudioRunDatasetRowOfColumns(rowFromStored(row), columns)), lastOrdinal: batch.at(-1)?.ordinal ?? afterOrdinal, hasMore: stored.length > limit };
  }

  /** Writes one typed audit event: an export's outcome, or a deletion. */
  async appendAuditEvent(input: AutomationStudioRunDatasetAuditEventInput): Promise<AutomationStudioRunDatasetAuditEvent> {
    const event = auditEvent(input);
    await insertAuditEvent(this.lease.database, event);
    return event;
  }

  /** A run's audit events, oldest first, optionally for one dataset. */
  async listAuditEvents(input: { runId: string; datasetId?: string | undefined; limit?: unknown }): Promise<AutomationStudioRunDatasetAuditEvent[]> {
    const clauses = ["run_id = ?"];
    const params: unknown[] = [requiredId(input.runId, "run")];
    if (input.datasetId !== undefined) {
      clauses.push("dataset_id = ?");
      params.push(requiredDatasetId(input.datasetId));
    }
    const rows = await this.lease.database.all<AuditRow>(`select * from run_dataset_audit_events where ${clauses.join(" and ")} order by created_at_ms, event_id limit ?`, [...params, clampInteger(input.limit, 1, AUDIT_LIST_LIMIT, 100)]);
    return rows.map(auditEventFromRow);
  }

  /**
   * Deletes a run's datasets, or only `datasetId`, with their rows, answer rows and batches,
   * in one transaction. Writes a `deleted` audit event per dataset, keeps every
   * audit event, and recomputes the catalog entry of each affected table,
   * removing it when no run holds rows for that table any more.
   */
  async deleteRunDatasets(runId: string, options: { datasetId?: string | undefined; actorId?: string | undefined; now?: number | undefined } = {}): Promise<AutomationStudioRunDatasetDeletion> {
    const run = requiredId(runId, "run");
    const datasetId = options.datasetId === undefined ? null : requiredDatasetId(options.datasetId);
    const actorId = options.actorId === undefined ? undefined : requiredId(options.actorId, "actor");
    const now = nonNegativeInteger(options.now ?? Date.now(), "Run dataset timestamp");
    return this.lease.database.transaction(async (sql) => {
      const targets = datasetId === null
        ? await sql.all<{ dataset_id: string; flow_id: string }>("select dataset_id, flow_id from run_datasets where run_id = ? order by dataset_id", [run])
        : await sql.all<{ dataset_id: string; flow_id: string }>("select dataset_id, flow_id from run_datasets where run_id = ? and dataset_id = ?", [run, datasetId]);
      let rowCount = 0;
      for (const target of targets) {
        const removed = await sql.run("delete from run_dataset_rows where run_id = ? and dataset_id = ?", [run, target.dataset_id]);
        await sql.run("delete from run_dataset_answer_rows where run_id = ? and dataset_id = ?", [run, target.dataset_id]);
        await sql.run("delete from run_dataset_batches where run_id = ? and dataset_id = ?", [run, target.dataset_id]);
        await sql.run("delete from run_datasets where run_id = ? and dataset_id = ?", [run, target.dataset_id]);
        await insertAuditEvent(sql, auditEvent({ eventType: "deleted", runId: run, datasetId: target.dataset_id, actorId, rowCount: removed.changes, now }));
        await recomputeCatalog(sql, target.flow_id, target.dataset_id);
        rowCount += removed.changes;
      }
      return { datasetCount: targets.length, rowCount };
    });
  }

  /** The project's tables, newest write first, optionally for one Flow and matching `search` in the dataset id or label. */
  async listProjectDatasets(input: { flowId?: string | undefined; search?: string | undefined; limit?: unknown; cursor?: unknown } = {}): Promise<AutomationStudioProjectDatasetSummaryPage> {
    const flowId = input.flowId === undefined ? null : requiredId(input.flowId, "flow");
    const search = optionalSearch(input.search);
    const limit = automationStudioPageLimit(input.limit);
    const owner = "project-datasets";
    const filterHash = automationStudioFilterHash({ flowId, search });
    const cursor = decodeAutomationStudioPageCursor<{ updatedAt: number; flowId: string; datasetId: string }>(input.cursor, {
      owner,
      filterHash,
      validate: (values) => Number.isSafeInteger(values.updatedAt) && typeof values.flowId === "string" && typeof values.datasetId === "string"
    });
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (flowId !== null) {
      clauses.push("flow_id = ?");
      params.push(flowId);
    }
    if (search !== null) {
      clauses.push("(instr(lower(dataset_id), ?) > 0 or instr(lower(coalesce(label, '')), ?) > 0)");
      params.push(search, search);
    }
    if (cursor) {
      clauses.push("(latest_updated_at_ms < ? or (latest_updated_at_ms = ? and (flow_id > ? or (flow_id = ? and dataset_id > ?))))");
      params.push(cursor.updatedAt, cursor.updatedAt, cursor.flowId, cursor.flowId, cursor.datasetId);
    }
    const rows = await this.lease.database.all<CatalogRow>(
      `select * from run_dataset_catalog${clauses.length ? ` where ${clauses.join(" and ")}` : ""} order by latest_updated_at_ms desc, flow_id, dataset_id limit ?`,
      [...params, limit + 1]
    );
    const pageRows = rows.slice(0, limit);
    const last = pageRows.at(-1);
    return {
      datasets: pageRows.map(projectDatasetFromRow),
      nextCursor: rows.length > limit && last ? encodeAutomationStudioPageCursor({ owner, filterHash, values: { updatedAt: last.latest_updated_at_ms, flowId: last.flow_id, datasetId: last.dataset_id } }) : null
    };
  }

  /** The runs holding rows for one table, newest write first, joined to each run's status and start time. */
  async listDatasetRuns(input: { flowId: string; datasetId: string; status?: string | undefined; runId?: string | undefined; limit?: unknown; cursor?: unknown }): Promise<AutomationStudioDatasetRunSummaryPage> {
    const flowId = requiredId(input.flowId, "flow");
    const datasetId = requiredDatasetId(input.datasetId);
    const status = input.status === undefined ? null : requiredRunStatus(input.status);
    const runId = input.runId === undefined ? null : requiredId(input.runId, "run");
    const limit = automationStudioPageLimit(input.limit);
    const owner = `dataset-runs:${flowId}:${datasetId}`;
    const filterHash = automationStudioFilterHash({ status, runId });
    const cursor = decodeAutomationStudioPageCursor<{ updatedAt: number; runId: string }>(input.cursor, {
      owner,
      filterHash,
      validate: (values) => Number.isSafeInteger(values.updatedAt) && typeof values.runId === "string"
    });
    const clauses = ["d.flow_id = ?", "d.dataset_id = ?"];
    const params: unknown[] = [flowId, datasetId];
    if (status !== null) {
      clauses.push("r.status = ?");
      params.push(status);
    }
    if (runId !== null) {
      clauses.push("d.run_id = ?");
      params.push(runId);
    }
    if (cursor) {
      clauses.push("(d.updated_at_ms < ? or (d.updated_at_ms = ? and d.run_id > ?))");
      params.push(cursor.updatedAt, cursor.updatedAt, cursor.runId);
    }
    const rows = await this.lease.database.all<DatasetRunRow>(
      `select ${DATASET_RUN_COLUMNS}, r.status as run_status, r.started_at_ms as run_started_at_ms
       from run_datasets d join runtime_runs r on r.run_id = d.run_id
       where ${clauses.join(" and ")} order by d.updated_at_ms desc, d.run_id limit ?`,
      [...params, limit + 1]
    );
    const pageRows = rows.slice(0, limit);
    const last = pageRows.at(-1);
    return {
      runs: pageRows.map(datasetRunFromRow),
      nextCursor: rows.length > limit && last ? encodeAutomationStudioPageCursor({ owner, filterHash, values: { updatedAt: last.updated_at_ms, runId: last.run_id } }) : null
    };
  }
}

/** A run's dataset summaries, most recently written first. */
export async function runDatasetSummariesForRun(sql: AutomationStudioSqlExecutor, runId: string): Promise<AutomationStudioRunDatasetSummary[]> {
  const rows = await sql.all<RunDatasetSummaryRow>(`select ${SUMMARY_COLUMNS} from run_datasets where run_id = ? order by updated_at_ms desc, dataset_id`, [requiredId(runId, "run")]);
  return rows.map(summaryFromRow);
}

async function insertRows(sql: AutomationStudioSqlExecutor, table: RowsTable, runId: string, datasetId: string, rows: readonly AutomationStudioRunDatasetRowInsert[]): Promise<void> {
  for (let offset = 0; offset < rows.length; offset += ROW_INSERT_CHUNK) {
    const chunk = rows.slice(offset, offset + ROW_INSERT_CHUNK);
    const params: unknown[] = [];
    for (const row of chunk) params.push(runId, datasetId, row.ordinal, row.attemptId, row.batchKey, row.rowJson);
    await sql.run(`insert into ${table} (run_id, dataset_id, ordinal, attempt_id, batch_key, row_json) values ${chunk.map(() => "(?, ?, ?, ?, ?, ?)").join(", ")}`, params);
  }
}

async function processDataset(sql: AutomationStudioSqlExecutor, runId: string, datasetId: string, now: number, nowGiven: boolean): Promise<void> {
  const dataset = await sql.get<RunDatasetDetailRow>(`select ${DETAIL_COLUMNS} from run_datasets where run_id = ? and dataset_id = ?`, [runId, datasetId]);
  if (!dataset) return;
  // Every row has its batch; the left join keeps a row whose batch is missing (no captured fields, as before 0041, t998).
  const collected = await sql.all<AutomationStudioRunDatasetCollectedRow>(
    `select r.attempt_id, r.batch_key, coalesce(b.node_id, r.attempt_id) as node_id, r.row_json, b.captured_fields_json
     from run_dataset_rows r left join run_dataset_batches b on b.run_id = r.run_id and b.dataset_id = r.dataset_id and b.batch_key = r.batch_key
     where r.run_id = ? and r.dataset_id = ? order by r.ordinal`,
    [runId, datasetId]
  );
  // Relative dates are judged at the run's own start, the instant its page reads used, so processing again later (a repair re-run) keeps the same rows. A `now` the caller gives wins.
  const process = processDeclaration(dataset.process_json);
  const automatic = process?.declaration?.version === 1;
  const started = nowGiven && !automatic ? undefined : await sql.get<{ started_at_ms: number | null; summary_json: string }>("select started_at_ms, summary_json from runtime_runs where run_id = ?", [runId]);
  const reference = automatic ? automationStudioRunDatasetProcessingReference(started) : { ok: true as const, referenceTimeMs: started?.started_at_ms ?? now };
  const answer = automatic && dataset.invalid_count > 0 ? { unavailable: true as const, reason: "processing_source_invalid" }
    : !reference.ok ? { unavailable: true as const, reason: reference.reason }
    : automationStudioRunDatasetAnswer(collected, JSON.parse(dataset.schema_json) as AutomationStudioRecordSchema, process, reference.referenceTimeMs);
  await sql.run("delete from run_dataset_answer_rows where run_id = ? and dataset_id = ?", [runId, datasetId]);
  if ("unavailable" in answer) {
    // Missing evidence invalidates a previously-ready answer in this same transaction. Collected originals remain available for repair.
    await sql.run("update run_datasets set processing_json = null, processed_at_ms = null, answer_rows_retained = 0 where run_id = ? and dataset_id = ?", [runId, datasetId]);
    const pending = await sql.get<RunDatasetSummaryRow>(`select ${SUMMARY_COLUMNS} from run_datasets where run_id = ? and dataset_id = ?`, [runId, datasetId]);
    if (pending) await upsertCatalog(sql, pending, 0);
    return;
  }
  await insertRows(sql, "run_dataset_answer_rows", runId, datasetId, answer.rows);
  await sql.run("update run_datasets set processing_json = ?, processed_at_ms = ?, answer_rows_retained = 1 where run_id = ? and dataset_id = ?", [JSON.stringify(answer.account), now, runId, datasetId]);
  const saved = await sql.get<RunDatasetSummaryRow>(`select ${SUMMARY_COLUMNS} from run_datasets where run_id = ? and dataset_id = ?`, [runId, datasetId]);
  if (saved) await upsertCatalog(sql, saved, 0);
}

function rowsTable(dataset: { processed_at_ms: number | null } | undefined): RowsTable {
  return dataset !== undefined && dataset.processed_at_ms !== null ? "run_dataset_answer_rows" : "run_dataset_rows";
}

/** The declaration as stored: validated against the stored schema, then canonical JSON so key order never makes two equal declarations differ. */
function processDeclarationJson(value: unknown, schema: AutomationStudioRecordSchema): string | null {
  if (value === undefined) return null;
  const parsed = parseAutomationStudioRecordProcessing(value, schema);
  if (!parsed.ok) throw new Error("Invalid run dataset processing.");
  return canonicalJson(parsed.processing);
}

function processDeclaration(json: string | null): AutomationStudioRecordProcessing | undefined {
  return json === null ? undefined : JSON.parse(json) as AutomationStudioRecordProcessing;
}

function canonicalJson(value: unknown): string {
  return serializeAutomationStudioRecordJson(value, true);
}

async function upsertCatalog(sql: AutomationStudioSqlExecutor, dataset: RunDatasetSummaryRow, newRuns: 0 | 1): Promise<void> {
  await sql.run(
    `insert into run_dataset_catalog (flow_id, dataset_id, label, latest_run_id, latest_updated_at_ms, run_count, latest_record_count, latest_truncated, schema_digest)
     values (?, ?, ?, ?, ?, 1, ?, ?, ?)
     on conflict(flow_id, dataset_id) do update set run_count = run_dataset_catalog.run_count + ?, ${CATALOG_UPSERT_LATEST}`,
    [dataset.flow_id, dataset.dataset_id, dataset.label, dataset.run_id, dataset.updated_at_ms, summaryFromRow(dataset).recordCount, dataset.truncated, dataset.schema_digest, newRuns]
  );
}

async function recomputeCatalog(sql: AutomationStudioSqlExecutor, flowId: string, datasetId: string): Promise<void> {
  const counted = await sql.get<{ total: number }>("select count(*) as total from run_datasets where flow_id = ? and dataset_id = ?", [flowId, datasetId]);
  const newest = await sql.get<RunDatasetSummaryRow>(`select ${SUMMARY_COLUMNS} from run_datasets where flow_id = ? and dataset_id = ? order by updated_at_ms desc, run_id limit 1`, [flowId, datasetId]);
  if (!newest || !counted?.total) {
    await sql.run("delete from run_dataset_catalog where flow_id = ? and dataset_id = ?", [flowId, datasetId]);
    return;
  }
  await sql.run(
    `insert into run_dataset_catalog (flow_id, dataset_id, label, latest_run_id, latest_updated_at_ms, run_count, latest_record_count, latest_truncated, schema_digest)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?)
     on conflict(flow_id, dataset_id) do update set label = excluded.label, latest_run_id = excluded.latest_run_id, latest_updated_at_ms = excluded.latest_updated_at_ms,
       run_count = excluded.run_count, latest_record_count = excluded.latest_record_count, latest_truncated = excluded.latest_truncated, schema_digest = excluded.schema_digest`,
    [flowId, datasetId, newest.label, newest.run_id, newest.updated_at_ms, counted.total, summaryFromRow(newest).recordCount, newest.truncated, newest.schema_digest]
  );
}

async function insertAuditEvent(sql: AutomationStudioSqlExecutor, event: AutomationStudioRunDatasetAuditEvent): Promise<void> {
  await sql.run(
    "insert into run_dataset_audit_events (event_id, event_type, run_id, dataset_id, actor_id, format, row_count, byte_count, created_at_ms) values (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [event.eventId, event.eventType, event.runId, event.datasetId ?? null, event.actorId ?? null, event.format ?? null, event.rowCount, event.byteCount, event.createdAt]
  );
}

function auditEvent(input: AutomationStudioRunDatasetAuditEventInput): AutomationStudioRunDatasetAuditEvent {
  if (!AUDIT_EVENT_TYPES.includes(input.eventType)) throw new Error("Invalid run dataset audit event type.");
  const event: AutomationStudioRunDatasetAuditEvent = {
    eventId: `run-dataset-audit:${randomUUID()}`,
    eventType: input.eventType,
    runId: requiredId(input.runId, "run"),
    rowCount: nonNegativeInteger(input.rowCount ?? 0, "Run dataset audit row count"),
    byteCount: nonNegativeInteger(input.byteCount ?? 0, "Run dataset audit byte count"),
    createdAt: nonNegativeInteger(input.now ?? Date.now(), "Run dataset audit timestamp")
  };
  if (input.datasetId !== undefined) event.datasetId = requiredDatasetId(input.datasetId);
  if (input.actorId !== undefined) event.actorId = requiredId(input.actorId, "actor");
  if (input.format !== undefined) event.format = requiredExportFormat(input.format);
  return event;
}

function auditEventFromRow(row: AuditRow): AutomationStudioRunDatasetAuditEvent {
  const event: AutomationStudioRunDatasetAuditEvent = { eventId: row.event_id, eventType: row.event_type, runId: row.run_id, rowCount: row.row_count, byteCount: row.byte_count, createdAt: row.created_at_ms };
  if (row.dataset_id !== null) event.datasetId = row.dataset_id;
  if (row.actor_id !== null) event.actorId = row.actor_id;
  if (row.format !== null) event.format = row.format;
  return event;
}

// A processed dataset reads as its answer: recordCount is what the answer kept.
function summaryFromRow(row: RunDatasetSummaryRow): AutomationStudioRunDatasetSummary {
  const processing = row.processing_json === null ? undefined : JSON.parse(row.processing_json) as AutomationStudioRecordProcessingAccount;
  const summary: AutomationStudioRunDatasetSummary = {
    runId: row.run_id,
    datasetId: row.dataset_id,
    nodeIds: nodeIdsFromJson(row.node_ids_json),
    schemaDigest: row.schema_digest,
    recordCount: processing?.kept ?? row.record_count,
    truncated: row.truncated === 1,
    sourceState: row.source_state,
    sourceCaptureCount: row.source_capture_count,
    invalidCount: row.invalid_count,
    updatedAt: row.updated_at_ms
  };
  if (row.label !== null) summary.label = row.label;
  // Every public read is built here, so none can carry a left-out row's tested cell: only `listDatasetsForVerification` adds it back (t841).
  if (processing !== undefined) summary.processing = automationStudioRecordProcessingAccountWithoutEvidence(processing);
  return summary;
}

function datasetRunFromRow(row: DatasetRunRow): AutomationStudioDatasetRunSummary {
  const summary = summaryFromRow(row);
  return { ...summary, flowId: row.flow_id, runStatus: requiredRunStatus(row.run_status), runStartedAt: row.run_started_at_ms };
}

function projectDatasetFromRow(row: CatalogRow): AutomationStudioProjectDatasetSummary {
  const dataset: AutomationStudioProjectDatasetSummary = {
    flowId: row.flow_id,
    datasetId: row.dataset_id,
    latestRunId: row.latest_run_id,
    latestUpdatedAt: row.latest_updated_at_ms,
    runCount: row.run_count,
    latestRecordCount: row.latest_record_count,
    latestTruncated: row.latest_truncated === 1,
    schemaDigest: row.schema_digest
  };
  if (row.label !== null) dataset.label = row.label;
  return dataset;
}

function withNodeId(nodeIdsJson: string | undefined, nodeId: string): string[] {
  const nodeIds = nodeIdsJson === undefined ? [] : nodeIdsFromJson(nodeIdsJson);
  return nodeIds.includes(nodeId) ? nodeIds : [...nodeIds, nodeId];
}

function nodeIdsFromJson(value: string): string[] {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function rowFromStored(row: StoredRow): AutomationStudioRunDatasetRow {
  return JSON.parse(row.row_json) as AutomationStudioRunDatasetRow;
}

function requiredId(value: unknown, kind: string): string {
  if (typeof value !== "string" || !ID_PATTERN.test(value)) throw new Error(`Invalid ${kind} ID.`);
  return value;
}

// Node ids carry no character restriction, and attempt ids and batch keys are built from them, so
// these are bound as parameters and only held to a length and to having no control characters.
function requiredText(value: unknown, label: string, maxLength: number): string {
  if (typeof value !== "string" || value.length < 1 || value.length > maxLength || hasControlCharacter(value)) throw new Error(`Invalid run dataset ${label}.`);
  return value;
}

/** True when the text holds a C0 control character or DEL. */
function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function requiredDatasetId(value: unknown): string {
  if (typeof value !== "string" || !AUTOMATION_STUDIO_RECORD_OUTPUT_LIMITS.datasetIdPattern.test(value) || value === "." || value === "..") throw new Error("Invalid dataset ID.");
  return value;
}

function requiredWriteMode(value: unknown): AutomationStudioRecordWriteMode {
  const mode = AUTOMATION_STUDIO_RECORD_WRITE_MODES.find((candidate) => candidate === value);
  if (!mode) throw new Error("Invalid run dataset write mode.");
  return mode;
}

function requiredRunStatus(value: unknown): AutomationStudioDatasetRunStatus {
  const status = AUTOMATION_STUDIO_DATASET_RUN_STATUSES.find((candidate) => candidate === value);
  if (!status) throw new Error("Invalid run status.");
  return status;
}

function requiredExportFormat(value: unknown): AutomationStudioRunDatasetExportFormat {
  const format = AUTOMATION_STUDIO_RUN_DATASET_EXPORT_FORMATS.find((candidate) => candidate === value);
  if (!format) throw new Error("Invalid run dataset export format.");
  return format;
}

function optionalLabel(value: unknown): string | null {
  if (value === undefined) return null;
  if (typeof value !== "string" || value.length < 1 || value.length > AUTOMATION_STUDIO_RECORD_OUTPUT_LIMITS.labelMaxLength) throw new Error("Invalid run dataset label.");
  return value;
}

// SQLite's lower() folds ASCII letters only, so a search matches non-ASCII text case-sensitively.
function optionalSearch(value: unknown): string | null {
  if (value === undefined) return null;
  if (typeof value !== "string") throw new Error("Dataset search must be text.");
  const search = value.trim().toLowerCase();
  if (search.length > SEARCH_MAX_LENGTH) throw new Error(`Dataset search must not exceed ${SEARCH_MAX_LENGTH} characters.`);
  return search || null;
}

function isOrdinal(value: unknown): boolean {
  return Number.isSafeInteger(value) && Number(value) >= 1;
}

function nonNegativeInteger(value: unknown, label: string): number {
  if (!Number.isSafeInteger(value) || Number(value) < 0) throw new Error(`${label} must be a non-negative integer.`);
  return Number(value);
}

function clampInteger(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = Math.trunc(Number(value));
  return Number.isFinite(parsed) ? Math.max(min, Math.min(max, parsed)) : fallback;
}
