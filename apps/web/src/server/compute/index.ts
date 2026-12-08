// The panel's compute composition: the management service the Settings, Compute routes use, and the
// channel the hosts connect to (design section 2).
export { getComputeService, installComputeService } from "./compute-service-holder";
export { computeRuntime } from "./runtime";
export { computeEnvironmentDriver } from "./environment-driver";
export { composeCompute } from "./compose-compute";
export type { ComputeComposition, ComputeCompositionInput } from "./compose-compute";
