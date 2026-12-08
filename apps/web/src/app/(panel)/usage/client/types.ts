import type { SpendingAnswer, SpendingLimitView, UsageRun, WorkspaceUsage } from "../../../../server/commerce/usage";

export type { SpendingAnswer, SpendingLimitView, WorkspaceUsage };

/** One run with the project and Flow it belongs to, for the flat list of runs. */
export type UsageRunRow = UsageRun & { projectName: string; flowName: string };

/** What the spending limit form sends: a new limit, a new amount for an existing one, or a removal. */
export type SpendingLimitChange =
  | { kind: "create"; keyId: string; scope: { kind: "team"; teamId: string } | { kind: "person"; userId: string }; monthlyLimitUsd: number }
  | { kind: "change"; limitId: string; monthlyLimitUsd: number }
  | { kind: "remove"; limitId: string };

/** What the limit form holds, as typed. */
export type LimitFormValues = { keyId: string; scopeKind: "team" | "person"; scopeId: string; amount: string };
