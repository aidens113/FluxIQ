import { assertIdentifier } from "./identifier.ts";
import type { SpendingScope } from "../types.ts";

export function assertSpendingScope(scope: SpendingScope): SpendingScope {
  if (scope?.kind === "team") return { kind: "team", teamId: assertIdentifier(scope.teamId, "A team id") };
  if (scope?.kind === "person") return { kind: "person", userId: assertIdentifier(scope.userId, "A person id") };
  throw new TypeError("A spending limit covers a team or a person");
}
