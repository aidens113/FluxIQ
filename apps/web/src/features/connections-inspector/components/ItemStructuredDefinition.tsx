"use client";

import type { InspectorItemPayload } from "fluxiq/connections/inspector";
import {
  buildItemHref,
  formatActionSpec,
  formatConditionClause,
  formatFactAtom,
  formatFactTerm,
  formatMethodStep,
  formatTransitionExpectation
} from "../model";

export type ItemStructuredDefinitionProps = {
  readonly payload: InspectorItemPayload;
};

export function ItemStructuredDefinition({ payload }: ItemStructuredDefinitionProps) {
  switch (payload.kind) {
    case "fact":
      return (
        <section className="ci-card" aria-label="Fact definition">
          <h2 className="ci-section-title">Structured Fact Definition</h2>
          <div className="ci-code-item">
            {formatFactAtom({ predicate: payload.fact.predicate, args: payload.fact.args })}
          </div>
          <div className="ci-kv-grid">
            <div className="ci-metric-box">
              <span className="ci-metric-label">Predicate</span>
              <span className="ci-metric-value">{payload.fact.predicate}</span>
            </div>
            <div className="ci-metric-box">
              <span className="ci-metric-label">Arguments</span>
              <span className="ci-metric-value">
                {payload.fact.args.map(formatFactTerm).join(", ")}
              </span>
            </div>
            {payload.fact.source !== undefined ? (
              <div className="ci-metric-box">
                <span className="ci-metric-label">Source</span>
                <span className="ci-metric-value">{payload.fact.source}</span>
              </div>
            ) : null}
            {payload.fact.license !== undefined ? (
              <div className="ci-metric-box">
                <span className="ci-metric-label">License</span>
                <span className="ci-metric-value">{payload.fact.license}</span>
              </div>
            ) : null}
          </div>
        </section>
      );

    case "concept":
      return (
        <section className="ci-card" aria-label="Concept definition">
          <h2 className="ci-section-title">Concept Taxonomy &amp; Groundings</h2>
          <p className="ci-subtitle">
            {payload.summary ?? `Canonical concept "${payload.concept}" linking taxonomy facts and lexicon groundings.`}
          </p>
          <div>
            <h3 className="ci-filter-label">Related Facts ({payload.relatedFactIds.length})</h3>
            {payload.relatedFactIds.length === 0 ? (
              <p className="ci-empty">No direct taxonomy facts attached.</p>
            ) : (
              <div className="ci-meta-row">
                {payload.relatedFactIds.map((factId) => (
                  <a key={factId} className="ci-pill ci-inline-link ci-mono" href={buildItemHref(factId)}>
                    {factId}
                  </a>
                ))}
              </div>
            )}
          </div>
          <div>
            <h3 className="ci-filter-label">Lexicon Entries ({payload.lexiconEntryIds.length})</h3>
            {payload.lexiconEntryIds.length === 0 ? (
              <p className="ci-empty">No lexicon entries directly ground this concept.</p>
            ) : (
              <div className="ci-meta-row">
                {payload.lexiconEntryIds.map((entryId) => (
                  <a key={entryId} className="ci-pill ci-inline-link ci-mono" href={buildItemHref(entryId)}>
                    {entryId}
                  </a>
                ))}
              </div>
            )}
          </div>
        </section>
      );

    case "lexicon":
      return (
        <section className="ci-card" aria-label="Lexicon entry definition">
          <h2 className="ci-section-title">Lexicon Grounding Definition</h2>
          <div className="ci-meta-row">
            <span className="ci-filter-label">Concept</span>
            <a
              className="ci-pill ci-pill-accent ci-inline-link ci-mono"
              href={buildItemHref(`concept:${payload.entry.concept}`)}
            >
              {payload.entry.concept}
            </a>
            <span className="ci-pill">polarity={payload.entry.polarity}</span>
            {payload.entry.partOfSpeech !== undefined ? (
              <span className="ci-pill">pos={payload.entry.partOfSpeech}</span>
            ) : null}
            {payload.entry.matchWeight !== undefined ? (
              <span className="ci-pill ci-mono">weight={payload.entry.matchWeight}</span>
            ) : null}
          </div>
          <div>
            <h3 className="ci-filter-label">Surface Forms</h3>
            <div className="ci-meta-row">
              {payload.entry.surfaceForms.map((form) => (
                <span key={form} className="ci-pill ci-mono">
                  &ldquo;{form}&rdquo;
                </span>
              ))}
            </div>
          </div>
          {payload.entry.synonyms !== undefined && payload.entry.synonyms.length > 0 ? (
            <div>
              <h3 className="ci-filter-label">Synonyms</h3>
              <div className="ci-meta-row">
                {payload.entry.synonyms.map((syn) => (
                  <span key={syn} className="ci-pill ci-mono">
                    &ldquo;{syn}&rdquo;
                  </span>
                ))}
              </div>
            </div>
          ) : null}
          {payload.entry.negatesConcepts !== undefined && payload.entry.negatesConcepts.length > 0 ? (
            <div>
              <h3 className="ci-filter-label">Negates Concepts</h3>
              <div className="ci-meta-row">
                {payload.entry.negatesConcepts.map((neg) => (
                  <a key={neg} className="ci-pill ci-pill-danger ci-inline-link ci-mono" href={buildItemHref(`concept:${neg}`)}>
                    {neg}
                  </a>
                ))}
              </div>
            </div>
          ) : null}
        </section>
      );

    case "fact_rule":
      return (
        <section className="ci-card" aria-label="Fact rule definition">
          <div className="ci-card-header">
            <h2 className="ci-section-title">Stratified FactRule Definition</h2>
            <span className="ci-pill ci-mono">stratum={payload.rule.stratum}</span>
          </div>
          {payload.rule.description !== undefined ? (
            <p className="ci-subtitle">{payload.rule.description}</p>
          ) : null}
          <div>
            <h3 className="ci-filter-label">WHEN</h3>
            <ul className="ci-code-list">
              {payload.rule.when.map((clause, index) => (
                <li key={index} className="ci-code-item">
                  {formatConditionClause(clause)}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="ci-filter-label">ASSERT</h3>
            <div className="ci-code-item">
              {formatFactAtom(payload.rule.assert)} = {payload.rule.assertTruth ?? "true"}
            </div>
          </div>
        </section>
      );

    case "transition_rule":
      return (
        <section className="ci-card" aria-label="Transition rule definition">
          <div className="ci-card-header">
            <h2 className="ci-section-title">TransitionRule (WHEN / DO / EXPECT)</h2>
            <span
              className={
                payload.rule.safety === "lasting"
                  ? "ci-pill ci-pill-danger"
                  : payload.rule.safety === "reversible"
                    ? "ci-pill ci-pill-warning"
                    : "ci-pill ci-pill-success"
              }
            >
              safety={payload.rule.safety}
            </span>
          </div>
          {payload.rule.description !== undefined ? (
            <p className="ci-subtitle">{payload.rule.description}</p>
          ) : null}
          <div>
            <h3 className="ci-filter-label">WHEN</h3>
            <ul className="ci-code-list">
              {payload.rule.when.map((clause, index) => (
                <li key={index} className="ci-code-item">
                  {formatConditionClause(clause)}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="ci-filter-label">DO</h3>
            <div className="ci-code-item">{formatActionSpec(payload.rule.do)}</div>
          </div>
          <div>
            <h3 className="ci-filter-label">EXPECT</h3>
            <ul className="ci-code-list">
              {payload.rule.expect.map((expectation, index) => (
                <li key={index} className="ci-code-item">
                  {formatTransitionExpectation(expectation)}
                </li>
              ))}
            </ul>
          </div>
        </section>
      );

    case "method_rule":
      return (
        <section className="ci-card" aria-label="Method chunk definition">
          <div className="ci-card-header">
            <h2 className="ci-section-title">MethodRule Chunk Definition</h2>
            {payload.rule.lineage.compiledFlowId !== undefined ? (
              <span className="ci-pill ci-pill-accent ci-mono">
                flow={payload.rule.lineage.compiledFlowId}
              </span>
            ) : null}
          </div>
          {payload.rule.description !== undefined ? (
            <p className="ci-subtitle">{payload.rule.description}</p>
          ) : null}
          <div>
            <h3 className="ci-filter-label">GOAL</h3>
            <div className="ci-code-item">{formatFactAtom(payload.rule.goal)}</div>
          </div>
          <div>
            <h3 className="ci-filter-label">WHEN Guard</h3>
            <ul className="ci-code-list">
              {payload.rule.when.map((clause, index) => (
                <li key={index} className="ci-code-item">
                  {formatConditionClause(clause)}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="ci-filter-label">STEPS ({payload.rule.steps.length})</h3>
            <ul className="ci-code-list">
              {payload.rule.steps.map((step, index) => (
                <li key={index} className="ci-code-item">
                  {index + 1}. {formatMethodStep(step)}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="ci-filter-label">VERIFY</h3>
            <ul className="ci-code-list">
              {payload.rule.verify.map((clause, index) => (
                <li key={index} className="ci-code-item">
                  {formatConditionClause(clause)}
                </li>
              ))}
            </ul>
          </div>
          {payload.rule.lineage.derivedFromRules.length > 0 ? (
            <div>
              <h3 className="ci-filter-label">Derived From Primitive Rules</h3>
              <div className="ci-meta-row">
                {payload.rule.lineage.derivedFromRules.map((ruleId) => (
                  <a key={ruleId} className="ci-pill ci-inline-link ci-mono" href={buildItemHref(ruleId)}>
                    {ruleId}
                  </a>
                ))}
              </div>
            </div>
          ) : null}
        </section>
      );
  }
}
