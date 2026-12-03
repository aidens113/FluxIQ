/**
 * How a run starts: `auto` replays the learned Flow, repairs it, and explores on when
 * repair cannot fix it; `explore` starts fresh while keeping the old Flow. Replay
 * only is a budget of 0, not a mode.
 */
export const FLUXNODE_RUN_MODES = Object.freeze(["auto", "explore"] as const);

export type FluxNodeRunMode = (typeof FLUXNODE_RUN_MODES)[number];
