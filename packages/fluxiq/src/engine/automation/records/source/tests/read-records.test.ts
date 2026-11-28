import { describe, expect, it } from "vitest";
import { readAutomationStudioDatasetCaptureRecords } from "../index.ts";
import { captureFixture } from "./fixtures.ts";

const read = (fixture: ReturnType<typeof captureFixture>, extra = {}) => readAutomationStudioDatasetCaptureRecords({ reader: fixture.reader, recordsCapture: fixture.ref, datasetCaptures: [...fixture.receipts.values()], ...extra });

describe("verified complete logical records", () => {
  it("reads every row after10000, large values and deep fields through framed chunks", async () => {
    const rows = Array.from({ length: 10001 }, (_, index) => JSON.stringify({ id: index, match: index === 10000 }));
    rows.push(`{"large":${JSON.stringify("\u00e9".repeat(70000))},"deep":${"[".repeat(96)}1${"]".repeat(96)}}`);
    const fixture = captureFixture(rows, 1024);
    const value = await read(fixture);
    expect(value.records).toHaveLength(10002);
    expect(value.records[10000]).toEqual({ id: 10000, match: true });
    expect(value.records.at(-1)?.large).toBe("\u00e9".repeat(70000));
    expect(value.sourceState).toBe("complete");
    expect(Object.isFrozen(value.records)).toBe(true);
    expect(Object.isFrozen(value.datasetCaptures[0]?.exclusions)).toBe(true);
  });

  it("retains source gaps independently of a complete row stream and refuses failed storage", async () => {
    const fixture = captureFixture(['{"value":1}']);
    const original = { ...fixture.receipt, captureId: "capture.original", recordCount: 1, state: "incomplete" as const, exclusions: { count: 2, reasons: ["source.protected"] }, issues: ["source.unavailable"] };
    fixture.receipts.set(original.captureId, original);
    const value = await read(fixture);
    expect(value.sourceState).toBe("incomplete");
    expect(value.datasetCaptures[1]).toEqual(original);
    fixture.receipts.set(original.captureId, { ...original, state: "failed", issues: ["capture.storage_failed"] });
    await expect(read(fixture)).rejects.toMatchObject({ message: "capture.source_unavailable", datasetCaptures: expect.arrayContaining([expect.objectContaining({ state: "failed" })]) });
  });

  it("handles arbitrary Unicode boundaries and own prototype-named properties", async () => {
    const fixture = captureFixture(['{"value":"\u00e9\ud83d\ude00","__proto__":{"polluted":true}}'], 1);
    const value = await read(fixture);
    expect(value.records[0]?.value).toBe("\u00e9\ud83d\ude00");
    expect(Object.getPrototypeOf(value.records[0]!)).toBe(Object.prototype);
    expect(Object.hasOwn(value.records[0]!, "__proto__")).toBe(true);
    expect(value.records[0]?.polluted).toBeUndefined();
  });

  it.each(['{"value":1e999}', '[1]', 'null', '{"private":"SENSITIVE_PARSE_SENTINEL"'])
    ("refuses malformed computational records without source-bearing parser text: %s", async (text) => {
      const fixture = captureFixture([text]);
      const error = await read(fixture).catch((caught: unknown) => caught);
      expect(error).toMatchObject({ message: "capture.record_invalid" });
      expect(JSON.stringify(error)).not.toContain("SENSITIVE_PARSE_SENTINEL");
    });

  it("rejects foreign refs, forged receipts, chunk gaps, hash mismatches and unfinalized streams", async () => {
    const fixture = captureFixture(['{"value":true}'], 4);
    await expect(read(fixture, { recordsCapture: { ...fixture.ref, captureId: "other" } })).rejects.toThrow("capture.records_ref_invalid");
    await expect(read(fixture, { datasetCaptures: [{ ...fixture.receipt, recordCount: 99 }] })).rejects.toThrow("capture.receipt_invalid");
    const removed = fixture.chunks.pop()!;
    await expect(read(fixture)).rejects.toThrow("capture.integrity_invalid");
    fixture.chunks.push({ ...removed, digest: "0".repeat(64) });
    await expect(read(fixture)).rejects.toThrow("capture.digest_invalid");
    fixture.chunks[fixture.chunks.length - 1] = removed;
    const { digest: _digest, ...writing } = fixture.receipt;
    fixture.receipts.set(fixture.ref.captureId, { ...writing, state: "incomplete", issues: ["capture.writing"] });
    await expect(read(fixture)).rejects.toThrow("capture.source_unavailable");
  });

  it("stops a cancelled read and releases the underlying chunk iterator", async () => {
    const fixture = captureFixture(['{"value":true}'], 1);
    const abort = new AbortController();
    let released = false;
    fixture.reader.chunks = async function* () {
      try {
        yield fixture.chunks[0]!;
        abort.abort();
        yield fixture.chunks[1]!;
      } finally { released = true; }
    };
    await expect(read(fixture, { signal: abort.signal })).rejects.toThrow("capture.cancelled");
    expect(released).toBe(true);
  });
});
