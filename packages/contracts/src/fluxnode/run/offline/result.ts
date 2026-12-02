// What the offline engine did in a run, and the settings that decided it.

import { z } from "zod";
import { fluxNodeFieldSchemas } from "../../fields/index.ts";
import { FLUXNODE_SETTING_SOURCES } from "../setting-sources.ts";

const setting = z.object({ value: z.boolean(), setBy: z.enum(FLUXNODE_SETTING_SOURCES) }).strict();

/**
 * - `ran`: whether the offline engine ran at all;
 * - `verdict`, `note`: its verdict and a sentence for the person;
 * - `passed`, `failed`, `notCovered`: counts of recordings by outcome;
 * - `settings`: the value each setting had and which level set it.
 */
export const fluxNodeRunOfflineSchema = z
  .object({
    ran: z.boolean(),
    verdict: fluxNodeFieldSchemas.shortText.optional(),
    passed: fluxNodeFieldSchemas.count,
    failed: fluxNodeFieldSchemas.count,
    notCovered: fluxNodeFieldSchemas.count,
    note: fluxNodeFieldSchemas.personText.optional(),
    settings: z.object({ recordings: setting, offlineEngine: setting }).strict()
  })
  .strict();

export type FluxNodeRunOffline = z.infer<typeof fluxNodeRunOfflineSchema>;
