// Take over and hand back on a live attempt (t1114 B10c): its run opened on the service's run control, and held
// before each call to the target while a person holds it.
export { automationStudioAnswerFirstOpenRunControl } from "./open.ts";
export { automationStudioAnswerFirstRunControlGate } from "./hold-gate.ts";
