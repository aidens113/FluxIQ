// Whose a run is (t1114 I-2): the local owner's, or the person's who started it. Kept with the run and
// its stored record, so a restart still knows; a person is named by their user id only, never a session.

import type { FluxNodeCaller } from "../fluxnode-service.ts";

export type FluxNodeRunOwner = { principal: "owner" } | { principal: "person"; actorUserId: string };

export function fluxNodeRunOwner(caller: FluxNodeCaller): FluxNodeRunOwner {
  return caller.principal === "person" ? { principal: "person", actorUserId: caller.actorUserId } : { principal: "owner" };
}
