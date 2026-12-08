import { describe, expect, it } from "vitest";
import { answerUsage } from "../answer-usage";
import { monthRange } from "../month-range";
import { readWorkspaceUsage } from "../read-workspace-usage";
import { studioUsageSource } from "../studio-usage-source";
import type { StudioUsageService } from "../studio-usage-source";
import type { UsageRouteDeps, UsageSource, UsageSourceRun } from "../types";

const JAN = Date.UTC(2027, 0, 10);
const DEC = Date.UTC(2026, 11, 20);
const run = (runId: string, flowId: string, startedAt: number | undefined, cost: number | undefined, updatedAt = startedAt ?? JAN): UsageSourceRun => ({ runId, flowId, status: "completed", ...(startedAt === undefined ? {} : { startedAt }), updatedAt, ...(cost === undefined ? {} : { estimatedCostUsd: cost }) });

function source(runsByProject: Record<string, UsageSourceRun[]>): UsageSource & { pages: number } {
  const tally = { pages: 0 };
  return {
    get pages() { return tally.pages; },
    async listProjects() { return Object.keys(runsByProject).map((projectId) => ({ projectId, name: `Project ${projectId}` })); },
    async listFlows(projectId) { return [...new Set(runsByProject[projectId]!.map((r) => r.flowId))].map((flowId) => ({ flowId, name: `Flow ${flowId}` })); },
    async listRuns(projectId, page) {
      tally.pages += 1;
      const all = [...runsByProject[projectId]!].sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0));
      // This source answers a page at a time, as the studio does.
      return { runs: all.slice(page.offset, page.offset + 100), total: all.length };
    },
    async creationSpendUsd(_projectId, flowId) { return flowId === "f1" ? 0.2 : null; }
  };
}

describe("the usage read model", () => {
  it("totals a month's estimated cost by project, Flow and run, leaving other months out", async () => {
    const usage = await readWorkspaceUsage(source({ p1: [run("r1", "f1", JAN, 0.1), run("r2", "f1", JAN + 1000, 0.25), run("r3", "f2", JAN + 2000, undefined), run("old", "f1", DEC, 9)], p2: [run("r4", "g1", JAN, 1.5)] }), "2027-01");
    expect(usage).toMatchObject({ month: "2027-01", currency: "USD", estimated: true, estimatedCostUsd: 1.85, runCount: 4, runsWithoutCost: 1 });
    expect(usage!.projects.map((p) => [p.projectId, p.estimatedCostUsd, p.runCount])).toEqual([["p2", 1.5, 1], ["p1", 0.35, 3]]);
    const p1 = usage!.projects[1]!;
    expect(p1.flows.map((f) => [f.flowId, f.estimatedCostUsd, f.creationEstimatedCostUsd])).toEqual([["f1", 0.35, 0.2], ["f2", 0, null]]);
    expect(p1.flows[0]!.runs.map((r) => r.runId)).toEqual(["r2", "r1"]);
    expect(p1.flows[1]!.runs[0]).toMatchObject({ runId: "r3", costRecorded: false, estimatedCostUsd: 0 });
  });

  it("counts a run with no recorded start in the month of its last update", async () => {
    const usage = await readWorkspaceUsage(source({ p1: [run("r1", "f1", undefined, 0.3, JAN)] }), "2027-01");
    expect(usage!.estimatedCostUsd).toBe(0.3);
  });

  it("reads every page of a project's runs and stops once a page is wholly before the month", async () => {
    const many = Array.from({ length: 250 }, (_, i) => run(`r${i}`, "f1", JAN + i, 0.01));
    const s = source({ p1: many });
    expect((await readWorkspaceUsage(s, "2027-01"))!.runCount).toBe(250);
    const oldOnes = Array.from({ length: 450 }, (_, i) => run(`o${i}`, "f1", DEC - i, 0.01));
    const t = source({ p1: oldOnes });
    expect((await readWorkspaceUsage(t, "2027-01"))!.runCount).toBe(0);
    expect(t.pages).toBe(1);
  });

  it("answers null for a malformed month and 400 over the route", async () => {
    expect(await readWorkspaceUsage(source({}), "2027-13")).toBeNull();
    expect(monthRange("2027-12")).toEqual({ fromMs: Date.UTC(2027, 11, 1), toMs: Date.UTC(2028, 0, 1) });
    const deps = { workspaceId: "ws", userId: "u", source: source({}), now: () => JAN } as unknown as UsageRouteDeps;
    expect((await answerUsage(deps, new URL("https://x.test/usage?month=bad"))).status).toBe(400);
    const ok = await answerUsage(deps, new URL("https://x.test/usage"));
    expect(ok).toMatchObject({ status: 200, body: { ok: true, usage: { month: "2027-01" } } });
  });
});

describe("the studio usage source", () => {
  it("reads the workspace's own studio and maps its summaries", async () => {
    const calls: unknown[] = [];
    const studio: StudioUsageService = {
      async listProjects() { return { projects: [{ id: "p1", name: "Shop" }] }; },
      async listFlows() { return [{ flow: { flowId: "f1", name: "Prices" } }]; },
      async listFlowRunSummaries(input) {
        calls.push(input);
        return { total: 1, runs: [{ runId: "r1", flowId: "f1", status: "completed", startedAt: JAN, updatedAt: JAN + 5, tokenUsage: { estimatedCostUsd: 0.07 } }] };
      },
      creationSpends: { async get() { return { spentUsd: 0.4 }; } }
    };
    const usage = await readWorkspaceUsage(studioUsageSource(studio), "2027-01");
    expect(calls[0]).toMatchObject({ projectId: "p1", sort: "started", direction: "desc", offset: 0 });
    expect(usage!.projects[0]).toMatchObject({ name: "Shop", estimatedCostUsd: 0.07, flows: [{ name: "Prices", creationEstimatedCostUsd: 0.4 }] });
  });
});
