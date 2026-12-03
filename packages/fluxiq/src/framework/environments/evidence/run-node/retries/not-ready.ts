import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";

/** The refusals of a call whose client may yet come to stand as it needs: nothing was done, and waiting may change them. Every other refusal stands however long is waited. */
const WAITED_FOR: Readonly<Record<string, Pick<AutomationStudioFailureRecord, "category" | "transient">>> = Object.freeze({
  "environment.no_client": { category: "unexpected_state", transient: true },
  "environment.view_not_settled": { category: "unexpected_state", transient: true },
  "environment.action_not_offered": { category: "unexpected_state" },
  "environment.target_not_found": { category: "target_not_found" },
  "environment.target_ambiguous": { category: "target_ambiguous" }
});

/** A refusal made before anything was sent, as Core reads it, for its retries and for whoever reads the answer; nothing for one that waiting cannot change. */
export function environmentNotReadyFailure(code: string): AutomationStudioFailureRecord | undefined {
  const waited = Object.hasOwn(WAITED_FOR, code) ? WAITED_FOR[code] : undefined;
  return waited === undefined ? undefined : { ...waited, code, retryable: true, stage: "target_resolution", effect: "unacted", certainNoEffect: true };
}
