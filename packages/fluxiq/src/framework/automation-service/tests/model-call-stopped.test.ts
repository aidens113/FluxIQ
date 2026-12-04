// A model call waiting on a provider that keeps refusing for now is retried with no count (t1131), so what ends it must reach it.
// Every model call of a build goes through the service's one harness call (`../service.ts`, `runFlowBootstrapLlmHarness`),
// which gives it a person's Stop, the service's closing and the caller's own deadline, whatever the caller passed.

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AutomationStudioLlmProviderError, type AutomationStudioLlmProvider, type runAutomationStudioLlmHarness } from "../../../runtime/llm/index.ts";
import { AutomationStudioService } from "../service.ts";

type Harness = typeof runAutomationStudioLlmHarness;

let tempRoot: string;
let service: AutomationStudioService;

beforeEach(async () => {
  tempRoot = await mkdtemp(path.join(os.tmpdir(), "fluxiq-model-call-stopped-"));
  service = new AutomationStudioService({ dataDir: tempRoot });
});

afterEach(async () => {
  await service.close();
  await rm(tempRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 });
});

/** A provider that turns every call away for now; `waiting` resolves on its first call, after which the retry waits. */
function busy() {
  let asked!: () => void;
  const waiting = new Promise<void>((resolve) => { asked = resolve; });
  const provider: AutomationStudioLlmProvider = {
    metadata: { provider: "mock", model: "debug-model" },
    estimateCostUsd: () => 0.001,
    runTask: async () => {
      setTimeout(asked, 20);
      throw new AutomationStudioLlmProviderError("llm.provider_rate_limited", "busy", true, 429);
    }
  };
  return { provider, waiting };
}

const call = (provider: AutomationStudioLlmProvider, signal?: AbortSignal) => (service as unknown as { runFlowBootstrapLlmHarness: Harness }).runFlowBootstrapLlmHarness({
  taskKind: "runtime_diagnosis", projectId: "project.1", flowId: "flow.1", instructions: [],
  tokenLimits: { maxInputTokens: 8_000, maxOutputTokens: 2_000, maxTotalTokens: 10_000 }, maxEstimatedCostUsd: 0.1, provider, ...(signal ? { signal } : {})
});

/** Under the first backoff (1 s): the wait was ended, not waited out. */
const AT_ONCE_MS = 800;

async function endedAtOnce(end: () => void, ended: Promise<unknown>): Promise<void> {
  const from = Date.now();
  end();
  await ended;
  expect(Date.now() - from).toBeLessThan(AT_ONCE_MS);
}

describe("a model call waiting to ask a busy provider again", () => {
  it("ends at once on a person's Stop of the build", async () => {
    const { provider, waiting } = busy();
    const built = service.buildCancellation.run("project.1", "flow.1", () => call(provider)).then(() => undefined, (error: unknown) => error);
    await waiting;
    await endedAtOnce(() => service.buildCancellation.cancel("project.1", "flow.1"), built);
    expect(await built).toMatchObject({ name: "AbortError" });
  });

  it("ends at once when the service closes, though its caller passed no signal", async () => {
    const { provider, waiting } = busy();
    const called = call(provider);
    await waiting;
    let closing: Promise<void> | undefined;
    await endedAtOnce(() => { closing = service.close(); }, called);
    await closing;
    expect((await called).ok).toBe(false);
  });

  it("ends at once on its caller's own deadline", async () => {
    const { provider, waiting } = busy();
    const deadline = new AbortController();
    const called = call(provider, deadline.signal);
    await waiting;
    await endedAtOnce(() => deadline.abort(), called);
    expect((await called).ok).toBe(false);
  });
});
