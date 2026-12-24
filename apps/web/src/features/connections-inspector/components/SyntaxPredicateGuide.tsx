import {
  CORE_PREDICATE_LIST,
  SYNTAX_GLOSSARY,
  type PredicateDefinition
} from "../model";

export type SyntaxPredicateGuideProps = {
  readonly highlightedPredicates?: readonly string[];
  readonly compact?: boolean;
};

/**
 * Collapsible Syntax & Predicate Guide explaining ?name:type variables,
 * literals, 3-valued K3 truth, and the core symbolic predicate dictionary.
 */
export function SyntaxPredicateGuide({
  highlightedPredicates = [],
  compact = false
}: SyntaxPredicateGuideProps) {
  const highlightedSet = new Set(highlightedPredicates);
  const orderedPredicates: readonly PredicateDefinition[] = [
    ...CORE_PREDICATE_LIST.filter((def) => highlightedSet.has(def.predicate)),
    ...CORE_PREDICATE_LIST.filter((def) => !highlightedSet.has(def.predicate))
  ];

  return (
    <details className="ci-guide-details" aria-label="Syntax and predicate guide">
      <summary className="ci-guide-summary">
        <span>Syntax &amp; Predicate Guide</span>
        <span className="ci-pill ci-mono">?var:type · K3 truth · {CORE_PREDICATE_LIST.length} predicates</span>
      </summary>

      <div className={compact ? "ci-guide-body ci-guide-compact" : "ci-guide-body"}>
        <section className="ci-connection-section" aria-label="Symbolic syntax guide">
          <h3 className="ci-filter-label">Symbolic Syntax</h3>
          <ul className="ci-edge-list">
            {SYNTAX_GLOSSARY.map((entry) => (
              <li key={entry.token} className="ci-guide-row">
                <div className="ci-meta-row">
                  <code className="ci-pill ci-pill-accent ci-mono">{entry.token}</code>
                  <strong>{entry.label}</strong>
                </div>
                <p className="ci-subtitle">{entry.explanation}</p>
                <span className="ci-mono ci-guide-example">Example: {entry.example}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="ci-connection-section" aria-label="Predicate dictionary">
          <h3 className="ci-filter-label">Core Predicate Dictionary</h3>
          <ul className={compact ? "ci-edge-list ci-scroll-list" : "ci-edge-list"}>
            {orderedPredicates.map((def) => {
              const isHighlighted = highlightedSet.has(def.predicate);
              return (
                <li
                  key={def.predicate}
                  className={isHighlighted ? "ci-guide-row ci-guide-row-active" : "ci-guide-row"}
                >
                  <div className="ci-meta-row">
                    <code className={isHighlighted ? "ci-pill ci-pill-accent ci-mono" : "ci-pill ci-mono"}>
                      {def.predicate}
                    </code>
                    <span className="ci-pill">{def.category}</span>
                    {isHighlighted ? <span className="ci-pill ci-pill-success">Used here</span> : null}
                  </div>
                  <p className="ci-subtitle">{def.summary}</p>
                  <span className="ci-mono ci-guide-example">{def.signature}</span>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </details>
  );
}
