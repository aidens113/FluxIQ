import { assertIdentifier } from "./assert/index.ts";
import type { SpendReservation } from "./spend-reservation.ts";

/** The scopes one call counts against: the person, and each team they are in (or `unteamed` for none). */
export function callScopes(userId: string, teamIds: readonly string[]): SpendReservation["scopes"] {
  const teams = [...new Set(teamIds.map((id) => assertIdentifier(id, "A team id")))];
  return [{ kind: "person", id: assertIdentifier(userId, "A person id") }, ...(teams.length === 0 ? [{ kind: "unteamed" as const, id: "-" }] : teams.map((id) => ({ kind: "team" as const, id })))];
}
