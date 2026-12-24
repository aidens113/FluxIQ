import { z } from "zod";
import { factTermSchema } from "./fact-term.ts";

export const factAtomSchema = z
  .object({
    predicate: z.string().min(1),
    args: z.array(factTermSchema).min(1)
  })
  .strict();

export type FactAtom = z.infer<typeof factAtomSchema>;
