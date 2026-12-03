// @fluxiq-test-group real-sql
// The whole wrong-answer chain, provider-free, through a FluxNode run: a run explores and returns the wrong dataset, the judge refutes it
// with a directive, the model is handed that directive and reads again with the fix, the repaired attempt is judged right, and the
// saved Flow then replays the right dataset again and again with no model call at all.
//
// The scripted model answers from what it is actually sent: the directive must be in the request the repair is made from, or the
// next read has nothing to follow. The judge's "no" is the scripted refutation (it names the row it refuses), its second answer is the
// lane's own yes over the stored rows. The old chain's re-author build, its adaptation record and its tiers (`provisional`,
// `established`) were the removed legacy repair's; what is held here is each link that remains: refuted, repaired from the directive,
// judged right, persisted, and replayed at no cost.
import { afterEach, describe, expect, it, vi } from "vitest";
import { complete } from "../../../service/answer-first/tests/fake-library.ts";
import { judgeReply } from "../../service-bootstrap/tests/fixtures.ts";
import { fluxNodeHarness } from "../../../service/fluxnode/tests/harness/fluxnode-harness.ts";
import { findLoans, findLoansSpec } from "../../../service/fluxnode/tests/library-lane.ts";

vi.setConfig({ testTimeout: 180_000 });
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

/** What the judge says to change, and what the model must be seen to have read. */
const ADVICE = "Keep only the loans with Clock in the title: read again with that word.";

describe("a wrong answer, end to end, with a scripted model", () => {
  it("is refuted, repaired from the judge's directive, judged right, persisted, and then replays with no model call", async () => {
    const h = await fluxNodeHarness(cleanups);
    const said: string[] = [];
    // Declared in full, the data stage keeps the loans whose title has the input: the wrong read is still refused by the judge below.
    const taskProcessing = { process: { where: [{ field: "title", contains: { $input: "title", test: "Clock" } }], columns: ["title", "due"] } };
    const spec = findLoansSpec({ hasCheck: false, outputs: undefined });
    const first = await (await h.start({ spec, inputs: { title: "Clock" } }, {
      taskProcessing,
      script: [findLoans("o", "find.wrong"), complete("Found the loans."), (request) => {
        said.push(JSON.stringify(request.context.evidenceLoop?.evidence ?? null));
        return findLoans("Clock", "find.right");
      }, complete("Found the loans with Clock.")],
      judge: [judgeReply("no", { expected: "Only the loans with Clock in the title.", observed: ADVICE, defects: [{ kind: "other", row: "Atlas of Rivers", requestWords: "Clock" }] })]
    })).end;

    // Refuted first, then judged right on the repaired attempt.
    expect(first.judgeCalls.length).toBeGreaterThanOrEqual(2);
    // The repair was made from the judge's own words.
    expect(said[0]).toContain(ADVICE);
    expect(first.result).toMatchObject({ status: "achieved", path: "explored" });
    expect(first.result.outputs).toEqual({ records: [{ title: "Clockmaking", due: "2030-01-03" }] });

    // Deterministic replay: the saved Flow, run again with no model taking part, twice, returns the right dataset and asks nothing.
    for (const [title, expected] of [["Birds", { title: "Birds of the Coast", due: "2030-01-02" }], ["Atlas", { title: "Atlas of Rivers", due: "2030-01-01" }]] as const) {
      const replay = await (await h.start({ name: "library.find-loans", inputs: { title } })).end;
      // No model decides anything on a replay; the only request it may send is the judge's own look at the stored rows.
      expect(replay.decisions).toHaveLength(0);
      expect(replay.asked.every((request) => request.taskKind === "loop_verification")).toBe(true);
      expect(replay.result).toMatchObject({ status: "achieved", path: "replayed", flowId: first.result.flowId });
      expect(replay.result.outputs).toEqual({ records: [expected] });
    }
  });
});
