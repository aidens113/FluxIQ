// Where a setting value came from, lowest to highest: Core default, server, workspace, project, client, FluxNode, run.

export const FLUXNODE_SETTING_SOURCES = Object.freeze(["default", "server", "workspace", "project", "client", "fluxnode", "run"] as const);

export type FluxNodeSettingSource = (typeof FLUXNODE_SETTING_SOURCES)[number];
