// @fluxiq-test-group real-sql
// A read whose rows are a working list (`purpose: "intermediate"`) is evidence, not the answer: the run's answer is the read that is
// not one, and a reopened service answers the same, through a FluxNode run on the lending library
// (`../../fluxnode/tests/harness/fluxnode-harness.ts`). The old case ran a compiled row loop that pressed once per working row and read the
// per-step `rowsActedOn`; a loop over rows that acts per row is `../../answer-first/tests/row-identity.test.ts`'s and
// `whole-row-link-flow-run.test.ts`'s, and the lending library's engine has no per-row act, so only the answer / working split and
// the reopened answer are asserted here. The same-id variant (one dataset id for both reads) is not reachable: an exploration names
// each read's dataset by its call (`read.<callId>`), never by the declared id.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import { complete, runNode } from "../../answer-first/tests/fake-library.ts";
import { LOANS_OUTPUT } from "../../answer-first/tests/fake-library-engine.ts";
import { fluxNodeHarness } from "../../fluxnode/tests/harness/fluxnode-harness.ts";
import { FIND_LOANS, findLoansSpec, OWNER } from "../../fluxnode/tests/library-lane.ts";

vi.setConfig({ testTimeout: 180_000 });
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const working: JsonObject = { ...LOANS_OUTPUT, datasetId: "working", label: "Working list", writeMode: "replace", purpose: "intermediate" };
const answer: JsonObject = { ...LOANS_OUTPUT, datasetId: "answer", label: "Answer" };

describe("an intermediate working list and the answer a run keeps", () => {
  it("answers with the read that is not intermediate, and a reopened service answers the same", async () => {
    const h = await fluxNodeHarness(cleanups);
    const spec = findLoansSpec({ hasCheck: false, outputs: undefined, options: { judge: "off" } });
    const run = await h.start({ spec, inputs: { title: "Atlas" } }, {
      taskProcessing: { process: { columns: ["title", "due"] } },
      script: [runNode("working", FIND_LOANS, { title: "o", recordOutput: working }, [], { add: true }), runNode("answer", FIND_LOANS, { title: "Atlas", recordOutput: answer }, [], { add: true }), complete("Found the loan.")]
    });
    const { result } = await run.end;
    expect(result.status).toBe("achieved");
    // The answer is the one loan the second read kept, not the three the working read listed.
    expect(result.outputs).toEqual({ records: [{ title: "Atlas of Rivers", due: "2030-01-01" }] });
    expect(result.datasets).toHaveLength(1);
    expect(result.datasets?.[0]).toMatchObject({ rowCount: 1 });

    const before = await h.fluxNodes.evidence(OWNER, result.runId);
    expect(before.ok).toBe(true);
    const reopened = await h.restartCore();
    const state = await reopened.get(OWNER, result.runId);
    expect(state).toMatchObject({ ok: true, value: { result: { status: "achieved", outputs: result.outputs, datasets: result.datasets } } });
    const after = await reopened.evidence(OWNER, result.runId);
    expect(after.ok).toBe(true);
    if (before.ok && after.ok) expect(after.value.attempts.map((attempt) => attempt.datasets)).toEqual(before.value.attempts.map((attempt) => attempt.datasets));
  });
});
