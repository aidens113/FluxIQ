// @fluxiq-test-group real-sql
// A FluxNode run needs no grant to call the model, and still needs permission for a lasting consequence: the spec's `scope.acts` is the
// standing permission, so a press that declares a consequence the scope does not cover stops at the gate and is not taken, and nobody is
// asked in the middle of the run (user, 2026-11-03: a dangerous act asks only when a Flow or chat starts, never mid-Flow); a press the scope
// covers goes through. Where this differs from the removed `runRuntimeSession` version:
// - its stand-in domain press asked Core first and declared `delete`; the lending library's "Renew card" does the same with
//   `send_or_publish` (`../../../service/answer-first/tests/fake-library.ts`), so the seam is the same, through a FluxNode run;
// - the run's repair (`runtime_diagnosis`, `runtime_patch` requests and the `llmGate` receipt) is not asserted: no run asks the model for either
//   any more, and the model's own decision that follows a refusal is asserted instead (it is told the press was not permitted);
// - "permitted by the run's own request, asking nobody" is also `../../../service/fluxnode/tests/one-door.test.ts:131`, kept here beside its
//   refusal so the two read together.
import { afterEach, describe, expect, it, vi } from "vitest";
import { complete, RENEW_CARD, runNode } from "../../../service/answer-first/tests/fake-library.ts";
import { fluxNodeHarness } from "../../../service/fluxnode/tests/harness/fluxnode-harness.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** The one the host's model key is released for: the caller the lane's FluxNode service passes for the owner. */
const CALLER = { actorUserId: "user.test", actorSessionId: "session.test" };
const renewSpec = (acts: string[]) => ({ name: "library.renew-card", runtime: "library", goal: "Renew the card on my library account.", start: "library://account", scope: { acts }, hasCheck: false, options: { judge: "off" } });
const press = () => runNode("card", RENEW_CARD, {}, ["send_or_publish"], { add: true });

describe("a FluxNode run and a lasting consequence", () => {
  it("calls the model with no grant, refuses an uncovered act and carries on without asking anyone", async () => {
    const h = await fluxNodeHarness(cleanups);
    const seen: string[] = [];
    const run = await h.start({ spec: renewSpec([]) }, {
      taskProcessing: null,
      script: [press(), (request) => {
        seen.push(JSON.stringify(request.context.evidenceLoop?.evidence ?? null));
        return complete("Could not renew the card.");
      }]
    });
    const { events } = await run.end;

    // The press asked the gate and was not taken; nobody was asked in the run's thread; the model was told and went on.
    expect(h.library.renewals).toEqual({});
    expect(events.some((event) => event.type === "person_needed")).toBe(false);
    expect(seen[0], `what the model was shown of the refused press: ${seen[0]?.slice(0, 1500)}`).toMatch(/permission|not permitted|not allowed|refused|declined/iu);
    // The resolver saw only who the call is for, and no grant was issued, held or checked.
    expect(h.payers.length).toBeGreaterThan(0);
    for (const payer of h.payers) expect(payer).toEqual(CALLER);
  });

  it("proceeds when the spec's scope permits the consequence, asking nobody", async () => {
    const h = await fluxNodeHarness(cleanups);
    const run = await h.start({ spec: renewSpec(["send"]) }, { taskProcessing: null, script: [press(), complete("Renewed the card.")] });
    const { events, result } = await run.end;

    expect(events.some((event) => event.type === "person_needed")).toBe(false);
    expect(h.library.renewals).toEqual({ card: 1 });
    expect(result.status).toBe("achieved");
  });
});
