import type { JsonPrimitive } from "../../../../core/index.ts";

/** Rows as the model may read them, written one at a time: the column ids, how many rows there are in all, and one row's cells in the columns' order. */
export type EnvironmentRowTable = { columns: readonly string[]; total: number; cells(index: number): JsonPrimitive[] };
