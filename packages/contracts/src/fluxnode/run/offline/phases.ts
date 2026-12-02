// The two moments of an offline-engine pass a run reports.

export const FLUXNODE_OFFLINE_PHASES = Object.freeze(["started", "ended"] as const);

export type FluxNodeOfflinePhase = (typeof FLUXNODE_OFFLINE_PHASES)[number];
