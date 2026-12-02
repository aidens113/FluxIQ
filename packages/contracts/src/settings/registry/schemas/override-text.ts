import { z } from "zod";

/** One override text: trimmed, 1 to `max` characters, no control characters but newline and tab. */
export function overrideTextSchema(max: number): z.ZodString {
  return z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/u, "no control characters but newline and tab");
}
