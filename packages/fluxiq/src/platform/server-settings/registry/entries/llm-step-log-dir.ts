import type { SettingDefinition } from "@fluxiq/contracts/settings";
import { serverStringSchema } from "../schemas/index.ts";

/** `server.llmStepLogDir`: absolute directory where per-step model diagnostics are written, or unset for off. */
export const serverLlmStepLogDirSetting: SettingDefinition<string> = {
  key: "server.llmStepLogDir",
  schema: serverStringSchema(),
  default: undefined,
  derivedDefault: "off (no step logs written).",
  description: "Absolute folder path where each model step log is written; omitted or relative turns step logging off.",
  kind: "server",
  layers: ["default", "server"],
  merge: "replace",
  carrier: "none"
};
