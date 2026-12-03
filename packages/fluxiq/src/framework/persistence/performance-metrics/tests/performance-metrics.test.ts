// @fluxiq-test-group real-sql
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SQLiteRepository, createRecord } from "../../repository/sqlite-repository.ts";
import {
  clearFluxIQPerformanceMetrics,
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
