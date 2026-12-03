// The settings a connected client holds for every run it starts (interface I-7, client
// layer). The SDK sends them on each run as the request's `context.clientSettings`; the
// server's resolver places them above the panel's and below a FluxNode's own options.
//
// They take every behaviour setting a client may set (settings plan, E1), in the same nested
// shape a FluxNode's `options` and `overrides` take, merged into one object, plus
// `startingHumanness` (whose per-run carrier is `context.humanness`). Each value is checked by
// its registry entry; an access or server setting, or one only the panel may set, is refused by
// name (`settings.not_at_layer`), and override text gets the overrides' named refusals.

import { z } from "zod";
import type { FluxNodeOverrides } from "../fluxnode/overrides/index.ts";
import type { FluxNodeOptions } from "../fluxnode/spec/index.ts";
import { checkSettingsAtLayer, nestSettingsValues, SETTINGS_REGISTRY } from "../settings/index.ts";

/**
 * Every behaviour setting a client may set: the FluxNode options (`recordings`, `offlineEngine`,
 * `budgetUsd`, `judge`, ...), the override groups (`prompts`, `deadlines`, `retryWaits`, ...),
 * and `startingHumanness`. An absent field says nothing, and lower layers decide.
 */
export type FluxIQClientSettings = FluxNodeOptions & FluxNodeOverrides & { startingHumanness?: number };

/** The client settings, strict: unknown keys and keys a client may not set are refused, each by name. */
export const fluxIQClientSettingsSchema = z.unknown().transform((value, context): FluxIQClientSettings => {
  const checked = checkSettingsAtLayer({ registry: SETTINGS_REGISTRY, layer: "client", values: value });
  for (const issue of checked.issues) context.addIssue({ code: z.ZodIssueCode.custom, path: [...issue.path], message: issue.message, params: { code: issue.code } });
  return checked.issues.length === 0 ? (nestSettingsValues(checked.values) as FluxIQClientSettings) : z.NEVER;
}) as unknown as z.ZodType<FluxIQClientSettings, z.ZodTypeDef, FluxIQClientSettings>;
