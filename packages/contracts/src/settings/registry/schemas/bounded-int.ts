import { z } from "zod";

/** An integer from `min` to `max`, inclusive. */
export function boundedIntSchema(min: number, max: number): z.ZodNumber {
  return z.number().int().min(min).max(max);
}
