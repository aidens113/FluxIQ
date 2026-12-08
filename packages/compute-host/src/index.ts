// The FluxIQ compute host package: the processes a compute host's image runs. The logic they wire
// (channel, agent, executor, join) is Core's, in `fluxiq/platform`; this package holds the process
// entry points, the state volume's files and the image.
export * from "./process/index.ts";
