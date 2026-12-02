// Where an exploration may go: the scope policy and its check. The budget and ledger a run's recovery
// exploration spent from went with `runRuntimeSession` (t1114 B8b).

/**
 * Where an exploration may go.
 *
 * `same_scope` keeps it where the run already is. `allowlist` names the places
 * it may also reach. Both sides are opaque to Core: the domain supplies the
 * strings and calls `automationStudioExplorationScopeAllows` to compare them,
 * so a domain with no pages and no origins expresses its own idea of "where"
 * in exactly this policy.
 */
export type AutomationStudioExplorationScopePolicy =
  | { kind: "same_scope" }
  | { kind: "allowlist"; scopes: readonly string[] };

/**
 * Whether the policy lets this exploration reach that scope.
 *
 * Fails closed in both directions that matter: an unknown current scope under
 * `same_scope` refuses, because "we do not know where we are" is not a licence
 * to go anywhere, and an empty allowlist refuses everything rather than
 * everything-because-nothing-was-listed. Both are the silent-no-protection
 * shape this plan keeps finding.
 */
export function automationStudioExplorationScopeAllows(
  policy: AutomationStudioExplorationScopePolicy,
  input: { currentScope?: string; requestedScope: string }
): boolean {
  if (typeof input.requestedScope !== "string" || !input.requestedScope.length) return false;
  if (policy.kind === "allowlist") return policy.scopes.includes(input.requestedScope);
  return typeof input.currentScope === "string" && input.currentScope.length > 0 && input.currentScope === input.requestedScope;
}
