import { z } from "zod";

/** A finite path program. Descendants includes the current value in depth-first pre-order. */
export const dataJsonPathSchema = z.array(z.union([
  z.object({ key: z.string() }).strict(),
  z.object({ index: z.number().int().nonnegative() }).strict(),
  z.object({ each: z.literal(true) }).strict(),
  z.object({ descendants: z.literal(true) }).strict()
])).max(256);

export type DataJsonPath = z.infer<typeof dataJsonPathSchema>;
