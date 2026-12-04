import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioActionPermissionCheck } from "../../../../runtime/action-permission-requests/index.ts";
import type { AutomationStudioLlmActAdmission } from "../../../../runtime/llm/index.ts";

/**
 * One `core.run_node` call as Core's loop hands it to the environment: the build it belongs to, the call's value, where the
 * Flow being built starts while the build still has to go there, the run's permission check, and, where a record of what the
 * task did stands behind the call, the admission it asks once, after permission and right before the first send (`admitAct`).
 */
export type EnvironmentNodeCallScope = { projectId: string; flowId: string; callId: string; value: JsonObject; startLocation?: string; permission: AutomationStudioActionPermissionCheck; admitAct?: AutomationStudioLlmActAdmission };
