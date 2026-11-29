import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { automationStudioDatasetCaptureData, readAutomationStudioDatasetCaptureRecords } from "../index.ts";
import { captureFixture } from "./fixtures.ts";

describe("private source data attachment", () => {
  it("does not invoke a target outputs accessor while attaching verified private data", async () => {
    const fixture = captureFixture(['{"value":1}']);
    const data = await readAutomationStudioDatasetCaptureRecords({ reader: fixture.reader, recordsCapture: fixture.ref, datasetCaptures: [fixture.receipt] });
    let invoked = 0;
    const target = {};
    Object.defineProperty(target, "outputs", { configurable: true, get: () => {
      invoked += 1;
      throw new Error("PRIVATE_OUTPUT_GETTER");
    } });
    const attached = automationStudioDatasetCaptureData.attach(target, data, {}, "read");
    expect(invoked).toBe(0);
    expect(attached.outputs.records).toEqual([{ value: 1 }]);
    expect(automationStudioDatasetCaptureData.stageOf(attached)).toBe("read");
  });
  it("preserves sealed presentation stage through spreads and inheritance but never through JSON", async () => {
    const fixture = captureFixture(['{"value":"private source"}']);
    const data = await readAutomationStudioDatasetCaptureRecords({ reader: fixture.reader, recordsCapture: fixture.ref, datasetCaptures: [fixture.receipt] });
    const source = automationStudioDatasetCaptureData.attach({ sourceStage: "processed" }, data, {}, "read");
    expect(automationStudioDatasetCaptureData.stageOf({ ...source })).toBe("read");
    expect(automationStudioDatasetCaptureData.stageOf(automationStudioDatasetCaptureData.inherit(source, {}))).toBe("read");
    expect(automationStudioDatasetCaptureData.stageOf(JSON.parse(JSON.stringify(source)))).toBeUndefined();
    expect(automationStudioDatasetCaptureData.stageOf(structuredClone(source))).toBeUndefined();
    const processed = automationStudioDatasetCaptureData.stage({}, "processed");
    automationStudioDatasetCaptureData.inherit({}, processed);
    expect(automationStudioDatasetCaptureData.stageOf(processed)).toBeUndefined();
  });
  it("keeps full values private through ordinary spreads and drops authority on JSON/structured cloning", async () => {
    const secret = "SOURCE_DATA_SENTINEL".repeat(7000);
    const fixture = captureFixture([JSON.stringify({ value: secret })]);
    const data = await readAutomationStudioDatasetCaptureRecords({ reader: fixture.reader, recordsCapture: fixture.ref, datasetCaptures: [fixture.receipt] });
    const result = automationStudioDatasetCaptureData.attach({ evidence: { countKind: "records", totalCount: 1, sampledCount: 0, omittedCount: 1 }, outputs: {} }, data, { value: secret });
    const wrapped = { ...result, ok: true };
    expect(automationStudioDatasetCaptureData.of(wrapped)?.records[0]?.value).toBe(secret);
    expect((wrapped.outputs as { records?: unknown[] }).records).toHaveLength(1);
    expect((wrapped.outputs as { value?: string }).value).toBe(secret);
    expect(JSON.stringify(wrapped)).not.toContain("SOURCE_DATA_SENTINEL");
    expect(inspect(wrapped, { depth: null })).not.toContain("SOURCE_DATA_SENTINEL");
    const cloned = structuredClone(wrapped);
    expect(automationStudioDatasetCaptureData.of(cloned)).toBeUndefined();
    expect((cloned.outputs as { records?: unknown[] }).records).toBeUndefined();
    expect(JSON.stringify(cloned)).toContain(fixture.ref.captureId);
    expect(automationStudioDatasetCaptureData.of(JSON.parse(JSON.stringify(wrapped)))).toBeUndefined();
  });

  it("does not let processing mutate original data or receipt/completeness claims", async () => {
    const fixture = captureFixture(['{"value":"original"}']);
    const data = await readAutomationStudioDatasetCaptureRecords({ reader: fixture.reader, recordsCapture: fixture.ref, datasetCaptures: [fixture.receipt] });
    const result = automationStudioDatasetCaptureData.attach({}, data);
    const held = automationStudioDatasetCaptureData.of(result)!;
    expect(() => { held.records[0]!.value = "changed"; }).toThrow();
    expect(() => { held.datasetCaptures[0]!.state = "incomplete"; }).toThrow();
    expect(() => { held.sourceState = "incomplete"; }).toThrow();
    expect((await fixture.reader.getReceipt(fixture.ref.captureId))?.state).toBe("complete");
    const processed = held.records.map((row) => ({ ...row, value: "processed" }));
    expect(processed).toEqual([{ value: "processed" }]);
    expect(held.records).toEqual([{ value: "original" }]);
  });

  it("owns derived selection metadata while keeping complete records separate from selected outputs", async () => {
    const fixture = captureFixture(['{"value":1}', '{"value":2}']);
    const data = await readAutomationStudioDatasetCaptureRecords({ reader: fixture.reader, recordsCapture: fixture.ref, datasetCaptures: [fixture.receipt] });
    const selection = { limit: 1, sort: [{ field: "value", order: "desc" as const }], dedupe: { by: ["value"] } };
    const attached = automationStudioDatasetCaptureData.attach({ outputs: {} }, { ...data, selection }, { records: [data.records[1]!] });
    selection.limit = 2;
    selection.sort[0]!.field = "changed";
    selection.dedupe.by.push("changed");
    expect(automationStudioDatasetCaptureData.of(attached)?.selection).toEqual({ limit: 1, sort: [{ field: "value", order: "desc" }], dedupe: { by: ["value"] } });
    expect(automationStudioDatasetCaptureData.of(attached)?.records).toHaveLength(2);
    expect((attached.outputs as { records?: unknown[] }).records).toEqual([{ value: 2 }]);
    expect(JSON.stringify(attached)).not.toContain('"value":2');
  });
});
