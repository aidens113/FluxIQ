import { copyAutomationStudioRecordJson } from "@fluxiq/contracts/records";
import type { ResultDataGraphIssue, ResultDataGraphStateV1 } from "../../../../flows/executable/result-data-graph/index.ts";
import { resultDataGraphDigest } from "../execution/index.ts";
import { validateResultDataGraphV1 } from "../admission/index.ts";
import { freezeAutomationStudioDatasetCaptureData } from "../../records/source/index.ts";

/** Read held-null as a real state; only absence outside this parser means initial legacy revision zero. */
export function parseResultDataGraphStateV1(input: unknown): { ok: true; value: ResultDataGraphStateV1 } | { ok: false; issues: ResultDataGraphIssue[] } {
  const invalid = { ok: false as const, issues: [{ code: "data_graph.invalid_state", path: [] }] };
  let raw: ReturnType<typeof copyAutomationStudioRecordJson>;
  try { raw = copyAutomationStudioRecordJson(input); }
  catch { return invalid; }
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).length !== 4 || !["version", "revision", "digest", "value"].every(key => Object.hasOwn(raw, key))
    || raw.version !== 1 || typeof raw.revision !== "number" || !Number.isSafeInteger(raw.revision) || raw.revision < 1 || typeof raw.digest !== "string") return invalid;
  const parsed = raw.value === null ? { ok: true as const, value: null } : validateResultDataGraphV1(raw.value);
  if (!parsed.ok || raw.digest !== resultDataGraphDigest(parsed.value)) return invalid;
  return { ok: true, value: freezeAutomationStudioDatasetCaptureData({ version: 1 as const, revision: raw.revision, digest: raw.digest, value: parsed.value }) };
}
