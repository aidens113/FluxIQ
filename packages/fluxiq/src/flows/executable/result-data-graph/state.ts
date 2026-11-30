import type { ResultDataGraphV1 } from "./graph.ts";

/** The host issues revision/digest; model-supplied values never grant source or execution authority. */
export type ResultDataGraphStateV1 = { version: 1; revision: number; digest: string; value: ResultDataGraphV1 | null };
