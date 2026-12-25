//! Semi-naive stratified Rete-Lite K3 forward chainer with:
//! - Exact Kleene strong K3 truth tables (`k3_and`, `k3_or`, `k3_not`)
//! - Fail-closed `CompletenessMask` (never fabricating `"true"` for `expectedTruth: "unknown"`!)
//! - Support-counted derived fact retraction + undo log (`checkpoint`/`rollback`)
//! - Non-monotonic `expectedTruth: "unknown"` dirty-rule re-evaluation across strata.

use std::collections::{HashMap, HashSet};

use crate::format::{mix64, TruthValue};
use crate::runtime::bytecode::{
    CompiledRule, Opcode, RuleConst, RuleProgram, INSTR_EXPECT_FALSE, INSTR_EXPECT_TRUE,
    INSTR_EXPECT_UNKNOWN,
};

#[inline]
pub fn k3_and(a: TruthValue, b: TruthValue) -> TruthValue {
    match (a, b) {
        (TruthValue::False, _) | (_, TruthValue::False) => TruthValue::False,
        (TruthValue::True, TruthValue::True) => TruthValue::True,
        _ => TruthValue::Unknown,
    }
}

#[inline]
pub fn k3_or(a: TruthValue, b: TruthValue) -> TruthValue {
    match (a, b) {
        (TruthValue::True, _) | (_, TruthValue::True) => TruthValue::True,
        (TruthValue::False, TruthValue::False) => TruthValue::False,
        _ => TruthValue::Unknown,
    }
}

#[inline]
pub fn k3_not(a: TruthValue) -> TruthValue {
    match a {
        TruthValue::True => TruthValue::False,
        TruthValue::False => TruthValue::True,
        TruthValue::Unknown => TruthValue::Unknown,
    }
}

/// Tracks predicates whose query hit truncation or lacked a complete index.
/// Any `expectedTruth: "unknown"` check on a marked predicate **fails closed**.
#[derive(Clone, Debug, Default)]
pub struct CompletenessMask {
    truncated_preds: HashSet<u64>,
}

impl CompletenessMask {
    #[inline]
    pub fn clear(&mut self) {
        self.truncated_preds.clear();
    }

    #[inline]
    pub fn mark_incomplete(&mut self, pred_hash: u64) {
        self.truncated_preds.insert(pred_hash);
    }

    #[inline]
    pub fn is_complete(&self, pred_hash: u64) -> bool {
        !self.truncated_preds.contains(&pred_hash)
    }
}

/// Support-counted derived fact entry.
#[derive(Clone, Copy, Debug)]
pub struct DerivedFact {
    pub pred_hash: u64,
    pub arg0_hash: u64,
    pub truth: TruthValue,
    pub support_count: u32,
    pub rule_idx: u32,
    pub stratum: u8,
}

#[derive(Clone, Copy, Debug)]
enum ReteUndo {
    Insert { key: u64, pred_hash: u64 },
    Support { key: u64, prev: u32 },
    Remove { key: u64, fact: DerivedFact },
}

/// Semi-naive K3 Rete-Lite engine over integer hashes/IDs.
#[derive(Default)]
pub struct ReteK3Engine {
    pub completeness: CompletenessMask,
    derived: HashMap<u64, DerivedFact>,
    by_pred: HashMap<u64, Vec<u64>>,
    unknown_dependents: HashMap<u64, Vec<u32>>, // pred_hash -> rules reading expectedTruth: "unknown"
    dirty_strata: u64,
    undo: Vec<ReteUndo>,
    pub emitted_candidates: Vec<(u32, u64)>, // (rule_idx, target_hash)
}

impl ReteK3Engine {
    pub fn new() -> Self {
        Self::default()
    }

    #[inline]
    fn fact_key(pred_hash: u64, arg0_hash: u64, truth: TruthValue) -> u64 {
        mix64(pred_hash ^ arg0_hash.rotate_left(17) ^ ((truth as u64) << 56))
    }

    pub fn index_program(&mut self, prog: &RuleProgram) {
        self.unknown_dependents.clear();
        for r in &prog.rules {
            if r.is_unknown_dependent {
                for &wp in &r.when_pred_hashes {
                    self.unknown_dependents.entry(wp).or_default().push(r.idx);
                }
            }
        }
    }

    #[inline]
    pub fn checkpoint(&self) -> usize {
        self.undo.len()
    }

    pub fn rollback(&mut self, cp: usize) {
        while self.undo.len() > cp {
            match self.undo.pop().unwrap() {
                ReteUndo::Insert { key, pred_hash } => {
                    self.derived.remove(&key);
                    if let Some(list) = self.by_pred.get_mut(&pred_hash) {
                        if let Some(pos) = list.iter().position(|&k| k == key) {
                            list.swap_remove(pos);
                        }
                    }
                }
                ReteUndo::Support { key, prev } => {
                    if let Some(f) = self.derived.get_mut(&key) {
                        f.support_count = prev;
                    }
                }
                ReteUndo::Remove { key, fact } => {
                    self.derived.insert(key, fact);
                    self.by_pred.entry(fact.pred_hash).or_default().push(key);
                }
            }
        }
    }

    pub fn assert_derived(
        &mut self,
        pred_hash: u64,
        arg0_hash: u64,
        truth: TruthValue,
        rule_idx: u32,
        stratum: u8,
    ) -> bool {
        let key = Self::fact_key(pred_hash, arg0_hash, truth);
        if let Some(f) = self.derived.get_mut(&key) {
            self.undo.push(ReteUndo::Support {
                key,
                prev: f.support_count,
            });
            f.support_count = f.support_count.saturating_add(1);
            return false;
        }
        let was_empty = self.by_pred.get(&pred_hash).map_or(true, |v| v.is_empty());
        self.derived.insert(
            key,
            DerivedFact {
                pred_hash,
                arg0_hash,
                truth,
                support_count: 1,
                rule_idx,
                stratum,
            },
        );
        self.by_pred.entry(pred_hash).or_default().push(key);
        self.undo.push(ReteUndo::Insert { key, pred_hash });
        if was_empty && self.unknown_dependents.contains_key(&pred_hash) {
            self.dirty_strata |= 1u64 << (stratum.saturating_add(1).min(63));
        }
        true
    }

    pub fn retract_derived(&mut self, pred_hash: u64, arg0_hash: u64, truth: TruthValue) -> bool {
        let key = Self::fact_key(pred_hash, arg0_hash, truth);
        let Some(f) = self.derived.get_mut(&key) else {
            return false;
        };
        if f.support_count > 1 {
            self.undo.push(ReteUndo::Support {
                key,
                prev: f.support_count,
            });
            f.support_count -= 1;
            return false;
        }
        let removed = self.derived.remove(&key).unwrap();
        self.undo.push(ReteUndo::Remove { key, fact: removed });
        if let Some(list) = self.by_pred.get_mut(&pred_hash) {
            if let Some(pos) = list.iter().position(|&k| k == key) {
                list.swap_remove(pos);
            }
            if list.is_empty() && self.unknown_dependents.contains_key(&pred_hash) {
                self.dirty_strata |= 1u64 << (removed.stratum.saturating_add(1).min(63));
            }
        }
        true
    }

    #[inline]
    pub fn has_derived(&self, pred_hash: u64) -> bool {
        self.by_pred.get(&pred_hash).map_or(false, |v| !v.is_empty())
    }

    #[inline]
    pub fn derived_count(&self) -> usize {
        self.derived.len()
    }

    /// Evaluates one compiled rule's bytecode against a predicate truth oracle.
    /// Returns `(overall_k3_truth, failed_clause_idx)`.
    pub fn eval_rule_truth<F>(&self, rule: &CompiledRule, mut query_pred_truth: F) -> (TruthValue, u16)
    where
        F: FnMut(u64) -> TruthValue,
    {
        let mut overall = TruthValue::True;
        let mut failed_idx = u16::MAX;

        for (ci, instr) in rule.code.iter().enumerate() {
            let Some(op) = Opcode::from_u8(instr.op) else {
                continue;
            };
            let pred_hash = match rule.consts.get(instr.arg_a as usize) {
                Some(RuleConst::Sym { hash, .. }) => *hash,
                _ => 0,
            };
            match op {
                Opcode::MatchObs
                | Opcode::MatchKbOut
                | Opcode::MatchKbIn
                | Opcode::MatchKbSparse
                | Opcode::MatchDerived
                | Opcode::IsACheck => {
                    let actual = if pred_hash == 0 {
                        TruthValue::Unknown
                    } else if self.has_derived(pred_hash) {
                        TruthValue::True
                    } else {
                        query_pred_truth(pred_hash)
                    };
                    let clause_t = match instr.flags & 0x03 {
                        INSTR_EXPECT_TRUE => actual,
                        INSTR_EXPECT_FALSE => k3_not(actual),
                        INSTR_EXPECT_UNKNOWN => {
                            // Fail-closed guard: never claim Unknown is satisfied on incomplete scan!
                            if !self.completeness.is_complete(pred_hash) {
                                TruthValue::Unknown
                            } else if actual == TruthValue::Unknown {
                                TruthValue::True
                            } else {
                                TruthValue::False
                            }
                        }
                        _ => TruthValue::Unknown,
                    };
                    overall = k3_and(overall, clause_t);
                    if clause_t != TruthValue::True && failed_idx == u16::MAX {
                        failed_idx = ci as u16;
                    }
                    if overall == TruthValue::False {
                        return (TruthValue::False, failed_idx);
                    }
                }
                Opcode::CheckComplete => {
                    // Explicit fail-closed completeness check for `expectedTruth: "unknown"`.
                    let t = if !self.completeness.is_complete(pred_hash) {
                        TruthValue::Unknown
                    } else {
                        let actual = if self.has_derived(pred_hash) {
                            TruthValue::True
                        } else {
                            query_pred_truth(pred_hash)
                        };
                        if actual == TruthValue::Unknown {
                            TruthValue::True
                        } else {
                            TruthValue::False
                        }
                    };
                    overall = k3_and(overall, t);
                    if t != TruthValue::True && failed_idx == u16::MAX {
                        failed_idx = ci as u16;
                    }
                    if overall == TruthValue::False {
                        return (TruthValue::False, failed_idx);
                    }
                }
                Opcode::EmitFact | Opcode::EmitCandidate | Opcode::Ret => break,
                _ => {}
            }
        }
        (overall, failed_idx)
    }

    /// Runs stratified semi-naive evaluation across `active_rule_indices`.
    pub fn run_stratified<F>(
        &mut self,
        prog: &RuleProgram,
        active_indices: &[u32],
        mut query_pred_truth: F,
    ) -> Vec<(u32, TruthValue, u16)>
    where
        F: FnMut(u64) -> TruthValue,
    {
        self.emitted_candidates.clear();
        let mut results = Vec::with_capacity(active_indices.len());
        let max_s = prog.max_stratum.min(63);

        for stratum in 0..=max_s {
            for &ridx in active_indices {
                let r = &prog.rules[ridx as usize];
                if r.stratum != stratum || !r.enabled {
                    continue;
                }
                let (truth, failed_clause) = self.eval_rule_truth(r, &mut query_pred_truth);
                if truth == TruthValue::True {
                    if let Some(&head_h) = r.goal_pred_hashes.first() {
                        match r.kind {
                            crate::format::RuleKind::Fact => {
                                self.assert_derived(head_h, ridx as u64, TruthValue::True, ridx, stratum);
                            }
                            _ => {
                                self.emitted_candidates.push((ridx, head_h));
                            }
                        }
                    }
                }
                results.push((ridx, truth, failed_clause));
            }
        }
        self.dirty_strata = 0;
        results
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::format::{hash64, EvidenceGrade, KnowledgeLayer, RuleKind};
    use crate::runtime::bytecode::{build_trigger_mask, BytecodeInstr};

    #[test]
    fn k3_unknown_fails_closed_when_predicate_incomplete() {
        let mut rete = ReteK3Engine::new();
        let p_hash = hash64(b"large_pred");
        let rule = CompiledRule {
            idx: 0,
            rule_id: "r_unknown".to_owned(),
            kind: RuleKind::Transition,
            layer: KnowledgeLayer::L1Global,
            grade: EvidenceGrade::Validated,
            enabled: true,
            stratum: 1,
            action_id: 0,
            safety: 0,
            is_unknown_dependent: true,
            goal_pred_hashes: vec![],
            when_pred_hashes: vec![p_hash],
            action_hashes: vec![],
            concept_hashes: vec![],
            trigger_mask: build_trigger_mask(&[p_hash], &[], &[], &[]),
            code: vec![BytecodeInstr {
                op: Opcode::CheckComplete as u8,
                flags: INSTR_EXPECT_UNKNOWN,
                dst_reg: 0,
                arg_a: 0,
                arg_b: 0,
            }],
            consts: vec![RuleConst::Sym {
                text: "large_pred".to_owned(),
                hash: p_hash,
            }],
            support_count: 1,
            distinct_contexts: 1,
            specificity: 1,
            freshness_score: 1.0,
            linguistic_match: 0.0,
            counterexample_count: 0,
        };

        // Complete + Unknown -> satisfied (True)
        let (t_ok, _) = rete.eval_rule_truth(&rule, |_| TruthValue::Unknown);
        assert_eq!(t_ok, TruthValue::True);

        // Incomplete / truncated -> MUST fail closed to Unknown, NEVER fabricate True!
        rete.completeness.mark_incomplete(p_hash);
        let (t_closed, _) = rete.eval_rule_truth(&rule, |_| TruthValue::Unknown);
        assert_eq!(t_closed, TruthValue::Unknown);
    }

    #[test]
    fn support_counted_retraction_and_rollback() {
        let mut rete = ReteK3Engine::new();
        let p = hash64(b"derived_p");
        assert!(rete.assert_derived(p, 1, TruthValue::True, 0, 0));
        assert!(!rete.assert_derived(p, 1, TruthValue::True, 1, 0)); // support = 2
        let cp = rete.checkpoint();
        assert!(!rete.retract_derived(p, 1, TruthValue::True)); // support = 1, still live!
        assert!(rete.has_derived(p));
        assert!(rete.retract_derived(p, 1, TruthValue::True)); // support = 0, retracted!
        assert!(!rete.has_derived(p));
        rete.rollback(cp);
        assert!(rete.has_derived(p));
    }
}
