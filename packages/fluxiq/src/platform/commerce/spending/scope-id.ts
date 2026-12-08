import type { SpendingScope } from "./types.ts";

/** The scope's kind and id as the record key writes them. */
export function scopeIdOf(scope: SpendingScope): { kind: "team" | "person"; id: string } {
  return scope.kind === "team" ? { kind: "team", id: scope.teamId } : { kind: "person", id: scope.userId };
}
