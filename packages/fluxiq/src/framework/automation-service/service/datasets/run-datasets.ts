import {
  AUTOMATION_STUDIO_RUN_DATASET_EXPORT_FORMATS,
  AUTOMATION_STUDIO_RUN_DATASET_EXPORT_LIMITS,
  type AutomationStudioDatasetRunSummaryPage,
  type AutomationStudioProjectDatasetSummaryPage,
  type AutomationStudioRunDatasetExportFormat,
  type AutomationStudioRunDatasetPage,
  type AutomationStudioRunDatasetSummary
} from "@fluxiq/contracts/automation";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioDatasetCaptureReader, AutomationStudioRecordSourceLineage } from "@fluxiq/contracts/records";
import { automationStudioDatasetCaptureReader } from "./source-reader.ts";
import {
  AutomationStudioProjectRunDatasetStore,
  type AutomationStudioProjectDatabasePool,
  type AutomationStudioRunDatasetAuditEventInput,
  type AutomationStudioRunDatasetAuditEventType,
  type AutomationStudioRunDatasetDeletion
} from "../../../persistence/automation/index.ts";
import type { AutomationStudioRecordBatch } from "../../executor/index.ts";
import type { AutomationStudioProjectStore } from "../projects/index.ts";
import { automationStudioRunDatasetExportBody } from "./export-body.ts";
import { AutomationStudioDatasetSnapshots } from "./snapshots.ts";
import { AutomationStudioDatasetCaptureWriters } from "./captures/index.ts";
import { AutomationStudioDatasetCaptureReadback } from "./capture-readback/index.ts";
import { automationStudioRunDatasetExportEncoder, type AutomationStudioRunDatasetExportEncoder } from "./export-encoder.ts";
import { automationStudioRecordSchemaDigest } from "./schema-digest.ts";
import type {
  AutomationStudioDatasetRunListRequest,
  AutomationStudioProjectDatasetListRequest,
  AutomationStudioRunDatasetDeleteRequest,
  AutomationStudioRunDatasetExport,
  AutomationStudioRunDatasetExportLimits,
  AutomationStudioRunDatasetExportRequest,
  AutomationStudioRunDatasetHeldTrial,
  AutomationStudioRunDatasetPageRequest,
  AutomationStudioRunDatasetRestartedPass,
  AutomationStudioRunDatasetStream,
  AutomationStudioRunDatasetTooLargeExport,
  AutomationStudioRunDatasetsRunRequest
} from "./types.ts";

const STORAGE_UNAVAILABLE = "Run datasets require project storage.";
const NOTHING_WRITTEN = Object.freeze({ rowCount: 0, byteCount: 0 });

/**
 * Run datasets for the Automation Studio service (CD16, CD17, CD20, CD21),
 * reached through the service's `runDatasets` field so the frozen facade gains
 * no members. Every call opens the project's run dataset store and closes it
 * before returning; a stream holds it until the stream settles. Endpoint
 * handlers check the permission and the project's domain before calling in.
 */
export class AutomationStudioRunDatasets {
  private readonly snapshots: AutomationStudioDatasetSnapshots;
  readonly datasetCaptureWriters: AutomationStudioDatasetCaptureWriters;
  readonly captureReadback: AutomationStudioDatasetCaptureReadback;
  /** False without a project database pool. Every method then throws, and the service binds no record-batch hook. */
  readonly available: boolean;

  constructor(
    private readonly projects: AutomationStudioProjectStore,
    private readonly pool: AutomationStudioProjectDatabasePool | undefined,
    private readonly limits: AutomationStudioRunDatasetExportLimits = AUTOMATION_STUDIO_RUN_DATASET_EXPORT_LIMITS
  ) {
    this.available = pool !== undefined;
    this.snapshots = new AutomationStudioDatasetSnapshots(projects, pool);
    this.datasetCaptureWriters = new AutomationStudioDatasetCaptureWriters(projects, pool);
    this.captureReadback = new AutomationStudioDatasetCaptureReadback(projects, pool);
  }

  /**
   * The `onRecordBatch` hook for one run. Each batch opens the store, stores its
   * rows under its `batchKey` with the digest of its stored schema, and closes
   * the store. It throws, failing the attempt, when there is no pool, when the
   * store cannot be opened (CD16: there is no fallback), or when the store refuses
   * the batch.
   */
  recordBatchHandler(projectId: string, runId: string): (batch: AutomationStudioRecordBatch) => Promise<AutomationStudioRunDatasetSummary> {
    return (batch) => this.storeBatch(projectId, runId, batch, false);
  }

  /** A host-authorized project source reader. Never constructed from a model-selected capture owner. */
  datasetCaptureReader(projectId: string): AutomationStudioDatasetCaptureReader {
    return automationStudioDatasetCaptureReader({ projectId, projects: this.projects, pool: this.pool });
  }

  /** Snapshot source occurrences independently of a run. Only the returned opaque id belongs in task memory. */
  createImmutableSnapshot(input: { projectId: string; rows: readonly { occurrenceId: string; row: JsonObject }[] }) {
    return this.snapshots.create(input);
  }

  readImmutableSnapshotPage(input: { projectId: string; snapshotId: string; cursor?: string; limit?: number }) {
    return this.snapshots.page(input);
  }

  /** Verification-only provenance, separate from the public dataset page/export. */
  readRunDatasetEvidence(input: { projectId: string; runId: string }): Promise<Array<{ datasetId: string; batchKey: string; nodeId?: string; invalidCount?: number; evidence?: JsonObject; source?: AutomationStudioRecordSourceLineage }>> {
    return this.withProjectStore(input.projectId, (store) => store.readBatchEvidence(input.runId));
  }

  /**
   * What a repair's re-run of the whole Flow stores with, under the run's own id.
   * The pass is the run's answer, so nothing of an earlier pass may stay in it: a
   * wrong row would be judged again, and a right one would hold its old place
   * ahead of the rows dedupe then folds into it (`run-mw0jw263-0251c104`). Each
   * dataset's first batch of the pass starts it over, so a re-run that never
   * reaches a read leaves that read's rows.
   */
  restartedPass(projectId: string, runId: string): AutomationStudioRunDatasetRestartedPass {
    const started = new Set<string>();
    const store = async (batch: AutomationStudioRecordBatch): Promise<AutomationStudioRunDatasetSummary> => {
      const startsOver = !started.has(batch.datasetId);
      const summary = await this.storeBatch(projectId, runId, batch, startsOver);
      // Refused, it cleared nothing, so the dataset's next batch is still its first.
      started.add(batch.datasetId);
      return summary;
    };
    // One at a time, in the order they came: a first batch stored after a later one would clear it.
    let turn: Promise<void> = Promise.resolve();
    return {
      onRecordBatch: async (batch) => {
        const earlier = turn;
        let done = (): void => undefined;
        turn = new Promise((resolve) => {
          done = resolve;
        });
        await earlier;
        try {
          return await store(batch);
        } finally {
          done();
        }
      },
      settle: async (status) => {
        if (status !== "succeeded") return;
        try {
          const store = await this.openStore(projectId);
          try {
            for (const dataset of await store.listDatasets(runId)) {
              if (!started.has(dataset.datasetId)) await store.deleteRunDatasets(runId, { datasetId: dataset.datasetId });
            }
          } finally {
            await store.close();
          }
        } catch {
          /* best-effort: as processing is, a store failure never replaces what the re-run did */
        }
      }
    };
  }

  /**
   * The executor options for a patch's trial inside a refuted run's repair, with
   * no record hook. The trial reads under the run's id but is no pass of the run:
   * none of its attempts join the run's record, and either a re-run from the start
   * follows it or the answer that was judged stands. Its rows used to arrive after
   * the dataset was processed and stay unprocessed (`run-mw0jw263-0251c104`). A
   * build's trial has a session of its own for this reason. A failed step's trial
   * keeps the hook: its run carries on from it.
   */
  trialOptions<T extends { onRecordBatch?: unknown }>(options: T | undefined): Omit<T, "onRecordBatch"> | undefined {
    if (!options) return undefined;
    const { onRecordBatch: _notStored, ...trial } = options;
    return trial;
  }

  /**
   * What a failed step's patch trial stores with. The trial is unjudged, and the
   * run may or may not carry on from it, so its rows are held, not stored: they
   * join the run only when a retry takes the trial up (`commit`, or the retry's own
   * first batch through `resumeOptions`), and leave with it otherwise (`discard`).
   * A trial that failed gives its rows up as it ends, whatever follows it.
   */
  heldTrial(projectId: string, runId: string): AutomationStudioRunDatasetHeldTrial {
    let held: AutomationStudioRecordBatch[] = [];
    let trialStart = 0;
    const commit = async (): Promise<void> => {
      const batches = held;
      held = [];
      trialStart = 0;
      for (const batch of batches) await this.storeBatch(projectId, runId, batch, false);
    };
    const hold = async (batch: AutomationStudioRecordBatch): Promise<AutomationStudioRunDatasetSummary> => {
      held.push(batch);
      return await this.withProjectStore(projectId, async (store) => {
        // The ordinals its markers get: where these rows will go if the trial is taken up.
        const stored = (await store.listDatasets(runId)).find((dataset) => dataset.datasetId === batch.datasetId);
        const heldRows = held.filter((entry) => entry.datasetId === batch.datasetId).reduce((sum, entry) => sum + entry.rows.length, 0);
        return { runId, datasetId: batch.datasetId, nodeIds: [batch.nodeId], schemaDigest: automationStudioRecordSchemaDigest(batch.schema), recordCount: (stored?.recordCount ?? 0) + heldRows, truncated: batch.truncated, invalidCount: batch.invalidCount, updatedAt: Date.now() };
      });
    };
    const trialRecordBatches = {
      begin: () => {
        trialStart = held.length;
      },
      reject: () => {
        held = held.slice(0, trialStart);
      }
    };
    const resumed = async (batch: AutomationStudioRecordBatch): Promise<AutomationStudioRunDatasetSummary> => {
      await commit();
      return await this.storeBatch(projectId, runId, batch, false);
    };
    return {
      trialOptions: (options) => (this.pool && options ? { ...options, onRecordBatch: hold, trialRecordBatches } : options),
      resumeOptions: (options) => (this.pool && options ? { ...options, onRecordBatch: resumed } : options),
      commit,
      discard: () => {
        held = [];
        trialStart = 0;
      }
    };
  }

  /**
   * Removes the batches of a unit an in-run repair replaced (the executor names
   * them), so the unit's re-attempt is what the answer holds. A store failure never
   * fails the run: the rows stay, and the judge reads them.
   */
  batchDiscarder(projectId: string, runId: string): (batchKeys: readonly string[]) => Promise<void> {
    return async (batchKeys) => {
      try {
        const store = await this.openStore(projectId);
        try {
          await store.discardBatches(runId, batchKeys);
        } finally {
          await store.close();
        }
      } catch {
        /* best-effort: as processing is, a store failure never replaces what the run did */
      }
    };
  }

  /**
   * Turns each dataset the run stored into its answer, from its collected rows
   * and its `process` declaration, and returns the run's summaries, most
   * recently written first. Called when the run's graph run ends, before its
   * result is verified (read-list design P1); processing again starts from the
   * collected rows, so a repair re-run's rows are processed the same way. Without
   * a pool there is nothing to process and it returns `[]`. It throws when the
   * store cannot be opened or refuses; the caller decides what that means for the
   * run.
   */
  async processRunDatasets(input: AutomationStudioRunDatasetsRunRequest): Promise<AutomationStudioRunDatasetSummary[]> {
    if (!this.pool) return [];
    const store = await this.openStore(input.projectId);
    try {
      return await store.processRunDatasets(input.runId);
    } finally {
      await store.close();
    }
  }

  /**
   * `processRunDatasets` as the end of a run calls it: once the graph run has
   * ended, whether it succeeded, failed or was cancelled, and before its result
   * is verified. Processing never fails the run or replaces its error, and
   * nothing of its failure is kept, since the error may quote stored values.
   */
  async processEndedRunDatasets(input: AutomationStudioRunDatasetsRunRequest): Promise<void> {
    try {
      await this.processRunDatasets(input);
    } catch {
      /* best-effort: an unprocessed dataset reads as its collected rows, so readers and the run's own outcome stand */
    }
  }

  /** Every dataset the run stored, most recently written first. */
  listRunDatasets(input: AutomationStudioRunDatasetsRunRequest): Promise<AutomationStudioRunDatasetSummary[]> {
    return this.withProjectStore(input.projectId, (store) => store.listDatasets(input.runId));
  }

  /** `listRunDatasets` with each processing account whole, for the result check alone: no route may return this (t841). */
  listRunDatasetsForVerification(input: AutomationStudioRunDatasetsRunRequest): Promise<AutomationStudioRunDatasetSummary[]> {
    return this.withProjectStore(input.projectId, (store) => store.listDatasetsForVerification(input.runId));
  }

  /** One page of a dataset's rows (1-200, default 50), or null when the run stored no such dataset. */
  getRunDatasetPage(input: AutomationStudioRunDatasetPageRequest, options: { retained?: "collected" | "answer" } = {}): Promise<(AutomationStudioRunDatasetPage & { displayColumns?: { id: string; label: string }[] }) | null> {
    return this.withProjectStore(input.projectId, (store) => store.getPage({ runId: input.runId, datasetId: input.datasetId, limit: input.limit, cursor: input.cursor, ...options }));
  }

  /**
   * The dataset as one CSV or JSON body, or null when the run stored no such
   * dataset. Past `inlineMaxRows` rows or `inlineMaxBytes` bytes it answers
   * `tooLarge` with the streaming route's path. A body is returned only after its
   * `exported` event is written; a failure writes `export_failed` and throws.
   */
  async exportRunDataset(input: AutomationStudioRunDatasetExportRequest): Promise<AutomationStudioRunDatasetExport | null> {
    const format = requiredExportFormat(input.format);
    return this.withProjectStore(input.projectId, async (store) => {
      try {
        return await this.inlineExport(store, input, format);
      } catch (error) {
        await appendFailureAudit(store, auditEventInput("export_failed", input, format, NOTHING_WRITTEN));
        throw error;
      }
    });
  }

  /**
   * The dataset as a CSV or JSON stream, read in 500-row pages, or null when the
   * run stored no such dataset. Streams have no default total-data ceiling.
   * Explicit host limits fail the export; only a complete body is `exported`.
   * Reading failures and consumers that stop early record `export_failed`.
   */
  async streamRunDataset(input: AutomationStudioRunDatasetExportRequest): Promise<AutomationStudioRunDatasetStream | null> {
    const format = requiredExportFormat(input.format);
    const found = await this.withProjectStore(input.projectId, (store) => store.getPage({ runId: input.runId, datasetId: input.datasetId, limit: 1 }));
    if (!found) return null;
    const encoder = automationStudioRunDatasetExportEncoder(found.schema, format);
    const chunks = this.streamChunks(input, encoder);
    return { format, fileName: exportFileName(input.runId, input.datasetId, format), contentType: encoder.contentType, [Symbol.asyncIterator]: () => chunks };
  }

  /** Deletes the run's datasets, or only `datasetId`, writing one `deleted` audit event per dataset (CD17). */
  deleteRunDatasets(input: AutomationStudioRunDatasetDeleteRequest): Promise<AutomationStudioRunDatasetDeletion> {
    return this.withProjectStore(input.projectId, (store) => store.deleteRunDatasets(input.runId, { datasetId: input.datasetId, actorId: input.actorId }));
  }

  /** The Data window's tables, newest write first, optionally for one Flow or matching `search` (K12). */
  listProjectDatasets(input: AutomationStudioProjectDatasetListRequest): Promise<AutomationStudioProjectDatasetSummaryPage> {
    return this.withProjectStore(input.projectId, (store) => store.listProjectDatasets({ flowId: input.flowId, search: input.search, limit: input.limit, cursor: input.cursor }));
  }

  /** The runs holding rows for one table, newest write first, with each run's status and start time (K12). */
  listDatasetRuns(input: AutomationStudioDatasetRunListRequest): Promise<AutomationStudioDatasetRunSummaryPage> {
    return this.withProjectStore(input.projectId, (store) =>
      store.listDatasetRuns({ flowId: input.flowId, datasetId: input.datasetId, status: input.status, runId: input.runId, limit: input.limit, cursor: input.cursor })
    );
  }

  private async storeBatch(projectId: string, runId: string, batch: AutomationStudioRecordBatch, startsOver: boolean): Promise<AutomationStudioRunDatasetSummary> {
    const store = await this.openStore(projectId);
    try {
      return await store.appendBatch({
        source: batch.source,
        evidence: batch.evidence,
        runId,
        datasetId: batch.datasetId,
        label: batch.label,
        nodeId: batch.nodeId,
        attemptId: batch.attemptId,
        batchKey: batch.batchKey,
        schema: batch.schema,
        schemaDigest: automationStudioRecordSchemaDigest(batch.schema),
        writeMode: batch.writeMode,
        process: batch.process,
        rows: batch.rows,
        invalidCount: batch.invalidCount,
        truncated: batch.truncated,
        startsOver
      });
    } finally {
      await store.close();
    }
  }

  private async inlineExport(store: AutomationStudioProjectRunDatasetStore, input: AutomationStudioRunDatasetExportRequest, format: AutomationStudioRunDatasetExportFormat): Promise<AutomationStudioRunDatasetExport | null> {
    const found = await store.getPage({ runId: input.runId, datasetId: input.datasetId, limit: 1 });
    if (!found) return null;
    if (found.summary.recordCount > this.limits.inlineMaxRows) return tooLargeExport(input, format, found.summary.recordCount);
    const encoder = automationStudioRunDatasetExportEncoder(found.schema, format);
    const chunks = automationStudioRunDatasetExportBody({ source: store, runId: input.runId, datasetId: input.datasetId, encoder, maxRows: this.limits.inlineMaxRows, maxBytes: this.limits.inlineMaxBytes, overflow: "truncate" });
    let body = "";
    let step = await chunks.next();
    while (!step.done) {
      body += step.value.text;
      step = await chunks.next();
    }
    const totals = step.value;
    if (totals.truncated) return tooLargeExport(input, format, found.summary.recordCount);
    await store.appendAuditEvent(auditEventInput("exported", input, format, totals));
    return { tooLarge: false, format, fileName: exportFileName(input.runId, input.datasetId, format), contentType: encoder.contentType, body, rowCount: totals.rowCount, byteCount: totals.byteCount };
  }

  private async *streamChunks(input: AutomationStudioRunDatasetExportRequest, encoder: AutomationStudioRunDatasetExportEncoder): AsyncGenerator<string, void, undefined> {
    const store = await this.openStore(input.projectId);
    let written: { rowCount: number; byteCount: number } = NOTHING_WRITTEN;
    let settled = false;
    try {
      const body = automationStudioRunDatasetExportBody({ source: store, runId: input.runId, datasetId: input.datasetId, encoder, maxRows: this.limits.streamMaxRows, maxBytes: this.limits.streamMaxBytes });
      let step = await body.next();
      while (!step.done) {
        written = step.value;
        yield step.value.text;
        step = await body.next();
      }
      await store.appendAuditEvent(auditEventInput(step.value.truncated ? "export_truncated" : "exported", input, encoder.format, step.value));
      settled = true;
    } catch (error) {
      settled = true;
      await appendFailureAudit(store, auditEventInput("export_failed", input, encoder.format, written));
      throw error;
    } finally {
      // Reached unsettled only when the consumer stopped early with `return()`.
      if (!settled) await appendFailureAudit(store, auditEventInput("export_failed", input, encoder.format, written));
      await store.close();
    }
  }

  private async withProjectStore<T>(projectId: string, operation: (store: AutomationStudioProjectRunDatasetStore) => Promise<T>): Promise<T> {
    if (!this.pool) throw new Error(STORAGE_UNAVAILABLE);
    await this.projects.findProjectSummary(projectId);
    const store = await this.openStore(projectId);
    try {
      return await operation(store);
    } finally {
      await store.close();
    }
  }

  private async openStore(projectId: string): Promise<AutomationStudioProjectRunDatasetStore> {
    if (!this.pool) throw new Error(STORAGE_UNAVAILABLE);
    return AutomationStudioProjectRunDatasetStore.open({ pool: this.pool, projectId });
  }
}

function requiredExportFormat(value: unknown): AutomationStudioRunDatasetExportFormat {
  const format = AUTOMATION_STUDIO_RUN_DATASET_EXPORT_FORMATS.find((candidate) => candidate === value);
  if (!format) throw new Error("Invalid run dataset export format.");
  return format;
}

function auditEventInput(
  eventType: AutomationStudioRunDatasetAuditEventType,
  request: AutomationStudioRunDatasetExportRequest,
  format: AutomationStudioRunDatasetExportFormat,
  written: { rowCount: number; byteCount: number }
): AutomationStudioRunDatasetAuditEventInput {
  return { eventType, runId: request.runId, datasetId: request.datasetId, actorId: request.actorId, format, rowCount: written.rowCount, byteCount: written.byteCount };
}

// Records a failure without replacing the error being thrown: if the audit
// write fails too, the export's own error still reaches the caller.
async function appendFailureAudit(store: AutomationStudioProjectRunDatasetStore, event: AutomationStudioRunDatasetAuditEventInput): Promise<void> {
  try {
    await store.appendAuditEvent(event);
  } catch {
    // The export's error is the one to report.
  }
}

function tooLargeExport(request: AutomationStudioRunDatasetExportRequest, format: AutomationStudioRunDatasetExportFormat, rowCount: number): AutomationStudioRunDatasetTooLargeExport {
  return { tooLarge: true, format, rowCount, downloadPath: runDatasetDownloadPath(request, format) };
}

// The streaming route's path. The web client appends `domainId`.
function runDatasetDownloadPath(request: AutomationStudioRunDatasetExportRequest, format: AutomationStudioRunDatasetExportFormat): string {
  return `/api/programs/automation-studio/run-datasets/${encodeURIComponent(request.projectId)}/${encodeURIComponent(request.runId)}/${encodeURIComponent(request.datasetId)}?format=${format}`;
}

// `fluxiq-dataset-<runId>-<datasetId>.<format>`, with every character outside
// [A-Za-z0-9._-] replaced, so it is safe inside a Content-Disposition header.
function exportFileName(runId: string, datasetId: string, format: AutomationStudioRunDatasetExportFormat): string {
  return `fluxiq-dataset-${runId}-${datasetId}.${format}`.replace(/[^A-Za-z0-9._-]/gu, "_");
}
