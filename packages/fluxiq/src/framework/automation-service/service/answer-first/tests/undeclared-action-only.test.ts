// @fluxiq-test-group real-sql
// Undeclared-outputs action-only completion through the real service (`../attempt/run-attempt.ts`
// + `../result-feed/feed.ts` + `../completion/check.ts`): an attempt whose task omits
// `core.set_result_processing`, ran no read, landed an act, and is confirmed by the judge completes
// and saves `task: null` (revision + 1) so replay asks nothing. Reads or zero landed acts still declare.

import { afterEach, describe, expect, it, vi } from "vitest";
import { CARD_TASK, PERMITTED } from "./honest-attempts.ts";
import { complete } from "./fake-library.ts";
import { readLoans } from "./later-attempts.ts";
import { pressCardByHand, siteLane } from "./library-site.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[ ] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

describe("undeclared-outputs action-only completion end-to-end", () => {
  it("completes with a confirming judge, saves task: null at revision 2, and replays without declaring", async () => {
    const { lane, target } = await siteLane(cleanups);
    const first = await lane.attempt({
      instruction: CARD_TASK,
      taskProcessing: {},
      ...PERMITTED,
      script: [pressCardByHand(), complete("Renewed the card.")]
    });

    expect(first.answer.attempt).toMatchObject({ status: "achieved", path: "explore", ordinal: 1 });
    expect(first.judgeCalls).toHaveLength(1);
    expect(target.library.renewals.card).toBe(1);
    const kept = await lane.kept(CARD_TASK);
    expect(kept?.processing).toMatchObject({ revision: 2, task: null });

    const second = await lane.attempt({
      instruction: CARD_TASK,
      taskProcessing: {},
      ...PERMITTED,
      runAgain: true
    });
    expect(second.answer.attempt).toMatchObject({ status: "achieved", path: "run_flow", ordinal: 2 });
    expect(second.decisions).toEqual([]);
    expect(target.library.renewals.card).toBe(2);
  });

  it("still demands core.set_result_processing when no act landed or when a read ran", async () => {
    const { lane } = await siteLane(cleanups);
    const noAct = await lane.attempt({
      instruction: "Press nothing without declaring.",
      flowId: "flow.no-act",
      taskProcessing: {},
      ...PERMITTED,
      script: [complete("Nothing needed.")],
      keepLooking: false
    });
    expect(noAct.judgeCalls).toHaveLength(0);
    expect(noAct.decisions.some((request) => JSON.stringify(request).includes("processing_declaration_missing"))).toBe(true);

    const withRead = await lane.attempt({
      instruction: "Read then press without declaring.",
      flowId: "flow.with-read",
      taskProcessing: {},
      ...PERMITTED,
      script: [readLoans(), pressCardByHand(), complete("Done.")],
      keepLooking: false
    });
    expect(withRead.judgeCalls).toHaveLength(0);
    expect(withRead.decisions.some((request) => JSON.stringify(request).includes("processing_declaration_missing"))).toBe(true);
  });
});
