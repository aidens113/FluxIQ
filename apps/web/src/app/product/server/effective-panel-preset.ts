import { resolvePanelPreset, type PanelPreset } from "../preset";
import { currentPanelSettings } from "./current-panel-settings";

/** The preset this request's panel shows: the workspace's `panel.preset` over the settings file's over Core's default. Server only; throws on an unknown preset. */
export async function effectivePanelPreset(): Promise<PanelPreset> {
  return resolvePanelPreset((await currentPanelSettings()).preset.value);
}
