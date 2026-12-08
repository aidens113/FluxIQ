// The handlers one need is offered to, in order (I4).
//
// First the `handlers` setting's entries: the most specific layer first (a run's before a
// FluxNode's, before a client's, a project's, a workspace's, the server file's and Core's default),
// then by `order` within a layer (none counts as 0), then by id. Each becomes a handler through the
// first factory that serves its `use`; one no factory serves stays in the list without a handler,
// so the record says it was unavailable. Then the in-process handlers, in the order they were
// registered, unless a setting entry has the same id -- `{ use: "off" }` included, which is how a
// layer turns a plugin off. The person is not an entry and always comes last.
//
// A value is checked where it enters a layer; an entry that still cannot be read is left out
// rather than failing the question, and so is a factory that throws.

import type { NeedHandlerRegistration, NeedKind } from "@fluxiq/contracts/fluxnode";
import { needHandlersSchema } from "@fluxiq/contracts/fluxnode";
import { SETTING_LAYERS, type ResolvedSetting, type SettingLayer } from "@fluxiq/contracts/settings";
import type { AutomationStudioNeedHandlerRegistry } from "../registry/index.ts";
import type { AutomationStudioNeedHandler, AutomationStudioNeedHandlerFactory } from "../types.ts";
import type { AutomationStudioNeedChainEntry } from "./types.ts";

type ActiveRegistration = Exclude<NeedHandlerRegistration, { use: "off" }>;

export function automationStudioNeedChainEntries(input: {
  kind: NeedKind;
  /** The `handlers` setting as the run resolved it, or nothing. */
  setting: ResolvedSetting | undefined;
  factories: readonly AutomationStudioNeedHandlerFactory[];
  registry: AutomationStudioNeedHandlerRegistry;
}): AutomationStudioNeedChainEntry[] {
  const named = new Set<string>();
  const listed: Array<{ id: string; layer: SettingLayer; registration: ActiveRegistration }> = [];
  const value = input.setting?.value;
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    for (const [id, raw] of Object.entries(value as Record<string, unknown>)) {
      const parsed = needHandlersSchema.safeParse({ [id]: raw });
      const registration = parsed.success ? parsed.data[id] : undefined;
      if (!registration) continue;
      named.add(id);
      if (registration.use === "off" || !registration.kinds.includes(input.kind)) continue;
      listed.push({ id, layer: input.setting?.entries?.[id]?.setBy ?? input.setting?.setBy ?? "default", registration });
    }
  }
  listed.sort((a, b) => rank(b.layer) - rank(a.layer) || (a.registration.order ?? 0) - (b.registration.order ?? 0) || compare(a.id, b.id));
  const entries: AutomationStudioNeedChainEntry[] = listed.map(({ id, layer, registration }) => ({
    id,
    level: layer,
    deadlineMs: registration.deadlineMs,
    handler: handlerFor(input.factories, id, registration)
  }));
  for (const plugin of input.registry.list()) {
    if (named.has(plugin.handler.id) || !plugin.handler.kinds.includes(input.kind)) continue;
    entries.push({ id: plugin.handler.id, level: "plugin", deadlineMs: plugin.deadlineMs, handler: plugin.handler });
  }
  return entries;
}

function handlerFor(factories: readonly AutomationStudioNeedHandlerFactory[], id: string, registration: ActiveRegistration): AutomationStudioNeedHandler | undefined {
  for (const factory of factories) {
    try {
      const handler = factory(id, registration);
      if (handler) return handler;
    } catch {
      /* best-effort: a factory that cannot build its handler serves nothing, and the need's record names the handler unavailable */
    }
  }
  return undefined;
}

function rank(layer: SettingLayer): number {
  return SETTING_LAYERS.indexOf(layer);
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
