import { isJsonObject } from "@fluxiq/contracts/fluxnode";
import type { JsonValue } from "../../../../core/index.ts";
import type { ProcessingRecord } from "../processing/index.ts";

/** The records a pipeline node was handed on a port: a list of `{ data, lineage }`, or nothing for a list that is none. */
export function pipelineNodeRecords(value: JsonValue | undefined): ProcessingRecord[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const records: ProcessingRecord[] = [];
  for (const item of value) {
    if (!isJsonObject(item) || !isJsonObject(item["data"]) || !Array.isArray(item["lineage"])) return undefined;
    records.push({ data: item["data"], lineage: item["lineage"] as unknown as ProcessingRecord["lineage"] });
  }
  return records;
}
