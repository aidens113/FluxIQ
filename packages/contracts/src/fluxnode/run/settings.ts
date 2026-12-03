// Every effective setting of one run, with the layer that set it (settings plan, "Provenance").
// Prompt, tool and criteria values are recorded as ids, modes and a digest, never their text,
// since the text is already in the spec and the request. A value is never a secret.

import { z } from "zod";
import { SETTING_KEY_PATTERN } from "../../settings/index.ts";
import { fluxNodeFieldSchemas } from "../fields/index.ts";
import { jsonValueSchema } from "../json/index.ts";
import { FLUXNODE_SETTING_SOURCES } from "./setting-sources.ts";

const setBy = z.enum(FLUXNODE_SETTING_SOURCES);
const from = z.string().min(1).max(500);

/**
 * - `value`: the effective value; absent when nothing set it and Core derived it;
 * - `setBy`, `from`: the layer that set it and its source (a file's path, `flow:<id>`);
 * - `via`: the setting whose value stood in because no layer set this one;
 * - `entries`: for a map merged by id, the layer behind each entry;
 * - `applied`: the value the run used instead, when a rule of Core's applied over it, and why.
 */
export const fluxNodeRunSettingSchema = z
  .object({
    value: jsonValueSchema.optional(),
    setBy,
    from: from.optional(),
    via: z.string().regex(SETTING_KEY_PATTERN).optional(),
    entries: z.record(z.object({ setBy, from: from.optional() }).strict()).optional(),
    applied: z.object({ value: jsonValueSchema.optional(), why: fluxNodeFieldSchemas.personText }).strict().optional()
  })
  .strict();

export type FluxNodeRunSetting = z.infer<typeof fluxNodeRunSettingSchema>;

/** Every setting of a run, by key: at most 200. */
export const fluxNodeRunSettingsSchema = z
  .record(z.string().regex(SETTING_KEY_PATTERN, "A setting key is dotted camelCase words, such as deadlines.llmCallMs."), fluxNodeRunSettingSchema)
  .refine((settings) => Object.keys(settings).length <= 200, { message: "A run records at most 200 settings.", params: { code: "run_settings.too_many" } });

export type FluxNodeRunSettings = z.infer<typeof fluxNodeRunSettingsSchema>;
