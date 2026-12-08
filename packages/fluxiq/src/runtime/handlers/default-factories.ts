// The factories this engine turns `handlers` setting registrations into handlers with (I4).
//
// A registration names a `use`; a factory serves it. Core's first-party `http` factory needs what
// only the engine holds (how to open a named secret, its open hand-offs, its own public origin),
// so the engine binds its factories once at start, beside the callback listener that shares the
// same hand-offs. Until it does, no factory serves a registration and the chain records each one
// as unavailable: the person is still asked, exactly as with no handlers.

import type { AutomationStudioNeedHandlerFactory } from "./types.ts";

let bound: readonly AutomationStudioNeedHandlerFactory[] = Object.freeze([]);

/** The process's bound factories, and how the engine binds them. */
export const automationStudioNeedHandlerFactories = Object.freeze({
  /** Replaces the bound factories; the first that serves a registration wins. */
  bind(factories: readonly AutomationStudioNeedHandlerFactory[]): void {
    bound = Object.freeze([...factories]);
  },
  /** The factories bound now; empty until the engine binds any. */
  current(): readonly AutomationStudioNeedHandlerFactory[] {
    return bound;
  }
});
