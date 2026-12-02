// The datasets an attempt's runs stored, with every row (t1114 B13): each run's dataset summaries as Core lists them,
// and each dataset's rows read page by page to the last through the run datasets' page reader
// (`runDatasets.getRunDatasetPage`, the reader the Data window, the result check and the attempt's own copy use), in the
// reader's view: the answer's rows once the dataset is processed, else the collected rows. No preview limit and no
// total ceiling shortens it.
//
// **A read, not an export.** Core audits an export (`exported`), the data leaving as a file a person downloads; it
// audits no read of a page. Evidence is a read of a run its caller may read, as `GET runs/{runId}` is, so it reads pages
// and writes no audit event: a client that reads evidence after every run would otherwise fill the dataset's audit with
// exports nobody made. A dataset Core could not read is named in `gaps`, never left out silently.

import type { FluxNodeEvidenceDataset, FluxNodeEvidenceGap } from "@fluxiq/contracts/fluxnode";
import type { JsonObject } from "../../../../../core/index.ts";
import type { AutomationStudioService } from "../../../service.ts";
import { fluxNodeEvidenceJson } from "./evidence-json.ts";

const ID = /^[A-Za-z0-9._:-]{1,128}$/u;
/** Rows asked for per page: the most the page reader gives. */
const PAGE = 200;

type Datasets = AutomationStudioService["runDatasets"];

export async function fluxNodeDatasetEvidence(service: Pick<AutomationStudioService, "runDatasets">, at: { projectId: string; runIds: readonly string[]; attemptId: string }, gaps: FluxNodeEvidenceGap[]): Promise<FluxNodeEvidenceDataset[]> {
  const { projectId, attemptId } = at;
  if (!at.runIds.length) return [];
  const datasets = service.runDatasets;
  if (!datasets.available) {
    gaps.push({ part: "datasets", attemptId, reason: "This Core keeps no dataset storage, so the rows this attempt read cannot be read back." });
    return [];
  }
  const read: FluxNodeEvidenceDataset[] = [];
  for (const runId of at.runIds) {
    let summaries: Awaited<ReturnType<Datasets["listRunDatasets"]>>;
    try {
      summaries = await datasets.listRunDatasets({ projectId, runId });
    } catch {
      gaps.push({ part: "datasets", attemptId, reason: "Core could not list the datasets this attempt's session stored." });
      continue;
    }
    for (const summary of summaries) {
      if (!ID.test(summary.datasetId) || !ID.test(summary.runId)) {
        gaps.push({ part: "datasets", attemptId, reason: "A dataset this attempt stored has an id the API cannot name, so its rows are not given here." });
        continue;
      }
      const rows = await rowsOf(datasets, { projectId, runId: summary.runId, datasetId: summary.datasetId }).then((all) => ({ all }), () => ({ unreadable: true as const }));
      if ("unreadable" in rows) {
        gaps.push({ part: "datasets", attemptId, reason: "Core could not read the rows of a dataset this attempt stored." });
        continue;
      }
      if (rows.all === undefined) {
        gaps.push({ part: "datasets", attemptId, reason: "A dataset this attempt stored was removed before its rows could be read." });
        continue;
      }
      read.push({ datasetId: summary.datasetId, runId: summary.runId, recordCount: summary.recordCount, summary: fluxNodeEvidenceJson(summary), schema: rows.all.schema, rows: rows.all.rows });
    }
  }
  return read;
}

/**
 * One dataset's stored schema and every row, page after page to the last; nothing where the dataset is gone. Throws
 * where a page cannot be read. The rows are the reader's view; the schema is the one the store keeps, which a page asked
 * with a `retained` choice answers (the reader's view answers only its columns), so a field no row holds still reads.
 */
async function rowsOf(datasets: Datasets, at: { projectId: string; runId: string; datasetId: string }): Promise<{ schema: JsonObject; rows: JsonObject[] } | undefined> {
  const stored = await datasets.getRunDatasetPage({ ...at, limit: 1 }, { retained: "collected" });
  if (!stored) return undefined;
  const rows: JsonObject[] = [];
  for (let cursor: string | undefined; ; ) {
    const page = await datasets.getRunDatasetPage({ ...at, limit: PAGE, ...(cursor === undefined ? {} : { cursor }) });
    if (!page) throw new Error("fluxnode.evidence.dataset_gone_while_read");
    rows.push(...page.rows.map((row) => fluxNodeEvidenceJson(row)));
    if (page.nextCursor === null) return { schema: fluxNodeEvidenceJson(stored.schema), rows };
    cursor = page.nextCursor;
  }
}
