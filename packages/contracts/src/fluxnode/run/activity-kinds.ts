// The kinds of activity row a run reports to a person, as the `activity` event carries them.

/** What an activity row is: a thought, a tool call, a step, a check, a question, a note, a recovery, a status change or a project change. */
export const FLUXNODE_ACTIVITY_KINDS = Object.freeze(["thought", "tool", "step", "check", "ask", "note", "recovery", "status", "project"] as const);

export type FluxNodeActivityKind = (typeof FLUXNODE_ACTIVITY_KINDS)[number];
