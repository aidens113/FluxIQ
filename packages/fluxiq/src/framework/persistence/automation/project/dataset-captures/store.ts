import { randomUUID } from "node:crypto";
import type { AutomationStudioDatasetCaptureBegin, AutomationStudioDatasetCaptureChunk, AutomationStudioDatasetCaptureFailure, AutomationStudioDatasetCaptureFinish, AutomationStudioDatasetCaptureReader, AutomationStudioDatasetCaptureReceipt, AutomationStudioDatasetCaptureRef, AutomationStudioDatasetCaptureWriter } from "@fluxiq/contracts/records";
import type { AutomationStudioProjectDatabaseLease, AutomationStudioProjectDatabasePool, AutomationStudioSqlExecutor } from "../database.ts";
import { appendDatasetCaptureChunks } from "./append.ts";
import { finishDatasetCapture } from "./finish.ts";
import { datasetCaptureIdentifier } from "./identifier.ts";
import { datasetCaptureIssue } from "./issue.ts";
import { openDatasetCaptureLease } from "./open-lease.ts";
import { datasetCaptureReceipt } from "./receipt.ts";
import { readDatasetCaptureChunks } from "./read.ts";
import type { DatasetCaptureRow } from "./row.ts";
import type { AutomationStudioDatasetCaptureScope } from "./scope.ts";
import { datasetCaptureScopeKey } from "./scope-key.ts";
import { validatedDatasetCaptureFinish } from "./validated-finish.ts";

/** Durable project-local originals, scoped by the trusted service owner and independent of answer datasets. */
export class AutomationStudioProjectDatasetCaptureStore implements AutomationStudioDatasetCaptureWriter, AutomationStudioDatasetCaptureReader {
  private constructor(private readonly lease: AutomationStudioProjectDatabaseLease, private readonly scopeKey: string, private readonly runId: string | null) {}

  static async open(input: { pool: AutomationStudioProjectDatabasePool | undefined; projectId: string; scope: AutomationStudioDatasetCaptureScope }): Promise<AutomationStudioProjectDatasetCaptureStore> {
    const scopeKey = datasetCaptureScopeKey(input.scope);
    const runId = (JSON.parse(scopeKey) as [string, string | null])[1];
    return new AutomationStudioProjectDatasetCaptureStore(await openDatasetCaptureLease(input), scopeKey, runId);
  }

  close(): Promise<void> { return this.lease.release(); }

  async begin(input: AutomationStudioDatasetCaptureBegin): Promise<AutomationStudioDatasetCaptureRef> {
    const datasetId = datasetCaptureIdentifier(input?.datasetId);
    const sourceKey = datasetCaptureIdentifier(input.sourceKey);
    const schemaKey = datasetCaptureIdentifier(input.schemaKey);
    if (input.mediaType !== "application/json") throw new TypeError("capture.invalid_media_type");
    const captureId = `capture.${randomUUID()}`;
    await this.mutation(captureId, () => this.lease.database.run("insert into dataset_captures (capture_id, dataset_id, scope_key, run_id, source_key, schema_key, media_type, state, created_at_ms, updated_at_ms) values (?, ?, ?, ?, ?, ?, ?, 'writing', ?, ?)", [captureId, datasetId, this.scopeKey, this.runId, sourceKey, schemaKey, input.mediaType, Date.now(), Date.now()]));
    return { version: 1, captureId, datasetId };
  }

  append(chunk: AutomationStudioDatasetCaptureChunk): Promise<{ nextSequence: number }> {
    return this.appendAll({ captureId: chunk?.captureId, chunks: [chunk] });
  }

  /** A trusted in-process producer can amortize transactions while yielding bounded parts. */
  async appendAll(input: { captureId: string; chunks: Iterable<AutomationStudioDatasetCaptureChunk> | AsyncIterable<AutomationStudioDatasetCaptureChunk> }): Promise<{ nextSequence: number }> {
    const captureId = datasetCaptureIdentifier(input.captureId);
    return this.mutation(captureId, () => this.lease.database.transaction(async (sql) => appendDatasetCaptureChunks(sql, await this.require(sql, captureId), input.chunks)));
  }

  async finish(input: AutomationStudioDatasetCaptureFinish): Promise<AutomationStudioDatasetCaptureReceipt> {
    const checked = validatedDatasetCaptureFinish(input);
    return this.mutation(checked.captureId, () => this.lease.database.transaction(async (sql) => finishDatasetCapture(sql, await this.require(sql, checked.captureId), checked)));
  }

  async fail(input: AutomationStudioDatasetCaptureFailure): Promise<AutomationStudioDatasetCaptureReceipt> {
    const captureId = datasetCaptureIdentifier(input?.captureId);
    const issue = datasetCaptureIssue(input.issue);
    return this.mutation(captureId, () => this.lease.database.transaction(async (sql) => {
      const head = await this.require(sql, captureId);
      if (head.state !== "writing") {
        if (head.state === "failed" && head.issues_json === JSON.stringify([issue])) return datasetCaptureReceipt(head);
        throw new Error("capture.immutable");
      }
      head.state = "failed";
      head.issues_json = JSON.stringify([issue]);
      await sql.run("update dataset_captures set state = 'failed', issues_json = ?, updated_at_ms = ? where capture_id = ? and scope_key = ?", [head.issues_json, Date.now(), captureId, this.scopeKey]);
      return datasetCaptureReceipt(head);
    }));
  }

  async getReceipt(captureId: string): Promise<AutomationStudioDatasetCaptureReceipt | null> {
    datasetCaptureIdentifier(captureId);
    try {
      const head = await this.lease.database.get<DatasetCaptureRow>("select * from dataset_captures where capture_id = ? and scope_key = ?", [captureId, this.scopeKey]);
      return head ? datasetCaptureReceipt(head) : null;
    } catch { throw new Error("capture.storage_failed"); }
  }

  async *chunks(input: { captureId: string; afterSequence?: number }): AsyncGenerator<AutomationStudioDatasetCaptureChunk> {
    const captureId = datasetCaptureIdentifier(input?.captureId);
    try {
      const head = await this.require(this.lease.database, captureId);
      yield* readDatasetCaptureChunks(this.lease.database, head, input.afterSequence ?? -1);
    } catch (error) { throw safeError(error); }
  }

  /** Only a service that has confirmed this exact owner abandoned may terminate its writers. */
  async recoverIncomplete(input: { confirmedAbandoned: true }): Promise<number> {
    if (input?.confirmedAbandoned !== true) throw new TypeError("capture.recovery_not_confirmed");
    try {
      const result = await this.lease.database.run("update dataset_captures set state = 'incomplete', issues_json = '[\"capture.abandoned\"]', updated_at_ms = ? where scope_key = ? and state = 'writing'", [Date.now(), this.scopeKey]);
      return result.changes;
    } catch { throw new Error("capture.storage_failed"); }
  }

  private async require(sql: AutomationStudioSqlExecutor, captureId: string): Promise<DatasetCaptureRow> {
    const row = await sql.get<DatasetCaptureRow>("select * from dataset_captures where capture_id = ? and scope_key = ?", [captureId, this.scopeKey]);
    if (!row) throw new Error("capture.not_found");
    return row;
  }

  private async mutation<T>(captureId: string, operation: () => Promise<T>): Promise<T> {
    try { return await operation(); }
    catch (error) {
      const safe = safeError(error);
      if (safe.message === "capture.storage_failed") {
        try { await this.lease.database.run("update dataset_captures set state = 'failed', issues_json = '[\"capture.storage_failed\"]', updated_at_ms = ? where capture_id = ? and scope_key = ? and state = 'writing'", [Date.now(), captureId, this.scopeKey]); }
        catch { /* best-effort: unavailable storage cannot persist its cause; the caller still fails and unfinished bytes remain incomplete. */ }
      }
      throw safe;
    }
  }
}

function safeError(error: unknown): Error {
  return error instanceof Error && /^capture\.[a-z_]+$/u.test(error.message) ? error : new Error("capture.storage_failed");
}
