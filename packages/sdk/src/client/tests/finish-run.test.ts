import type { FluxNodeRunResult } from "@fluxiq/contracts/fluxnode";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineFluxNode, type AnyFluxNode } from "../../define/index.ts";
import { SdkError } from "../../errors/index.ts";
import { finishRun } from "../finish-run.ts";

const result = (over: Partial<FluxNodeRunResult> = {}): FluxNodeRunResult => ({
  runId: "fnr-1", name: "library.renew-card", specHash: "a".repeat(64), flowId: "flow.1", flowPath: "nodes/library/renew-card", status: "achieved",
  verdict: { label: "unverified" }, path: "explored", cost: { calls: 1, tokens: 2, usd: 0.001 }, timings: { startedAt: 1, endedAt: 2, durationMs: 1 }, ...over
});
const node = (outputs?: z.ZodTypeAny) => defineFluxNode({ name: "library.renew-card", runtime: "library", goal: "Renew my library card.", start: "library://account", scope: { acts: ["change"] }, ...(outputs === undefined ? {} : { outputs }) }) as unknown as AnyFluxNode;

describe("finishRun", () => {
  it("gives null outputs for an achieved run that produced no data, where the node declares none", () => {
    expect(finishRun(node(), result())).toMatchObject({ status: "achieved", outputs: null });
    expect(finishRun(node(), result({ outputs: { acts: [] } }))).toMatchObject({ outputs: { acts: [] } });
  });

  it("still refuses an achieved run with no outputs, or others, where the node declares them", () => {
    expect(() => finishRun(node(z.object({ title: z.string() })), result())).toThrow(SdkError);
    expect(() => finishRun(node(z.object({ title: z.string() })), result({ outputs: { title: 3 } }))).toThrow(/do not fit/u);
    expect(finishRun(node(z.object({ title: z.string() })), result({ outputs: { title: "Atlas" } }))).toMatchObject({ outputs: { title: "Atlas" } });
  });

  it("gives an unfinished run as it is", () => {
    expect(finishRun(node(), result({ status: "waiting_for_person", resumeHandle: "resume.fnr-0000000001", waitingFor: "Sign in." }))).toMatchObject({ status: "waiting_for_person", waitingFor: "Sign in." });
  });
});
