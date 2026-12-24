import { z } from "zod";

export const POLARITIES = ["positive", "negative", "neutral"] as const;

export const polaritySchema = z.enum(POLARITIES);

export type Polarity = z.infer<typeof polaritySchema>;
