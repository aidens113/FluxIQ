// @fluxiq-test-group real-sql
// A Flow build's domain state lives as long as the build (t1124): the service
// starts the build in the domain build state store, ends it however it ends, and
// closes the store with itself. The real store runs over a temporary root.

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AutomationStudioService } from "../../../service.ts";
import { blankFixture, caller, mockProvider } from "./fixtures.ts";

let tempRoot: string;
const services = new Set<AutomationStudioService>();

beforeEach(async () => {
  tempRoot = await mkdtemp(path.join(os.tmpdir(), "fluxiq-build-state-lifecycle-"));
});

afterEach(async () => {
  await Promise.all([...services].map((instance) => instance.close()));
  services.clear();
  await rm(tempRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 });
});

/** A service whose model call answers with `answer`, over the temporary root. */
function createService(answer: () => Promise<unknown>) {
  const provider = mockProvider(answer);
  const instance = new AutomationStudioService({
    dataDir: tempRoot,
    llmProviderResolver: (() => ({ provider, tokenLimits: { maxInputTokens: 992_000, maxOutputTokens: 8_000, maxTotalTokens: 1_000_000 }, maxEstimatedCostUsd: 0.1, timeoutMs: 20_000 })) as any
  });
  services.add(instance);
  return instance;
}

const request = (projectId: string, flowId: string) => ({ projectId, flowId, caller: caller() });

/**
 * Runs one build and gives the id it started under. Beside the real `startBuild`, the build
 * writes one value under its own id and one for the Flow, as a domain does while it works.
 */
async function buildOnce(instance: AutomationStudioService, projectId: string, flowId: string): Promise<{ buildId: string; settled: "returned" | "threw" }> {
  const store = instance.domainBuildState;
  const started: string[] = [];
  const startBuild = store.startBuild.bind(store);
  vi.spyOn(store, "startBuild").mockImplementation(async (build) => {
    await startBuild(build);
    started.push(build.buildId);
    await store.put("warehouse", build, "arrived", true);
    await store.put("warehouse", { projectId, flowId }, "cleared", ["ref.1"]);
  });
  const settled = await instance.generateFlowBootstrapAdaptation(request(projectId, flowId)).then(() => "returned" as const, () => "threw" as const);
  expect(started).toHaveLength(1);
  return { buildId: started[0]!, settled };
}

describe("a Flow build's domain state", () => {
  it("is gone once the build has ended on an answer it could not use, and the Flow's own stays", async () => {
    const instance = createService(async () => ({ response: { kind: "unreadable" }, usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, estimatedCostUsd: 0 } }));
    const { project, flow } = await blankFixture(instance);
    const { buildId } = await buildOnce(instance, project.id, flow.flowId);
    expect(await instance.domainBuildState.get("warehouse", { projectId: project.id, flowId: flow.flowId, buildId }, "arrived")).toBeUndefined();
    expect(await instance.domainBuildState.get("warehouse", { projectId: project.id, flowId: flow.flowId }, "cleared")).toEqual(["ref.1"]);
  }, 30_000);

  it("is gone when the build throws", async () => {
    const instance = createService(async () => { throw new Error("provider.down"); });
    const { project, flow } = await blankFixture(instance);
    const { buildId } = await buildOnce(instance, project.id, flow.flowId);
    expect(await instance.domainBuildState.get("warehouse", { projectId: project.id, flowId: flow.flowId, buildId }, "arrived")).toBeUndefined();
  }, 30_000);

  it("retires the build a stopped host left when the Flow's next build starts", async () => {
    const instance = createService(async () => { throw new Error("provider.down"); });
    const { project, flow } = await blankFixture(instance);
    const old = { projectId: project.id, flowId: flow.flowId, buildId: "build.left-by-a-stopped-host" };
    // A host that stopped mid-build left its values behind: written by another store over the same root.
    const stopped = new AutomationStudioService({ dataDir: tempRoot });
    try {
      await stopped.domainBuildState.put("warehouse", old, "arrived", true);
    } finally {
      await stopped.close();
    }
    expect(await instance.domainBuildState.get("warehouse", old, "arrived")).toBe(true);
    await buildOnce(instance, project.id, flow.flowId);
    expect(await instance.domainBuildState.get("warehouse", old, "arrived")).toBeUndefined();
  }, 30_000);

  it("closes the store when the service closes", async () => {
    const instance = createService(async () => { throw new Error("provider.down"); });
    const close = vi.spyOn(instance.domainBuildState, "close");
    await instance.close();
    expect(close).toHaveBeenCalledTimes(1);
  });
});
