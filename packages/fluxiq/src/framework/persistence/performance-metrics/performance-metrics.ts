import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";

export type SqlPerformanceMetric = {
  kind: "sql";
  repositoryKind: string;
  databaseName: string;
  operation: "run" | "all" | "get";
  statementType: string;
  fingerprint: string;
  elapsedMs: number;
  rowsReturned: number;
  rowsChanged: number;
  possibleFullScan: boolean;
  ok: boolean;
  recordedAt: number;
};

export type ProgramEndpointPerformanceMetric = {
  kind: "endpoint";
  programId: string;
  endpoint: string;
  elapsedMs: number;
  responseBytes: number;
  sqlDurationMs: number;
  sqlQueryCount: number;
  sqlRowsReturned: number;
  sqlRowsChanged: number;
  possibleFullScanCount: number;
  ok: boolean;
  recordedAt: number;
};

export type FluxIQPerformanceMetric = SqlPerformanceMetric | ProgramEndpointPerformanceMetric;

/** What every sample of one statement added up to: how often it ran, how long it took in all and at worst, and what it touched. */
export type SqlPerformanceTotals = Omit<SqlPerformanceMetric, "elapsedMs" | "ok" | "recordedAt"> & {
  count: number;
  failures: number;
  elapsedMs: number;
  maxElapsedMs: number;
  firstRecordedAt: number;
  lastRecordedAt: number;
};

/** What every sample of one endpoint added up to. */
export type ProgramEndpointPerformanceTotals = Omit<ProgramEndpointPerformanceMetric, "ok" | "recordedAt"> & {
  count: number;
  failures: number;
  maxElapsedMs: number;
  firstRecordedAt: number;
  lastRecordedAt: number;
};

export type FluxIQPerformanceTotals = SqlPerformanceTotals | ProgramEndpointPerformanceTotals;
/** Where a statement ran: the repository, and the kind of database (a project's, a domain's, the global one), never which of them. */
export type SqlPerformanceContext = { repositoryKind: string; databaseName: string };
/** One page of the totals, and the cursor of the next page when there is one. */
export type FluxIQPerformanceTotalsPage = { metrics: FluxIQPerformanceTotals[]; nextCursor?: string };

type EndpointScope = {
  sqlDurationMs: number;
  sqlQueryCount: number;
  sqlRowsReturned: number;
  sqlRowsChanged: number;
  possibleFullScanCount: number;
};

// Every sample is counted into the totals of its statement or endpoint, and nothing is dropped: the
// process owns the totals and `clearFluxIQPerformanceMetrics` (or the process's end) releases them.
// They grow with the distinct statements and endpoints the code runs, never with how often it runs
// them, with the values one holds (`statementShape`), or with how many projects and domains the process
// opens: a context names the kind of database a statement ran on (`SqlPerformanceContext`), never which
// one, so every project's samples of a statement are one total and a closed project leaves nothing behind.
// Each raw sample still goes to every subscriber live.
/** The most totals one page carries; the rest are on the next pages. */
const PERFORMANCE_METRICS_PAGE_SIZE = 200;
const totals = new Map<string, FluxIQPerformanceTotals>();
const listeners = new Set<(metric: FluxIQPerformanceMetric) => void>();
const sqlContext = new AsyncLocalStorage<SqlPerformanceContext>();
const endpointScope = new AsyncLocalStorage<EndpointScope>();

export function withSqlPerformanceContext<T>(context: SqlPerformanceContext, operation: () => Promise<T>): Promise<T> {
  return sqlContext.run(context, operation);
}

export async function withEndpointPerformanceScope<T>(operation: () => Promise<T>): Promise<{ result: T; sql: EndpointScope }> {
  const sql = emptyEndpointScope();
  const result = await endpointScope.run(sql, operation);
  return { result, sql: { ...sql } };
}

export function recordSqlPerformance(input: {
  operation: SqlPerformanceMetric["operation"];
  sql: string;
  elapsedMs: number;
  rowsReturned?: number;
  rowsChanged?: number;
  ok: boolean;
}): void {
  const context = sqlContext.getStore();
  if (!context) return;
  const normalized = normalizeSql(input.sql);
  const metric: SqlPerformanceMetric = {
    kind: "sql",
    ...context,
    operation: input.operation,
    statementType: normalized.split(" ", 1)[0]?.toLowerCase() || "unknown",
    fingerprint: createHash("sha256").update(statementShape(normalized)).digest("hex").slice(0, 16),
    elapsedMs: input.elapsedMs,
    rowsReturned: input.rowsReturned ?? 0,
    rowsChanged: input.rowsChanged ?? 0,
    possibleFullScan: possibleFullScan(normalized),
    ok: input.ok,
    recordedAt: Date.now()
  };
  const scope = endpointScope.getStore();
  if (scope) {
    scope.sqlDurationMs += metric.elapsedMs;
    scope.sqlQueryCount += 1;
    scope.sqlRowsReturned += metric.rowsReturned;
    scope.sqlRowsChanged += metric.rowsChanged;
    if (metric.possibleFullScan) scope.possibleFullScanCount += 1;
  }
  publishPerformanceMetric(metric);
}

export function recordProgramEndpointPerformance(metric: Omit<ProgramEndpointPerformanceMetric, "kind" | "recordedAt">): void {
  publishPerformanceMetric({ kind: "endpoint", ...metric, recordedAt: Date.now() });
}

/** The totals of every statement and endpoint measured since the process started (or the last clear), the most recently run first. */
export function fluxiqPerformanceMetricsSnapshot(): FluxIQPerformanceTotals[] {
  return [...totals.values()].sort((left, right) => right.lastRecordedAt - left.lastRecordedAt).map((total) => ({ ...total }));
}

/**
 * One page of the same totals, in the fixed order of what each measures, so a total never moves between pages while
 * they are read. `cursor` is the last page's `nextCursor`; a page past the end is empty.
 */
export function fluxiqPerformanceMetricsPage(options: { limit?: number | undefined; cursor?: string | undefined } = {}): FluxIQPerformanceTotalsPage {
  const asked = Math.trunc(options.limit ?? PERFORMANCE_METRICS_PAGE_SIZE);
  const limit = Number.isFinite(asked) ? Math.min(PERFORMANCE_METRICS_PAGE_SIZE, Math.max(1, asked)) : PERFORMANCE_METRICS_PAGE_SIZE;
  const keys = [...totals.keys()].sort();
  const rest = options.cursor === undefined ? keys : keys.filter((key) => key > options.cursor!);
  const page = rest.slice(0, limit);
  return { metrics: page.map((key) => ({ ...totals.get(key)! })), ...(rest.length > limit ? { nextCursor: page.at(-1)! } : {}) };
}

export function clearFluxIQPerformanceMetrics(): void {
  totals.clear();
}

export function subscribeFluxIQPerformanceMetrics(listener: (metric: FluxIQPerformanceMetric) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function serializedMetricBytes(value: unknown): number {
  try {
    return Buffer.byteLength(JSON.stringify(value), "utf8");
  } catch {
    return 0;
  }
}

function publishPerformanceMetric(metric: FluxIQPerformanceMetric): void {
  count(metric);
  for (const listener of listeners) listener({ ...metric });
}

/** Adds one sample to the totals of what it measured. */
function count(metric: FluxIQPerformanceMetric): void {
  const key = metric.kind === "sql"
    ? JSON.stringify(["sql", metric.repositoryKind, metric.databaseName, metric.operation, metric.fingerprint])
    : JSON.stringify(["endpoint", metric.programId, metric.endpoint]);
  const known = totals.get(key);
  const failed = metric.ok ? 0 : 1;
  if (metric.kind === "sql") {
    const { ok: _ok, recordedAt, ...sample } = metric;
    const before = known?.kind === "sql" ? known : undefined;
    totals.set(key, before
      ? { ...before, count: before.count + 1, failures: before.failures + failed, elapsedMs: before.elapsedMs + metric.elapsedMs, maxElapsedMs: Math.max(before.maxElapsedMs, metric.elapsedMs), rowsReturned: before.rowsReturned + metric.rowsReturned, rowsChanged: before.rowsChanged + metric.rowsChanged, lastRecordedAt: recordedAt }
      : { ...sample, count: 1, failures: failed, maxElapsedMs: metric.elapsedMs, firstRecordedAt: recordedAt, lastRecordedAt: recordedAt });
    return;
  }
  const { ok: _ok, recordedAt, ...sample } = metric;
  const before = known?.kind === "endpoint" ? known : undefined;
  totals.set(key, before
    ? {
      ...before, count: before.count + 1, failures: before.failures + failed, elapsedMs: before.elapsedMs + metric.elapsedMs, maxElapsedMs: Math.max(before.maxElapsedMs, metric.elapsedMs),
      responseBytes: before.responseBytes + metric.responseBytes, sqlDurationMs: before.sqlDurationMs + metric.sqlDurationMs, sqlQueryCount: before.sqlQueryCount + metric.sqlQueryCount,
      sqlRowsReturned: before.sqlRowsReturned + metric.sqlRowsReturned, sqlRowsChanged: before.sqlRowsChanged + metric.sqlRowsChanged, possibleFullScanCount: before.possibleFullScanCount + metric.possibleFullScanCount,
      lastRecordedAt: recordedAt
    }
    : { ...sample, count: 1, failures: failed, maxElapsedMs: metric.elapsedMs, firstRecordedAt: recordedAt, lastRecordedAt: recordedAt });
}

function emptyEndpointScope(): EndpointScope {
  return { sqlDurationMs: 0, sqlQueryCount: 0, sqlRowsReturned: 0, sqlRowsChanged: 0, possibleFullScanCount: 0 };
}

function normalizeSql(sql: string): string {
  return sql.replace(/\s+/g, " ").trim().toLowerCase();
}

/** A statement as one of its kind: a value written into it reads as a bound one, and a list of those, and a run of such lists, as one, so neither another value nor a longer list is another statement. */
function statementShape(normalized: string): string {
  return normalized.replace(/'(?:[^']|'')*'/gu, "?").replace(/(?<![\w.])\d+(?:\.\d+)?(?![\w.])/gu, "?").replace(/\(\s*\?(?:\s*,\s*\?)*\s*\)/gu, "(?)").replace(/\(\?\)(?:\s*,\s*\(\?\))+/gu, "(?)");
}

function possibleFullScan(sql: string): boolean {
  if (!sql.startsWith("select ") || !sql.includes(" from ")) return false;
  return !sql.includes(" where ") && !sql.includes(" limit ");
}
