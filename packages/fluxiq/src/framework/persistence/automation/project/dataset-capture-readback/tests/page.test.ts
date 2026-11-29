// @fluxiq-test-group real-sql
import { afterEach, beforeEach, expect, it } from "vitest";
import { AutomationStudioProjectDatasetCaptureReader } from "../../dataset-captures/index.ts";
import { beginCapture, captureChunk, captureFixture, finishCapture } from "../../dataset-captures/tests/fixture.ts";

let fixture: Awaited<ReturnType<typeof captureFixture>>;
beforeEach(async () => { fixture = await captureFixture(); });
afterEach(async () => { await fixture.close(); });

it("refuses out-of-range/unaligned positions and corrupt framing without returning a partial page", async () => {
  const store = await fixture.open();
  const ref = await beginCapture(store);
  const bytes = Buffer.from('{"value":"synthetic"}');
  await store.append(captureChunk(ref.captureId, 0, bytes));
  await store.finish(finishCapture(ref.captureId, bytes));
  const reader = await AutomationStudioProjectDatasetCaptureReader.open({ pool: fixture.pool, projectId: "project.one" });
  try {
    const head = await reader.readbackHead(ref.captureId);
    for (const position of [{ sequence: 2, byteOffset: 0 }, { sequence: 1, byteOffset: 0 }, { sequence: 0, byteOffset: 1 }, { sequence: 0, byteOffset: 600 }]) {
      await expect(reader.readbackPage({ captureId: ref.captureId, fingerprint: head.fingerprint, position, encodedBudget: 4096 })).rejects.toThrow(/^capture\.invalid_cursor$/u);
    }
    const lease = await fixture.pool.acquire("project.one");
    try { await lease.database.run("update dataset_capture_chunks set part_index = 1 where capture_id = ?", [ref.captureId]); }
    finally { await lease.release(); }
    await expect(reader.readbackPage({ captureId: ref.captureId, fingerprint: head.fingerprint, position: { sequence: 0, byteOffset: 0 }, encodedBudget: 4096 })).rejects.toThrow(/^capture\.framing_corrupt$/u);
  } finally { await reader.close(); }
});
