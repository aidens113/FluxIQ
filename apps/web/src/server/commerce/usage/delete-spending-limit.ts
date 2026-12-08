import { spendingErrorAnswer } from "./spending-error-answer";
import type { UsageRouteAnswer, UsageRouteDeps } from "./types";

/** `DELETE spending?limitId=...`: removes the limit; the removal is audited under the signed-in person. */
export async function deleteSpendingLimit(deps: UsageRouteDeps, url: URL): Promise<UsageRouteAnswer> {
  const limitId = url.searchParams.get("limitId");
  if (!limitId) return { status: 400, body: { ok: false, code: "spending.invalid", error: "limitId is required." } };
  try {
    await deps.spending.limits.removeLimit({ workspaceId: deps.workspaceId, limitId, actorUserId: deps.userId });
    return { status: 200, body: { ok: true } };
  } catch (error) {
    return spendingErrorAnswer(error);
  }
}
