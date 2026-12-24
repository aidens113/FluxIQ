"use client";

import type {
  InspectorGraphNode,
  InspectorItemDetailResponse,
  InspectorItemPayload
} from "fluxiq/connections/inspector";
import {
  buildItemHref,
  formatDimensionValueLabel,
  formatEdgeKindLabel,
  formatEvidenceGradeLabel,
  formatLayerLabel,
  formatNodeKindLabel,
  formatRunnerUpReasonLabel
} from "../model";
import { ItemStructuredDefinition } from "./ItemStructuredDefinition";
import { SyntaxPredicateGuide } from "./SyntaxPredicateGuide";
import "../styles/inspector.css";
import "../styles/glossary.css";

function collectUsedPredicates(payload: InspectorItemPayload): readonly string[] {
  const used = new Set<string>();
  if (payload.kind === "fact") {
    used.add(payload.fact.predicate);
  } else if (payload.kind === "fact_rule") {
    for (const clause of payload.rule.when) used.add(clause.atom.predicate);
    used.add(payload.rule.assert.predicate);
  } else if (payload.kind === "transition_rule") {
    for (const clause of payload.rule.when) used.add(clause.atom.predicate);
    for (const exp of payload.rule.expect) {
      if (exp.kind === "fact") used.add(exp.atom.predicate);
    }
  } else if (payload.kind === "method_rule") {
    used.add(payload.rule.goal.predicate);
    for (const clause of payload.rule.when) used.add(clause.atom.predicate);
    for (const step of payload.rule.steps) {
      if (step.kind === "subgoal") used.add(step.goal.predicate);
    }
    for (const clause of payload.rule.verify) used.add(clause.atom.predicate);
  }
  return [...used];
}

export type ItemDetailViewProps = {
  readonly response: InspectorItemDetailResponse;
};

export function ItemDetailView({ response }: ItemDetailViewProps) {
  const { detail, proofOccurrences, relatedNodes, verificationStatus } = response;
  const { node, payload, provenance, incomingEdges, outgoingEdges } = detail;

  const relatedById = new Map<string, InspectorGraphNode>(
    relatedNodes.map((item) => [item.id, item])
  );

  return (
    <main className="ci-page">
      <header className="ci-header">
        <div className="ci-title-group">
          <div className="ci-meta-row">
            <a className="ci-inline-link" href="/connections">
              ← Back to Symbolic Model Graph
            </a>
          </div>
          <h1 className="ci-title">{node.label}</h1>
          <span className="ci-mono ci-subtitle">{node.id}</span>
          <div className="ci-meta-row">
            <span className="ci-pill ci-pill-accent">{formatNodeKindLabel(node.kind)}</span>
            <span className="ci-pill">{formatLayerLabel(node.layer)}</span>
            <span className="ci-pill">{formatEvidenceGradeLabel(node.evidenceGrade)}</span>
            <span
              className={
                verificationStatus.ok ? "ci-pill ci-pill-success" : "ci-pill ci-pill-danger"
              }
            >
              {verificationStatus.ok
                ? "Static Verifier: Clean"
                : `Static Verifier: ${verificationStatus.itemIssues.length} item issue(s)`}
            </span>
            {node.tags?.map((tag) => (
              <span key={tag} className="ci-pill ci-mono">
                {tag}
              </span>
            ))}
          </div>
        </div>
      </header>

      <div className="ci-detail-grid">
        <ItemStructuredDefinition payload={payload} />

        <section className="ci-card" aria-label="Multi-dimensional metrics">
          <h2 className="ci-section-title">Multi-Dimensional Metrics</h2>
          <div className="ci-kv-grid">
            {Object.entries(node.dimensions).map(([key, value]) => (
              <div key={key} className="ci-metric-box">
                <span className="ci-metric-label">{key}</span>
                <span className="ci-metric-value">{formatDimensionValueLabel(value)}</span>
              </div>
            ))}
          </div>

          {provenance !== undefined ? (
            <>
              <h3 className="ci-filter-label">Rule Provenance</h3>
              <div className="ci-kv-grid">
                <div className="ci-metric-box">
                  <span className="ci-metric-label">Support Count</span>
                  <span className="ci-metric-value">{provenance.supportCount}</span>
                </div>
                <div className="ci-metric-box">
                  <span className="ci-metric-label">Distinct Contexts</span>
                  <span className="ci-metric-value">{provenance.distinctContextCount}</span>
                </div>
                <div className="ci-metric-box">
                  <span className="ci-metric-label">Specificity</span>
                  <span className="ci-metric-value">{provenance.specificity}</span>
                </div>
                <div className="ci-metric-box">
                  <span className="ci-metric-label">Logical Counterexamples</span>
                  <span className="ci-metric-value">{provenance.logicalCounterexampleCount}</span>
                </div>
                <div className="ci-metric-box">
                  <span className="ci-metric-label">Environment Faults (separate)</span>
                  <span className="ci-metric-value">{provenance.environmentFaultCount}</span>
                </div>
                <div className="ci-metric-box">
                  <span className="ci-metric-label">Linguistic Match</span>
                  <span className="ci-metric-value">
                    {provenance.linguisticMatchStrength.toFixed(2)}
                  </span>
                </div>
              </div>
              {provenance.source !== undefined ? (
                <div className="ci-meta-row">
                  <span className="ci-filter-label">Origin</span>
                  <span className="ci-pill ci-mono">{provenance.source}</span>
                </div>
              ) : null}
              {provenance.logicalCounterexampleIds.length > 0 ? (
                <div className="ci-meta-row">
                  <span className="ci-filter-label">Counterexample IDs</span>
                  {provenance.logicalCounterexampleIds.map((id) => (
                    <span key={id} className="ci-pill ci-pill-warning ci-mono">
                      {id}
                    </span>
                  ))}
                </div>
              ) : null}
            </>
          ) : null}
        </section>
      </div>

      <SyntaxPredicateGuide highlightedPredicates={collectUsedPredicates(payload)} />

      <div className="ci-detail-grid">
        <section className="ci-card" aria-label="Incoming connections">
          <h2 className="ci-section-title">
            Incoming Connections ({incomingEdges.length})
          </h2>
          {incomingEdges.length === 0 ? (
            <p className="ci-empty">No incoming symbolic edges point to this item.</p>
          ) : (
            <ul className="ci-edge-list">
              {incomingEdges.map((edge) => {
                const sourceNode = relatedById.get(edge.sourceId);
                return (
                  <li key={edge.id} className="ci-edge-row">
                    <div>
                      <a className="ci-inline-link" href={buildItemHref(edge.sourceId)}>
                        {sourceNode?.label ?? edge.sourceId}
                      </a>{" "}
                      <span className="ci-mono ci-subtitle">({edge.sourceId})</span>
                    </div>
                    <div className="ci-meta-row">
                      <span className="ci-pill ci-pill-accent">
                        {formatEdgeKindLabel(edge.kind)}
                      </span>
                      {edge.label !== undefined ? (
                        <span className="ci-pill ci-mono">{edge.label}</span>
                      ) : null}
                      <span className="ci-pill ci-mono" title="Evidence-grade score; not a calibrated probability.">
                        confidence {edge.confidence === undefined ? "unscored" : `${(edge.confidence * 100).toFixed(0)}%`}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="ci-card" aria-label="Outgoing connections">
          <h2 className="ci-section-title">
            Outgoing Connections ({outgoingEdges.length})
          </h2>
          {outgoingEdges.length === 0 ? (
            <p className="ci-empty">No outgoing symbolic edges leave this item.</p>
          ) : (
            <ul className="ci-edge-list">
              {outgoingEdges.map((edge) => {
                const targetNode = relatedById.get(edge.targetId);
                return (
                  <li key={edge.id} className="ci-edge-row">
                    <div>
                      <a className="ci-inline-link" href={buildItemHref(edge.targetId)}>
                        {targetNode?.label ?? edge.targetId}
                      </a>{" "}
                      <span className="ci-mono ci-subtitle">({edge.targetId})</span>
                    </div>
                    <div className="ci-meta-row">
                      <span className="ci-pill ci-pill-accent">
                        {formatEdgeKindLabel(edge.kind)}
                      </span>
                      {edge.label !== undefined ? (
                        <span className="ci-pill ci-mono">{edge.label}</span>
                      ) : null}
                      <span className="ci-pill ci-mono" title="Evidence-grade score; not a calibrated probability.">
                        confidence {edge.confidence === undefined ? "unscored" : `${(edge.confidence * 100).toFixed(0)}%`}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <section className="ci-card" aria-label="Proof tree occurrences">
        <h2 className="ci-section-title">
          Contrastive Proof Tree Occurrences ({proofOccurrences.length})
        </h2>
        {proofOccurrences.length === 0 ? (
          <p className="ci-empty">
            This item has not appeared in any recorded decision proof tree yet.
          </p>
        ) : (
          <ul className="ci-edge-list">
            {proofOccurrences.map((occ, index) => (
              <li key={`${occ.proofTreeId}-${occ.role}-${index}`} className="ci-runner-up-card">
                <div className="ci-card-header">
                  <div className="ci-meta-row">
                    <span
                      className={
                        occ.role === "winner"
                          ? "ci-pill ci-pill-success"
                          : occ.role === "runner_up"
                            ? "ci-pill ci-pill-warning"
                            : "ci-pill"
                      }
                    >
                      {occ.role === "winner"
                        ? "Winner"
                        : occ.role === "runner_up"
                          ? `Runner-Up (${occ.runnerUpReason !== undefined ? formatRunnerUpReasonLabel(occ.runnerUpReason) : "rejected"})`
                          : "Supporting Derivation"}
                    </span>
                    <a
                      className="ci-inline-link ci-mono"
                      href={`/connections?tab=proofs&proof=${encodeURIComponent(occ.proofTreeId)}`}
                    >
                      {occ.proofTreeId}
                    </a>
                  </div>
                  <div className="ci-meta-row">
                    <span className="ci-pill ci-mono">step={occ.stepIndex}</span>
                    {occ.scoreBreakdown !== undefined ? (
                      <span className="ci-pill ci-pill-accent ci-mono">
                        score={occ.scoreBreakdown.totalScore.toFixed(2)}
                      </span>
                    ) : null}
                  </div>
                </div>
                {occ.detail !== undefined ? (
                  <p className="ci-subtitle">{occ.detail}</p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
