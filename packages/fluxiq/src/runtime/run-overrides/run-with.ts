import { SETTINGS_REGISTRY, resolveSettings, type ResolvedSettings } from "@fluxiq/contracts/settings";
import { automationStudioRunSettings, automationStudioServerSettings, runWithAutomationStudioRunSettings } from "../run-settings/index.ts";
import type { AutomationStudioRunOverrides } from "./frame.ts";
import { automationStudioRunOverrides } from "./read.ts";
import { automationStudioRunOverridesStore } from "./store.ts";

/**
 * Runs `fn` with `frame` as its run's overrides: what `automationStudioRunOverrides` reads anywhere
 * in `fn`'s async chain, and nowhere else. A frame set inside another replaces it whole (a child run
 * never inherits its parent's), so set one, even empty, around every run.
 *
 * Bridges into `runtime/run-settings/` when entered outside a direct `runWithAutomationStudioRunSettings`
 * frame, so engine readers on `automationStudioSetting` see legacy overrides frames too without
 * clobbering a full 7-layer FluxNode run-settings frame.
 */
export function runWithAutomationStudioRunOverrides<T>(frame: AutomationStudioRunOverrides, fn: () => T): T {
  const frozen = Object.freeze(structuredClone(frame));
  const enterOverrides = () => automationStudioRunOverridesStore.run(frozen, fn);
  if (automationStudioRunOverrides() === undefined && automationStudioRunSettings() !== undefined) {
    return enterOverrides();
  }
  return runWithAutomationStudioRunSettings(projectedSettings(frozen), enterOverrides);
}

function projectedSettings(frame: Readonly<AutomationStudioRunOverrides>): ResolvedSettings {
  const resolved: Record<string, { value: unknown; setBy: "default" | "server" | "workspace" | "project" | "client" | "fluxnode" | "run"; from?: string }> = {
    ...resolveSettings({ registry: SETTINGS_REGISTRY, layers: { server: automationStudioServerSettings() } })
  };
  const set = (key: string, value: unknown): void => {
    if (value !== undefined) resolved[key] = { value, setBy: "run" };
  };
  if (frame.nodeAttempts !== undefined) set("retries", frame.nodeAttempts - 1);
  set("retryWaits.backoffMs", frame.retryWaits?.backoffMs);
  set("retryWaits.perNodeMs", frame.retryWaits?.perNodeMs);
  set("retryWaits.perRunMs", frame.retryWaits?.perRunMs);
  set("deadlines.llmCallMs", frame.deadlines?.llmCallMs);
  set("deadlines.judgeMs", frame.deadlines?.judgeMs);
  set("deadlines.personWaitMs", frame.deadlines?.personWaitMs);
  set("deadlines.modelSilence.baseMs", frame.deadlines?.modelSilence?.baseMs);
  set("deadlines.modelSilence.capMs", frame.deadlines?.modelSilence?.capMs);
  set("prompts", frame.prompts);
  set("tools", frame.tools);
  set("judgeCriteria", frame.judgeCriteria);
  set("models.explore", frame.models?.explore);
  set("models.judge", frame.models?.judge);
  set("models.repair", frame.models?.repair);
  set("pace.minStepGapMs", frame.pace?.minStepGapMs);
  return resolved;
}
