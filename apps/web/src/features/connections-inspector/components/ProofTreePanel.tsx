"use client";

import { useState } from "react";
import type {
  ContrastiveProofTree,
  DerivationStep
} from "fluxiq/connections/inspector";
import {
  buildItemHref,
  formatActionSpec,
  formatConditionClause,
  formatEvidenceGradeLabel,
  formatFactAtom,
  formatFactTerm,
  formatLayerLabel,
  formatRunnerUpReasonLabel
} from "../model";

export type ProofTreePanelProps = {
  readonly proofTrees: readonly ContrastiveProofTree[];
  readonly initialProofId?: string;
};

function renderDerivationBranch(steps: readonly DerivationStep[]) {
  return (
    <ul className="ci-derivation-branch">
      {steps.map((step) => (
        <li key={step.id}>
          <div className="ci-edge-row">
            <div>
              <span className="ci-pill">{step.kind}</span>{" "}
              <span className="ci-mono">{formatFactAtom(step.atom)}</span>{" "}
              <span className="ci-pill ci-pill-success">truth={step.truth}</span>
            </div>
            {step.kind === "observation" ? (
              <span className="ci-mono ci-subtitle">{step.sourceId}</span>
            ) : (
              <a className="ci-inline-link ci-mono" href={buildItemHref(step.sourceId)}>
                {step.sourceId}
              </a>
            )}
          </div>
          {step.children !== undefined && step.children.length > 0
            ? renderDerivationBranch(step.children)
            : null}
        </li>
      ))}
    </ul>
  );
}

export function ProofTreePanel({ proofTrees, initialProofId }: ProofTreePanelProps) {
  const defaultId =
    (initialProofId !== undefined &&
    proofTrees.some((tree) => tree.id === initialProofId)
      ? initialProofId
      : proofTrees[0]?.id) ?? "";

  const [selectedId, setSelectedId] = useState(defaultId);
  const activeTree =
    proofTrees.find((tree) => tree.id === selectedId) ?? proofTrees[0];

  if (activeTree === undefined) {
    return (
      <section className="ci-card" aria-label="Contrastive proof trees">
        <h2 className="ci-section-title">Contrastive Proof Trees</h2>
        <p className="ci-empty">No decision proof trees have been recorded yet.</p>
      </section>
    );
  }

  const breakdown = activeTree.winner?.scoreBreakdown ?? activeTree.scoreBreakdown;

  return (
    <section className="ci-card" aria-label="Contrastive proof trees">
      <div className="ci-card-header">
        <div>
          <h2 className="ci-section-title">Contrastive Proof Tree Inspector</h2>
          <p className="ci-subtitle">
            Inspect the exact named scoring formula, supporting derivation chain, and every rejected runner-up.
          </p>
        </div>

        <div className="ci-tabs" role="tablist" aria-label="Recorded proof trees">
          {proofTrees.map((tree) => (
            <button
              key={tree.id}
              type="button"
              role="tab"
              className="ci-tab"
              aria-selected={tree.id === activeTree.id}
              data-active={tree.id === activeTree.id}
              onClick={() => setSelectedId(tree.id)}
            >
              Step {tree.stepIndex}: {tree.winner?.ruleId ?? tree.id}
            </button>
          ))}
        </div>
      </div>

      <div className="ci-meta-row">
        <span className="ci-pill ci-mono">proof={activeTree.id}</span>
        <span className="ci-pill ci-mono">snapshot={activeTree.snapshotId}</span>
        {activeTree.goalId !== undefined ? (
          <span className="ci-pill ci-mono">goal={activeTree.goalId}</span>
        ) : null}
        <span className="ci-pill ci-mono">step={activeTree.stepIndex}</span>
      </div>

      {activeTree.winner !== undefined ? (
        <div className="ci-card">
          <div className="ci-card-header">
            <div>
              <span className="ci-pill ci-pill-success">Winning Rule</span>{" "}
              <a className="ci-inline-link ci-mono" href={buildItemHref(activeTree.winner.ruleId)}>
                {activeTree.winner.ruleId}
              </a>
            </div>
            <div className="ci-meta-row">
              <span className="ci-pill">{formatLayerLabel(activeTree.winner.layer)}</span>
              <span className="ci-pill">{formatEvidenceGradeLabel(activeTree.winner.evidenceGrade)}</span>
              <span className="ci-pill ci-pill-accent ci-mono">
                totalScore={activeTree.winner.scoreBreakdown.totalScore.toFixed(2)}
              </span>
            </div>
          </div>

          {activeTree.winner.action !== undefined ? (
            <div className="ci-code-item">
              DO: {formatActionSpec(activeTree.winner.action)}
            </div>
          ) : null}

          {Object.keys(activeTree.winner.bindings).length > 0 ? (
            <div className="ci-meta-row">
              <span className="ci-filter-label">Bindings</span>
              {Object.entries(activeTree.winner.bindings).map(([name, term]) => (
                <span key={name} className="ci-pill ci-mono">
                  ?{name} = {formatFactTerm(term)}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      ) : (
        <p className="ci-empty">No rule won this decision step (open knowledge gap).</p>
      )}

      {breakdown !== undefined ? (
        <div className="ci-card">
          <div className="ci-card-header">
            <h3 className="ci-section-title">ScoreBreakdown Formula</h3>
            <span className="ci-pill ci-mono">
              {breakdown.formulaVersion} · tieBreaker={breakdown.tieBreakerId}
            </span>
          </div>

          <div className="ci-table-wrap">
            <table className="ci-table">
              <thead>
                <tr>
                  <th>Dimension</th>
                  <th>Raw Value</th>
                  <th>Weight</th>
                  <th>Contribution</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                {breakdown.contributions.map((term) => (
                  <tr key={term.dimension}>
                    <td className="ci-mono">{term.dimension}</td>
                    <td className="ci-mono">{term.rawValue}</td>
                    <td className="ci-mono">{term.weight}</td>
                    <td className="ci-mono">{term.contribution.toFixed(2)}</td>
                    <td>{term.note ?? "—"}</td>
                  </tr>
                ))}
                <tr>
                  <td colSpan={3}>
                    <strong>Total Score</strong>
                  </td>
                  <td className="ci-mono">
                    <strong>{breakdown.totalScore.toFixed(2)}</strong>
                  </td>
                  <td>Deterministic lexicographic tie-break on rule ID</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      <div className="ci-detail-grid">
        <div className="ci-card">
          <h3 className="ci-section-title">Supporting Derivation Chain</h3>
          {activeTree.derivation.length > 0 ? (
            renderDerivationBranch(activeTree.derivation)
          ) : (
            <p className="ci-empty">No derivation steps recorded for this decision.</p>
          )}
        </div>

        <div className="ci-card">
          <h3 className="ci-section-title">
            Contrastive Runner-Ups ({activeTree.runnerUps.length})
          </h3>
          {activeTree.runnerUps.length === 0 ? (
            <p className="ci-empty">No competing runner-up rules were evaluated.</p>
          ) : (
            activeTree.runnerUps.map((runnerUp) => {
              const delta =
                breakdown !== undefined && runnerUp.scoreBreakdown !== undefined
                  ? runnerUp.scoreBreakdown.totalScore - breakdown.totalScore
                  : undefined;

              return (
                <article key={`${runnerUp.ruleId}-${runnerUp.reason}`} className="ci-runner-up-card">
                  <div className="ci-card-header">
                    <a className="ci-inline-link ci-mono" href={buildItemHref(runnerUp.ruleId)}>
                      {runnerUp.ruleId}
                    </a>
                    <span className="ci-pill ci-pill-warning">
                      {formatRunnerUpReasonLabel(runnerUp.reason)}
                    </span>
                  </div>

                  <div className="ci-meta-row">
                    <span className="ci-pill">{formatLayerLabel(runnerUp.layer)}</span>
                    <span className="ci-pill">{formatEvidenceGradeLabel(runnerUp.evidenceGrade)}</span>
                    {runnerUp.scoreBreakdown !== undefined ? (
                      <span className="ci-pill ci-mono">
                        score={runnerUp.scoreBreakdown.totalScore.toFixed(2)}
                        {delta !== undefined ? ` (${delta.toFixed(2)} vs winner)` : ""}
                      </span>
                    ) : null}
                  </div>

                  {runnerUp.detail !== undefined ? (
                    <p className="ci-subtitle">{runnerUp.detail}</p>
                  ) : null}

                  {runnerUp.failedConditions !== undefined && runnerUp.failedConditions.length > 0 ? (
                    <ul className="ci-code-list">
                      {runnerUp.failedConditions.map((failedClause, index) => (
                        <li key={index} className="ci-code-item">
                          FAILED: {formatConditionClause(failedClause)}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </article>
              );
            })
          )}
        </div>
      </div>
    </section>
  );
}
