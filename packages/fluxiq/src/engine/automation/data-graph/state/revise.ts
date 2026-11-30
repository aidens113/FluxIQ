import type { ResultDataGraphIssue, ResultDataGraphStateV1, ResultDataGraphV1 } from "../../../../flows/executable/result-data-graph/index.ts";
import { resultDataGraphDigest } from "../execution/index.ts";
import { validateResultDataGraphV1 } from "../admission/index.ts";
import { freezeAutomationStudioDatasetCaptureData } from "../../records/source/index.ts";
import { parseResultDataGraphStateV1 } from "./parse.ts";

/** A clear retains a monotonic host revision; old expectedRevision can never match a recreated graph. */
export function reviseResultDataGraphState(input: { current: ResultDataGraphStateV1 | undefined; expectedRevision: number; value: ResultDataGraphV1 | null }): { ok: true; value: ResultDataGraphStateV1 } | { ok: false; issues: ResultDataGraphIssue[] } {
  const fail = (code: string) => ({ ok: false as const, issues: [{ code: "data_graph." + code, path: [] }] });
  const current = input.current === undefined ? undefined : parseResultDataGraphStateV1(input.current);
  if (current && !current.ok) return current;
  const revision = current?.ok ? current.value.revision : 0;
  if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision !== revision) return fail("revision_conflict");
  if (revision === Number.MAX_SAFE_INTEGER) return fail("revision_exhausted");
  const next = input.value === null ? { ok: true as const, value: null } : validateResultDataGraphV1(input.value);
  if (!next.ok) return next;
  return { ok: true, value: freezeAutomationStudioDatasetCaptureData({ version: 1 as const, revision: revision + 1, digest: resultDataGraphDigest(next.value), value: next.value }) };
}
