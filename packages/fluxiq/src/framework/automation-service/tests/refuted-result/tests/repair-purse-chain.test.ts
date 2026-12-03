// @fluxiq-test-group real-sql
// A wrong answer's whole repair, through the real service, spends from one purse, lowered by the run's own setting.
//
// A run's `budgetUsd` may lower the total and never raise it. Each part of a repair used to be held to the total on its own -- the
// re-author build, the build again after a failure that may pass, and the patch ladder the repair fell back to -- so a Flow set to
// $0.10 could have its repair spend $0.30. In a FluxNode run the repair is the attempt going round again on the check's "no", in the
// same attempt and the same purse.
//
// The model here never lets a round finish well: it reads, completes, and the program's check says no every time, and every call
// reports what it cost. Nothing but money ends the run. The program's check is not part of the purse's spend (it is the program's).
import { afterEach, describe, expect, it, vi } from "vitest";
import { complete } from "../../../service/answer-first/tests/fake-library.ts";
import { fluxNodeHarness } from "../../../service/fluxnode/tests/harness/fluxnode-harness.ts";
import { findLoans, findLoansSpec } from "../../../service/fluxnode/tests/library-lane.ts";

vi.setConfig({ testTimeout: 180_000 });
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const CEILING = 0.02;

describe("a refuted result's whole repair, through the FluxNode service", () => {
  it("charges every round of the refuted answer once within the run's ceiling", async () => {
    const h = await fluxNodeHarness(cleanups);
    const rounds = Array.from({ length: 20 }, (_, index) => [findLoans("o", `find.${index}`), complete("Found the loans.")]).flat();
    const run = await h.start({ spec: findLoansSpec(), inputs: { title: "Clock" }, options: { budgetUsd: CEILING } }, {
      taskProcessing: { process: { columns: ["title", "due"] } },
      script: rounds,
      answers: (event) => (event.type === "check_needed" ? { type: "check_answer", eventId: event.eventId, pass: false, reason: "those are not the loans whose title has Clock" } : undefined)
    });
    const { result, events } = await run.end;
    // The wrong answer went back into the attempt more than once, and the purse, not a count, ended it.
    expect(events.filter((event) => event.type === "check_needed").length).toBeGreaterThan(1);
    expect(result.status).toBe("budget_out");
    expect(result.cost.usd).toBeGreaterThan(0);
    expect(result.cost.usd).toBeLessThanOrEqual(CEILING + 1e-9);
  });
});
