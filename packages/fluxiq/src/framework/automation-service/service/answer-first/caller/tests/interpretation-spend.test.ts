// @fluxiq-test-group real-sql
// What reading a FluxNode run's request cost (`context.interpretationSpend`) is the attempt's spend too (t1114 B10c,
// I-2): it reaches the attempt's purse, so its result's cost says it, and it is never carried into the next attempt.
// Provider-free: the model is a script. A lending library is none of the Lab's realistic scenarios.
import { afterEach, describe, expect, it, vi } from "vitest";
import { complete, RENEW_CARD, runNode } from "../../tests/fake-library.ts";
import { fluxNodeLane, person } from "../../../fluxnode/tests/library-lane.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

const ANA = person("user.ana");
const renewSpec = { name: "library.renew-card", runtime: "library", goal: "Renew the card on my library account.", start: "library://account", scope: { acts: ["send"] }, hasCheck: false, options: { judge: "off" } };
const script = () => [runNode("card", RENEW_CARD, {}, ["send_or_publish"], { add: true }), complete("Renewed the card.")];

describe("a FluxNode run's interpretation spend", () => {
  it("is in the attempt's purse and its result's cost, and never in the next attempt's", async () => {
    const plain = await fluxNodeLane(cleanups);
    const without = await plain.run({ spec: renewSpec }, { caller: ANA, taskProcessing: null, script: script() });
    const read = await fluxNodeLane(cleanups);
    const withSpend = await read.run({ spec: renewSpec, context: { interpretationSpend: { usd: 0.004, calls: 1 } } }, { caller: ANA, taskProcessing: null, script: script() });
    expect(without.result).toMatchObject({ status: "achieved" });
    expect(withSpend.result).toMatchObject({ status: "achieved" });
    // The same work, the same model calls: the reading's spend is the whole difference.
    expect(withSpend.decisions.length).toBe(without.decisions.length);
    expect(withSpend.result.cost.usd - without.result.cost.usd).toBeCloseTo(0.004, 9);
    // The next attempt at the same Flow starts from its own spend alone.
    const next = await read.run({ spec: renewSpec }, { caller: ANA, taskProcessing: null, script: script() });
    expect(next.result.cost.usd).toBeLessThan(withSpend.result.cost.usd - 0.0039);
  });
});
