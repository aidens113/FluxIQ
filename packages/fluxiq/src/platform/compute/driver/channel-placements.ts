import type { ComputeChannelPlacements } from "../channel/index.ts";
import { computeRoomMath } from "../manager/index.ts";
import type { ComputeFleetStore } from "../storage/index.ts";

/**
 * What the channel may believe of a host (B4). A ticket request names an epoch and is honoured only
 * for the environment's current placement on that host at that epoch. An inventory entry is kept
 * for an environment placed there now, or for a stale copy the host was left holding when the
 * environment moved on, so the reconciler can release it; anything else the host claims is ignored.
 */
export function computeChannelPlacements(store: ComputeFleetStore): ComputeChannelPlacements {
  return {
    ownsEnvironment: async (hostId, environmentId, epoch) => {
      const placement = await store.getPlacement(environmentId);
      const placedHere = placement !== null && placement.hostId === hostId && computeRoomMath.HOLDING.has(placement.phase);
      if (epoch !== undefined) return placedHere && placement.epoch === epoch;
      if (placedHere) return true;
      return (await store.listStaleCopies(hostId)).some((copy) => copy.environmentId === environmentId);
    }
  };
}
