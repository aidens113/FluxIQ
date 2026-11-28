import type { DataLineage } from "@fluxiq/contracts/fluxnode";
import type { JsonObject } from "../../../../core/index.ts";

/** Complete private data and its contributing lineage; never a presentation preview. */
export type ProcessingRecord = { data: JsonObject; lineage: DataLineage[] };
