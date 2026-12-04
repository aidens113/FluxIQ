// @fluxiq-test-group real-sql
// A FluxNode run whose caller is a signed-in person falls back to that person's stored starting humanness when the run's own `context`
// carries none (`run-context/attempt-request.ts`; the person is always the authenticated caller, never an id a body named). Seen
// where the attempt resolves its starting level, `AutomationStudioPersonHumanness.startingFor`, on a real FluxNode run.
// The old case also put a Flow's own stored level above both; a FluxNode's Flow is made by the run and has none, so that rung is not
// reachable and is not asserted.
import { afterEach, describe, expect, it, vi } from "vitest";
import { complete } from "../../../service/answer-first/tests/fake-library.ts";
import { fluxNodeHarness } from "../../../service/fluxnode/tests/harness/fluxnode-harness.ts";
import { findLoans, findLoansSpec, OWNER, person } from "../../../service/fluxnode/tests/library-lane.ts";
import { AutomationStudioPersonHumanness } from "../../../service/person-humanness/index.ts";

vi.setConfig({ testTimeout: 180_000 });
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** What the attempt's starting humanness resolved to, for a run of `caller` with this `context`. */
async function started(levels: { person: number | null }, caller: typeof OWNER | ReturnType<typeof person>, context?: { humanness: number }): Promise<number | undefined> {
  const lane = await fluxNodeHarness(cleanups);
  AutomationStudioPersonHumanness.bind(lane.service, (userId) => (userId === "person.one" ? levels.person : null));
  const resolved: Promise<number | undefined>[] = [];
  const real = AutomationStudioPersonHumanness.startingFor.bind(AutomationStudioPersonHumanness);
  vi.spyOn(AutomationStudioPersonHumanness, "startingFor").mockImplementation((...args) => {
    const answer = real(...args);
    resolved.push(answer);
    return answer;
  });
  const spec = findLoansSpec({ hasCheck: false, outputs: undefined, options: { judge: "off" } });
  const run = await lane.start({ spec, inputs: { title: "Atlas" }, ...(context ? { context } : {}) }, { caller, taskProcessing: { process: { columns: ["title", "due"] } }, script: [findLoans("Atlas"), complete("Found.")] });
  expect((await run.end).result.status).toBe("achieved");
  expect(resolved.length).toBeGreaterThan(0);
  return (await Promise.all(resolved)).at(-1);
}

describe("a FluxNode run's humanness with its person known", () => {
  it("falls back to the person's stored value last", async () => {
    expect(await started({ person: 55 }, person("person.one"))).toBe(55);
  });
  it("takes the request's starting value over the person's", async () => {
    expect(await started({ person: 55 }, person("person.one"), { humanness: 20 })).toBe(20);
  });
  it("has none when the person set none, or the caller is not a known person", async () => {
    expect(await started({ person: null }, person("person.one"))).toBeUndefined();
    expect(await started({ person: 55 }, OWNER)).toBeUndefined();
  });
});
