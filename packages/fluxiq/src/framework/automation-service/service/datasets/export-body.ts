import type { AutomationStudioProjectRunDatasetStore } from "../../../persistence/automation/index.ts";
import type { AutomationStudioRunDatasetExportEncoder } from "./export-encoder.ts";

/** What the body reads rows from: the run dataset store, or a fake in tests. */
export type AutomationStudioRunDatasetExportSource = Pick<AutomationStudioProjectRunDatasetStore, "readRows">;

/** One piece of body text, with the rows and UTF-8 bytes written so far, this piece included. */
export type AutomationStudioRunDatasetExportChunk = { text: string; rowCount: number; byteCount: number };

export type AutomationStudioRunDatasetExportTotals = { rowCount: number; byteCount: number; truncated: boolean };

/** Rows read per store call: the store's `readRows` ceiling. */
const READ_PAGE_ROWS = 500;

/**
 * One run dataset's export body in ordinal order: the header, one chunk per
 * 500-row page read from the store, then the footer, each chunk carrying running
 * totals. No total row or byte ceiling applies by default. An explicit limit
 * fails the stream; only an inline-response probe may request truncation so its
 * caller can route the complete download to streaming instead.
 */
export async function* automationStudioRunDatasetExportBody(input: {
  source: AutomationStudioRunDatasetExportSource;
  runId: string;
  datasetId: string;
  encoder: AutomationStudioRunDatasetExportEncoder;
  maxRows?: number | undefined;
  maxBytes?: number | undefined;
  overflow?: "error" | "truncate";
}): AsyncGenerator<AutomationStudioRunDatasetExportChunk, AutomationStudioRunDatasetExportTotals, undefined> {
  const { encoder } = input;
  const header = encoder.header();
  for (const limit of [input.maxRows, input.maxBytes]) {
    if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 0)) throw new Error("dataset.export_invalid_limit");
  }
  if (input.maxBytes !== undefined && utf8Bytes(header) + encoder.footerMaxBytes > input.maxBytes) throw new Error("dataset.export_limit_exceeded");
  let byteCount = utf8Bytes(header);
  let rowCount = 0;
  let truncated = false;
  yield { text: header, rowCount, byteCount };
  let afterOrdinal = 0;
  let hasMore = true;
  while (hasMore && !truncated) {
    const page = await input.source.readRows({ runId: input.runId, datasetId: input.datasetId, afterOrdinal, limit: READ_PAGE_ROWS });
    let text = "";
    for (const row of page.rows) {
      if (input.maxRows !== undefined && rowCount >= input.maxRows) {
        if (input.overflow !== "truncate") throw new Error("dataset.export_limit_exceeded");
        truncated = true;
        break;
      }
      const line = encoder.row(row, rowCount);
      const lineBytes = utf8Bytes(line);
      if (input.maxBytes !== undefined && byteCount + lineBytes + encoder.footerMaxBytes > input.maxBytes) {
        if (input.overflow !== "truncate") throw new Error("dataset.export_limit_exceeded");
        truncated = true;
        break;
      }
      text += line;
      byteCount += lineBytes;
      rowCount += 1;
    }
    if (text) yield { text, rowCount, byteCount };
    if (page.hasMore && page.rows.length === 0 || page.rows.length > 0 && (!Number.isSafeInteger(page.lastOrdinal) || page.lastOrdinal <= afterOrdinal)) throw new Error("dataset.export_source_not_advancing");
    afterOrdinal = page.lastOrdinal;
    hasMore = page.hasMore;
  }
  const footer = encoder.footer(rowCount);
  byteCount += utf8Bytes(footer);
  if (footer) yield { text: footer, rowCount, byteCount };
  return { rowCount, byteCount, truncated };
}

function utf8Bytes(text: string): number {
  return Buffer.byteLength(text, "utf8");
}
