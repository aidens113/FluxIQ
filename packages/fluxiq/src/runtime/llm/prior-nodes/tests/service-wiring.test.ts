// @fluxiq-test-group real-sql
// Whether a FluxNode run's authoring loop is wired to the prior-nodes authority (`../authority.ts`: the current scope, and the resolution of
// a node a call names to its definition and effect), seen where the loop is entered on a real FluxNode run.
//
// The removed version drove the candidate and project authoring loops through the service and asserted their `rerunAuthority` carried the
// build's real permission scope. Those two loops are gone. The FluxNode attempt's loop is entered from the answer-first attempt, and no
// code gives it a `rerunAuthority`: the one function that makes one (`automationStudioFlowBootstrapExecutionAuthority`,
// `framework/automation-service/service/execution-authority/create.ts`) has one caller, `service.ts` (the answer-first attempt's start),
// which keeps only the `permissions` it returns and drops the `rerunAuthority`. Without one `prior-nodes/loop.ts` is not enabled
// (`enabled = ctx.input.rerunAuthority !== undefined`), so a run's earlier calls are never offered to run again through it.
//
// So this pins what is true: every loop a FluxNode run enters has no `rerunAuthority`. If a change gives the FluxNode attempt one, this
// fails on purpose, and the change must replace it with the wiring test that was here: that the authority carries the run's real
// permission scope (`currentScope()`), resolves a registered node to its definition and effect, and resolves an unknown one to nothing.
import { afterEach, describe, expect, it, vi } from "vitest";
import { complete } from "../../../../framework/automation-service/service/answer-first/tests/fake-library.ts";
import { fluxNodeHarness } from "../../../../framework/automation-service/service/fluxnode/tests/harness/fluxnode-harness.ts";
import { findLoans, findLoansSpec } from "../../../../framework/automation-service/service/fluxnode/tests/library-lane.ts";
import * as loops from "../../evidence-loop.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

describe("the authoring loop a FluxNode run enters", () => {
  it("is given no rerun authority, so the prior-nodes loop stays off", async () => {
    const actual = loops.runAutomationStudioLlmEvidenceLoop;
    const entered: { rerunAuthority: unknown; tools: string[] }[] = [];
    vi.spyOn(loops, "runAutomationStudioLlmEvidenceLoop").mockImplementation(async (input) => {
      entered.push({ rerunAuthority: input.rerunAuthority, tools: input.tools.map((tool) => tool.toolId) });
      return await actual(input);
    });
    const h = await fluxNodeHarness(cleanups);
    const spec = findLoansSpec({ hasCheck: false, outputs: undefined, options: { judge: "off" } });
    const run = await h.start({ spec, inputs: { title: "Atlas" } }, { taskProcessing: { process: { columns: ["title", "due"] } }, script: [findLoans("Atlas"), complete("Found the loans.")] });

    expect((await run.end).result.status).toBe("achieved");
    expect(entered.length, "the run entered the authoring loop").toBeGreaterThan(0);
    expect(entered.map((loop) => loop.rerunAuthority)).toEqual(entered.map(() => undefined));
  });
});
