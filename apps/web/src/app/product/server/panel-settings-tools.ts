import { toolsShownTo, type EngineTool } from "../../../features/settings-page/model";
import { settingsToolsForPreset } from "../preset";
import { effectivePanelPreset } from "./effective-panel-preset";
import { panelActionsAllowed } from "./panel-actions-allowed";

/** The Settings tools this request's panel lists: the effective preset's, less those needing an action the person does not hold. Server only. */
export async function panelSettingsTools(): Promise<readonly EngineTool[]> {
  const tools = settingsToolsForPreset(await effectivePanelPreset());
  const needs = tools.flatMap((tool) => (tool.needs === undefined ? [] : [tool.needs]));
  return toolsShownTo(tools, await panelActionsAllowed(needs));
}
