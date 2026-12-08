import type { SpendingLimitView } from "./types";

/** Who a spending limit counts, in words. */
export function describeScope(scope: SpendingLimitView["scope"]): string {
  return scope.kind === "team" ? `Team ${scope.teamId}` : `Person ${scope.userId}`;
}
