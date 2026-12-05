// The model that judges a result, and how a run's stored record sets are read whole for a judge. The runtime
// result verification this file sequenced after a finished run (its ports, its repairs and its re-runs) went with
// `runRuntimeSession`, its only caller (t1114 B8b).

import type { AutomationStudioRunDatasetPage, AutomationStudioRunDatasetSummary } from "@fluxiq/contracts/automation";
import { type AutomationStudioLlmProvider, type AutomationStudioLlmTokenLimits } from "../llm/index.ts";
import { type AutomationStudioResultRecordSetInput } from "./result-summary.ts";

/** The model that judges a result, with the call limits the resolution sizes it to. It spends from its run's purse, and names no money of its own (t1146). */
export type AutomationStudioResultVerificationProvider = {
  provider: AutomationStudioLlmProvider;
  tokenLimits?: Partial<AutomationStudioLlmTokenLimits>;
  timeoutMs?: number;
  maxTotalTokensPerRun?: number;
};

/**
 * The run's stored record sets, each read where the deployment stores them. Absent where it stores none, which is
 * a configuration and not a failure. `listRunDatasets` is bound to the read whose processing accounts keep their
 * tested cells: a public read leaves them out, and its rows would settle nothing (t841).
 */
export type AutomationStudioResultRecordSetReads = {
  listRunDatasets?: ((input: { projectId: string; runId: string }) => Promise<AutomationStudioRunDatasetSummary[]>) | undefined;
  getRunDatasetPage?: ((input: { projectId: string; runId: string; datasetId: string; limit?: unknown; cursor?: unknown }) => Promise<AutomationStudioRunDatasetPage | null>) | undefined;
};

/**
 * The run's stored record sets, every one, each with every stored row: the
 * store is read page by page until it says there are no more (2026-09-30, "the
 * model sees the whole page"). The same rows serve the required-value check and
 * the summary the model is shown. A trial judges its own run's record sets this
 * way (`../../framework/automation-service/service/trial-ports/environment.ts`).
 */
export async function readRecordSets(
  ports: AutomationStudioResultRecordSetReads,
  projectId: string,
  runId: string
): Promise<AutomationStudioResultRecordSetInput[]> {
  if (!ports.listRunDatasets) return [];
  const readPage = ports.getRunDatasetPage;
  const summaries = await ports.listRunDatasets({ projectId, runId });
  return await Promise.all(summaries.map(async (summary) => {
    if (!readPage || summary.recordCount <= 0) return { summary };
    let page = await readPage({ projectId, runId, datasetId: summary.datasetId, limit: RECORD_PAGE_SIZE });
    if (!page) return { summary };
    const schema = page.schema;
    const rows = [...page.rows];
    const cursors = new Set<string>();
    // A cursor the store already handed back would read the same page again;
    // the loop ends there rather than going round forever.
    while (page?.nextCursor && !cursors.has(page.nextCursor)) {
      cursors.add(page.nextCursor);
      page = await readPage({ projectId, runId, datasetId: summary.datasetId, limit: RECORD_PAGE_SIZE, cursor: page.nextCursor });
      if (page) rows.push(...page.rows);
    }
    return { summary, schema, rows, checkedRows: rows };
  }));
}

/** The store's largest page. A read size, not a limit on what is read: every page is read. */
const RECORD_PAGE_SIZE = 200;
