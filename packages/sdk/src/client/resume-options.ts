import type { RunOptions } from "./run-types.ts";

/**
 * What a resume takes: a resumed run keeps its first options, overrides and context, so `overrides` and `context` are
 * not offered. `addBudgetUsd` raises the run's budget by that many dollars as it carries on.
 */
export type ResumeOptions = Omit<RunOptions, "overrides" | "context"> & { addBudgetUsd?: number };
