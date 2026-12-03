import { z } from "zod";
import type { SettingDefinition } from "../../definition.ts";

/** `tenancy.isolation`: a pointer. Which workspaces are kept apart follows the server's profile and its tenant records. */
export const tenancyIsolationSetting: SettingDefinition<never> = {
  key: "tenancy.isolation",
  schema: z.never(),
  default: undefined,
  derivedDefault: "Each tenant's workspaces are kept apart from every other tenant's.",
  description: "How workspaces are kept apart. Follows the server's profile and its tenant records, never a value.",
  kind: "access",
  layers: ["default", "server"],
  merge: "replace",
  carrier: "none",
  record: "the platform's tenant records"
};
