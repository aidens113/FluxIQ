// How an offline-engine pass went: recordings that passed, failed or did not cover the change, and a verdict in words.

import { z } from "zod";
import { fluxNodeFieldSchemas } from "../../fields/index.ts";

export const fluxNodeOfflineOutcomeSchema = z
  .object({ passed: fluxNodeFieldSchemas.count, failed: fluxNodeFieldSchemas.count, notCovered: fluxNodeFieldSchemas.count, verdict: fluxNodeFieldSchemas.shortText })
  .strict();

export type FluxNodeOfflineOutcome = z.infer<typeof fluxNodeOfflineOutcomeSchema>;
