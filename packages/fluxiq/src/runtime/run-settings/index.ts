// Barrel for a run's settings frame (settings plan, E2): how a run sets its resolved settings, how
// Core reads one value, and the server layer read outside a run. It replaces `run-overrides/`
// once its readers move (E4, E5).
export { runWithAutomationStudioRunSettings } from "./run-with.ts";
export { automationStudioRunSettings } from "./read.ts";
export { automationStudioSetting } from "./setting.ts";
export { automationStudioServerSettings, bindAutomationStudioServerSettings } from "./server-layer.ts";
