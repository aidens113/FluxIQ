// Overrides after the declaration and a run's own are merged: no `default` or `off` entries are
// left, and every group is present but `handlers`, which is present only when an entry survives,
// so overrides that name no handler keep the digest they always had.

import type { NeedHandlerRegistration } from "./handlers/index.ts";
import type { FluxNodeOverrides } from "./schema.ts";
import type { FluxNodeTextOverride } from "./text-override.ts";

export type FluxNodeResolvedOverrides = {
  prompts: Record<string, Exclude<FluxNodeTextOverride, { mode: "default" }>>;
  judgeCriteria: string[];
  tools: Record<string, Exclude<FluxNodeTextOverride, { mode: "default" }>>;
  models: NonNullable<FluxNodeOverrides["models"]>;
  deadlines: NonNullable<FluxNodeOverrides["deadlines"]>;
  retryWaits: NonNullable<FluxNodeOverrides["retryWaits"]>;
  pace: NonNullable<FluxNodeOverrides["pace"]>;
  handlers?: Record<string, Exclude<NeedHandlerRegistration, { use: "off" }>>;
};
