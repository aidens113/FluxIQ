import { formatJsonPointer, type FluxNodeIssue } from "@fluxiq/contracts/fluxnode";
import type { JsonObject } from "../../../../../core/index.ts";
import { fluxNodeFitsKept } from "./fits-kept.ts";
import { fluxNodeInputsWithheld } from "./inputs-withheld.ts";

/**
 * A resumed run's inputs when the record it was read back from withheld some of them (`../run-store/record.ts`): the
 * record's inputs with each withheld one (`./inputs-withheld.ts`) put back from `given`, the resume's `secretInputs`.
 *
 * Only those are taken, and every one of them must be given again, the same as it was but for its secret values
 * (`./fits-kept.ts`): a resume carries on what the run was asked to do, and never changes it. Each issue is at its
 * pointer under `/secretInputs` and holds no value. The whole is then checked as a new run's inputs are, by the caller
 * (`../create-fluxnode-service.ts`).
 */
export function fluxNodeResumeInputs(kept: JsonObject, given: JsonObject): { inputs: JsonObject } | { issues: FluxNodeIssue[] } {
  const wanted = fluxNodeInputsWithheld(kept);
  const issues: FluxNodeIssue[] = [];
  const issue = (name: string, code: string, message: string): void => {
    issues.push({ path: formatJsonPointer(["secretInputs", name]), code: `resume.${code}`, message });
  };
  for (const name of Object.keys(given)) {
    if (!wanted.includes(name)) issue(name, "secret_input_unknown", `This run does not need "${name}" again, so leave it out of secretInputs.`);
  }
  for (const name of wanted) {
    if (!Object.hasOwn(given, name)) issue(name, "secret_input_missing", `Give the input "${name}" again to carry this run on.`);
    else if (!fluxNodeFitsKept(kept[name]!, given[name]!)) issue(name, "secret_input_changed", `Give the input "${name}" as it was when this run started. Only its secret values may differ.`);
  }
  if (issues.length) return { issues };
  const inputs: JsonObject = structuredClone(kept);
  for (const name of wanted) inputs[name] = structuredClone(given[name]!);
  return { inputs };
}
