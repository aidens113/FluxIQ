// Whether a caller may see and control a run (t1114 I-2): the local owner, every run; a person, only the
// runs they started. Every refusal reads as a run that does not exist (`unknown_run`). A run reads what another
// stored as its own caller would (`../pipeline/datasets.ts`), so the one asking may be given as whose a run is.

import type { FluxNodeCaller } from "../fluxnode-service.ts";
import type { FluxNodeRunOwner } from "./run-owner.ts";

export function fluxNodeCallerOwnsRun(caller: FluxNodeCaller | FluxNodeRunOwner, owner: FluxNodeRunOwner): boolean {
  if (caller.principal === "owner") return true;
  return owner.principal === "person" && owner.actorUserId === caller.actorUserId;
}
