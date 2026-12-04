import type { JsonObject } from "@fluxiq/contracts/core";
import type { RunOptions } from "./run-types.ts";

/**
 * What a resume takes: a resumed run keeps its first options, overrides and context, so `overrides` and `context` are
 * not offered. `addBudgetUsd` raises the run's budget by that many dollars as it carries on.
 *
 * `secretInputs` gives the run its secret inputs (`secret()`) again. Core never keeps them, so a run read back after the
 * engine restarted goes on only once they are given again (its result lists them in `secretInputsNeeded`, and one that
 * waits for a person says so in its `waitingFor`); a resume without them is refused in those words and the run keeps waiting. Give every input a secret was in, as the run
 * was given it, and no other: the secret inputs, and for a pipeline the input its secrets were read from, such as its
 * rows. A run the engine still holds takes none.
 */
export type ResumeOptions = Omit<RunOptions, "overrides" | "context"> & { addBudgetUsd?: number; secretInputs?: JsonObject };
