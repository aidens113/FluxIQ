// The fleet manager (I-FLEET-MANAGER, design section 7): placement with immediate reservations, the
// queue of waiting starts, demand, scaling within a pool's size and quota, drain and offline hosts.
export { chooseComputeHost } from "./choose-compute-host.ts";
export { ComputeFleetManager } from "./fleet-manager.ts";
export type { ComputeFleetManagerOptions, ComputeFleetSnapshot } from "./fleet-manager.ts";
export { ComputeFleetScaler } from "./fleet-scaler.ts";
export type { ComputeFleetScalerOptions } from "./fleet-scaler.ts";
export { ComputePlacementQueue } from "./placement-queue.ts";
export { computePoolDemand } from "./pool-demand.ts";
export { computeRoomMath } from "./room-math.ts";
export { hostTakesWorkspace } from "./host-takes-workspace.ts";
export type * from "./types.ts";
export { ComputeManagement } from "./management.ts";
export type { ComputeManagementOptions } from "./management.ts";
export { parseComputeRelease } from "./release.ts";
export type { ComputeRelease } from "./release.ts";
