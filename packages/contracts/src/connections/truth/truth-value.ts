import { z } from "zod";

export const TRUTH_VALUES = ["true", "false", "unknown"] as const;

export const truthValueSchema = z.enum(TRUTH_VALUES);

export type TruthValue = z.infer<typeof truthValueSchema>;
