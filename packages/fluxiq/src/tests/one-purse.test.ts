// @fluxiq-test-group real-sql
// A run's money has one source, its purse: its budget (the settings registry's one default, $0.25 per task, unless the run
// sets its own `budgetUsd`), held lower only by a Flow's limit a person chose and the Lab's test ceiling (t1146).
//
// Driven the way production drives it: a FluxNode run on the lending library through the real service, the host's real
// session-key model setup and the real DeepSeek adapter, with only the network and the credential store stood in
// (`../runtime/llm/evidence-loop/tests/real-provider-lane.ts`). What the run was told it has is read off the budget entry of
// its first decision, as the model reads it. The model setup used to hand back the run cost ceiling ($0.25) as the run's
// total, and the attempt took the lower of that and its budget: a FluxNode run of $5 was told $0.1992 after one $0.05
// decision, and its wrap-up began at its second.
import { describe, expect, it, vi } from "vitest";
import { FLUXNODE_DEFAULT_BUDGET_USD } from "@fluxiq/contracts/fluxnode";
import type { AutomationStudioService } from "../framework/automation-service/service.ts";
import { updateFlowSettingsForRequest } from "../framework/automation-service/service/flow-settings-requests/index.ts";
import { AUTOMATION_STUDIO_LLM_EVIDENCE_BUDGET_TOOL_ID } from "../runtime/llm/index.ts";
import { realProviderSpec, runThroughRealProvider } from "../runtime/llm/evidence-loop/tests/real-provider-lane.ts";

vi.setConfig({ testTimeout: 120_000 });

type Entry = { toolId: string; value: { costLeftUsd?: number; decisionsLeft?: number } };

const answer = (content: string): Response => new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content } }], usage: { prompt_tokens: 1_200, completion_tokens: 150, total_tokens: 1_350 } }), { status: 200, headers: { "content-type": "application/json" } });

/** A person's write of the Flow's cost limit in the panel, as the settings route takes it: the limit is marked chosen. */
function choosingFlowLimit(limitUsd: number): (service: AutomationStudioService) => void {
  return (service) => {
    const create = service.createFlow.bind(service);
    service.createFlow = (async (input: Parameters<AutomationStudioService["createFlow"]>[0]) => {
      const flow = await create(input);
      const policy = (flow.metadata?.adaptationPolicySettings ?? {}) as Record<string, unknown>;
      await updateFlowSettingsForRequest(service, flow.projectId, flow.flowId, { flow: { metadata: { adaptationPolicySettings: { ...policy, maxEstimatedCostUsdPerRun: limitUsd } } } });
      return await service.getFlow(flow.projectId, flow.flowId);
    }) as AutomationStudioService["createFlow"];
  };
}

/** What the run's first decision was told it has left, in dollars: the budget entry the model reads. */
async function costLeftTold(options: { budgetUsd?: number; flowLimitUsd?: number }): Promise<number> {
  const told: number[] = [];
  const spec = realProviderSpec({ options: { judge: "off", model: "deepseek-flash", ...(options.budgetUsd === undefined ? {} : { budgetUsd: options.budgetUsd }) } });
  const { result } = await runThroughRealProvider(({ body }) => {
    const messages = (JSON.parse(body) as { messages: Array<{ role: string; content: string }> }).messages;
    const user = JSON.parse(messages.find((message) => message.role === "user")!.content) as { context?: { metadata?: { source?: unknown }; evidenceLoop?: { evidence?: Entry[] } } };
    if (user.context?.metadata?.source === "instructionAuthority") {
      return answer(JSON.stringify({ kind: "evidence_tool_decision", summary: "Read.", decision: { kind: "complete", result: { instructed: [] } } }));
    }
    const budget = user.context?.evidenceLoop?.evidence?.find((entry) => entry.toolId === AUTOMATION_STUDIO_LLM_EVIDENCE_BUDGET_TOOL_ID);
    if (typeof budget?.value.costLeftUsd === "number") told.push(budget.value.costLeftUsd);
    return answer(JSON.stringify({ kind: "evidence_tool_decision", summary: "Done.", decision: { kind: "complete", result: { summary: "Read the account." } } }));
  }, spec, undefined, options.flowLimitUsd === undefined ? undefined : choosingFlowLimit(options.flowLimitUsd));
  expect(result, "the run ended").toBeDefined();
  expect(told.length, "a decision was asked for and told its budget").toBeGreaterThan(0);
  return told[0]!;
}

describe("one purse for a run, through the real session-key model setup", () => {
  it("gives a run that sets no budget the one default, $0.25 per task", async () => {
    expect(FLUXNODE_DEFAULT_BUDGET_USD).toBe(0.25);
    const left = await costLeftTold({});
    expect(left).toBeLessThanOrEqual(0.25);
    expect(left).toBeGreaterThan(0.24);
  });

  it("gives a run with budgetUsd 1 its dollar, and never cuts it at $0.25", async () => {
    const left = await costLeftTold({ budgetUsd: 1 });
    expect(left).toBeLessThanOrEqual(1);
    expect(left).toBeGreaterThan(0.99);
  });

  it("holds a run to a Flow limit a person chose, $0.10, below its budget", async () => {
    const left = await costLeftTold({ budgetUsd: 1, flowLimitUsd: 0.1 });
    expect(left).toBeLessThanOrEqual(0.1);
    expect(left).toBeGreaterThan(0.09);
  });
});
