// The panel's compute channel: the services shared by the host-facing routes and the listener on
// `server.compute.channel.port` (design section 3).
export { computeChannelServices, provideComputeChannelServices } from "./compute-channel-services";
export type { ComputeChannelComposition, ComputeChannelServices } from "./compute-channel-services";
export { startComputeChannelListener } from "./start-compute-channel-listener";
export { computeRequestAddress, readComputeRouteBody, withComputeHostRoute } from "./with-compute-host-route";
