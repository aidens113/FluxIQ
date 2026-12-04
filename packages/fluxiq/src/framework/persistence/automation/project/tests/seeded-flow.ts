// The Flow an adaptation test is stored against, and the adaptation it stores.

import type { AutomationStudioFlowAdaptation } from "../../../../../flows/authoring/model/index.ts";
import { createBlankAutomationStudioFlowArtifact } from "../../../../../flows/authoring/model/index.ts";
import type { AutomationStudioProjectDatabasePool } from "../database.ts";
import { AutomationStudioProjectGraphRepository } from "../graph-store.ts";

export type SeededNode = ReturnType<typeof createBlankAutomationStudioFlowArtifact>["nodes"][number];

const DEFAULT_NODES: SeededNode[] = [
  { id: "node.action", definitionId: "builtin.step", label: "Action", position: { x: 0, y: 0 }, parameterValues: { target: "#old" } },
  { id: "node.other", definitionId: "builtin.step", label: "Other", position: { x: 200, y: 0 }, parameterValues: { ok: true } }
];

export async function seedFlow(pool: AutomationStudioProjectDatabasePool, projectId: string, flowId: string, nodes: SeededNode[] = DEFAULT_NODES): Promise<void> {
  const graph = await AutomationStudioProjectGraphRepository.open({ pool, projectId });
  const flow = createBlankAutomationStudioFlowArtifact({ flowId, projectId, name: "Main", now: 1 });
  flow.nodes = structuredClone(nodes);
  await graph.importMonolithicFlowGraph(flow, { changedAt: 1 });
  await graph.close();
  const lease = await pool.acquire(projectId);
  await lease.database.transaction(async (sql) => {
    const suffix = flowId.replace(/[^A-Za-z0-9._:-]/g, ".");
    const routerId = `router.${suffix}`;
    const instructionId = `instruction.${suffix}`;
    await sql.run("insert into routers (router_id, flow_id, fallback_kind, revision, created_at_ms, updated_at_ms) values (?, ?, 'none', 3, 1, 1)", [routerId, flowId]);
    await sql.run("insert into instructions (instruction_id, title, inline_body, requirement, status, priority, content_digest, revision, created_at_ms, updated_at_ms) values (?, 'Instruction', 'Use precise selectors.', 'required', 'active', 10, 'digest.instruction', 7, 1, 1)", [instructionId]);
    await sql.run("insert into instruction_scopes (instruction_id, scope_kind, project_id, flow_id) values (?, 'flow', ?, ?)", [instructionId, projectId, flowId]);
  });
  await lease.release();
}

export function adaptationFixture(input: { adaptationId: string; status?: AutomationStudioFlowAdaptation["status"]; trigger?: string; patchCount?: number; updatedAt?: number }): AutomationStudioFlowAdaptation {
  const patchCount = input.patchCount ?? 1;
  return {
    schemaVersion: "0.1",
    adaptationId: input.adaptationId,
    flowId: "flow.main",
    projectId: input.adaptationId.includes("policy") ? "project.policy" : "project.adaptations",
    trigger: input.trigger ?? "Action target failed validation.",
    patch: Array.from({ length: patchCount }, (_, index) => ({ kind: "edit_action_target" as const, targetId: "node.action", summary: `Change action target ${index + 1}`, before: "#old", after: { selector: `#submit${index ? `-${index}` : ""}` } })),
    validationResults: [{ runId: "run.validation.1", status: "succeeded", checkedAt: input.updatedAt ?? 10 }],
    status: input.status ?? "validated",
    author: "llm",
    riskLevel: "low",
    createdAt: 10,
    updatedAt: input.updatedAt ?? 10,
    metadata: { baseRevision: 1, proposalModeOverride: "auto" }
  };
}
