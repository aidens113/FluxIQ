import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioActionPermissionCheck } from "../../../../runtime/action-permission-requests/index.ts";

/** One `core.run_node` call as Core's loop hands it to the environment: the build it belongs to, the call's value and the run's permission check. */
export type EnvironmentNodeCallScope = { projectId: string; flowId: string; callId: string; value: JsonObject; permission: AutomationStudioActionPermissionCheck };
