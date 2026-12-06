// A run's `offline` block (t1114 I-7): whether the offline engine ran, how its last pass went, and the two
// settings with the level that set each. Read from what the engine said during the run (`./offline-rows.ts`)
// and the attempt's `simulation` slot; the settings are those the attempt resolved, under the run's layers.

import type { AutomationStudioTaskAttemptSimulation } from "@fluxiq/contracts/automation";
import type { FluxNodeRunOffline, FluxNodeRunSettings } from "@fluxiq/contracts/fluxnode";
import type { ResolvedSettings } from "@fluxiq/contracts/settings";
import type { AutomationStudioOfflineSettingsResolved } from "../../flow-recordings/index.ts";
import type { FluxNodeOfflineRows } from "./offline-rows.ts";

const NO_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu;
const VERDICT_WORDS: Readonly<Record<AutomationStudioTaskAttemptSimulation["verdict"], string>> = Object.freeze({
  passed: "Every recording passed.", failed: "Some recordings failed.", inconclusive: "The recordings could not decide it.", not_run: "Not run."
});

/** Derives the run's `offline.settings` pair from resolved or recorded provenance settings with unchanged shape. */
export function fluxNodeOfflineSettingsOf(settings: ResolvedSettings | FluxNodeRunSettings): AutomationStudioOfflineSettingsResolved {
  const recordings = settings["recordings"];
  const offlineEngine = settings["offlineEngine"];
  return {
    recordings: { value: typeof recordings?.value === "boolean" ? recordings.value : true, setBy: recordings?.setBy ?? "default" },
    offlineEngine: { value: typeof offlineEngine?.value === "boolean" ? offlineEngine.value : true, setBy: offlineEngine?.setBy ?? "default" }
  };
}

export function fluxNodeOfflineResult(input: { simulation: AutomationStudioTaskAttemptSimulation | undefined; rows: Pick<FluxNodeOfflineRows, "outcome" | "note"> | undefined; settings: AutomationStudioOfflineSettingsResolved; started: boolean }): FluxNodeRunOffline {
  const outcome = input.rows?.outcome;
  const ran = outcome !== undefined || (input.simulation !== undefined && input.simulation.verdict !== "not_run");
  const verdict = text(outcome?.verdict, 200) ?? (input.simulation ? VERDICT_WORDS[input.simulation.verdict] : undefined);
  const note = text(input.rows?.note, 4000) ?? (ran ? undefined : notRun(input));
  return {
    ran, ...(verdict === undefined ? {} : { verdict }),
    passed: outcome?.passed ?? 0, failed: outcome?.failed ?? 0, notCovered: outcome?.notCovered ?? 0,
    ...(note === undefined ? {} : { note }),
    settings: { recordings: { ...input.settings.recordings }, offlineEngine: { ...input.settings.offlineEngine } }
  };
}

/** Why nothing ran, when the engine said nothing of it. */
function notRun(input: { settings: AutomationStudioOfflineSettingsResolved; started: boolean }): string {
  if (!input.started) return "The run did not start an attempt, so the offline engine had nothing to check.";
  if (!input.settings.offlineEngine.value) return `The offline engine is turned off (set by ${input.settings.offlineEngine.setBy}).`;
  return "The offline engine had nothing to check in this run.";
}

function text(given: string | undefined, most: number): string | undefined {
  const cleaned = given === undefined ? "" : [...given.replace(NO_CONTROL, " ").trim()].slice(0, most).join("");
  return cleaned || undefined;
}
