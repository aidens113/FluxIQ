import { parseResultDataGraphV1, type ResultDataGraphV1 } from "../../../../flows/executable/result-data-graph/index.ts";
import { resultDataGraphHash } from "./hash.ts";

/** Shared host declaration digest; no source values or revision counters enter it. */
export function resultDataGraphDigest(value: ResultDataGraphV1 | null): string {
  const parsed = value === null ? { ok: true as const, value: null } : parseResultDataGraphV1(value);
  if (!parsed.ok) throw new Error("data_graph.invalid_declaration");
  return resultDataGraphHash(parsed.value);
}
