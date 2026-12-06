// @fluxiq-test-group real-sql
// A run of a Flow draws on the Flow's one purse (t438). The user's words (2026-10-01): "bring the ceiling down to $0.1 per flow max": the
// build, its re-authors, its repairs and the judge all count against one ceiling. Here the chat's reading left part of the Flow's
// ceiling, so the run is handed only what is left, and every call the run makes is added to the Flow's record as it settles.
//
// The world is `repair-purse-chain.test.ts`'s, as a FluxNode run: a model that never finishes, every call reporting what it cost
// ($0.001, `../../../service/fluxnode/tests/library-lane.ts`). The ceiling is the run's `budgetUsd`, and what the chat's reading
// already spent is the run's `context.interpretationSpend`, which the attempt folds into the same purse.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAutomationStudioServerSettings } from "../../../../../runtime/run-settings/index.ts";
import { SettingsBinding, SettingsPanelStore } from "../../../../settings/index.ts";
import { LOOK_TOOL, toolCall } from "../../../service/answer-first/tests/fake-library.ts";
import { fluxNodeHarness } from "../../../service/fluxnode/tests/harness/fluxnode-harness.ts";
import { findLoansSpec } from "../../../service/fluxnode/tests/library-lane.ts";

vi.setConfig({ testTimeout: 180_000 });
const cleanups: (() => Promise<void>)[] = [];
// A configured `budgetCeilingUsd` opens the Flow's whole purse, so every call is added to the Flow's record.
beforeEach(() => {
  bindAutomationStudioServerSettings({ values: { budgetCeilingUsd: 0.25 }, from: "fluxiq.settings.json" });
});
afterEach(async () => {
  bindAutomationStudioServerSettings({});
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

const CEILING = 0.004;
/** A model that only looks again: nothing but the purse ends the run. */
const lookingAgain = () => Array.from({ length: 40 }, (_, index) => toolCall(`look.${index}`, LOOK_TOOL, {}));

async function runWith(carriedUsd: number) {
  const h = await fluxNodeHarness(cleanups);
  SettingsBinding.bind(h.service, { server: { values: { budgetCeilingUsd: 0.25 }, from: "fluxiq.settings.json" }, panel: new SettingsPanelStore() });
  const spec = findLoansSpec({ hasCheck: false, outputs: undefined, options: { judge: "off" } });
  const run = await h.start({ spec, inputs: { title: "Atlas" }, options: { budgetUsd: CEILING }, context: { interpretationSpend: { usd: carriedUsd, calls: 1 } } }, { taskProcessing: null, script: lookingAgain() });
  const ended = await run.end;
  return { h, ended };
}

describe("a run of a Flow, through the FluxNode service", () => {
  it("hands the run only what the Flow left, and adds every call of the run to the Flow's record", async () => {
    const carried = 0.002;
    const { h, ended } = await runWith(carried);
    expect(ended.result.status).toBe("budget_out");
    // The run's own calls (each held and charged at $0.001) were paid from what the reading left, and the figure it reports holds the reading too.
    const runSpend = ended.decisions.length * 0.001;
    expect(runSpend).toBeGreaterThan(0);
    expect(runSpend).toBeLessThanOrEqual(CEILING - carried + 1e-9);
    expect(ended.result.cost.usd).toBeLessThanOrEqual(CEILING + 1e-9);
    // Every call the run made is in the Flow's record, beside the reading: the Flow's one figure.
    const recorded = await h.service.creationSpends.get(ended.result.projectId!, ended.result.flowId!);
    expect(recorded?.spentUsd).toBeGreaterThan(carried);
    expect(recorded?.spentUsd as number).toBeLessThanOrEqual(CEILING + 1e-9);
  });

  it("asks no model in the run once the Flow has spent its ceiling", async () => {
    const { ended } = await runWith(CEILING);
    expect(ended.decisions.filter((request) => request.taskKind !== "loop_verification")).toHaveLength(0);
    expect(ended.result).toMatchObject({ status: "budget_out", cost: { calls: 0 } });
  });
});
