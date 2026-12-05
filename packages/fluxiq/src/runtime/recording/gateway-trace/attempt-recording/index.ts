// An answer-first attempt's gateway trace, recorded for its Flow whatever the Lab's tracing switch
// says (t1114 B10a): the recordings and the process's one instance, one attempt's recording, and
// the closed copy a reader or a Flow's store takes of a trace, and the two traces of an attempt that
// waited and was carried on joined as one.
export { automationStudioGatewayTraceClosedCopy } from "./closed-copy.ts";
export { automationStudioGatewayTraceJoinedCopy } from "./joined-copy.ts";
export { automationStudioGatewayTraceAttemptRecordings } from "./process-recordings.ts";
export { AutomationStudioGatewayTraceAttemptRecording, type AutomationStudioGatewayTraceSource } from "./recording.ts";
export { AutomationStudioGatewayTraceAttemptRecordings, type AutomationStudioGatewayTraceAttemptRecordingsOptions, type AutomationStudioGatewayTraceAttemptTarget } from "./recordings.ts";
export { AutomationStudioGatewayTraceRecordingInputs } from "./trace-inputs.ts";
