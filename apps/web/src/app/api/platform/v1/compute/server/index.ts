// The compute management routes' work (Settings, Compute): one function per route, grouped by what it
// manages, the route wrapper that decides each call by its IAM contract, and the shared answers. The agent
// routes are the channel's, not here.
export * from "./accounts";
export * from "./hosts";
export * from "./pools";
export * from "./tokens";
export { answer, refused } from "./answer";
export { invalid } from "./invalid";
export { isId } from "./is-id";
export { readJsonBody } from "./read-json-body";
export { readOperationId } from "./read-operation-id";
export { refusalAnswer } from "./refusal-answer";
export { withComputeRoute } from "./with-compute-route";
export { withoutSecrets } from "./without-secrets";
export type { ComputeBodyRead } from "./read-json-body";
export type { ComputeRouteAnswer, ComputeRouteDeps } from "./types";
