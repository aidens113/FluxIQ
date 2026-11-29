import { afterEach, describe, expect, it, vi } from "vitest";
import { AutomationStudioProjectDatasetCaptureReader } from "../../../../persistence/automation/project/dataset-captures/index.ts";
import { readAutomationStudioDatasetCaptureRecords } from "../../../../../engine/automation/records/source/index.ts";
import { captureFixture } from "../../../../../engine/automation/records/source/tests/fixtures.ts";
import type { AutomationStudioProjectStore } from "../../projects/index.ts";
import { automationStudioDatasetCaptureReader } from "../source-reader.ts";

afterEach(() => vi.restoreAllMocks());

describe("project-authorized capture reader leases", () => {
  it("checks the bound project and closes each success, failure and cancelled iteration lease", async () => {
    const fixture = captureFixture(['{"value":1}', '{"value":2}']);
    const close = vi.fn(async () => {});
    const project = vi.fn(async (_projectId: string) => ({}));
    const projects = { findProjectSummary: project } as unknown as AutomationStudioProjectStore;
    const open = vi.spyOn(AutomationStudioProjectDatasetCaptureReader, "open").mockResolvedValue({ ...fixture.reader, close } as unknown as AutomationStudioProjectDatasetCaptureReader);
    const reader = automationStudioDatasetCaptureReader({ projectId: "actual.project", projects, pool: undefined });
    expect(await reader.getReceipt(fixture.ref.captureId)).toEqual(fixture.receipt);
    for await (const _chunk of reader.chunks({ captureId: fixture.ref.captureId })) break;
    expect(close).toHaveBeenCalledTimes(2);
    open.mockResolvedValueOnce({ getReceipt: async () => { throw new Error("storage"); }, close } as unknown as AutomationStudioProjectDatasetCaptureReader);
    await expect(reader.getReceipt(fixture.ref.captureId)).rejects.toThrow();
    expect(close).toHaveBeenCalledTimes(3);
    const abort = new AbortController();
    open.mockResolvedValueOnce({ ...fixture.reader, close } as unknown as AutomationStudioProjectDatasetCaptureReader);
    open.mockResolvedValueOnce({ ...fixture.reader, close, chunks: async function* () {
      for (const chunk of fixture.chunks) {
        abort.abort();
        yield chunk;
      }
    } } as unknown as AutomationStudioProjectDatasetCaptureReader);
    await expect(readAutomationStudioDatasetCaptureRecords({ reader, recordsCapture: fixture.ref, datasetCaptures: [fixture.receipt], signal: abort.signal })).rejects.toThrow("capture.cancelled");
    expect(close).toHaveBeenCalledTimes(5);
    expect(project.mock.calls.every(args => args[0] === "actual.project")).toBe(true);
    expect(open.mock.calls.every(args => args[0].projectId === "actual.project")).toBe(true);
  });

  it("never opens storage when actual project authority is unavailable", async () => {
    const projects = { findProjectSummary: async () => { throw new Error("not authorized"); } } as unknown as AutomationStudioProjectStore;
    const open = vi.spyOn(AutomationStudioProjectDatasetCaptureReader, "open");
    const reader = automationStudioDatasetCaptureReader({ projectId: "actual.project", projects, pool: undefined });
    await expect(reader.getReceipt("foreign.capture")).rejects.toThrow("not authorized");
    expect(open).not.toHaveBeenCalled();
  });
});
