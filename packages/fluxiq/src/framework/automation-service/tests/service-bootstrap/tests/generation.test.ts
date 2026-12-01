// @fluxiq-test-group real-sql
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult, AutomationStudioLlmProvider, AutomationStudioLlmTaskRequest } from "../../../../../runtime/llm/index.ts";
import type { AutomationStudioLlmProviderResolverInput, AutomationStudioServiceOptions } from "../../../service.ts";
import { AutomationStudioService } from "../../../service.ts";
import { AutomationStudioNativeNodeRuntime } from "../../../../../runtime/native-nodes/index.ts";
import { AUTOMATION_STUDIO_FLOW_BOOTSTRAP_OUTPUT_SCHEMA } from "../../../../../runtime/flow-authoring/bootstrap/index.ts";
import { estimateAutomationStudioDeepSeekInputTokens } from "../../../../../runtime/llm/index.ts";
import { AutomationStudioAesGcmProjectContentProtection } from "../../../../persistence/automation/index.ts";
import { automationStudioAnsweringInstructionReading } from "./instruction-reading.ts";
import { automationStudioReplayingBinding } from "../../replaying-binding.ts";
import { plan, mockProvider, blankFixture, caller, expectNoTopology, rejectedGenerationDiagnostic, copyDataDirSeed, seedDataDir, isJudgeRequest, judgeReply, JUDGE_USAGE, type DataDirSeed } from "./fixtures.ts";

let tempRoot: string;
type Fixture = Awaited<ReturnType<typeof blankFixture>>;

// Every case needs a blank project. Writing one through the service costs about a
// second on an idle machine and several under load, inside each case's 15 s budget,
// so it is written once per file by a closed service and each case runs on its own copy.
const SEEDING_TIMEOUT_MS = 60_000;
let seedRoot: string;
/** One blank project with no domain. */
let single: DataDirSeed<Fixture>;
/** One blank `domain.test`-domain project. */
let domainTest: DataDirSeed<Fixture>;

/** Copies a seed into this case's data directory; call it before any service there is constructed. */
async function seeded<T>(seed: DataDirSeed<T>): Promise<T> {
  return structuredClone(await copyDataDirSeed(seed, tempRoot));
}

const services = new Set<AutomationStudioService>();

function createService(input: {
  provider?: AutomationStudioLlmProvider;
  resolver?: (input: AutomationStudioLlmProviderResolverInput) => unknown | Promise<unknown>;
  evidenceRuntime?: NonNullable<AutomationStudioServiceOptions["llmEvidenceRuntime"]>;
  reusableLlmContext?: NonNullable<AutomationStudioServiceOptions["reusableLlmContext"]>;
} = {}) {
  const provider = input.provider ?? mockProvider();
  const resolver = input.resolver ?? (() => ({
    provider,
    tokenLimits: { maxInputTokens: 992_000, maxOutputTokens: 8_000, maxTotalTokens: 1_000_000 },
    maxEstimatedCostUsd: 0.1,
    timeoutMs: 20_000
  }));
  const instance = new AutomationStudioService({
    dataDir: tempRoot,
    llmProviderResolver: resolver as any,
    ...(input.evidenceRuntime ? { llmEvidenceRuntime: input.evidenceRuntime } : {}),
    ...(input.reusableLlmContext ? { reusableLlmContext: input.reusableLlmContext } : {})
  });
  services.add(instance);
  return instance;
}

/**
 * A build finishes only once a run of the whole Flow from its start was judged
 * a success (user, 2026-10-02), so a build these cases finish has to add a step
 * the Flow keeps. This is the stand-in's answer for a call the model adds: a
 * read the Flow keeps (`proposes`), as an execution result the build's test can
 * run again once the domain is wrapped in `automationStudioReplayingBinding`.
 */
function keptRead(evidence: JsonObject): AutomationStudioLlmEvidenceToolExecutionResult {
  return { kind: "llm_evidence_tool_execution", evidence, effectApplied: true, draft: { proposes: true } };
}

/** The model's decision that reads one area and adds the read to the Flow. */
const addRead = (callId: string, area: string) => ({ kind: "tool_call", callId, toolId: "inspect", input: { area, keep: true }, add: true });

describe("AutomationStudioService generateFlowBootstrapAdaptation", () => {
  beforeAll(async () => {
    seedRoot = await mkdtemp(path.join(os.tmpdir(), "fluxiq-flow-bootstrap-seed-"));
    single = await seedDataDir(path.join(seedRoot, "single"), (instance) => blankFixture(instance));
    domainTest = await seedDataDir(path.join(seedRoot, "domainTest"), (instance) => blankFixture(instance, "active", "domain.test"));
  }, SEEDING_TIMEOUT_MS);

  afterAll(async () => {
    if (seedRoot) await rm(seedRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 });
  });

  beforeEach(async () => {
    tempRoot = await mkdtemp(path.join(os.tmpdir(), "fluxiq-flow-bootstrap-generation-"));
  });

  afterEach(async () => {
    await Promise.all([...services].map((instance) => instance.close()));
    services.clear();
    await rm(tempRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 });
  });

  it("does not mark a missing or control-only native registry as bootstrap-ready", () => {
    const instance = createService();
    expect(instance.getFlowBootstrapGenerationRuntimeReadiness()).toEqual({
      providerResolverConfigured: true,
      nativeNodeRegistryConfigured: false,
      llmEvidenceRuntime: { bound: false, toolCount: 0 }
    });
    (instance as any).nativeNodeRuntime = new AutomationStudioNativeNodeRuntime();
    expect(instance.getFlowBootstrapGenerationRuntimeReadiness()).toEqual({
      providerResolverConfigured: true,
      nativeNodeRegistryConfigured: false,
      llmEvidenceRuntime: { bound: false, toolCount: 0 }
    });
  });

  it("saves and updates one bounded evidence-guided instruction before binding", async () => {
    const instance = createService();
    const project = await instance.createProject({ name: "Evidence instruction" });
    const flow = await instance.createFlow({ projectId: project.id, flowId: "flow.evidence-instruction", name: "Blank" });
    const before = await instance.getLlmExecutionBinding(project.id, flow.flowId);
    const first = await instance.saveFlowGenerationInstruction({ projectId: project.id, flowId: flow.flowId, instruction: "Inspect available evidence and build the requested Flow." });
    const after = await instance.getLlmExecutionBinding(project.id, flow.flowId);
    const second = await instance.saveFlowGenerationInstruction({ projectId: project.id, flowId: flow.flowId, instruction: "Build the revised requested Flow." });
    expect(first).toMatchObject({ scope: { kind: "flow", projectId: project.id, flowId: flow.flowId }, status: "active", requirement: "required", tags: ["generation"], metadata: { source: "evidence_guided_generation" } });
    expect(after).not.toEqual(before);
    expect(second.instructionId).toBe(first.instructionId);
    expect(second.body).toBe("Build the revised requested Flow.");
    await expect(instance.saveFlowGenerationInstruction({ projectId: project.id, flowId: flow.flowId, instruction: " ".repeat(4_001) })).rejects.toThrow("1 to 4,000");
  });

  // A build's model call needs no grant: the caller names whose key pays, and
  // nothing is issued, checked or revoked around the call.

  // t432 (user, 2026-10-10): the model names an element only by a handle the page
  // view printed. A build with no exploration has shown it none, so its whole plan
  // is its own writing, and the domain is told so with every node it is asked about.

  // The loop used to stop at `min(calls, 8)` decisions, then at the
  // resolution's call count of twelve. No count of calls bounds a build now
  // (t1056): a model that finishes takes the decisions it needs, and one that
  // never finishes gathers until its purse cannot pay for another decision
  // beside the judging it keeps back.

  // No count of calls ends it (t1056; the resolution's old count of three is gone): each decision costs five cents, so the
  // build's purse is spent after a few.
});
