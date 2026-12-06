import path from "node:path";
import { activeServerSettings, serverSetting, type ServerSettingsLayer } from "../../../platform/server-settings/index.ts";

/**
 * Where every step of a run is written, or nothing.
 *
 * `server.llmStepLogDir` (from the server settings file layer) must name an
 * absolute directory. Unset, empty or relative, the step log is off and every
 * hook returns at once without touching the disk: a relative path would land
 * wherever the process happened to start, which is never where a debugger
 * looks.
 */
export function automationStudioLlmStepLogDirectory(
  envOrServer: Readonly<Record<string, string | undefined>> | ServerSettingsLayer = process.env,
  explicitServer?: ServerSettingsLayer
): string | undefined {
  const directory = serverSetting<string>("server.llmStepLogDir", activeServerSettings(envOrServer, explicitServer));
  if (!directory || !path.isAbsolute(directory)) return undefined;
  return path.normalize(directory);
}
