import { lookupPredicateDefinition } from "../model";

export type SymbolicClauseLineProps = {
  readonly plainEnglish: string;
  readonly rawFormula: string;
  readonly predicate?: string;
  readonly indexPrefix?: string;
};

/**
 * Renders one symbolic atom, clause, action, expectation, or step with a
 * crisp plain-English translation first and the raw symbolic formula beneath it,
 * plus hover/inline predicate dictionary definitions.
 */
export function SymbolicClauseLine({
  plainEnglish,
  rawFormula,
  predicate,
  indexPrefix
}: SymbolicClauseLineProps) {
  const def = predicate !== undefined ? lookupPredicateDefinition(predicate) : undefined;
  const syntaxHint = rawFormula.includes("?")
    ? "Variables starting with ? (e.g. ?node:nodeId) bind dynamically during symbolic matching."
    : "Raw symbolic formula";

  return (
    <div className="ci-clause-card">
      <div className="ci-clause-english">
        {indexPrefix !== undefined ? (
          <span className="ci-clause-index">{indexPrefix}</span>
        ) : null}
        <span>{plainEnglish}</span>
      </div>
      <div className="ci-clause-meta">
        <code className="ci-symbolic-raw" title={syntaxHint}>
          {rawFormula}
        </code>
        {def !== undefined ? (
          <span
            className="ci-predicate-chip"
            title={`${def.predicate} (${def.category}): ${def.summary} — Signature: ${def.signature}`}
          >
            {def.category}: {def.summary}
          </span>
        ) : null}
      </div>
    </div>
  );
}
