/**
 * Steps in a row a run may take without getting anywhere before its step fails
 * and the Flow goes to repair: the user's rule (2026-10-02), "if it keeps looping
 * back to the same step and not progressing ENOUGH TIMES, it should count as
 * failed". It counts only steps since the run last progressed
 * (`./frame-progress.ts`), so a Flow of any length, and a list or a loop of any
 * length that gets somewhere, runs whole. It was once the whole run's ceiling,
 * which cut a longer Flow short (t1131).
 */
export const AUTOMATION_STUDIO_MAX_STEPS_WITHOUT_PROGRESS = 250;
