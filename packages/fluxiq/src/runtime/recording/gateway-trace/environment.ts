// The variable a deployment sets to trace client gateway episodes (D11): every
// build, trial and run kept as a trace in its project. Read once by the host
// that constructs the service (`programs/_shared/runtime.ts`). Unset is the
// product's configuration. The Lab sets it on for every Core it starts. It does
// not decide whether an answer-first attempt is recorded for its Flow: that is
// always done while the person's `recordings` setting is on
// (`./attempt-recording/`, t1114 B10a).

/** The variable the Core process reads to switch client gateway tracing on. */
export const AUTOMATION_STUDIO_CLIENT_GATEWAY_TRACE_ENV = "FLUXIQ_CLIENT_GATEWAY_TRACE";
