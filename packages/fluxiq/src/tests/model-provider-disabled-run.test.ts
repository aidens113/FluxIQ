// @fluxiq-test-group real-sql
// A saved Flow runs where Core has no model to resolve, and nothing reaches a model or the network: an ordinary FluxNode replay
// (`../framework/automation-service/service/fluxnode/tests/harness/fluxnode-harness.ts`) resolves no model for the run and sends no request.
// The old case built a whole host with its providers disabled and spied on the secret keys service's session reveal; a FluxNode run
// is built by the FluxNode service over one service, whose lane has no key service, so what is asserted is that the run asks no model
// a single question (`asked`), costs no call and sends no request. The wider replay-without-model cases (the program's own
// check, checking off, what waits for a person) are `../framework/automation-service/service/fluxnode/tests/phase-c/tests/replay-without-model.test.ts`.
import { afterEach, expect, it, vi } from "vitest";
import { fluxNodeHarness } from "../framework/automation-service/service/fluxnode/tests/harness/fluxnode-harness.ts";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

it("replays an ordinary saved Flow without resolving a model or dispatching a request when Core has no model", async () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => { throw new Error("Unexpected fixture network dispatch"); });
  const noModel = { on: false };
  const h = await fluxNodeHarness(cleanups, { noModel });
  const explored = await h.learned();
  expect(explored.result).toMatchObject({ status: "achieved", path: "explored" });

  noModel.on = true;
  const run = await h.start({ name: "library.find-loans", inputs: { title: "Clock" } });
  const { result, asked } = await run.end;
  expect(result).toMatchObject({ status: "achieved", path: "replayed", cost: { calls: 0, usd: 0 } });
  expect(result.outputs).toBeDefined();
  expect(asked).toHaveLength(0);
  expect(h.engineFinds.at(-1)).toBe("Clock");
  expect(fetchSpy).not.toHaveBeenCalled();
}, 120_000);
