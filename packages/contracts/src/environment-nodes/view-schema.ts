import { z } from "zod";
import { environmentNodeSchema } from "./node/index.ts";

export const environmentViewSchema = z.object({
  nodes: z.array(environmentNodeSchema),
  settled: z.boolean(),
  context: z.record(z.string()).optional()
});
