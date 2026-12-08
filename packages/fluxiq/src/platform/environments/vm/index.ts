// The `vm` driver of dedicated environments (HC7): one isolated machine per
// environment behind a provider-neutral port, found again by tags and client
// token, with enrolment tickets relayed in memory, never through the
// provider. AWS is the first adapter, over an injected EC2 transport.
export { vmEnvironmentDriver } from "./environment-driver.ts";
export { vmClientToken } from "./client-token.ts";
export { VmProviderError } from "./provider-error.ts";
export type { VmProviderErrorCode } from "./provider-error.ts";
export { VM_ENVIRONMENT_TAGS } from "./tags.ts";
export * from "./aws/index.ts";
export * from "./testing/index.ts";
export type {
  VmClock,
  VmCreateRequest,
  VmEnrolmentRelay,
  VmEnrolmentTarget,
  VmEnvironmentDriver,
  VmEnvironmentDriverOptions,
  VmInstance,
  VmInstanceState,
  VmOrphan,
  VmProvider,
  VmViewerAddress
} from "./types.ts";
