// Environments: a defined environment compiled into Core's own registrations.
// `registerEnvironment` is the public entry; `environmentScopeAllows` is what a
// FluxNode's start checks its scope with. The parts below them are Core's
// plumbing and are not exported from `fluxiq/automation`.
export * from "./adapter/index.ts";
export * from "./client/index.ts";
export * from "./dispatch/index.ts";
export * from "./domain/index.ts";
export * from "./evidence/index.ts";
export * from "./names/index.ts";
export * from "./nodes/index.ts";
export * from "./offline/index.ts";
export * from "./permission/index.ts";
export * from "./recording/index.ts";
export * from "./register/index.ts";
export * from "./scope/index.ts";
export * from "./targets/index.ts";
export * from "./views/index.ts";
