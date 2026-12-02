/**
 * When the judge runs, after the type and the developer's check: `auto` only when
 * there is no check, `always`, or `off`.
 */
export const FLUXNODE_JUDGE_MODES = Object.freeze(["auto", "always", "off"] as const);

export type FluxNodeJudgeMode = (typeof FLUXNODE_JUDGE_MODES)[number];
