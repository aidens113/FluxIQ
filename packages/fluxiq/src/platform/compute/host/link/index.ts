// The link between a compute host's agent and its executor (M5): a Unix socket in a shared volume,
// one operation per connection, framed as type, length and payload.
export { computeExecutorLinkClient } from "./executor-link-client.ts";
export { computeLinkFrames, LINK_FRAME } from "./link-frames.ts";
export type { ComputeLinkFrame } from "./link-frames.ts";
export { serveComputeExecutorLink } from "./serve-executor-link.ts";
