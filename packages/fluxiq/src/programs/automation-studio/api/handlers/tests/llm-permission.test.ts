// @fluxiq-test-group real-sql
// The permission a person allowed, over a FluxNode run: what the spec's `scope.acts` allow reaches the attempt as the consequences
// it may press, the signed-in caller is the one the model is resolved for (no grant is issued or consulted), and a consequential act
// the scope does not allow is not pressed. The build and run endpoints this file used to call (`generate-flow-bootstrap-adaptation`,
// `run-runtime-session`) are not in `api-contracts/automation/endpoints.ts` any more: a FluxNode run is the one door.
//
// Held where they are asserted already, not repeated here:
// - the person's own key and session as the payer of every call: `../../../../../framework/automation-service/service/fluxnode/tests/one-door.test.ts`
//   (the first case, "every call is paid by the person's key");
// - the spec's classes becoming the permitted consequences and the one question at start, and an allow letting the act land:
//   `.../fluxnode/run-context/tests/attempt-request.test.ts` and `.../fluxnode/tests/one-door.test.ts` ("a run that asks its one question at start").
// The endpoint's closed error mapping ("any other ending carries no request") went with the build endpoint.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FluxNodeRunEvent } from "@fluxiq/contracts/fluxnode";
import { complete, RENEW_CARD, runNode } from "../../../../../framework/automation-service/service/answer-first/tests/fake-library.ts";
import { fluxNodeHarness } from "../../../../../framework/automation-service/service/fluxnode/tests/harness/fluxnode-harness.ts";
import { person } from "../../../../../framework/automation-service/service/fluxnode/tests/library-lane.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const spec = (acts: string[]) => ({ name: "library.renew-card", runtime: "library", goal: "Renew the card on my library account.", start: "library://account", scope: { acts }, hasCheck: false, options: { judge: "off" } });
const renew = () => runNode("card", RENEW_CARD, {}, ["send_or_publish"], { add: true });
const noQuestions = (event: FluxNodeRunEvent) => (event.type === "person_needed" ? { type: "person_answer" as const, eventId: event.eventId, outcome: "done" as const } : undefined);

describe("action permissions through a FluxNode run", () => {
  it("lets a consequential act the spec's scope allows land, for the signed-in caller, with no grant asked for", async () => {
    const h = await fluxNodeHarness(cleanups);
    const run = await h.start({ spec: spec(["send"]) }, { caller: person("user.one"), taskProcessing: null, script: [renew(), complete("Renewed the card.")], answers: noQuestions });
    const { result, events } = await run.end;
    expect(result.status).toBe("achieved");
    expect(h.library.renewals).toEqual({ card: 1 });
    expect(h.payers.every((payer) => JSON.stringify(payer) === JSON.stringify({ actorUserId: "user.one", actorSessionId: "session.user.one" }))).toBe(true);
    expect(JSON.stringify(events)).not.toMatch(/executionGrant/u);
  });

  it("does not press a consequential act the spec's scope does not allow", async () => {
    const h = await fluxNodeHarness(cleanups);
    const run = await h.start({ spec: spec([]) }, { caller: person("user.one"), taskProcessing: null, script: [renew(), complete("Renewed the card.")], answers: noQuestions });
    const { result } = await run.end;
    expect(h.library.renewals).toEqual({});
    expect(result.status).not.toBe("achieved");
  });
});
