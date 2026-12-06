// Barrel for a run's settings frame (settings plan, E2/E5): how a run sets its resolved settings,
// how Core reads one value or text override, and the server layer read outside a run.
export { runWithAutomationStudioRunSettings } from "./run-with.ts";
export { automationStudioRunSettings } from "./read.ts";
export { automationStudioSettingEntry, automationStudioExplicitSetting, automationStudioSetting } from "./read-only/index.ts";
export { automationStudioOverriddenText } from "./overridden-text.ts";
export { automationStudioJudgeCriteriaText } from "./judge-criteria-text.ts";
export { automationStudioServerSettings, bindAutomationStudioServerSettings } from "./server-layer.ts";
