import { z } from "zod";
import type { FluxNodeTextOverride } from "../../../fluxnode/overrides/index.ts";
import { overrideTextSchema } from "./override-text.ts";

/** A map from prompt section or tool id to one entry: append, replace, or `default` (undo a lower layer's entry). */
export function textOverridesSchema(appendMax: number, replaceMax: number): z.ZodType<Record<string, FluxNodeTextOverride>> {
  const entry = z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("append"), text: overrideTextSchema(appendMax) }).strict(),
    z.object({ mode: z.literal("replace"), text: overrideTextSchema(replaceMax) }).strict(),
    z.object({ mode: z.literal("default") }).strict()
  ]);
  return z.record(z.string().regex(/^[a-z0-9_.:-]{1,200}$/iu), entry);
}
