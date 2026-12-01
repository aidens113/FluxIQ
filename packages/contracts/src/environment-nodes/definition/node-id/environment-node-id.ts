import { z } from "zod";
import { ENVIRONMENT_NODE_ID_MARK } from "./mark.ts";

/** A zod string for an action parameter that names an environment node. Wrapping it in `.optional()` or `.describe()` keeps it one. */
export function environmentNodeId(): z.ZodType<string> {
  const schema = z.string().describe("an id shown in the current view");
  (schema._def as unknown as Record<symbol, unknown>)[ENVIRONMENT_NODE_ID_MARK] = true;
  return schema;
}
