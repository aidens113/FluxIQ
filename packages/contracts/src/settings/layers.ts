// The seven layers a setting value can come from, lowest first.

/**
 * Core's default, the server (its settings file), the panel's workspace, the panel's project,
 * the client, the FluxNode, the run. A higher layer wins for a `replace` setting.
 * `FLUXNODE_SETTING_SOURCES` is this list under the name a run's record uses.
 */
export const SETTING_LAYERS = Object.freeze(["default", "server", "workspace", "project", "client", "fluxnode", "run"] as const);
