import { ENVIRONMENT_ID_PATTERN } from "../../environments/model/index.ts";
import { ComputeRefusal } from "../model/index.ts";

/** A workspace id names a folder of archives, so it may hold no dot, slash or other path syntax. */
const WORKSPACE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u;

/**
 * Refuses ids that could not name the archive folders safely. Both become path segments under the
 * profiles folder, so an id that is not one an environment or workspace can have never reaches a path.
 */
export function assertProfileIds(workspaceId: unknown, environmentId?: unknown): void {
  if (typeof workspaceId !== "string" || !WORKSPACE_ID_PATTERN.test(workspaceId)) throw new ComputeRefusal("invalid-request", "That workspace id is not valid.");
  if (environmentId === undefined) return;
  if (typeof environmentId !== "string" || !ENVIRONMENT_ID_PATTERN.test(environmentId)) throw new ComputeRefusal("invalid-request", "That environment id is not valid.");
}
