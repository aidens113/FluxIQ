import { currentMonth } from "./current-month";
import { monthRange } from "./month-range";
import type { SpendingAnswer, SpendingAuditView, SpendingScopeView, UsageRouteAnswer, UsageRouteDeps } from "./types";

/** `GET spending?month=YYYY-MM`: the workspace's limits with this month's use, the change history, and spend by team. */
export async function spendingAnswer(deps: UsageRouteDeps, url: URL): Promise<UsageRouteAnswer> {
  const month = url.searchParams.get("month") ?? currentMonth(deps.now());
  if (monthRange(month) === null) return { status: 400, body: { ok: false, code: "usage.bad_month", error: "month must look like 2027-01." } };
  const [statuses, audit, byTeam] = await Promise.all([
    deps.spending.authority.limitStatus(deps.workspaceId, month),
    deps.spending.limits.listAudit(deps.workspaceId),
    deps.spending.authority.summarizeByTeam(deps.workspaceId, month)
  ]);
  const auditViews: SpendingAuditView[] = audit.flatMap((entry) => {
    const limit = entry.after ?? entry.before;
    if (limit === null) return [];
    return [{ auditId: entry.auditId, limitId: entry.limitId, action: entry.action, actorUserId: entry.actorUserId, atMs: entry.atMs, keyId: limit.keyId, scope: scopeView(limit.scope), monthlyLimitUsd: entry.after?.monthlyLimitUsd ?? null }];
  });
  const body: SpendingAnswer = {
    month,
    limits: statuses.map(({ limit, usedUsd }) => ({ limitId: limit.limitId, keyId: limit.keyId, scope: scopeView(limit.scope), monthlyLimitUsd: limit.monthlyLimitUsd, usedUsd, updatedAtMs: limit.updatedAtMs, updatedBy: limit.updatedBy })),
    audit: auditViews,
    byTeam
  };
  return { status: 200, body: { ok: true, spending: body } };
}

function scopeView(scope: SpendingScopeView): SpendingScopeView {
  return scope.kind === "team" ? { kind: "team", teamId: scope.teamId } : { kind: "person", userId: scope.userId };
}
