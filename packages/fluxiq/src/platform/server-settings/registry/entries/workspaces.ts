import type { SettingDefinition } from "@fluxiq/contracts/settings";
import { serverIntSchema, serverStringSchema } from "../schemas/index.ts";

const SERVER = { kind: "server", layers: ["default", "server"], merge: "replace", carrier: "none" } as const;

/** Workspace manager settings: primary workspace id, idle eviction delay and open-workspace cache limit. */
export const SERVER_WORKSPACE_SETTINGS: readonly SettingDefinition<unknown>[] = Object.freeze([
  {
    ...SERVER,
    key: "server.workspaces.primaryId",
    schema: serverStringSchema(),
    default: "workspace-main",
    description: "Identifier of the server's own primary workspace."
  },
  {
    ...SERVER,
    key: "server.workspaces.idleMs",
    schema: serverIntSchema(1),
    default: undefined,
    derivedDefault: "the workspace manager's built-in idle timeout.",
    description: "Milliseconds an idle tenant workspace stays open before eviction."
  },
  {
    ...SERVER,
    key: "server.workspaces.cacheMax",
    schema: serverIntSchema(1),
    default: undefined,
    derivedDefault: "the workspace manager's built-in cache limit.",
    description: "Maximum number of tenant workspaces kept open in memory at once."
  }
]);
