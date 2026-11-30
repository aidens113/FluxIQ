import type { JsonObject } from "../../../../core/index.ts";
import type { ResultDataGraphV1 } from "../../../../flows/executable/result-data-graph/index.ts";
import type { ResultDataGraphSourceResolver } from "./source/index.ts";

export type ResultDataGraphRunInput = { value: ResultDataGraphV1; revision: number; runId: string; resolveSource: ResultDataGraphSourceResolver; inputs?: JsonObject; referenceNow?: number; signal?: AbortSignal; maxSteps?: number };
