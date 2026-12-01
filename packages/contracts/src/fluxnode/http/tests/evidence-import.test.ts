// A run's evidence and a Flow's import (t1114 B13): their paths, the frame typed around what Core keeps, and the
// import request's defaults and refusals.
import { describe, expect, it } from "vitest";
import {
  FLUXNODE_API_METHODS,
  FLUXNODE_API_PATHS,
  FLUXNODE_FLOW_EXPORT_FORMAT,
  fluxNodeApiPath,
  fluxNodeImportFlowResponseSchema,
  parseFluxNodeExportFlowByIdRequest,
  parseFluxNodeImportFlowRequest,
  parseFluxNodeRunEvidence
} from "../index.ts";
import { parseFluxNodeRunRequest } from "../../run/index.ts";

const HASH = "a".repeat(64);
const RESULT = { runId: "run_1", name: "market.cheapest-listings", flowId: "flow_9", flowPath: "market/cheapest-listings", status: "achieved", verdict: { label: "unverified" }, path: "explored", cost: { calls: 3, tokens: 1200, usd: 0.02 }, timings: { startedAt: 1, endedAt: 2, durationMs: 1 } };
const ATTEMPT = {
  attemptId: "attempt_1", flowId: "flow_9", ordinal: 1, route: "explore", path: "explored", status: "achieved",
  spend: { calls: 3, inputTokens: 900, outputTokens: 300, usd: 0.02, ms: 40 }, budgetUsd: 1, liveSteps: 2, loopsCaught: { total: 0 }, startedAt: 1, endedAt: 2,
  sessionRunId: "explore.1", trail: [{ did: "search", outcome: "succeeded" }], steps: [{ position: 0, actionId: "search" }], actions: [], runtimeEvents: [], flowRuns: [],
  datasets: [{ datasetId: "listings", runId: "explore.1", recordCount: 1, summary: { nodeIds: ["read"] }, schema: { fields: [{ id: "title" }, { id: "price" }] }, rows: [{ title: "Lamp" }] }]
};
const FLOW_RUN = { sessionRunId: "explore.1.flow-run", segmentRunId: "explore.1", runDetail: { recoveryAttempts: [], interventions: [] }, actions: [{ nodeId: "node.read", actionId: "read", status: "succeeded" }], runtimeEvents: [] };
const EVIDENCE = { runId: "run_1", name: "market.cheapest-listings", state: "achieved", startedAt: 1, cost: RESULT.cost, projectId: "p_1", flowId: "flow_9", result: RESULT, events: [], attempts: [ATTEMPT], gaps: [] };
const EXPORT = { format: FLUXNODE_FLOW_EXPORT_FORMAT, formatVersion: 1, name: "market.cheapest-listings", specHash: HASH, flowId: "flow_9", flowPath: "nodes/market/cheapest-listings", flowVersion: 1, pinned: false, exportedAt: 5, stepsDigest: HASH, flow: { artifact: {} } };

describe("a run's evidence", () => {
  it("has its path under the run, read with GET", () => {
    expect(FLUXNODE_API_PATHS.runEvidence).toBe("/api/fluxnode/v1/runs/{runId}/evidence");
    expect(FLUXNODE_API_METHODS.runEvidence).toEqual(["GET"]);
    expect(fluxNodeApiPath("runEvidence", { runId: "run_1" })).toBe("/api/fluxnode/v1/runs/run_1/evidence");
  });

  it("parses an ended run's attempts, datasets and gaps, and holds its result to its state", () => {
    expect(parseFluxNodeRunEvidence(EVIDENCE).ok).toBe(true);
    expect(parseFluxNodeRunEvidence({ ...EVIDENCE, gaps: [{ part: "datasets", attemptId: "attempt_1", reason: "Core has no dataset storage." }] }).ok).toBe(true);
    expect(parseFluxNodeRunEvidence({ ...EVIDENCE, state: "running", result: undefined, attempts: [] }).ok).toBe(true);
    expect(parseFluxNodeRunEvidence({ ...EVIDENCE, state: "running" }).ok).toBe(false);
    expect(parseFluxNodeRunEvidence({ ...EVIDENCE, result: undefined }).ok).toBe(false);
  });

  it("closes the attempt's route, status and gap parts, and refuses keys it does not know", () => {
    expect(parseFluxNodeRunEvidence({ ...EVIDENCE, attempts: [{ ...ATTEMPT, status: "failed" }] }).ok).toBe(false);
    expect(parseFluxNodeRunEvidence({ ...EVIDENCE, attempts: [{ ...ATTEMPT, route: "replay" }] }).ok).toBe(false);
    expect(parseFluxNodeRunEvidence({ ...EVIDENCE, attempts: [{ ...ATTEMPT, extra: 1 }] }).ok).toBe(false);
    expect(parseFluxNodeRunEvidence({ ...EVIDENCE, gaps: [{ part: "pages", reason: "No." }] }).ok).toBe(false);
    expect(parseFluxNodeRunEvidence({ ...EVIDENCE, attempts: [{ ...ATTEMPT, datasets: [{ ...ATTEMPT.datasets[0], rows: ["not a row"] }] }] }).ok).toBe(false);
  });

  it("carries each saved Flow's run under its own session, in order with its segment, and each dataset's stored schema", () => {
    expect(parseFluxNodeRunEvidence({ ...EVIDENCE, attempts: [{ ...ATTEMPT, route: "run_flow", path: "replayed", flowRuns: [FLOW_RUN, { ...FLOW_RUN, sessionRunId: "explore.2.flow-run", segmentRunId: "explore.2" }] }] }).ok).toBe(true);
    expect(parseFluxNodeRunEvidence({ ...EVIDENCE, attempts: [{ ...ATTEMPT, flowRuns: [{ ...FLOW_RUN, runDetail: undefined }] }] }).ok).toBe(false);
    expect(parseFluxNodeRunEvidence({ ...EVIDENCE, attempts: [{ ...ATTEMPT, flowRuns: [{ ...FLOW_RUN, segmentRunId: undefined }] }] }).ok).toBe(false);
    const { flowRuns: _none, ...noFlowRuns } = ATTEMPT;
    expect(parseFluxNodeRunEvidence({ ...EVIDENCE, attempts: [noFlowRuns] }).ok).toBe(false);
    const { schema: _schema, ...noSchema } = ATTEMPT.datasets[0]!;
    expect(parseFluxNodeRunEvidence({ ...EVIDENCE, attempts: [{ ...ATTEMPT, datasets: [noSchema] }] }).ok).toBe(false);
  });
});

describe("a Flow's import", () => {
  it("has its path, taken with POST", () => {
    expect(FLUXNODE_API_PATHS.flowImport).toBe("/api/fluxnode/v1/flows/import");
    expect(FLUXNODE_API_METHODS.flowImport).toEqual(["POST"]);
    expect(fluxNodeApiPath("flowImport")).toBe("/api/fluxnode/v1/flows/import");
  });

  it("takes an export, with a name, a home and replace, replace false by default", () => {
    const parsed = parseFluxNodeImportFlowRequest({ flow: EXPORT });
    expect(parsed.ok && parsed.value.replace).toBe(false);
    expect(parseFluxNodeImportFlowRequest({ flow: EXPORT, name: "market.copy", home: { projectId: "p_2" }, replace: true }).ok).toBe(true);
  });

  it("refuses what is not an export, a bad name, and keys it does not know", () => {
    expect(parseFluxNodeImportFlowRequest({ flow: { ...EXPORT, format: "other" } }).ok).toBe(false);
    expect(parseFluxNodeImportFlowRequest({ flow: EXPORT, name: "Not A Name" }).ok).toBe(false);
    expect(parseFluxNodeImportFlowRequest({ flow: EXPORT, home: { projectId: "bad id" } }).ok).toBe(false);
    expect(parseFluxNodeImportFlowRequest({ flow: EXPORT, extra: true }).ok).toBe(false);
    expect(parseFluxNodeImportFlowRequest({}).ok).toBe(false);
  });

  it("answers the FluxNode, its Flow and the steps it replays", () => {
    const answer = { name: "market.copy", specHash: HASH, projectId: "p_2", flowId: "flow_1", flowPath: "nodes/market/copy", stepsDigest: HASH, created: true };
    expect(fluxNodeImportFlowResponseSchema.safeParse(answer).success).toBe(true);
    expect(fluxNodeImportFlowResponseSchema.safeParse({ ...answer, previousSpecHash: "b".repeat(64) }).success).toBe(true);
    expect(fluxNodeImportFlowResponseSchema.safeParse({ ...answer, created: undefined }).success).toBe(false);
  });
});

describe("a run bound to an existing Flow", () => {
  it("binds it in its home project only", () => {
    expect(parseFluxNodeRunRequest({ name: "market.copy", context: { home: { projectId: "p_1" }, flowId: "flow_1" } }).ok).toBe(true);
    const loose = parseFluxNodeRunRequest({ name: "market.copy", context: { flowId: "flow_1" } });
    expect(loose.ok ? [] : loose.issues.map((issue) => `${issue.path} ${issue.code}`)).toEqual(["/context/flowId run_request.flow_without_home"]);
    expect(parseFluxNodeRunRequest({ name: "market.copy", context: { home: { projectId: "p_1" }, flowId: "bad id" } }).ok).toBe(false);
  });
});

describe("a run of an existing Flow", () => {
  const codes = (body: unknown): string[] => {
    const parsed = parseFluxNodeRunRequest(body);
    return parsed.ok ? [] : parsed.issues.map((issue) => `${issue.path} ${issue.code}`);
  };

  it("names the Flow in its home project, with a start used when its task keeps none", () => {
    expect(codes({ flow: { flowId: "flow_1" }, context: { home: { projectId: "p_1" } } })).toEqual([]);
    expect(codes({ flow: { flowId: "flow_1", start: "app://inbox" }, inputs: {}, context: { home: { projectId: "p_1" }, taskIdentity: "spec" } })).toEqual([]);
  });

  it("is one target among the others, needs its home, names its Flow once, and refuses keys it does not know", () => {
    expect(codes({ flow: { flowId: "flow_1" } })).toEqual(["/flow run_request.flow_without_home"]);
    expect(codes({ flow: { flowId: "flow_1" }, name: "market.copy", context: { home: { projectId: "p_1" } } })).toEqual([expect.stringContaining("run_request.target")]);
    expect(codes({ flow: { flowId: "flow_1" }, context: { home: { projectId: "p_1" }, flowId: "flow_1" } })).toEqual(["/context run_request.flow_named_twice"]);
    expect(codes({ flow: { flowId: "flow_1", extra: 1 }, context: { home: { projectId: "p_1" } } })).toHaveLength(1);
    expect(codes({ flow: { flowId: "flow_1", start: "" }, context: { home: { projectId: "p_1" } } })).toHaveLength(1);
  });
});

describe("an export of an existing Flow by its id", () => {
  it("has its path, taken with POST", () => {
    expect(FLUXNODE_API_PATHS.flowExport).toBe("/api/fluxnode/v1/flows/export");
    expect(FLUXNODE_API_METHODS.flowExport).toEqual(["POST"]);
  });

  it("names the Flow and its home project, with a start for a Flow whose task keeps none, and nothing else", () => {
    expect(parseFluxNodeExportFlowByIdRequest({ flowId: "flow_1", home: { projectId: "p_1" } }).ok).toBe(true);
    expect(parseFluxNodeExportFlowByIdRequest({ flowId: "flow_1", home: { projectId: "p_1" }, start: "app://inbox" }).ok).toBe(true);
    expect(parseFluxNodeExportFlowByIdRequest({ flowId: "flow_1" }).ok).toBe(false);
    expect(parseFluxNodeExportFlowByIdRequest({ flowId: "flow_1", home: { projectId: "p_1" }, pin: true }).ok).toBe(false);
    expect(parseFluxNodeExportFlowByIdRequest({ flowId: "bad id", home: { projectId: "p_1" } }).ok).toBe(false);
  });
});
