import { expect, it, vi } from "vitest";
import { automationStudioDatasetCaptureData } from "../../records/source/index.ts";
import { runAutomationStudioResultDataGraph, createResultDataGraphSource, automationStudioResultDataGraphData } from "../index.ts";
import { binding, declaration, sealedRead } from "./index.ts";

it("cancels before loading or after a resolver returns without losing already verified receipts", async () => {
  const controller = new AbortController();
  controller.abort();
  const unresolved = vi.fn();
  const before = await runAutomationStudioResultDataGraph({ value: declaration(), revision: 1, runId: "cancel", signal: controller.signal, resolveSource: unresolved });
  expect(before.status).toBe("cancelled");
  expect(unresolved).not.toHaveBeenCalled();
  const read = await sealedRead([{ value: "PRIVATE_CANCEL" }]);
  const later = new AbortController();
  const after = await runAutomationStudioResultDataGraph({ value: declaration(), revision: 1, runId: "cancel", signal: later.signal, resolveSource: async (_binding, context) => {
    expect(context.signal).toBe(later.signal);
    later.abort();
    return createResultDataGraphSource({ binding, occurrences: [{ occurrenceId: "read", read }] });
  } });
  expect(after.status).toBe("cancelled");
  expect(after.source?.datasetCaptures[0]?.captureId).toBe("capture.one");
  expect(automationStudioResultDataGraphData.of(after)).toBeUndefined();
  expect(JSON.stringify(after)).not.toContain("PRIVATE_CANCEL");
});

it("honors an explicit execution budget without truncating originals and allows a fresh complete rerun", async () => {
  const read = await sealedRead(Array.from({ length: 10002 }, (_, value) => ({ value, late: value === 10001 })));
  const capability = createResultDataGraphSource({ binding, occurrences: [{ occurrenceId: "read", read }] });
  const value = declaration([{ id: "late", kind: "filter", where: { field: "late" } }]);
  const refused = await runAutomationStudioResultDataGraph({ value, revision: 1, runId: "budget", maxSteps: 1, resolveSource: async () => capability });
  expect(refused.status).toBe("failed");
  expect(refused.sources.read?.originalRecordCount).toBe(10002);
  expect(automationStudioResultDataGraphData.of(refused)).toBeUndefined();
  const complete = await runAutomationStudioResultDataGraph({ value, revision: 1, runId: "budget", resolveSource: async () => capability });
  expect(complete.status).toBe("succeeded");
  const output = automationStudioResultDataGraphData.of(complete)?.output;
  expect(output?.kind === "records" && output.records[0]?.data.value).toBe(10001);
  expect(automationStudioDatasetCaptureData.of(read)?.records).toHaveLength(10002);
});

it("keeps incomplete coverage visible and refuses a failed contributing original even when derived rows are complete", async () => {
  const read = await sealedRead([{ value: "PRIVATE_COVERAGE" }]);
  const data = automationStudioDatasetCaptureData.of(read)!;
  const hierarchy = { ...data.datasetCaptures[0]!, captureId: "capture.hierarchy", state: "incomplete" as const, issues: ["source.changed"] };
  const incomplete = automationStudioDatasetCaptureData.attach({}, { ...data, datasetCaptures: [...data.datasetCaptures, hierarchy], sourceState: "incomplete" }, {}, "read");
  const result = await runAutomationStudioResultDataGraph({ value: declaration(), revision: 1, runId: "coverage", resolveSource: async () => createResultDataGraphSource({ binding, occurrences: [{ occurrenceId: "read", read: incomplete }] }) });
  expect(result.status).toBe("succeeded");
  expect(result.source?.sourceState).toBe("incomplete");
  expect(result.source?.datasetCaptures).toHaveLength(2);
  const failed = automationStudioDatasetCaptureData.attach({}, { ...data, datasetCaptures: [...data.datasetCaptures, { ...hierarchy, state: "failed" }], sourceState: "incomplete" }, {}, "read");
  const refusal = await runAutomationStudioResultDataGraph({ value: declaration(), revision: 1, runId: "coverage", resolveSource: async () => createResultDataGraphSource({ binding, occurrences: [{ occurrenceId: "read", read: failed }] }) });
  expect(refusal.status).toBe("failed");
  expect(refusal.source?.sourceState).toBe("failed");
  expect(refusal.source?.datasetCaptures).toHaveLength(2);
  expect(JSON.stringify({ result, refusal })).not.toContain("PRIVATE_COVERAGE");
});
