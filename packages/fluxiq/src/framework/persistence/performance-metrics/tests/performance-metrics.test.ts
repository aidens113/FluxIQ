// @fluxiq-test-group real-sql
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AutomationStudioProjectDatabasePool } from "../../automation/project/index.ts";
import { SQLiteRepository, createRecord } from "../../repository/sqlite-repository.ts";
import {
  clearFluxIQPerformanceMetrics,
  fluxiqPerformanceMetricsPage,
  fluxiqPerformanceMetricsSnapshot,
  recordProgramEndpointPerformance,
  recordSqlPerformance,
  serializedMetricBytes,
  withEndpointPerformanceScope,
  withSqlPerformanceContext
} from "../performance-metrics.ts";

describe("performance metrics", () => {
  it("attributes SQL metrics to the active endpoint without retaining SQL values", async () => {
    clearFluxIQPerformanceMetrics();
    const { sql } = await withEndpointPerformanceScope(() => withSqlPerformanceContext(
      { repositoryKind: "automation.flows", databaseName: "project.sqlite" },
      async () => {
        recordSqlPerformance({ operation: "all", sql: "select * from flows where project_id = ?", elapsedMs: 4, rowsReturned: 3, ok: true });
      }
    ));
    expect(sql).toMatchObject({ sqlDurationMs: 4, sqlQueryCount: 1, sqlRowsReturned: 3 });
    expect(fluxiqPerformanceMetricsSnapshot()).toEqual([
      expect.objectContaining({ kind: "sql", repositoryKind: "automation.flows", rowsReturned: 3, count: 1 })
    ]);
    expect(JSON.stringify(fluxiqPerformanceMetricsSnapshot())).not.toContain("project_id = ?");
  });

  it("records endpoint metadata and serialized byte size", () => {
    clearFluxIQPerformanceMetrics();
    recordProgramEndpointPerformance({
      programId: "automation-studio", endpoint: "list-flows", elapsedMs: 8,
      responseBytes: serializedMetricBytes({ ok: true }), sqlDurationMs: 3,
      sqlQueryCount: 1, sqlRowsReturned: 2, sqlRowsChanged: 0,
      possibleFullScanCount: 0, ok: true
    });
    expect(fluxiqPerformanceMetricsSnapshot()[0]).toMatchObject({ kind: "endpoint", endpoint: "list-flows", sqlRowsReturned: 2, count: 1 });
  });

  it("counts every sample into its statement's totals, past the 2,000 samples it once kept, and releases them only when cleared", async () => {
    clearFluxIQPerformanceMetrics();
    await withSqlPerformanceContext({ repositoryKind: "automation.flows", databaseName: "project.sqlite" }, async () => {
      for (let index = 0; index < 2_500; index += 1) recordSqlPerformance({ operation: "get", sql: "select * from flows where flow_id = ?", elapsedMs: index === 7 ? 50 : 1, rowsReturned: 1, ok: index !== 3 });
    });
    const [only, ...rest] = fluxiqPerformanceMetricsSnapshot();
    expect(rest).toEqual([]);
    expect(only).toMatchObject({ kind: "sql", count: 2_500, failures: 1, rowsReturned: 2_500, elapsedMs: 2_549, maxElapsedMs: 50 });
    clearFluxIQPerformanceMetrics();
    expect(fluxiqPerformanceMetricsSnapshot()).toEqual([]);
  });

  it("counts one statement once however many values it binds, so its totals do not grow with them", async () => {
    clearFluxIQPerformanceMetrics();
    await withSqlPerformanceContext({ repositoryKind: "automation.flows", databaseName: "project.sqlite" }, async () => {
      for (let length = 1; length <= 300; length += 1) {
        const values = Array.from({ length }, () => "?").join(", ");
        recordSqlPerformance({ operation: "all", sql: `select * from flows where flow_id in (${values})`, elapsedMs: 1, ok: true });
        recordSqlPerformance({ operation: "run", sql: `insert into flows (a, b) values ${Array.from({ length }, () => "(?, ?)").join(", ")}`, elapsedMs: 1, ok: true });
      }
    });
    expect(fluxiqPerformanceMetricsSnapshot().map((total) => (total.kind === "sql" ? [total.statementType, total.count] : []))).toEqual(expect.arrayContaining([["select", 300], ["insert", 300]]));
    expect(fluxiqPerformanceMetricsSnapshot()).toHaveLength(2);
    clearFluxIQPerformanceMetrics();
  });

  it("t1131 finding 15: totals are the same however many projects and domains the process opens", async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-performance-"));
    try {
      const opened = async (count: number): Promise<number> => {
        clearFluxIQPerformanceMetrics();
        const pool = new AutomationStudioProjectDatabasePool({ rootDir });
        try {
          for (let index = 0; index < count; index += 1) {
            const lease = await pool.acquire(`project.${index}`);
            try { await lease.database.all(`select ${index} as held, 'project.${index}' as named where ${index} in (${Array.from({ length: index + 1 }, (_, at) => at).join(", ")})`); } finally { await lease.release(); }
            const repository = new SQLiteRepository({ rootDir, kind: "automation.metrics", layoutVersion: 1 });
            await repository.get("flow.1", { domainId: `domain-${index}` });
          }
        } finally { await pool.closeAll(); }
        return fluxiqPerformanceMetricsSnapshot().length;
      };
      const one = await opened(1);
      expect(one).toBeGreaterThan(0);
      expect(await opened(12)).toBe(one);
    } finally {
      clearFluxIQPerformanceMetrics();
      await rm(rootDir, { recursive: true, force: true });
    }
  }, 60_000);

  it("t1131 finding 15: the totals are read a page at a time, each once, whatever is measured meanwhile", () => {
    clearFluxIQPerformanceMetrics();
    const measured = (endpoint: string) => recordProgramEndpointPerformance({ programId: "automation-studio", endpoint, elapsedMs: 1, responseBytes: 1, sqlDurationMs: 0, sqlQueryCount: 0, sqlRowsReturned: 0, sqlRowsChanged: 0, possibleFullScanCount: 0, ok: true });
    for (let index = 0; index < 450; index += 1) measured(`endpoint-${index}`);
    const read: string[] = [];
    let cursor: string | undefined;
    do {
      const page = fluxiqPerformanceMetricsPage({ limit: 1_000, ...(cursor === undefined ? {} : { cursor }) });
      expect(page.metrics.length).toBeLessThanOrEqual(200);
      read.push(...page.metrics.map((total) => total.kind === "endpoint" ? total.endpoint : ""));
      measured("endpoint-7");
      cursor = page.nextCursor;
    } while (cursor !== undefined);
    expect(new Set(read).size).toBe(450);
    expect(read).toHaveLength(450);
    clearFluxIQPerformanceMetrics();
  });

  it("collects query duration and row counts from real repository operations", async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-performance-"));
    clearFluxIQPerformanceMetrics();
    try {
      const repository = new SQLiteRepository({ rootDir, kind: "automation.metrics" });
      const { sql } = await withEndpointPerformanceScope(async () => {
        await repository.put(createRecord({ id: "flow.1", kind: repository.kind, data: { name: "Measured Flow" } }));
        await repository.listPage({}, { limit: 10 });
      });
      expect(sql.sqlQueryCount).toBeGreaterThan(0);
      expect(sql.sqlRowsReturned).toBeGreaterThan(0);
      expect(sql.sqlRowsChanged).toBeGreaterThan(0);
      expect(fluxiqPerformanceMetricsSnapshot().some((metric) => metric.kind === "sql" && metric.repositoryKind === "automation.metrics")).toBe(true);
    } finally {
      await rm(rootDir, { recursive: true, force: true });
    }
  });
});
