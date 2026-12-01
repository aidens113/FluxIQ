// Who an idempotency key belongs to (t1114 I-2): the owner's keys as they always were, and each person's
// apart, so two people who pick the same key never meet each other's run.

import type { FluxNodeRunOwner } from "./run-owner.ts";

export function fluxNodeKeySlot(owner: FluxNodeRunOwner, key: string): string {
  return owner.principal === "person" ? JSON.stringify(["person", owner.actorUserId, key]) : key;
}
