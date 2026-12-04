import { environmentHeldValues, environmentSecretValues, type EnvironmentHeldValues } from "@fluxiq/contracts/environment-nodes";

/**
 * What a client's own words (its message, its code, a failure's words) are
 * screened against before anyone reads them: every value of an attribute a node
 * in `seen` marks secret (the views a call saw and the answers' payloads), and
 * `given`, what a person gave as a secret input (`environmentGivenSecrets`). A
 * value the environment only does not show is no secret, and is never searched
 * for: it reaches a model in no view and no record to begin with.
 *
 * Only `seen` and `given` are read: the values of another session or an earlier
 * call hold nothing here, and nothing is kept from one call to the next. A
 * secret a client sent through the gateway was dropped at its door, and the
 * door screened that message's own words for it first
 * (`client-gateway/service/inbound-secrets/`); here it is held where a value
 * reached Core by another way, and where a person gave it.
 */
export function environmentClientHeldValues(seen: readonly unknown[], given: readonly unknown[] = []): EnvironmentHeldValues {
  return environmentHeldValues([...environmentSecretValues(seen), ...given]);
}
