import { spendingErrorAnswer } from "./spending-error-answer";
import type { SpendingScopeView, UsageRouteAnswer, UsageRouteDeps } from "./types";

/**
 * `PUT spending`: with a `limitId`, changes that limit's monthly amount; without
 * one, creates the limit for a company key and a team or person
 * (`{ keyId, scope: { kind: "team", teamId } | { kind: "person", userId }, monthlyLimitUsd }`).
 * The person making the change is the signed-in one, and the change is audited.
 */
export async function putSpendingLimit(deps: UsageRouteDeps, rawBody: string): Promise<UsageRouteAnswer> {
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return invalid("The request body must be JSON.");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) return invalid("The request body must be an object.");
  const input = body as Record<string, unknown>;
  const amount = input.monthlyLimitUsd;
  if (typeof amount !== "number") return invalid("monthlyLimitUsd must be a number of US dollars.");
  try {
    if (input.limitId !== undefined) {
      if (typeof input.limitId !== "string") return invalid("limitId must be a string.");
      const limit = await deps.spending.limits.changeLimit({ workspaceId: deps.workspaceId, limitId: input.limitId, monthlyLimitUsd: amount, actorUserId: deps.userId });
      return { status: 200, body: { ok: true, limit } };
    }
    const scope = scopeOf(input.scope);
    if (typeof input.keyId !== "string" || scope === null) return invalid("A new limit needs keyId and a scope of a team or a person.");
    const limit = await deps.spending.limits.createLimit({ workspaceId: deps.workspaceId, keyId: input.keyId, scope, monthlyLimitUsd: amount, actorUserId: deps.userId });
    return { status: 201, body: { ok: true, limit } };
  } catch (error) {
    return spendingErrorAnswer(error);
  }
}

function scopeOf(value: unknown): SpendingScopeView | null {
  if (typeof value !== "object" || value === null) return null;
  const scope = value as Record<string, unknown>;
  if (scope.kind === "team" && typeof scope.teamId === "string") return { kind: "team", teamId: scope.teamId };
  if (scope.kind === "person" && typeof scope.userId === "string") return { kind: "person", userId: scope.userId };
  return null;
}

function invalid(error: string): UsageRouteAnswer {
  return { status: 400, body: { ok: false, code: "spending.invalid", error } };
}
