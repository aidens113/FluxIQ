import type { AutomationStudioNeedHandlerFactory } from "../types.ts";
import { automationStudioHttpNeedHandler } from "./need-handler.ts";
import type { AutomationStudioHttpNeedHandlerDeps } from "./types.ts";

/** The factory the handler chain registers: it serves `use: "http"` registrations and leaves every other `use` to the next factory. */
export function automationStudioHttpNeedHandlerFactory(deps: AutomationStudioHttpNeedHandlerDeps): AutomationStudioNeedHandlerFactory {
  return (id, registration) => (registration.use === "http" ? automationStudioHttpNeedHandler(id, registration, deps) : undefined);
}
