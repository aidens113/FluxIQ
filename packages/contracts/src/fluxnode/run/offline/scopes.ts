// What an offline-engine pass covers: the whole draft after it is written, or one tool.

export const FLUXNODE_OFFLINE_SCOPES = Object.freeze(["after_draft", "tool"] as const);

export type FluxNodeOfflineScope = (typeof FLUXNODE_OFFLINE_SCOPES)[number];
