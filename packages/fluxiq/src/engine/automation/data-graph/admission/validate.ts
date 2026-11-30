import { parseResultDataGraphV1, type ResultDataGraphV1, type ResultDataGraphIssue } from "../../../../flows/executable/result-data-graph/index.ts";
import { freezeAutomationStudioDatasetCaptureData } from "../../records/source/index.ts";
import { admitResultDataGraph } from "./graph.ts";

/** The same closed, side-effect-free admission for edit, load, preflight and run; never resolves sources. */
export function validateResultDataGraphV1(input: unknown): { ok: true; value: ResultDataGraphV1 } | { ok: false; issues: ResultDataGraphIssue[] } {
  const parsed = parseResultDataGraphV1(input);
  if (!parsed.ok) return parsed;
  const issues = admitResultDataGraph(parsed.value);
  return issues.length ? { ok: false, issues } : { ok: true, value: freezeAutomationStudioDatasetCaptureData(parsed.value) };
}
