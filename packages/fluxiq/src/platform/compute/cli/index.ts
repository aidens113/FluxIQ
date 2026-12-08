// `fluxiq compute join` (design sections 4 and 14, M7): the engine's half of the command.
export { COMPUTE_USAGE_TEXT, runComputeCommand } from "./compute-command.ts";
export type { ComputeCommandIo } from "./compute-command.ts";
export { computeJoinEnvelope } from "./join-envelope.ts";
export type { ComputeJoinEnvelope } from "./join-envelope.ts";
export { nodeComputeCommandIo } from "./node-compute-io.ts";
export { ComputeUsageError, parseComputeJoinArguments } from "./parse-join-arguments.ts";
export type { ComputeJoinArguments } from "./parse-join-arguments.ts";
export { readComputeJoinToken } from "./read-join-token.ts";
export type { ComputeTokenInput } from "./read-join-token.ts";
export { COMPUTE_RELEASE_KEYS } from "./release-keys.ts";
