import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";
import type { EnvironmentCallDid } from "./did.ts";

/**
 * The failure of a call that met what only a person can get past, as every path
 * takes it to the person: the client's own record where it is one, else one that
 * keeps what it said of the act. A lasting call that is not known to have done
 * nothing says it may have been made, so it stays on the record while the
 * person is asked and is not made again on a guess.
 */
export function environmentPersonFailure(said: AutomationStudioFailureRecord | undefined, did: EnvironmentCallDid, lasting: boolean): AutomationStudioFailureRecord {
  const effect = lasting ? (did === "nothing" ? "unacted" : "ambiguous") : said?.effect;
  if (said?.category === "user_intervention_required") {
    const { effect: _said, ...record } = said;
    return { ...record, ...(effect === undefined ? {} : { effect }) };
  }
  return { category: "user_intervention_required", code: said?.code ?? "environment.person_needed", retryable: false, ...(effect === undefined ? {} : { effect }) };
}
