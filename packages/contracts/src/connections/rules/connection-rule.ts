import { z } from "zod";
import { factRuleSchema } from "./fact-rule.ts";
import { methodRuleSchema } from "./method-rule.ts";
import { transitionRuleSchema } from "./transition-rule.ts";

export const connectionRuleSchema = z.discriminatedUnion("kind", [
  factRuleSchema,
  transitionRuleSchema,
  methodRuleSchema
]);

export type ConnectionRule = z.infer<typeof connectionRuleSchema>;
