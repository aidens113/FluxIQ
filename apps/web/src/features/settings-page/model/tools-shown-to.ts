import type { EngineTool } from "./engine-tools";

/** The tools a person may be shown: those that need no action, and those whose action `allowed` holds. */
export function toolsShownTo(tools: readonly EngineTool[], allowed: ReadonlySet<string>): readonly EngineTool[] {
  return tools.filter((tool) => tool.needs === undefined || allowed.has(tool.needs.action));
}
