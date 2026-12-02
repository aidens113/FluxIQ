import type { AssistantConsequence } from "@fluxiq/contracts/program-api-inputs";

/**
 * Endpoints whose assistant consequence the derivation rules get wrong, keyed
 * `<programId>/<endpoint>`. This is the one overrides table; an explicit
 * `consequence` on a registration's `assistant` declaration still wins.
 *
 * - `revoke-client-trust` is `authoring` (revoking must never wait behind a
 *   prompt) but it changes who may act, so it is `security`.
 *
 * No run is listed: every run is a FluxNode run, and no program endpoint
 * starts one (t1114). A `per-call` value stays possible for a registration
 * that declares it.
 */
export const ASSISTANT_CONSEQUENCE_OVERRIDES: Readonly<Record<string, AssistantConsequence | "per-call">> = Object.freeze({
  "automation-studio/revoke-client-trust": "security"
});
