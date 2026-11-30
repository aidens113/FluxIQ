import { expect, it } from "vitest";
import { runAutomationStudioResultDataGraph, createResultDataGraphSource } from "../index.ts";
import { binding, declaration, sealedRead } from "./support.ts";

it("binds source snapshot identity to ordered occurrences and sealed selection even when values/counts are equal", async () => {
  const first = await sealedRead([{ value: 1 }], "capture.first");
  const second = await sealedRead([{ value: 1 }], "capture.second");
  const occurrences = [{ occurrenceId: "first", read: first }, { occurrenceId: "second", read: second }];
  const run = async (input: typeof occurrences) => await runAutomationStudioResultDataGraph({ value: declaration(), revision: 1, runId: "run", resolveSource: async () => createResultDataGraphSource({ binding, occurrences: input }) });
  const forward = await run(occurrences), reverse = await run([...occurrences].reverse());
  expect(forward.status).toBe("succeeded");
  expect(reverse.status).toBe("succeeded");
  expect(forward.graphDigest).toBe(reverse.graphDigest);
  expect(forward.sourceSnapshotId).not.toBe(reverse.sourceSnapshotId);
  const schema = { schemaVersion: "0.1" as const, fields: [{ id: "value", label: "Value", valueType: "number" as const }] };
  const a = await sealedRead([{ value: 1 }], "capture.same", { limit: 1 });
  const b = await sealedRead([{ value: 1 }], "capture.same", { limit: 2 });
  const selected = async (read: typeof a) => await runAutomationStudioResultDataGraph({ value: declaration(), revision: 1, runId: "run", resolveSource: async () => createResultDataGraphSource({ binding, occurrences: [{ occurrenceId: "same", read, schema }] }) });
  const small = await selected(a), large = await selected(b);
  expect(small.status).toBe("succeeded");
  expect(large.status).toBe("succeeded");
  expect(small.sources.read?.selectedRecordCount).toBe(large.sources.read?.selectedRecordCount);
  expect(small.sourceSnapshotId).not.toBe(large.sourceSnapshotId);
});
