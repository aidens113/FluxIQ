//! Exact fixed-point `i64 ×10_000` 8-dimension scorer matching JS `Math.round`
//! half-to-`+∞` parity, UTF-16 code-unit tie-breaking, cycle detection, and
//! deterministic `ContrastiveProofTree` binary encoding.

use std::cmp::Ordering;

use crate::format::{cmp_utf16_code_units, mix64, EvidenceGrade, KnowledgeLayer, TruthValue};
use crate::runtime::bytecode::CompiledRule;
use crate::runtime::wire::{
    ActionDecision, DecisionStatus, DerivRef, RunnerUpRec, ScoreBreakdown8, StepDecisionFrame,
    OUT_FLAG_CYCLE_DETECTED,
};

// Exact weights from `planner/scoring.ts` scaled by 10_000.
pub const W_LAYER: f64 = 100.0;
pub const W_EVIDENCE_GRADE: f64 = 25.0;
pub const W_SUPPORT: f64 = 8.0;
pub const W_DISTINCT_CONTEXT: f64 = 10.0;
pub const W_SPECIFICITY: f64 = 4.0;
pub const W_FRESHNESS: f64 = 5.0;
pub const W_LINGUISTIC_MATCH: f64 = 12.0;
pub const W_LOGICAL_COUNTEREXAMPLE: f64 = -30.0;

/// Exact JS `Math.round(value * 10_000)` parity (rounds `-0.5 -> 0`, toward `+∞`).
#[inline]
pub fn js_round_fx10k(value: f64) -> i64 {
    (value * 10_000.0 + 0.5).floor() as i64
}

/// Exact layer rank matching `knowledge-base/ranking.ts`:
/// `l1_global = 0, l2_environment = 1, l2_5_workspace = 2, l3_task = 3`.
#[inline]
pub fn layer_rank(layer: KnowledgeLayer) -> f64 {
    match layer {
        KnowledgeLayer::L1Global => 0.0,
        KnowledgeLayer::L2Environment => 1.0,
        KnowledgeLayer::L2_5Workspace => 2.0,
        KnowledgeLayer::L3Task => 3.0,
    }
}

/// Exact evidence grade rank matching `knowledge-base/ranking.ts`:
/// `refuted=0, needs_refinement=1, linguistic_hypothesis=2, hypothesis=3,
/// corroborated=4, validated=5, promoted=6, observed_fact=7`.
#[inline]
pub fn evidence_grade_rank(grade: EvidenceGrade) -> f64 {
    match grade {
        EvidenceGrade::Refuted => 0.0,
        EvidenceGrade::NeedsRefinement => 1.0,
        EvidenceGrade::LinguisticHypothesis => 2.0,
        EvidenceGrade::Hypothesis => 3.0,
        EvidenceGrade::Corroborated => 4.0,
        EvidenceGrade::Validated => 5.0,
        EvidenceGrade::Promoted => 6.0,
        EvidenceGrade::ObservedFact => 7.0,
    }
}

const FRESHNESS_DECAY_SCALE_MS: f64 = 86_400_000.0;

#[inline]
fn round4_f64(value: f64) -> f64 {
    js_round_fx10k(value) as f64 / 10_000.0
}

#[inline]
fn clamp_unit(value: f64) -> f64 {
    if value <= 0.0 {
        0.0
    } else if value >= 1.0 {
        1.0
    } else {
        value
    }
}

/// Computes exact `planner/scoring.ts` 8-dimension fixed-point (`×10_000`) breakdown.
/// Preserves double rounding (`normalizedRaw = round4(raw); contribution = round4(normalizedRaw * weight)`).
#[allow(clippy::too_many_arguments)]
pub fn score_rule_exact(
    layer: KnowledgeLayer,
    grade: EvidenceGrade,
    support_count: u32,
    distinct_contexts: u32,
    specificity: u32,
    recency_ms: i64,
    now_ms: Option<i64>,
    linguistic_match: f64,
    counterexample_count: u32,
) -> ScoreBreakdown8 {
    let support_raw = round4_f64((1.0 + support_count as f64).log2());
    let context_raw = round4_f64((1.0 + distinct_contexts as f64).log2());
    let spec_raw = round4_f64(specificity as f64);
    let fresh_raw = if recency_ms <= 0 {
        0.0
    } else if now_ms.map_or(true, |now| now <= recency_ms) {
        1.0
    } else {
        let age_ms = (now_ms.unwrap() - recency_ms) as f64;
        round4_f64(1.0 / (1.0 + age_ms / FRESHNESS_DECAY_SCALE_MS))
    };
    let ling_raw = round4_f64(clamp_unit(linguistic_match));
    let cex_raw = round4_f64(counterexample_count as f64);

    ScoreBreakdown8 {
        layer: js_round_fx10k(layer_rank(layer) * W_LAYER),
        evidence_grade: js_round_fx10k(evidence_grade_rank(grade) * W_EVIDENCE_GRADE),
        support: js_round_fx10k(support_raw * W_SUPPORT),
        distinct_context: js_round_fx10k(context_raw * W_DISTINCT_CONTEXT),
        specificity: js_round_fx10k(spec_raw * W_SPECIFICITY),
        freshness: js_round_fx10k(fresh_raw * W_FRESHNESS),
        linguistic_match: js_round_fx10k(ling_raw * W_LINGUISTIC_MATCH),
        logical_counterexample: js_round_fx10k(cex_raw * W_LOGICAL_COUNTEREXAMPLE),
    }
}

/// Computes the exact 8-dimension fixed-point score breakdown for a candidate rule.
pub fn score_rule(rule: &CompiledRule) -> ScoreBreakdown8 {
    score_rule_exact(
        rule.layer,
        rule.grade,
        rule.support_count,
        rule.distinct_contexts,
        rule.specificity,
        0,
        None,
        rule.linguistic_match,
        rule.counterexample_count,
    )
}

#[derive(Clone, Debug)]
pub struct CandidateRecord {
    pub rule_idx: u32,
    pub rule_id: String,
    pub truth: TruthValue,
    pub failed_clause: u16,
    pub breakdown: ScoreBreakdown8,
    pub total_score: i64,
    pub action_id: u16,
    pub target_slot: u32,
    pub safety: u8,
    pub rule_layer: KnowledgeLayer,
    pub rule_grade: EvidenceGrade,
    pub rule_kind: crate::format::RuleKind,
}

/// Canonical deterministic candidate comparison:
/// total_score DESC, then `rule_id` UTF-16 code-units ASC.
#[inline]
pub fn cmp_candidates(a: &CandidateRecord, b: &CandidateRecord) -> Ordering {
    b.total_score
        .cmp(&a.total_score)
        .then_with(|| cmp_utf16_code_units(&a.rule_id, &b.rule_id))
}

/// Builds a deterministic `StepDecisionFrame` with canonically sorted `runner_ups`
/// and a stable `proof_id_hash`.
pub fn build_decision_frame(
    mut candidates: Vec<CandidateRecord>,
    goal_truth: TruthValue,
    state_sig_u64: u64,
    cycle_detected: bool,
    decision_us: u32,
    max_runners: usize,
) -> StepDecisionFrame {
    let mut flags = 0u8;
    if cycle_detected {
        flags |= OUT_FLAG_CYCLE_DETECTED;
    }

    if goal_truth == TruthValue::True {
        let proof_id_hash = mix64(state_sig_u64 ^ 0xA001_0000_0000_0001);
        return StepDecisionFrame {
            status: DecisionStatus::Achieved,
            goal_truth,
            flags,
            decision_us,
            proof_id_hash,
            state_sig_u64,
            total_score_fx10k: 0,
            action: None,
            breakdown: ScoreBreakdown8::default(),
            derivations: Vec::new(),
            runner_ups: Vec::new(),
        };
    }

    candidates.sort_unstable_by(cmp_candidates);

    let winner_pos = candidates.iter().position(|c| c.truth == TruthValue::True);
    if let Some(pos) = winner_pos {
        let win = candidates.remove(pos);
        let mut runner_ups: Vec<RunnerUpRec> = candidates
            .into_iter()
            .take(max_runners)
            .map(|c| RunnerUpRec {
                rule_idx: c.rule_idx,
                score_fx10k: c.total_score,
                reason: match c.truth {
                    TruthValue::True => 1,    // lower score
                    TruthValue::Unknown => 2, // incomplete/unknown clause
                    TruthValue::False => 3,   // refuted clause
                },
                failed_clause_idx: c.failed_clause,
            })
            .collect();
        runner_ups.sort_unstable_by(|a, b| {
            b.score_fx10k
                .cmp(&a.score_fx10k)
                .then_with(|| a.rule_idx.cmp(&b.rule_idx))
                .then_with(|| a.reason.cmp(&b.reason))
        });

        let proof_id_hash = mix64(
            state_sig_u64
                ^ (win.rule_idx as u64).rotate_left(19)
                ^ (win.total_score as u64).rotate_left(7),
        );
        StepDecisionFrame {
            status: DecisionStatus::Act,
            goal_truth,
            flags,
            decision_us,
            proof_id_hash,
            state_sig_u64,
            total_score_fx10k: win.total_score,
            action: Some(ActionDecision {
                action_id: win.action_id,
                target_slot: win.target_slot,
                safety: win.safety,
                rule_layer: win.rule_layer,
                rule_grade: win.rule_grade,
                rule_kind: win.rule_kind,
                rule_idx: win.rule_idx,
            }),
            breakdown: win.breakdown,
            derivations: vec![DerivRef {
                kind: 3,
                layer: win.rule_layer as u8,
                seq_or_slot: win.rule_idx,
            }],
            runner_ups,
        }
    } else {
        let status = if goal_truth == TruthValue::False {
            DecisionStatus::Refuted
        } else {
            DecisionStatus::KnowledgeGap
        };
        let runner_ups: Vec<RunnerUpRec> = candidates
            .into_iter()
            .take(max_runners)
            .map(|c| RunnerUpRec {
                rule_idx: c.rule_idx,
                score_fx10k: c.total_score,
                reason: if c.truth == TruthValue::False { 3 } else { 2 },
                failed_clause_idx: c.failed_clause,
            })
            .collect();
        let proof_id_hash = mix64(state_sig_u64 ^ ((status as u64) << 40));
        StepDecisionFrame {
            status,
            goal_truth,
            flags,
            decision_us,
            proof_id_hash,
            state_sig_u64,
            total_score_fx10k: 0,
            action: None,
            breakdown: ScoreBreakdown8::default(),
            derivations: Vec::new(),
            runner_ups,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn js_round_fx10k_matches_half_to_pos_infinity() {
        // -0.00005 * 10000 = -0.5 -> JS Math.round(-0.5) === -0 (0), NOT -1!
        assert_eq!(js_round_fx10k(-0.00005), 0);
        assert_eq!(js_round_fx10k(0.00005), 1);
        assert_eq!(js_round_fx10k(-30.0), -300_000);
        assert_eq!(js_round_fx10k(12.34565), 123_456); // matches JS Math.round(12.34565 * 10000)
        assert_eq!(js_round_fx10k(12.34575), 123_458); // matches JS Math.round(12.34575 * 10000)
    }

    #[test]
    fn utf16_tiebreaker_handles_surrogate_order() {
        assert_eq!(cmp_utf16_code_units("rule_a", "rule_b"), Ordering::Less);
        // U+E000 (BMP 0xE000) < U+1F600 (UTF-16 lead surrogate 0xD83D) -> Wait: 0xD83D < 0xE000 in UTF-16!
        assert_eq!(
            cmp_utf16_code_units("\u{1F600}", "\u{E000}"),
            Ordering::Less
        );
    }

    #[test]
    fn score_rule_exact_matches_ts_ranking_and_double_rounding() {
        let bd = score_rule_exact(
            KnowledgeLayer::L2Environment,
            EvidenceGrade::Validated,
            5,
            3,
            6,
            1_000,
            Some(2_000),
            1.0,
            0,
        );
        // layer=1*100=100, grade=5*25=125, support=round4(log2(6))*8=2.585*8=20.68,
        // context=round4(log2(4))*10=20, spec=6*4=24, fresh=round4(1/(1+1000/86400000))*5=5, ling=12
        assert_eq!(bd.layer, 1_000_000);
        assert_eq!(bd.evidence_grade, 1_250_000);
        assert_eq!(bd.support, 206_800);
        assert_eq!(bd.distinct_context, 200_000);
        assert_eq!(bd.specificity, 240_000);
        assert_eq!(bd.freshness, 50_000);
        assert_eq!(bd.linguistic_match, 120_000);
        assert_eq!(bd.logical_counterexample, 0);
        assert_eq!(bd.total(), 3_066_800);
    }
}
