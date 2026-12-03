// @fluxiq-test-group real-sql
// The tested cells of a processing condition's left-out rows are verification's evidence and leave the store through no public read
// (t841). A real FluxNode run through the real service and API registry
// (`../../../../../framework/automation-service/service/fluxnode/tests/harness/fluxnode-harness.ts`): every route a client reads a dataset by is
// asked, and none says the left-out row's tested cell, its evaluation or a "tested" state. No real model is called.
//
// What this file no longer asserts: the per-condition account (`processing.conditions[].leftOutOnlyByThis`) the old record output's `process`
// made on the dataset summary, and verification's own read carrying the tested cell. A FluxNode run's declared processing leaves a dataset
// summary with counts and passes only (`processing: { collected, duplicates, filteredOut, cut, kept, passes }`, the output of the first run of
// this case), so there is no account on these routes to leak; the left-out evidence the result check is shown is built from the read itself
// and is asserted in `../../../../../framework/automation-service/service/answer-first/result-feed/tests/left-out.test.ts` and `read-evidence.test.ts`.
import { afterEach, describe, expect, it, vi } from "vitest";
import { GlobalProgramApiRegistry } from "../../../../_shared/api.ts";
import { registerAutomationStudioApi } from "../index.ts";
import { cacheActor } from "./test-actor.ts";
import { AUTOMATION_STUDIO_ENDPOINTS } from "../../../../../api-contracts/automation.ts";
import type { AutomationStudioService } from "../../../../../framework/automation-service/index.ts";
import { complete } from "../../../../../framework/automation-service/service/answer-first/tests/fake-library.ts";
import { fluxNodeHarness } from "../../../../../framework/automation-service/service/fluxnode/tests/harness/fluxnode-harness.ts";
import { findLoans, findLoansSpec } from "../../../../../framework/automation-service/service/fluxnode/tests/library-lane.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

// Obviously synthetic. The kept and left-out labels may travel; the left-out row's tested cell may not.
const KEPT = "synthetic-kept-title";
const LEFT_OUT = "synthetic-left-out-title";
// The tested cell is the due date: a column the answer does not hold, which the lending library's read does carry.
const LEFT_OUT_CELL = "synthetic-left-out-due-cell";
const KEPT_CELL = "2030-01-01";

function apiOf(service: AutomationStudioService) {
  const registry = new GlobalProgramApiRegistry();
  registerAutomationStudioApi(registry, service);
  const actor = cacheActor("user.reader");
  return async (endpoint: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const response = await registry.call({ programId: "automation-studio", endpoint, scope: { domainId: "library" }, actor, payload }) as { ok: boolean; payload?: Record<string, unknown>; error?: unknown };
    expect(response.ok, `${endpoint}: ${JSON.stringify(response.error)}`).toBe(true);
    return response.payload!;
  };
}

/** Nothing of verification's evidence in what a route answered. */
function expectNoEvidence(route: string, answer: unknown): void {
  const said = JSON.stringify(answer);
  expect(said, route).not.toContain('"tested"');
  expect(said, route).not.toContain('"evaluation"');
  expect(said, route).not.toContain(LEFT_OUT_CELL);
}

describe("a processed dataset's tested cells, after a real run", () => {
  it("leave through no list or detail route", async () => {
    const h = await fluxNodeHarness(cleanups);
    h.library.loans.splice(0, h.library.loans.length, { title: KEPT, due: KEPT_CELL }, { title: LEFT_OUT, due: LEFT_OUT_CELL });
    const spec = findLoansSpec({ hasCheck: false, outputs: undefined });
    const run = await h.start({ spec, inputs: { title: "synthetic" } }, {
      taskProcessing: { process: { where: [{ field: "due", equals: KEPT_CELL }], columns: ["title"] } },
      script: [findLoans("synthetic"), complete("Found the loans.")]
    });
    const { result } = await run.end;
    expect(result.status).toBe("achieved");
    const projectId = result.projectId!;
    const dataset = result.datasets![0]!;
    const runId = dataset.runId!;
    const datasetId = dataset.datasetId;
    const flowId = result.flowId!;
    const call = apiOf(h.service);
    const scope = { projectId, runId };
    const target = { ...scope, datasetId };

    expectNoEvidence("list-run-datasets", await call(AUTOMATION_STUDIO_ENDPOINTS.listRunDatasets, scope));

    const page = await call(AUTOMATION_STUDIO_ENDPOINTS.getRunDatasetPage, target);
    expectNoEvidence("get-run-dataset-page", page);
    expect(JSON.stringify((page.dataset as { rows: unknown }).rows)).toContain(KEPT);
    expect(JSON.stringify((page.dataset as { rows: unknown }).rows)).not.toContain(LEFT_OUT);

    expectNoEvidence("list-dataset-runs", await call(AUTOMATION_STUDIO_ENDPOINTS.listDatasetRuns, { projectId, flowId, datasetId }));

    for (const compact of [false, true]) {
      expectNoEvidence(`get-flow-run-detail compact=${compact}`, await call(AUTOMATION_STUDIO_ENDPOINTS.getFlowRunDetail, { ...scope, compact }));
    }
    expectNoEvidence("export-flow-run-audit", await call(AUTOMATION_STUDIO_ENDPOINTS.exportFlowRunAudit, scope));

    // The Data window's other read holds no account at all.
    const project = await call(AUTOMATION_STUDIO_ENDPOINTS.listProjectDatasets, { projectId });
    expect(JSON.stringify(project)).not.toContain("leftOutOnlyByThis");
    expectNoEvidence("list-project-datasets", project);

    // An export is the answer's rows, in either format.
    for (const format of ["csv", "json"]) {
      const exported = await call(AUTOMATION_STUDIO_ENDPOINTS.exportRunDataset, { ...target, format });
      const said = JSON.stringify(exported);
      expect(said, format).toContain(KEPT);
      expect(said, format).not.toContain(LEFT_OUT);
      expect(said, format).not.toContain(LEFT_OUT_CELL);
    }
  });
});
