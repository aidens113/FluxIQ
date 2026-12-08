/** Whom a limit covers: every member of a team (an IAM group), or one person. */
export type SpendingScope = { kind: "team"; teamId: string } | { kind: "person"; userId: string };

/** A monthly (UTC calendar month) ceiling on the model spend through one company key. */
export type SpendingLimit = {
  limitId: string;
  workspaceId: string;
  /** The company model key the limit counts spend through. */
  keyId: string;
  scope: SpendingScope;
  monthlyLimitUsd: number;
  createdAtMs: number;
  createdBy: string;
  updatedAtMs: number;
  updatedBy: string;
};

export type SpendingLimitAuditEntry = {
  auditId: string;
  workspaceId: string;
  limitId: string;
  action: "created" | "changed" | "removed";
  actorUserId: string;
  atMs: number;
  /** The limit before the change; null for a creation. */
  before: SpendingLimit | null;
  /** The limit after the change; null for a removal. */
  after: SpendingLimit | null;
};

export type CreateSpendingLimitInput = { workspaceId: string; keyId: string; scope: SpendingScope; monthlyLimitUsd: number; actorUserId: string };
export type ChangeSpendingLimitInput = { workspaceId: string; limitId: string; monthlyLimitUsd: number; actorUserId: string };
export type RemoveSpendingLimitInput = { workspaceId: string; limitId: string; actorUserId: string };

/** One model call about to be made: who is calling, through which key, and what it is expected to cost. */
export type ModelSpendAuthorization = {
  workspaceId: string;
  keyId: string;
  userId: string;
  /** Every team (IAM group) the person belongs to. */
  teamIds: readonly string[];
  estimatedUsd: number;
};

export type ModelSpendDecision =
  | { allowed: true; /** Hand it back to `record` (or `release`) so the allowance held for this call is settled. */ reservationId: string }
  | { allowed: false; reason: "limit-reached"; limitId: string };

/** What a model call actually cost. */
export type ModelSpendRecord = {
  workspaceId: string;
  keyId: string;
  userId: string;
  teamIds: readonly string[];
  actualUsd: number;
  /** The reservation `authorize` returned; its held allowance is settled to `actualUsd`. */
  reservationId?: string;
  runId?: string;
  projectId?: string;
};

/** A team's model spend in one month, summed over the workspace's keys. `teamId` is null for people in no team. */
export type TeamSpend = { teamId: string | null; settledUsd: number; reservedUsd: number };

/** A limit with what it has counted so far this month (settled plus held for calls in flight). */
export type SpendingLimitStatus = { limit: SpendingLimit; month: string; usedUsd: number };
