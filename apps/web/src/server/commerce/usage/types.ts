// Typed answers of the usage and spending routes, shaped so a page renders them
// directly. Every cost here is an ESTIMATE: the model provider's own invoice is
// what the customer owes (customers keep their own model keys; FluxIQ shows
// the cost, it never bills it).

/** A month, `YYYY-MM`, in UTC. */
export type UsageMonth = string;

export type UsageRun = {
  runId: string;
  status: string;
  /** When the run started (its last update when no start was recorded), in epoch milliseconds. */
  atMs: number;
  /** The run's estimated model cost in US dollars; 0 when the run recorded none. */
  estimatedCostUsd: number;
  /** False when the run recorded no cost figure (its cost is counted as 0). */
  costRecorded: boolean;
};

export type UsageFlow = {
  flowId: string;
  name: string;
  runCount: number;
  estimatedCostUsd: number;
  /** What building and repairing this Flow has cost since it was created, an estimate not limited to the month; null when none is recorded. */
  creationEstimatedCostUsd: number | null;
  runs: UsageRun[];
};

export type UsageProject = {
  projectId: string;
  name: string;
  runCount: number;
  estimatedCostUsd: number;
  flows: UsageFlow[];
};

export type WorkspaceUsage = {
  month: UsageMonth;
  /** The month as UTC epoch milliseconds, `fromMs` included and `toMs` not. */
  fromMs: number;
  toMs: number;
  currency: "USD";
  /** Every figure below is an estimate from the runs' own token accounting. */
  estimated: true;
  estimatedCostUsd: number;
  runCount: number;
  /** Runs in the month that recorded no cost, counted as 0 above. */
  runsWithoutCost: number;
  projects: UsageProject[];
};

/** What the read model needs of the workspace's FluxIQ (a port; `studioUsageSource` builds it). */
export type UsageSource = {
  listProjects(): Promise<Array<{ projectId: string; name: string }>>;
  listFlows(projectId: string): Promise<Array<{ flowId: string; name: string }>>;
  /** Runs newest first by start, from `offset`; the source decides how many it answers, and the reader continues from what it got. */
  listRuns(projectId: string, page: { offset: number }): Promise<{ runs: UsageSourceRun[]; total: number }>;
  creationSpendUsd(projectId: string, flowId: string): Promise<number | null>;
};

export type UsageSourceRun = { runId: string; flowId: string; status: string; startedAt?: number; updatedAt: number; estimatedCostUsd?: number };

export type SpendingScopeView = { kind: "team"; teamId: string } | { kind: "person"; userId: string };

/** One limit with what it has counted this month. */
export type SpendingLimitView = {
  limitId: string;
  keyId: string;
  scope: SpendingScopeView;
  monthlyLimitUsd: number;
  usedUsd: number;
  updatedAtMs: number;
  updatedBy: string;
};

export type SpendingAuditView = {
  auditId: string;
  limitId: string;
  action: "created" | "changed" | "removed";
  actorUserId: string;
  atMs: number;
  keyId: string;
  scope: SpendingScopeView;
  monthlyLimitUsd: number | null;
};

export type SpendingAnswer = {
  month: UsageMonth;
  limits: SpendingLimitView[];
  /** Newest first. */
  audit: SpendingAuditView[];
  /** Model spend per team this month, for chargeback; `teamId: null` is people in no team. */
  byTeam: Array<{ teamId: string | null; settledUsd: number; reservedUsd: number }>;
};

/** The structural surface of the core spending classes the routes use, so the routes and their tests do not depend on how they are stored. */
export type SpendingPort = {
  limits: {
    createLimit(input: { workspaceId: string; keyId: string; scope: SpendingScopeView; monthlyLimitUsd: number; actorUserId: string }): Promise<SpendingLimitRecord>;
    changeLimit(input: { workspaceId: string; limitId: string; monthlyLimitUsd: number; actorUserId: string }): Promise<SpendingLimitRecord>;
    removeLimit(input: { workspaceId: string; limitId: string; actorUserId: string }): Promise<SpendingLimitRecord>;
    listAudit(workspaceId: string): Promise<Array<{ auditId: string; limitId: string; action: "created" | "changed" | "removed"; actorUserId: string; atMs: number; before: SpendingLimitRecord | null; after: SpendingLimitRecord | null }>>;
  };
  authority: {
    limitStatus(workspaceId: string, month: string): Promise<Array<{ limit: SpendingLimitRecord; usedUsd: number }>>;
    summarizeByTeam(workspaceId: string, month: string): Promise<Array<{ teamId: string | null; settledUsd: number; reservedUsd: number }>>;
  };
};

export type SpendingLimitRecord = { limitId: string; keyId: string; scope: SpendingScopeView; monthlyLimitUsd: number; updatedAtMs: number; updatedBy: string };

/** What a usage or spending route needs, resolved for one request after its IAM decision. */
export type UsageRouteDeps = {
  workspaceId: string;
  /** The signed-in person, from the held session, never the request. */
  userId: string;
  source: UsageSource;
  spending: SpendingPort;
  now: () => number;
};

export type UsageRouteAnswer = { status: number; body: unknown };
