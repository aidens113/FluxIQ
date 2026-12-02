// Where a setting value came from, lowest to highest: Core default, server, workspace, project, client, FluxNode, run.
// These are the settings registry's layers (`SETTING_LAYERS`); the server layer is the self-host settings file.

import { SETTING_LAYERS, type SettingLayer } from "../../settings/index.ts";

export const FLUXNODE_SETTING_SOURCES = SETTING_LAYERS;

export type FluxNodeSettingSource = SettingLayer;
