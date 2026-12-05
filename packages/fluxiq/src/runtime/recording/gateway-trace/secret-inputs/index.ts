// A run's secret inputs in its traces: written as a binding to the input, never as its value (`./marker.ts`,
// `./withheld.ts`), from what each trace was told in its runs' contexts (`./known.ts`), and given back only in a
// copy a run with secret inputs of its own reads (`./bound-copy.ts`).
export { automationStudioGatewayTraceSecretInputsBound } from "./bound-copy.ts";
export { AutomationStudioGatewayTraceSecretInputs } from "./known.ts";
export { AUTOMATION_STUDIO_GATEWAY_TRACE_SECRET_INPUT } from "./marker.ts";
export { automationStudioGatewayTraceSecretInputsWithheld } from "./withheld.ts";
