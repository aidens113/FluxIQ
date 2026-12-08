// The engine process's one registry of in-process handlers, which a self-hosted operator's module
// registers into and every decorated parking port reads.
//
// Kept on `globalThis` under a registered symbol, as the run settings frame is, so a second copy of
// this module in the same process (two bundles of one package) still shares one registry.

import { automationStudioNeedHandlerRegistry, type AutomationStudioNeedHandlerRegistry } from "./registry.ts";

const REGISTRY = Symbol.for("fluxiq.automation-studio.need-handlers");

type Holder = typeof globalThis & { [REGISTRY]?: AutomationStudioNeedHandlerRegistry };

/** This process's in-process handlers. */
export function automationStudioProcessNeedHandlers(): AutomationStudioNeedHandlerRegistry {
  const holder = globalThis as Holder;
  return (holder[REGISTRY] ??= automationStudioNeedHandlerRegistry());
}
