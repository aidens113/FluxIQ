// In-process handlers: the self-hosted plugin form of a person-needed handler (I4).
//
// A self-hosted engine's operator may load a module that registers a handler here, in the engine's
// own process, beside the `handlers` setting's registrations. Each is offered a need after every
// setting entry, in the order it was registered, and a setting entry of the same id -- `{ use: "off" }`
// included -- takes its place. A hosted engine never loads tenant code, so on one this stays empty.

import { needHandlerDeadlineMsSchema, needHandlersSchema } from "@fluxiq/contracts/fluxnode";
import type { AutomationStudioNeedHandler } from "../types.ts";

/** One registered in-process handler, with how long its turn at a need lasts. */
export type AutomationStudioNeedHandlerPlugin = { handler: AutomationStudioNeedHandler; deadlineMs: number };

export type AutomationStudioNeedHandlerRegistry = {
  /** Adds a handler; returns the way to remove it. Refuses an unreadable id, a taken id or a deadline out of bounds. */
  register(handler: AutomationStudioNeedHandler, options: { deadlineMs: number }): () => void;
  /** The registered handlers, in the order they were registered. */
  list(): readonly AutomationStudioNeedHandlerPlugin[];
};

export function automationStudioNeedHandlerRegistry(): AutomationStudioNeedHandlerRegistry {
  const plugins: AutomationStudioNeedHandlerPlugin[] = [];
  return {
    register(handler, options) {
      // The setting's own id rule, so an id is valid in one place exactly when it is in the other.
      if (!needHandlersSchema.safeParse({ [handler.id]: { use: "off" } }).success) throw new Error(`"${handler.id}" is not a handler id: a letter or digit, then letters, digits, ".", "_" and "-", at most 64, and never "person".`);
      if (plugins.some((plugin) => plugin.handler.id === handler.id)) throw new Error(`A handler "${handler.id}" is already registered.`);
      const deadlineMs = options.deadlineMs;
      // The `handlers` setting's own deadline rule, so a plugin's turn is held to what an entry's is.
      if (!needHandlerDeadlineMsSchema.safeParse(deadlineMs).success) throw new Error("A handler's deadline is a whole number of milliseconds, from one second to a week.");
      const plugin: AutomationStudioNeedHandlerPlugin = { handler, deadlineMs };
      plugins.push(plugin);
      return () => {
        const at = plugins.indexOf(plugin);
        if (at >= 0) plugins.splice(at, 1);
      };
    },
    list: () => [...plugins]
  };
}
