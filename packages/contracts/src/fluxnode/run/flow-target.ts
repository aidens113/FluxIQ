// "Run this Flow" (t1114 B13 follow-up): a run request that names an existing Flow of its home project rather than a
// FluxNode. Core resolves the Flow's FluxNode, one way for every client (the panel's Run, the extension's automations,
// the chat): the FluxNode the Flow says it is, else one registered from the Flow's goal and the start its task kept.

import { z } from "zod";
import { fluxNodeFieldSchemas } from "../fields/index.ts";
import { FLUXNODE_SPEC_LIMITS } from "../spec/index.ts";

const NO_CONTROL = /^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/u;

/**
 * - `flowId`: the Flow, in the project `context.home` names;
 * - `start`: where to begin when the Flow's task keeps no start of its own (a Flow never run as a task); a start the
 *   task kept wins, so the same Flow always begins where its task does.
 */
export const fluxNodeRunFlowSchema = z
  .object({
    flowId: fluxNodeFieldSchemas.id,
    start: z.string().trim().min(1).max(FLUXNODE_SPEC_LIMITS.startMaxLength).regex(NO_CONTROL, "no control characters").optional()
  })
  .strict();

export type FluxNodeRunFlow = z.infer<typeof fluxNodeRunFlowSchema>;
