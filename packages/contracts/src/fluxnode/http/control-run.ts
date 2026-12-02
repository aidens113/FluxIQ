// POST runs/{runId}/control: a person takes a run over, or hands it back (t1114).

import { z } from "zod";
import { parseWithZod, type FluxNodeParseResult } from "../issue/index.ts";

/** What a person can do with a run's control. */
export const FLUXNODE_RUN_CONTROL_ACTIONS = Object.freeze(["take_over", "hand_back"] as const);

/** The request body. */
export const fluxNodeRunControlSchema = z.object({ action: z.enum(FLUXNODE_RUN_CONTROL_ACTIONS) }).strict();

export type FluxNodeRunControl = z.infer<typeof fluxNodeRunControlSchema>;

/** Parses an untrusted value into a run control request, or every reason it is not one. */
export function parseFluxNodeRunControl(value: unknown): FluxNodeParseResult<FluxNodeRunControl> {
  return parseWithZod(fluxNodeRunControlSchema, value);
}
