// The two settings that are not "highest layer wins" keep today's arithmetic through the registry
// (settings plan, Migration 6): humanness equals `resolveHumanness` (`humanness/resolve.ts`), and
// the purse equals `automationStudioAnswerFirstBudgetUsd` (`fluxiq` `attempt-purse/budget-usd.ts`).
import { describe, expect, it } from "vitest";
import { normalizeHumanness, resolveHumanness, type HumannessSources } from "../../humanness/index.ts";
import { SETTINGS_REGISTRY, resolveSettings, settingsPurseUsd, type SettingsLayers } from "../index.ts";
import { FLUXNODE_DEFAULT_BUDGET_USD } from "../registry/option-values/index.ts";

/** Where each humanness source sits in the layers: the run option at the run layer, the task's and the Flow's in the project layer's scopes, the request's starting value at the client layer, the person's in the workspace layer's person scope. */
function humannessLayers(sources: HumannessSources): SettingsLayers {
  return {
    workspace: { scoped: { person: { values: { startingHumanness: sources.person } } } },
    project: { scoped: { flow: { values: { humanness: sources.flow } }, task: { values: { humanness: sources.task } } } },
    client: { values: { startingHumanness: sources.startingValue } },
    run: { values: { humanness: sources.runOption } }
  };
}

const HUMANNESS_CASES: HumannessSources[] = [
  {},
  { runOption: 70 },
  { runOption: 0, task: 40, flow: 50, startingValue: 60, person: 80 },
  { task: 40, flow: 50, startingValue: 60, person: 80 },
  { task: 0, startingValue: 60 },
  { flow: 50, startingValue: 60, person: 80 },
  { flow: 0, person: 80 },
  { startingValue: 60, person: 80 },
  { startingValue: 0, person: 80 },
  { startingValue: 33.6 },
  { person: 80 },
  { person: 0 },
  { runOption: null, task: null, flow: 25, startingValue: null, person: 90 },
  { runOption: undefined, task: 15, flow: undefined, startingValue: 60 },
  { runOption: 100, person: 0 }
];

/**
 * `automationStudioAnswerFirstBudgetUsd` as it stands: the caller's budget or the one default,
 * held lower by the Lab's test ceiling and a Flow's chosen limit. Copied here because the
 * contracts never import Core's runtime; its `amount` filter (a negative or non-finite value is
 * no budget) is now a refusal where the value enters, so the table holds valid amounts only.
 */
function budgetUsdToday(input: { callerUsd?: number; lab?: number; flowSetting?: number }): number {
  const limits: number[] = [input.callerUsd ?? FLUXNODE_DEFAULT_BUDGET_USD];
  if (input.lab !== undefined) limits.push(input.lab);
  if (input.flowSetting !== undefined) limits.push(input.flowSetting);
  return Math.min(...limits);
}

const PURSE_CASES: { callerUsd?: number; lab?: number; flowSetting?: number }[] = [
  {},
  { callerUsd: 2 },
  { callerUsd: 12 },
  { callerUsd: 0 },
  { lab: 0.1 },
  { lab: 0.1, callerUsd: 12 },
  { lab: 7, callerUsd: 3 },
  { flowSetting: 0.25 },
  { flowSetting: 9 },
  { flowSetting: 0.25, callerUsd: 12 },
  { flowSetting: 0.25, lab: 0.1 },
  { flowSetting: 0.05, lab: 0.1, callerUsd: 1 },
  { flowSetting: 0, callerUsd: 4 },
  { flowSetting: 3, lab: 10, callerUsd: 8 }
];

describe("settings that are not highest-wins keep today's arithmetic", () => {
  it.each(HUMANNESS_CASES)("humanness from %o equals resolveHumanness", (sources) => {
    const resolved = resolveSettings({ registry: SETTINGS_REGISTRY, layers: humannessLayers(sources) })["humanness"]?.value;
    const level = typeof resolved === "number" ? normalizeHumanness(resolved) : resolved;
    expect(level).toBe(resolveHumanness(sources));
  });

  it("holds humanness equal whether the run option comes from the FluxNode's spec or the run", () => {
    const sources = { task: 40, startingValue: 60 };
    const layers = humannessLayers(sources);
    const fromSpec = resolveSettings({ registry: SETTINGS_REGISTRY, layers: { ...layers, fluxnode: { values: { humanness: 12 } } } })["humanness"]?.value;
    expect(fromSpec).toBe(resolveHumanness({ ...sources, runOption: 12 }));
  });

  it.each(PURSE_CASES)("the purse from %o equals budget-usd.ts", (input) => {
    const layers: SettingsLayers = {
      server: { values: { budgetCeilingUsd: input.lab }, from: "fluxiq.settings.json" },
      project: { scoped: { flow: { values: { budgetCeilingUsd: input.flowSetting }, from: "flow:f1" } } },
      fluxnode: { values: { budgetUsd: input.callerUsd } }
    };
    expect(settingsPurseUsd(resolveSettings({ registry: SETTINGS_REGISTRY, layers }))).toBe(budgetUsdToday(input));
  });
});
