// The recorded-trace lifecycle the offline trial runs a recorded session under. Its public session entry
// (`runAutomationStudioRecordedTraceSession`) had no production caller and was removed (t1114).
export { automationStudioRecordedTraceLifecycle } from "./lifecycle.ts";
export type { AutomationStudioRecordedTraceClient, AutomationStudioRecordedTraceEnvironment, AutomationStudioRecordedTraceGap, AutomationStudioRecordedTraceOutcome, AutomationStudioRecordedTraceSessionInput } from "./contracts.ts";
export { AUTOMATION_STUDIO_RECORDED_TRACE_READER_CONTRACTS } from "./contracts.ts";
