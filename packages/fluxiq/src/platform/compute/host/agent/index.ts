// The compute host agent (design section 3): the network-facing process with no Docker socket. It
// holds the outbound control connection, renews its credential and relays streams to the executor.
export { ComputeAgentConnection } from "./agent-connection.ts";
export type { ComputeAgentCredential } from "./agent-connection.ts";
export { ComputeHostAgent } from "./compute-host-agent.ts";
export { openComputeDataStream } from "./open-data-stream.ts";
export { computeReconnectDelay } from "./reconnect-delay.ts";
export type * from "./types.ts";
