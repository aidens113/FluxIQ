import type { JsonObject } from "../../../../core/index.ts";

/** Pure kernels receive values, not I/O, clocks, model calls or external state. */
export type ProcessingContext = {
  runId: string;
  flowId?: string | undefined;
  inputs: JsonObject;
  signal?: AbortSignal | undefined;
};
