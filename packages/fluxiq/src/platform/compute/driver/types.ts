import type { ComputeChannel } from "../channel/index.ts";
import type { ComputeResources } from "../model/index.ts";

/** What the driver asks of the channel: calls, profile streams and the viewer, to connected hosts only. */
export type ComputeDriverChannel = Pick<ComputeChannel, "isOnline" | "call" | "exportProfile" | "importProfile" | "openViewer">;

/** Room in a host's units plus how many environments of the standard limits it is. */
export type ComputeCapacityRoom = ComputeResources & { environments: number };

/**
 * I-CAPACITY for compute: sums over every online, non-draining host. `total` is reported (or
 * confirmed) room less each host's reserve, `reserved` the limits of every placement and reservation,
 * and `free` what is left; `free.environments` counts real per-host fits, never summed room.
 */
export type ComputeDriverCapacity = { total: ComputeCapacityRoom; reserved: ComputeCapacityRoom; free: ComputeCapacityRoom };
