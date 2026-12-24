import { serializeCanonicalJson } from "@fluxiq/contracts/connections";
import type {
  ConditionClause,
  FactAtom,
  FactTerm,
  TransitionActionSpec,
  TransitionExpectation
} from "@fluxiq/contracts/connections";
import { compareCodeUnits } from "./ranking.ts";

const SINGLE_SECRET_TOKENS = new Set<string>([
  "secret",
  "secrets",
  "passwd",
  "pwd",
  "passcode",
  "passphrase",
  "pin",
  "token",
  "tokens",
  "credential",
  "credentials",
  "cvv",
  "cvc",
  "ssn",
  "otp",
  "totp",
  "bearer",
  "apikey",
  "privatekey"
]);

const SECRET_TOKEN_PAIRS = new Set<string>([
  "api:key",
  "private:key",
  "access:key",
  "auth:key",
  "signing:key",
  "encryption:key",
  "card:number",
  "account:number",
  "routing:number",
  "mfa:code",
  "recovery:code"
]);

function tokenizeAttributeName(name: string): string[] {
  const splitCamel = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2");
  return splitCamel
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 0);
}

/** Detects whether an attribute name matches a secret or credential naming pattern. */
export function isSecretAttributeName(attributeName: string): boolean {
  const tokens = tokenizeAttributeName(attributeName);
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === undefined) continue;
    if (SINGLE_SECRET_TOKENS.has(token)) {
      return true;
    }
    const nextToken = tokens[index + 1];
    if (nextToken !== undefined && SECRET_TOKEN_PAIRS.has(`${token}:${nextToken}`)) {
      return true;
    }
  }
  return false;
}

function eraseVariablesInTerm(term: FactTerm): unknown {
  if (term.kind === "variable") {
    return { kind: "variable", valueType: term.valueType ?? null };
  }
  return term;
}

function clauseSortKey(clause: ConditionClause): string {
  return serializeCanonicalJson({
    predicate: clause.atom.predicate,
    expectedTruth: clause.expectedTruth ?? "true",
    args: clause.atom.args.map(eraseVariablesInTerm)
  });
}

function remapTerm(term: FactTerm, varMap: Map<string, string>): FactTerm {
  if (term.kind !== "variable") return term;
  let canonicalName = varMap.get(term.name);
  if (canonicalName === undefined) {
    canonicalName = `?v${String(varMap.size)}`;
    varMap.set(term.name, canonicalName);
  }
  return {
    kind: "variable",
    name: canonicalName,
    ...(term.valueType !== undefined ? { valueType: term.valueType } : {})
  };
}

function remapAtom(atom: FactAtom, varMap: Map<string, string>): FactAtom {
  return {
    predicate: atom.predicate,
    args: atom.args.map((arg) => remapTerm(arg, varMap))
  };
}

export type NormalizedConditions = {
  readonly signature: string;
  readonly variableMap: Map<string, string>;
};

/**
 * Produces an order-independent, alpha-normalized canonical signature over a list of `when` clauses,
 * along with the variable-renaming map so `do` and `expect` can be normalized consistently.
 */
export function normalizeConditionClauses(clauses: readonly ConditionClause[]): NormalizedConditions {
  const sorted = [...clauses].sort((left, right) => {
    const erasedCmp = compareCodeUnits(clauseSortKey(left), clauseSortKey(right));
    if (erasedCmp !== 0) return erasedCmp;
    return compareCodeUnits(serializeCanonicalJson(left), serializeCanonicalJson(right));
  });

  const variableMap = new Map<string, string>();
  const normalized = sorted.map((clause) => ({
    expectedTruth: clause.expectedTruth ?? "true",
    atom: remapAtom(clause.atom, variableMap)
  }));

  return {
    signature: serializeCanonicalJson(normalized),
    variableMap
  };
}

/** Normalizes a TransitionActionSpec using the variable map produced by `normalizeConditionClauses`. */
export function normalizeTransitionActionSignature(
  actionSpec: TransitionActionSpec,
  variableMap: Map<string, string>
): string {
  const normalizedParams: Record<string, FactTerm> | undefined =
    actionSpec.params !== undefined
      ? Object.fromEntries(
          Object.keys(actionSpec.params)
            .sort(compareCodeUnits)
            .map((key) => {
              const value = actionSpec.params?.[key];
              return [key, value !== undefined ? remapTerm(value, variableMap) : { kind: "literal", value: null }];
            })
        )
      : undefined;

  return serializeCanonicalJson({
    action: actionSpec.action,
    target: actionSpec.target !== undefined ? remapTerm(actionSpec.target, variableMap) : null,
    params: normalizedParams ?? null
  });
}

function normalizeSingleExpectation(
  expectation: TransitionExpectation,
  variableMap: Map<string, string>
): unknown {
  switch (expectation.kind) {
    case "fact":
      return {
        kind: "fact",
        atom: remapAtom(expectation.atom, variableMap),
        truth: expectation.truth ?? "true"
      };
    case "node_added":
      return {
        kind: "node_added",
        nodeVar:
          expectation.nodeVar !== undefined
            ? remapTerm({ kind: "variable", name: expectation.nodeVar }, variableMap)
            : null,
        nodePattern:
          expectation.nodePattern !== undefined
            ? remapAtom(expectation.nodePattern, variableMap)
            : null
      };
    case "node_removed":
      return {
        kind: "node_removed",
        target: remapTerm(expectation.target, variableMap)
      };
    case "attr_changed":
      return {
        kind: "attr_changed",
        target: remapTerm(expectation.target, variableMap),
        attribute: expectation.attribute,
        expectedValue:
          expectation.expectedValue !== undefined
            ? remapTerm(expectation.expectedValue, variableMap)
            : null
      };
    case "context_changed":
      return {
        kind: "context_changed",
        field: expectation.field,
        expectedValue:
          expectation.expectedValue !== undefined
            ? remapTerm(expectation.expectedValue, variableMap)
            : null
      };
    case "data_returned":
      return {
        kind: "data_returned",
        key: expectation.key ?? null,
        valueVar:
          expectation.valueVar !== undefined
            ? remapTerm({ kind: "variable", name: expectation.valueVar }, variableMap)
            : null
      };
  }
}

/** Normalizes a TransitionRule's `expect` array canonically under the given variable map. */
export function normalizeTransitionExpectationsSignature(
  expectations: readonly TransitionExpectation[],
  variableMap: Map<string, string>
): string {
  const serialized = expectations
    .map((exp) => serializeCanonicalJson(normalizeSingleExpectation(exp, variableMap)))
    .sort(compareCodeUnits);
  return serializeCanonicalJson(serialized);
}
