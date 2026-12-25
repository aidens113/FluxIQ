//! Exact Kleene-K3 symbolic unification, stratified forward chaining, `GoalSpec`
//! evaluation, and multi-rule deterministic planner matching Core TS semantics
//! bit-for-bit (`totalScore` exact to `0.0001`, fail-closed `expectedTruth: "unknown"`,
//! safety/lasting gates, `goal.constraints`/`goal.select`, UTF-16 tie-breaking).

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Arc;

use serde_json::Value;

use crate::format::{
    cmp_utf16_code_units, hash64, mix64, semantic_fact_key, EvidenceGrade, KnowledgeLayer,
    RuleKind, TruthValue, NONE_U32,
};
use crate::reader::FxkmFile;
use crate::runtime::arena::L3Arena;
use crate::runtime::filters::{ExactHashSet, FastTombstoneSet};
use crate::runtime::ground_match::{analyze_text, RichObs};
use crate::runtime::relations::UnifiedIsaOracle;
use crate::runtime::rete_k3::{k3_and, k3_or, CompletenessMask};
use crate::runtime::rule_ir::{
    canonical_params_json, decode_fact_args_from_extras, ActionSpecIr, AtomIr, ClauseIr,
    EnvDefFull, GoalConstraintIr, GoalSelectIr, GoalSpecIr, MethodStepIr, RuleIr, TermIr, TermVal,
    WalMirror, REASON_BLOCKED_BY_SAFETY, REASON_CYCLE_DETECTED, REASON_NEEDS_REFINEMENT,
    REASON_OUTRANKED, REASON_PRECONDITION_FALSE, REASON_PRECONDITION_UNKNOWN, SAFETY_LASTING,
    SAFETY_READ_ONLY, SAFETY_REVERSIBLE,
};
use crate::runtime::scorer::score_rule_exact;
use crate::runtime::wire::{
    ActionDecision, AttrValKind, DecisionAux, DecisionStatus, DerivRef, RunnerUpRec,
    ScoreBreakdown8, StepDecisionFrame, OUT_FLAG_CYCLE_DETECTED, OUT_FLAG_REQUIRES_PERM,
};

#[derive(Clone, Debug)]
pub struct Assertion {
    pub id: String,
    pub pred: String,
    pub pred_hash: u64,
    pub args: Vec<TermVal>,
    pub truth: TruthValue,
    pub layer: KnowledgeLayer,
    pub match_strength: Option<f64>,
}

type Bindings = BTreeMap<String, TermVal>;

#[derive(Clone, Debug)]
struct MatchRow {
    bindings: Bindings,
    match_strengths: Vec<f64>,
}

/// Epoch-scoped cache of immutable KB facts, predicate presence, and static KB-only
/// derived facts (cleared automatically whenever `wal_epoch` changes).
#[derive(Default)]
pub struct KbStepCache {
    pub cached_epoch: u64,
    pub has_pred: HashMap<u64, bool>,
    pub facts_all: HashMap<u64, Vec<Assertion>>,
    pub facts_arg0: HashMap<(u64, String), Vec<Assertion>>,
    pub static_derived: HashMap<u64, Vec<Assertion>>,
    pub static_rule_idxs: HashSet<u32>,
    pub static_ready: bool,
}

impl KbStepCache {
    pub fn new() -> Self {
        Self {
            cached_epoch: u64::MAX,
            ..Self::default()
        }
    }

    #[inline]
    pub fn sync_epoch(&mut self, epoch: u64) {
        if self.cached_epoch != epoch {
            self.has_pred.clear();
            self.facts_all.clear();
            self.facts_arg0.clear();
            self.static_derived.clear();
            self.static_rule_idxs.clear();
            self.static_ready = false;
            self.cached_epoch = epoch;
        }
    }
}

/// Persistent reusable per-step scratch buffers owned by `FxkmRuntimeSession` so
/// steady-state ticks incur near-zero `HashMap`/`Vec` allocations or `drop` frees.
#[derive(Default)]
pub struct StepScratch {
    pub l3_by_pred: HashMap<u64, Vec<Assertion>>,
    pub l3_phrase_concepts: HashSet<u64>,
    pub l3_attr_keys: HashSet<u64>,
    pub derived_by_pred: HashMap<u64, Vec<Assertion>>,
    pub extra_by_pred: HashMap<u64, Vec<Assertion>>,
    pub input_bindings: BTreeMap<String, TermVal>,
    pub node_attrs: HashMap<String, HashMap<String, TermVal>>,
    pub node_parents: HashMap<String, String>,
    pub node_actions: HashMap<String, Vec<String>>,
    pub node_slots: HashMap<String, u32>,
    pub node_disabled: HashSet<String>,
}

impl StepScratch {
    pub fn new() -> Self {
        Self {
            l3_by_pred: HashMap::with_capacity(16),
            l3_phrase_concepts: HashSet::with_capacity(64),
            l3_attr_keys: HashSet::with_capacity(16),
            derived_by_pred: HashMap::with_capacity(16),
            extra_by_pred: HashMap::with_capacity(8),
            input_bindings: BTreeMap::new(),
            node_attrs: HashMap::with_capacity(32),
            node_parents: HashMap::with_capacity(16),
            node_actions: HashMap::with_capacity(32),
            node_slots: HashMap::with_capacity(32),
            node_disabled: HashSet::with_capacity(8),
        }
    }

    pub fn clear_for_step(&mut self) {
        for v in self.l3_by_pred.values_mut() {
            v.clear();
        }
        self.l3_phrase_concepts.clear();
        self.l3_attr_keys.clear();
        for v in self.derived_by_pred.values_mut() {
            v.clear();
        }
        for v in self.extra_by_pred.values_mut() {
            v.clear();
        }
        self.input_bindings.clear();
        for m in self.node_attrs.values_mut() {
            m.clear();
        }
        self.node_parents.clear();
        for v in self.node_actions.values_mut() {
            v.clear();
        }
        self.node_slots.clear();
        self.node_disabled.clear();
    }
}

/// Ephemeral per-step indexed fact view borrowing reusable `StepScratch` buffers.
pub struct StepWorld<'a> {
    pub arena: &'a L3Arena,
    pub l1: Option<&'a FxkmFile>,
    pub l2: &'a [Arc<FxkmFile>],
    pub l2_5_base: Option<&'a FxkmFile>,
    pub wal: &'a WalMirror,
    pub tombs: &'a FastTombstoneSet,
    pub fallback_preds: Option<&'a ExactHashSet>,
    pub isa_oracle: &'a UnifiedIsaOracle,
    pub completeness: &'a CompletenessMask,
    pub kb_cache: &'a mut KbStepCache,
    pub s: &'a mut StepScratch,
    pub data_returned: Option<Value>,
}

impl<'a> StepWorld<'a> {
    pub fn build_l3_index_into(
        arena: &L3Arena,
        env: &EnvDefFull,
        attr_obs: &HashMap<u32, Vec<RichObs>>,
        s: &mut StepScratch,
    ) {
        s.clear_for_step();
        let p_node_attr = hash64(b"node_attr");
        let p_node_parent = hash64(b"node_parent");
        let p_child_of = hash64(b"child_of");
        let p_offers_action = hash64(b"offers_action");

        for (slot, n) in arena.nodes.iter().enumerate() {
            if !n.alive {
                continue;
            }
            let nid_str = arena.get_node_id(slot as u32);
            let nid = nid_str.to_owned();
            s.node_slots.insert(nid.clone(), slot as u32);
            if n.parent != NONE_U32 {
                let pid = arena.get_node_id(n.parent);
                if !pid.is_empty() {
                    let pid_owned = pid.to_owned();
                    s.node_parents.insert(nid.clone(), pid_owned.clone());
                    s.l3_by_pred.entry(p_node_parent).or_default().push(Assertion {
                        id: String::new(),
                        pred: String::new(),
                        pred_hash: p_node_parent,
                        args: vec![TermVal::NodeId(nid.clone()), TermVal::NodeId(pid_owned.clone())],
                        truth: TruthValue::True,
                        layer: KnowledgeLayer::L3Task,
                        match_strength: None,
                    });
                    s.l3_by_pred.entry(p_child_of).or_default().push(Assertion {
                        id: String::new(),
                        pred: String::new(),
                        pred_hash: p_child_of,
                        args: vec![TermVal::NodeId(nid.clone()), TermVal::NodeId(pid_owned)],
                        truth: TruthValue::True,
                        layer: KnowledgeLayer::L3Task,
                        match_strength: None,
                    });
                }
            }
            let acts = s.node_actions.entry(nid.clone()).or_default();
            for adef in &env.actions {
                if adef.offered_on_shown {
                    acts.push(adef.name.clone());
                }
            }
            for (aid, adef) in env.actions.iter().enumerate() {
                if aid < 64 && ((n.action_mask >> aid) & 1) != 0 && !acts.contains(&adef.name) {
                    acts.push(adef.name.clone());
                }
            }
            if acts.len() > 1 {
                acts.sort_by(|a, b| cmp_utf16_code_units(a, b));
            }
            for act in acts.iter() {
                s.l3_by_pred.entry(p_offers_action).or_default().push(Assertion {
                    id: String::new(),
                    pred: String::new(),
                    pred_hash: p_offers_action,
                    args: vec![TermVal::NodeId(nid.clone()), TermVal::Str(act.clone())],
                    truth: TruthValue::True,
                    layer: KnowledgeLayer::L3Task,
                    match_strength: None,
                });
            }
            let attr_entry = s.node_attrs.entry(nid.clone()).or_default();

            if let Some(a_list) = arena.attrs_by_node.get(&(slot as u32)) {
                for &idx_u32 in a_list {
                    let a = &arena.attrs[idx_u32 as usize];
                    if !a.alive {
                        continue;
                    }
                    let Some(aname) = env.attr_names.get(a.attr_id as usize) else {
                        continue;
                    };
                    let tv = match a.kind {
                        AttrValKind::Str => TermVal::Str(arena.get_attr_str(idx_u32).to_owned()),
                        AttrValKind::F64 => TermVal::Num(a.num_val),
                        AttrValKind::Bool => TermVal::Bool(a.bool_val),
                        AttrValKind::NodeRef => {
                            TermVal::NodeId(arena.get_node_id(a.node_ref).to_owned())
                        }
                        AttrValKind::StrArr | AttrValKind::Raw => {
                            TermVal::Str(arena.get_attr_str(idx_u32).to_owned())
                        }
                        AttrValKind::Del => continue,
                    };
                    if aname == "disabled" && matches!(tv, TermVal::Bool(true)) {
                        s.node_disabled.insert(nid.clone());
                    }
                    s.l3_attr_keys.insert(hash64(aname.as_bytes()));
                    attr_entry.insert(aname.clone(), tv.clone());
                    s.l3_by_pred.entry(p_node_attr).or_default().push(Assertion {
                        id: String::new(),
                        pred: String::new(),
                        pred_hash: p_node_attr,
                        args: vec![TermVal::NodeId(nid.clone()), TermVal::Str(aname.clone()), tv],
                        truth: TruthValue::True,
                        layer: KnowledgeLayer::L3Task,
                        match_strength: None,
                    });

                    if let Some(obs_list) = attr_obs.get(&idx_u32) {
                        for ro in obs_list {
                            let ph = hash64(ro.pred.as_bytes());
                            if ro.pred == "phrase_concept" {
                                if let Some(TermVal::Str(ref c)) = ro.args.get(1) {
                                    s.l3_phrase_concepts.insert(hash64(c.as_bytes()));
                                }
                            }
                            s.l3_by_pred.entry(ph).or_default().push(Assertion {
                                id: String::new(),
                                pred: String::new(),
                                pred_hash: ph,
                                args: ro.args.clone(),
                                truth: TruthValue::True,
                                layer: KnowledgeLayer::L3Task,
                                match_strength: ro.match_strength,
                            });
                        }
                    }
                }
            }
        }

        if !env.ctx_keys.is_empty() {
            let p_ctx = hash64(b"view_context");
            for (cid, key) in env.ctx_keys.iter().enumerate() {
                if let Some(val) = arena.ctx_value(cid as u16) {
                    s.l3_by_pred.entry(p_ctx).or_default().push(Assertion {
                        id: String::new(),
                        pred: String::new(),
                        pred_hash: p_ctx,
                        args: vec![TermVal::Str(key.clone()), TermVal::Str(val.to_owned())],
                        truth: TruthValue::True,
                        layer: KnowledgeLayer::L3Task,
                        match_strength: None,
                    });
                }
            }
        }
    }

    pub fn is_subtype_of(&self, child: &str, ancestor: &str) -> bool {
        if child == ancestor {
            return true;
        }
        // Check WAL additions first
        for wf in self.wal.facts.values() {
            if wf.predicate == "is_a" && wf.truth == TruthValue::True && wf.arg0 == child {
                if wf.arg1.as_deref() == Some(ancestor) {
                    return true;
                }
            }
        }
        if let Some(f1) = self.l1 {
            let d = f1.dict();
            if let (Some(c), Some(a)) = (d.lookup(child), d.lookup(ancestor)) {
                let tax = f1.taxonomy();
                if self.isa_oracle.is_subtype_l1(
                    f1,
                    c,
                    tax.scc_of_pub(c),
                    a,
                    tax.scc_of_pub(a),
                    self.tombs,
                ) {
                    return true;
                }
            }
        }
        for f2 in self.l2.iter().rev() {
            let d = f2.dict();
            if let (Some(c), Some(a)) = (d.lookup(child), d.lookup(ancestor)) {
                if f2.taxonomy().is_subtype_of(c, a) {
                    return true;
                }
            }
        }
        if let Some(fb) = self.l2_5_base {
            let d = fb.dict();
            if let (Some(c), Some(a)) = (d.lookup(child), d.lookup(ancestor)) {
                if fb.taxonomy().is_subtype_of(c, a) {
                    return true;
                }
            }
        }
        false
    }

    fn collect_kb_facts_for_pred(&mut self, pred: &str, arg0_hint: Option<&str>) -> Vec<Assertion> {
        let pred_h = hash64(pred.as_bytes());
        if let Some(a0) = arg0_hint {
            let ck = (pred_h, a0.to_owned());
            if let Some(cached) = self.kb_cache.facts_arg0.get(&ck) {
                return cached.clone();
            }
            let rows = self.query_kb_facts_uncached(pred, pred_h, Some(a0));
            self.kb_cache.facts_arg0.insert(ck, rows.clone());
            return rows;
        }
        if let Some(cached) = self.kb_cache.facts_all.get(&pred_h) {
            return cached.clone();
        }
        let rows = self.query_kb_facts_uncached(pred, pred_h, None);
        self.kb_cache.facts_all.insert(pred_h, rows.clone());
        rows
    }

    fn query_kb_facts_uncached(
        &self,
        pred: &str,
        pred_h: u64,
        arg0_hint: Option<&str>,
    ) -> Vec<Assertion> {
        let mut out = Vec::new();
        let mut seen_sk: HashSet<u64> = HashSet::new();

        // 1. Live L2.5 WAL facts
        for wf in self.wal.facts.values() {
            if wf.predicate != pred {
                continue;
            }
            if let Some(h) = arg0_hint {
                if wf.arg0 != h {
                    continue;
                }
            }
            if self.wal.fact_tombstones.contains(&wf.sem_key) || !seen_sk.insert(wf.sem_key) {
                continue;
            }
            let args = decode_fact_args_from_extras(wf.extras.as_deref(), &wf.arg0, wf.arg1.as_deref());
            out.push(Assertion {
                id: format!("l2_5:wal:{:x}", wf.sem_key),
                pred: wf.predicate.clone(),
                pred_hash: pred_h,
                args,
                truth: wf.truth,
                layer: KnowledgeLayer::L2_5Workspace,
                match_strength: None,
            });
        }

        // 2. Immutable layers descending
        let scan_file = |f: &FxkmFile, out: &mut Vec<Assertion>, seen: &mut HashSet<u64>, is_l1: bool| {
            if let Some(fv) = f.filters() {
                if !fv.contains_pred_hash(pred_h) {
                    return;
                }
            } else if is_l1 {
                if let Some(exact) = self.fallback_preds {
                    if !exact.contains_hash(pred_h) {
                        return;
                    }
                }
            }
            let d = f.dict();
            let Some(pid) = d.lookup(pred) else { return };
            let facts = f.facts();
            let edges = if let Some(a0) = arg0_hint {
                let Some(a0_id) = d.lookup(a0) else { return };
                facts.lookup_out(a0_id, Some(pid), 128)
            } else if facts.sparse_pred_count(pid).is_some() {
                facts.lookup_by_sparse_pred(pid, 256)
            } else {
                return;
            };
            let mut b0 = Vec::with_capacity(64);
            let mut b1 = Vec::with_capacity(64);
            for e in edges {
                let Some(a0_s) = d.read_into(e.arg0, &mut b0).map(str::to_owned) else {
                    continue;
                };
                let a1_s = if e.arg1 == NONE_U32 {
                    None
                } else {
                    d.read_into(e.arg1, &mut b1).map(str::to_owned)
                };
                let extras = if e.has_extra { facts.get_extras(e.seq) } else { None };
                let sk = semantic_fact_key(pred, &a0_s, a1_s.as_deref(), extras.unwrap_or(&[]));
                if self.wal.fact_tombstones.contains(&sk) || !seen.insert(sk) {
                    continue;
                }
                let args = decode_fact_args_from_extras(extras, &a0_s, a1_s.as_deref());
                out.push(Assertion {
                    id: format!("{}:f:{}", f.header.layer.id_prefix(), e.seq),
                    pred: pred.to_owned(),
                    pred_hash: pred_h,
                    args,
                    truth: e.truth,
                    layer: e.layer,
                    match_strength: None,
                });
            }
        };

        if let Some(fb) = self.l2_5_base {
            scan_file(fb, &mut out, &mut seen_sk, false);
        }
        for f2 in self.l2.iter().rev() {
            scan_file(f2, &mut out, &mut seen_sk, false);
        }
        if let Some(f1) = self.l1 {
            scan_file(f1, &mut out, &mut seen_sk, true);
        }
        out
    }

    fn has_kb_pred_cached(&mut self, pred: &str, pred_h: u64) -> bool {
        if let Some(&b) = self.kb_cache.has_pred.get(&pred_h) {
            return b;
        }
        let mut found = self.wal.facts.values().any(|f| f.predicate == pred);
        if !found {
            for f in self.l2 {
                let hit = if let Some(fv) = f.filters() {
                    fv.contains_pred_hash(pred_h)
                } else {
                    f.dict().lookup(pred).is_some()
                };
                if hit {
                    found = true;
                    break;
                }
            }
        }
        if !found {
            if let Some(f) = self.l2_5_base {
                found = if let Some(fv) = f.filters() {
                    fv.contains_pred_hash(pred_h)
                } else {
                    f.dict().lookup(pred).is_some()
                };
            }
        }
        if !found {
            if let Some(f1) = self.l1 {
                found = if let Some(fv) = f1.filters() {
                    fv.contains_pred_hash(pred_h)
                } else if let Some(exact) = self.fallback_preds {
                    exact.contains_hash(pred_h)
                } else {
                    f1.dict().lookup(pred).is_some()
                };
            }
        }
        self.kb_cache.has_pred.insert(pred_h, found);
        found
    }

    fn has_any_pred_fast(&mut self, pred: &str, pred_h: u64) -> bool {
        if self.s.l3_by_pred.get(&pred_h).map_or(false, |v| !v.is_empty())
            || self.s.derived_by_pred.get(&pred_h).map_or(false, |v| !v.is_empty())
            || self.s.extra_by_pred.get(&pred_h).map_or(false, |v| !v.is_empty())
        {
            return true;
        }
        if matches!(
            pred,
            "is_a" | "input_binding" | "text_contains" | "matches_query" | "sibling_of"
        ) {
            return true;
        }
        if matches!(
            pred,
            "node_attr"
                | "node_parent"
                | "child_of"
                | "offers_action"
                | "phrase_concept"
                | "text_tokens"
                | "parsed_currency"
                | "parsed_rating"
                | "parsed_percent"
                | "parsed_count"
                | "parsed_date"
                | "parsed_datetime"
                | "parsed_file_extension"
                | "active_goal_kind"
                | "view_context"
        ) {
            return false;
        }
        self.has_kb_pred_cached(pred, pred_h)
    }

    #[inline]
    fn estimate_clause_cost(&self, cl: &ClauseIr) -> usize {
        if cl.expected == TruthValue::Unknown {
            return 100_000;
        }
        if cl.expected == TruthValue::False {
            return 90_000;
        }
        let mut count = self.s.l3_by_pred.get(&cl.atom.pred_hash).map_or(0, Vec::len)
            + self.s.derived_by_pred.get(&cl.atom.pred_hash).map_or(0, Vec::len)
            + self.s.extra_by_pred.get(&cl.atom.pred_hash).map_or(0, Vec::len);
        if count > 0 {
            let ground_args = cl
                .atom
                .args
                .iter()
                .filter(|a| matches!(a, TermIr::Ground(_)))
                .count();
            return count.saturating_sub(ground_args.min(count - 1)).max(1);
        }
        if let Some(kb) = self.kb_cache.facts_all.get(&cl.atom.pred_hash) {
            count = kb.len();
            return 500 + count;
        }
        match cl.atom.pred.as_str() {
            "input_binding" => 1 + self.s.input_bindings.len(),
            "is_a" => 50,
            "matches_query" | "text_contains" => 200,
            "sibling_of" => 150,
            _ => 1_000,
        }
    }

    fn collect_assertions(&mut self, atom: &AtomIr, bindings: &Bindings) -> Vec<Assertion> {
        let mut out = Vec::new();
        let pred = atom.pred.as_str();
        let sub_arg = |i: usize| -> Option<TermVal> {
            match atom.args.get(i)? {
                TermIr::Ground(tv) => Some(tv.clone()),
                TermIr::Var { name, .. } => bindings.get(name).cloned(),
            }
        };

        // Built-ins
        if pred == "is_a" && atom.args.len() == 2 {
            let a0 = sub_arg(0);
            let a1 = sub_arg(1);
            if let (Some(TermVal::Str(c)), Some(TermVal::Str(a))) = (&a0, &a1) {
                if self.is_subtype_of(c, a) {
                    out.push(Assertion {
                        id: format!("tax:{c}:{a}"),
                        pred: "is_a".to_owned(),
                        pred_hash: atom.pred_hash,
                        args: vec![TermVal::Str(c.clone()), TermVal::Str(a.clone())],
                        truth: TruthValue::True,
                        layer: KnowledgeLayer::L1Global,
                        match_strength: None,
                    });
                }
            }
            return out;
        }
        if pred == "input_binding" && atom.args.len() == 2 {
            if let Some(TermVal::Str(k)) = sub_arg(0) {
                if let Some(v) = self.s.input_bindings.get(&k) {
                    out.push(Assertion {
                        id: String::new(),
                        pred: String::new(),
                        pred_hash: atom.pred_hash,
                        args: vec![TermVal::Str(k), v.clone()],
                        truth: TruthValue::True,
                        layer: KnowledgeLayer::L3Task,
                        match_strength: None,
                    });
                }
            } else {
                for (k, v) in &self.s.input_bindings {
                    out.push(Assertion {
                        id: String::new(),
                        pred: String::new(),
                        pred_hash: atom.pred_hash,
                        args: vec![TermVal::Str(k.clone()), v.clone()],
                        truth: TruthValue::True,
                        layer: KnowledgeLayer::L3Task,
                        match_strength: None,
                    });
                }
            }
            return out;
        }
        if pred == "sibling_of" && atom.args.len() == 2 {
            if let Some(TermVal::NodeId(nid)) = sub_arg(0) {
                if let Some(&slot) = self.s.node_slots.get(&nid) {
                    self.arena.for_each_sibling(slot, |sib_slot| {
                        let sid = self.arena.get_node_id(sib_slot).to_owned();
                        out.push(Assertion {
                            id: String::new(),
                            pred: String::new(),
                            pred_hash: atom.pred_hash,
                            args: vec![TermVal::NodeId(nid.clone()), TermVal::NodeId(sid)],
                            truth: TruthValue::True,
                            layer: KnowledgeLayer::L3Task,
                            match_strength: None,
                        });
                    });
                }
            }
            return out;
        }
        if pred == "matches_query" || pred == "text_contains" {
            self.collect_text_match_assertions(atom, &sub_arg, &mut out);
            return out;
        }

        if let Some(rows) = self.s.l3_by_pred.get(&atom.pred_hash) {
            out.extend(rows.iter().cloned());
        }
        if let Some(rows) = self.s.derived_by_pred.get(&atom.pred_hash) {
            out.extend(rows.iter().cloned());
        }
        if let Some(rows) = self.s.extra_by_pred.get(&atom.pred_hash) {
            out.extend(rows.iter().cloned());
        }
        if !matches!(
            pred,
            "node_attr" | "node_parent" | "child_of" | "offers_action" | "phrase_concept"
                | "text_tokens" | "parsed_currency" | "parsed_rating" | "parsed_percent"
                | "parsed_count" | "parsed_date" | "parsed_datetime" | "parsed_file_extension"
                | "active_goal_kind"
        ) {
            let hint = sub_arg(0).and_then(|t| t.as_str().map(str::to_owned));
            out.extend(self.collect_kb_facts_for_pred(pred, hint.as_deref()));
        }
        out
    }

    /// Zero-clone assertion collector: pre-filters ground literal args BEFORE cloning!
    fn collect_matching_assertions(
        &mut self,
        atom: &AtomIr,
        bindings: &Bindings,
    ) -> Vec<(Bindings, TruthValue, Option<f64>, Vec<TermVal>)> {
        let mut out = Vec::new();
        let pred = atom.pred.as_str();
        if matches!(
            pred,
            "node_attr" | "node_parent" | "child_of" | "offers_action" | "phrase_concept"
                | "text_tokens" | "parsed_currency" | "parsed_rating" | "parsed_percent"
                | "parsed_count" | "parsed_date" | "parsed_datetime" | "parsed_file_extension"
                | "active_goal_kind"
        ) {
            if let Some(rows) = self.s.l3_by_pred.get(&atom.pred_hash) {
                for a in rows {
                    if let Some(u) = unify_args_slice(self, &atom.args, &a.args, bindings) {
                        out.push((u, a.truth, a.match_strength, a.args.clone()));
                    }
                }
            }
            if let Some(rows) = self.s.derived_by_pred.get(&atom.pred_hash) {
                for a in rows {
                    if let Some(u) = unify_args_slice(self, &atom.args, &a.args, bindings) {
                        out.push((u, a.truth, a.match_strength, a.args.clone()));
                    }
                }
            }
            if let Some(rows) = self.s.extra_by_pred.get(&atom.pred_hash) {
                for a in rows {
                    if let Some(u) = unify_args_slice(self, &atom.args, &a.args, bindings) {
                        out.push((u, a.truth, a.match_strength, a.args.clone()));
                    }
                }
            }
            return out;
        }
        let raw = self.collect_assertions(atom, bindings);
        for a in raw {
            if let Some(u) = self.unify_args(&atom.args, &a.args, bindings) {
                out.push((u, a.truth, a.match_strength, a.args));
            }
        }
        out
    }

    fn collect_text_match_assertions(
        &self,
        atom: &AtomIr,
        sub_arg: &dyn Fn(usize) -> Option<TermVal>,
        out: &mut Vec<Assertion>,
    ) {
        let (target_opt, attr_opt, query_opt) = match atom.args.len() {
            2 => (sub_arg(0), None, sub_arg(1)),
            3 => (sub_arg(0), sub_arg(1), sub_arg(2)),
            _ => return,
        };
        let Some(TermVal::Str(query)) = query_opt else {
            return;
        };
        let q_norm = analyze_text(&query);
        if q_norm.normalized.is_empty() {
            return;
        }
        let check_node = |nid: &str, out: &mut Vec<Assertion>| {
            let Some(attrs) = self.s.node_attrs.get(nid) else {
                return;
            };
            for (k, v) in attrs {
                if let Some(TermVal::Str(ref want_attr)) = attr_opt {
                    if k != want_attr {
                        continue;
                    }
                }
                let Some(s) = v.as_str() else { continue };
                let hay = analyze_text(s);
                let matched = hay.normalized.contains(&q_norm.normalized)
                    || hay.lemmas.join(" ").contains(&q_norm.lemmas.join(" "));
                if matched {
                    let args = if atom.args.len() == 2 {
                        vec![TermVal::NodeId(nid.to_owned()), TermVal::Str(query.clone())]
                    } else {
                        vec![
                            TermVal::NodeId(nid.to_owned()),
                            TermVal::Str(k.clone()),
                            TermVal::Str(query.clone()),
                        ]
                    };
                    out.push(Assertion {
                        id: String::new(),
                        pred: String::new(),
                        pred_hash: atom.pred_hash,
                        args,
                        truth: TruthValue::True,
                        layer: KnowledgeLayer::L3Task,
                        match_strength: Some(1.0),
                    });
                }
            }
        };
        if let Some(TermVal::NodeId(nid)) = target_opt {
            check_node(&nid, out);
        } else {
            let mut ids: Vec<&String> = self.s.node_attrs.keys().collect();
            ids.sort_by(|a, b| cmp_utf16_code_units(a, b));
            for nid in ids {
                check_node(nid, out);
            }
        }
    }

    fn unify_args(&self, pattern: &[TermIr], candidate: &[TermVal], init: &Bindings) -> Option<Bindings> {
        if pattern.len() != candidate.len() {
            return None;
        }
        let mut next = init.clone();
        for (p, c) in pattern.iter().zip(candidate.iter()) {
            match p {
                TermIr::Ground(gt) => {
                    if !gt.eq_exact(c) {
                        return None;
                    }
                }
                TermIr::Var { name, value_type } => {
                    if let Some(bound) = next.get(name) {
                        if !bound.eq_exact(c) {
                            return None;
                        }
                    } else {
                        if let Some(vt) = value_type.as_deref() {
                            let ok = match vt {
                                "nodeId" => matches!(c, TermVal::NodeId(_)),
                                "string" => matches!(c, TermVal::Str(_)),
                                "number" => matches!(c, TermVal::Num(_)),
                                "boolean" => matches!(c, TermVal::Bool(_)),
                                other => c.as_str().map_or(false, |s| self.is_subtype_of(s, other)),
                            };
                            if !ok {
                                return None;
                            }
                        }
                        next.insert(name.clone(), c.clone());
                    }
                }
            }
        }
        Some(next)
    }

    fn eval_clauses(&mut self, clauses: &[ClauseIr], init: &Bindings) -> (TruthValue, Vec<MatchRow>, Option<u16>) {
        // Fast skip: absent positive predicate OR absent literal `phrase_concept` / `node_attr` key (`~3 ns`!).
        for (ci, cl) in clauses.iter().enumerate() {
            if cl.expected != TruthValue::True {
                continue;
            }
            if !self.has_any_pred_fast(&cl.atom.pred, cl.atom.pred_hash) {
                return (TruthValue::Unknown, Vec::new(), Some(ci as u16));
            }
            if cl.atom.pred == "phrase_concept" {
                if let Some(TermIr::Ground(TermVal::Str(ref concept))) = cl.atom.args.get(1) {
                    if !self.s.l3_phrase_concepts.contains(&hash64(concept.as_bytes())) {
                        return (TruthValue::Unknown, Vec::new(), Some(ci as u16));
                    }
                }
            } else if cl.atom.pred == "node_attr" {
                if let Some(TermIr::Ground(TermVal::Str(ref key))) = cl.atom.args.get(1) {
                    if !self.s.l3_attr_keys.contains(&hash64(key.as_bytes())) {
                        return (TruthValue::Unknown, Vec::new(), Some(ci as u16));
                    }
                }
            }
        }
        if clauses.is_empty() {
            return (
                TruthValue::True,
                vec![MatchRow {
                    bindings: init.clone(),
                    match_strengths: Vec::new(),
                }],
                None,
            );
        }
        // Evaluate cheapest / L3-selective positive clauses first (stack array for <=16 clauses).
        let mut stack_order = [0usize; 16];
        let mut heap_order: Vec<usize>;
        let order: &mut [usize] = if clauses.len() <= 16 {
            for i in 0..clauses.len() {
                stack_order[i] = i;
            }
            &mut stack_order[..clauses.len()]
        } else {
            heap_order = (0..clauses.len()).collect();
            &mut heap_order[..]
        };
        if order.len() > 1 {
            order.sort_by_key(|&i| (self.estimate_clause_cost(&clauses[i]), i));
        }

        let mut matches = vec![MatchRow {
            bindings: init.clone(),
            match_strengths: Vec::new(),
        }];
        let mut overall = TruthValue::True;
        let mut failed_idx = None;

        for &ci in order.iter() {
            let cl = &clauses[ci];
            let mut next_matches = Vec::new();
            let mut clause_truths = Vec::with_capacity(matches.len());
            for m in &matches {
                let matched = self.collect_matching_assertions(&cl.atom, &m.bindings);
                // Flat Vec<bucket> avoids BTreeMap node allocs for typical small match counts.
                let mut buckets: Vec<(u64, Bindings, TruthValue, Option<f64>)> =
                    Vec::with_capacity(matched.len());
                for (u, truth, ms, args) in matched {
                    let mut key = cl.atom.pred_hash;
                    for tv in &args {
                        key = mix64(key ^ hash_term_val(tv));
                    }
                    if let Some(slot) = buckets.iter_mut().find(|b| b.0 == key) {
                        if truth == TruthValue::False {
                            slot.2 = TruthValue::False;
                            slot.3 = ms;
                        } else if truth == TruthValue::True && slot.2 != TruthValue::False {
                            if slot.2 != TruthValue::True {
                                slot.2 = TruthValue::True;
                                slot.3 = ms;
                            } else if slot.3.is_none() {
                                slot.3 = ms;
                            }
                        }
                    } else {
                        buckets.push((key, u, truth, ms));
                    }
                }
                if cl.expected == TruthValue::Unknown {
                    let any_known = buckets.iter().any(|b| b.2 != TruthValue::Unknown);
                    if any_known {
                        clause_truths.push(TruthValue::False);
                    } else if !self.completeness.is_complete(cl.atom.pred_hash) {
                        clause_truths.push(TruthValue::Unknown);
                    } else {
                        clause_truths.push(TruthValue::True);
                        next_matches.push(m.clone());
                    }
                    continue;
                }
                if buckets.is_empty() {
                    clause_truths.push(TruthValue::Unknown);
                    continue;
                }
                for (_, ub, eff, rep_ms) in buckets {
                    if eff == cl.expected {
                        clause_truths.push(TruthValue::True);
                        let mut ms = m.match_strengths.clone();
                        if let Some(s) = rep_ms {
                            ms.push(s);
                        }
                        next_matches.push(MatchRow {
                            bindings: ub,
                            match_strengths: ms,
                        });
                    } else if eff == TruthValue::Unknown {
                        clause_truths.push(TruthValue::Unknown);
                    } else {
                        clause_truths.push(TruthValue::False);
                    }
                }
            }
            let ct = clause_truths
                .into_iter()
                .fold(TruthValue::Unknown, k3_or);
            if ct != TruthValue::True && failed_idx.is_none() {
                failed_idx = Some(ci as u16);
            }
            overall = k3_and(overall, ct);
            if overall == TruthValue::False || next_matches.is_empty() {
                return (overall, Vec::new(), failed_idx);
            }
            if next_matches.len() > 1 {
                let mut seen_b = HashSet::with_capacity(next_matches.len());
                next_matches.retain(|row| {
                    let mut h = 0xcbf2_9ce4_8422_2325u64;
                    for (k, v) in &row.bindings {
                        h = mix64(h ^ hash64(k.as_bytes()));
                        h = mix64(h ^ hash_term_val(v));
                    }
                    seen_b.insert(h)
                });
            }
            matches = next_matches;
        }
        (overall, matches, failed_idx)
    }

    pub fn run_fact_rules(&mut self, rules: &[RuleIr]) {
        // Compute KB-only positive FactRules ONCE per `wal_epoch` (e.g. `unit_of x unit_of`).
        if !self.kb_cache.static_ready {
            let mut dynamic_preds: HashSet<u64> = HashSet::new();
            for p in [
                "node_attr",
                "node_parent",
                "child_of",
                "sibling_of",
                "offers_action",
                "phrase_concept",
                "text_tokens",
                "parsed_currency",
                "parsed_rating",
                "parsed_percent",
                "parsed_count",
                "parsed_date",
                "parsed_datetime",
                "parsed_file_extension",
                "view_context",
                "view_state",
                "input_binding",
                "text_contains",
                "matches_query",
                "active_goal_kind",
                "is_a",
            ] {
                dynamic_preds.insert(hash64(p.as_bytes()));
            }
            // Fixed-point propagate dynamic dependency across FactRule heads.
            loop {
                let mut added = false;
                for r in rules {
                    if r.kind != RuleKind::Fact || !r.enabled {
                        continue;
                    }
                    let Some(ref head) = r.assert_atom else { continue };
                    let depends_dyn = r.when.iter().any(|c| {
                        c.expected != TruthValue::True || dynamic_preds.contains(&c.atom.pred_hash)
                    });
                    if depends_dyn && dynamic_preds.insert(head.pred_hash) {
                        added = true;
                    }
                }
                if !added {
                    break;
                }
            }
            let mut static_by_stratum: BTreeMap<u8, Vec<&RuleIr>> = BTreeMap::new();
            for r in rules {
                if r.kind != RuleKind::Fact || !r.enabled {
                    continue;
                }
                if matches!(r.grade, EvidenceGrade::Refuted | EvidenceGrade::NeedsRefinement) {
                    continue;
                }
                let is_static = r
                    .when
                    .iter()
                    .all(|c| c.expected == TruthValue::True && !dynamic_preds.contains(&c.atom.pred_hash));
                if is_static {
                    self.kb_cache.static_rule_idxs.insert(r.idx);
                    static_by_stratum.entry(r.stratum).or_default().push(r);
                }
            }
            let mut seen_s: HashSet<u64> = HashSet::new();
            for (_stratum, bucket) in static_by_stratum {
                let mut batch: Vec<Assertion> = Vec::new();
                for r in bucket {
                    let Some(ref head) = r.assert_atom else { continue };
                    let (t, matches, _) = self.eval_clauses(&r.when, &BTreeMap::new());
                    if t != TruthValue::True {
                        continue;
                    }
                    for m in matches {
                        let mut g_args = Vec::with_capacity(head.args.len());
                        let mut ground = true;
                        for a in &head.args {
                            match a {
                                TermIr::Ground(tv) => g_args.push(tv.clone()),
                                TermIr::Var { name, .. } => {
                                    if let Some(bv) = m.bindings.get(name) {
                                        g_args.push(bv.clone());
                                    } else {
                                        ground = false;
                                        break;
                                    }
                                }
                            }
                        }
                        if !ground {
                            continue;
                        }
                        let mut dk = head.pred_hash;
                        for g in &g_args {
                            dk = mix64(dk ^ hash64(g.serialize_canonical().as_bytes()));
                        }
                        dk = mix64(dk ^ (r.assert_truth as u64));
                        if seen_s.insert(dk) {
                            batch.push(Assertion {
                                id: format!("drv_{}_{}", r.rule_id, seen_s.len()),
                                pred: head.pred.clone(),
                                pred_hash: head.pred_hash,
                                args: g_args,
                                truth: r.assert_truth,
                                layer: r.layer,
                                match_strength: avg(&m.match_strengths),
                            });
                        }
                    }
                }
                for a in batch {
                    self.kb_cache
                        .static_derived
                        .entry(a.pred_hash)
                        .or_default()
                        .push(a.clone());
                    self.s.derived_by_pred.entry(a.pred_hash).or_default().push(a);
                }
            }
            self.kb_cache.static_ready = true;
        } else if !self.kb_cache.static_derived.is_empty() {
            for (&ph, rows) in &self.kb_cache.static_derived {
                self.s.derived_by_pred.entry(ph).or_default().extend(rows.iter().cloned());
            }
        }

        let mut by_stratum: BTreeMap<u8, Vec<&RuleIr>> = BTreeMap::new();
        for r in rules {
            if r.kind != RuleKind::Fact || !r.enabled || self.kb_cache.static_rule_idxs.contains(&r.idx) {
                continue;
            }
            if matches!(r.grade, EvidenceGrade::Refuted | EvidenceGrade::NeedsRefinement) {
                continue;
            }
            by_stratum.entry(r.stratum).or_default().push(r);
        }
        let mut seen: HashSet<u64> = HashSet::new();
        for (_stratum, bucket) in by_stratum {
            let mut batch: Vec<Assertion> = Vec::new();
            for r in bucket {
                let Some(ref head) = r.assert_atom else {
                    continue;
                };
                let (t, matches, _) = self.eval_clauses(&r.when, &BTreeMap::new());
                if t != TruthValue::True {
                    continue;
                }
                for m in matches {
                    let mut g_args = Vec::with_capacity(head.args.len());
                    let mut ground = true;
                    for a in &head.args {
                        match a {
                            TermIr::Ground(tv) => g_args.push(tv.clone()),
                            TermIr::Var { name, .. } => {
                                if let Some(bv) = m.bindings.get(name) {
                                    g_args.push(bv.clone());
                                } else {
                                    ground = false;
                                    break;
                                }
                            }
                        }
                    }
                    if !ground {
                        continue;
                    }
                    let mut dk = head.pred_hash;
                    for g in &g_args {
                        dk = mix64(dk ^ hash64(g.serialize_canonical().as_bytes()));
                    }
                    dk = mix64(dk ^ (r.assert_truth as u64));
                    if seen.insert(dk) {
                        let ms = avg(&m.match_strengths);
                        batch.push(Assertion {
                            id: format!("drv_{}_{}", r.rule_id, seen.len()),
                            pred: head.pred.clone(),
                            pred_hash: head.pred_hash,
                            args: g_args,
                            truth: r.assert_truth,
                            layer: r.layer,
                            match_strength: ms,
                        });
                    }
                }
            }
            for a in batch {
                self.s.derived_by_pred.entry(a.pred_hash).or_default().push(a);
            }
        }
    }

    pub fn eval_goal(&mut self, goal: &GoalSpecIr) -> (TruthValue, Option<GoalSpecIr>) {
        let verify_t = if goal.verify().is_empty() {
            TruthValue::True
        } else {
            self.eval_clauses(goal.verify(), &BTreeMap::new()).0
        };
        match goal {
            GoalSpecIr::AchieveFacts { facts, .. } => {
                let (ft, _, _) = self.eval_clauses(facts, &BTreeMap::new());
                (k3_and(ft, verify_t), None)
            }
            GoalSpecIr::ExtractData { fields, .. } => {
                let records = collect_records(self.data_returned.as_ref());
                let more = has_more(self.data_returned.as_ref());
                let ok = !records.is_empty()
                    && records.iter().all(|rec| fields.iter().all(|f| rec.contains_key(f)));
                if ok && !more {
                    (k3_and(TruthValue::True, verify_t), None)
                } else if verify_t == TruthValue::False {
                    (TruthValue::False, None)
                } else {
                    (TruthValue::Unknown, None)
                }
            }
            GoalSpecIr::Sequence { steps, .. } => {
                let mut res = Vec::with_capacity(steps.len());
                for s in steps {
                    res.push(self.eval_goal(s));
                }
                let seq_t = res.iter().fold(TruthValue::True, |acc, (t, _)| k3_and(acc, *t));
                let combined = k3_and(seq_t, verify_t);
                if combined == TruthValue::True || combined == TruthValue::False {
                    (combined, None)
                } else {
                    let pos = res.iter().position(|(t, _)| *t != TruthValue::True).unwrap_or(0);
                    let active = res[pos].1.clone().unwrap_or_else(|| steps[pos].clone());
                    (TruthValue::Unknown, Some(active))
                }
            }
            GoalSpecIr::AnyOf { alternatives, .. } => {
                let mut res = Vec::with_capacity(alternatives.len());
                for a in alternatives {
                    res.push(self.eval_goal(a));
                }
                let any_t = res.iter().fold(TruthValue::False, |acc, (t, _)| k3_or(acc, *t));
                let combined = k3_and(any_t, verify_t);
                if combined == TruthValue::True || combined == TruthValue::False {
                    (combined, None)
                } else {
                    let pos = res.iter().position(|(t, _)| *t == TruthValue::Unknown).unwrap_or(0);
                    let active = res[pos].1.clone().unwrap_or_else(|| alternatives[pos].clone());
                    (TruthValue::Unknown, Some(active))
                }
            }
        }
    }

    fn resolve_effective_safety(&mut self, declared: u8, action_name: &str, env: &EnvDefFull) -> u8 {
        if declared == SAFETY_LASTING || env.action_def(action_name).map_or(false, |d| d.lasting) {
            return SAFETY_LASTING;
        }
        let mut concept = action_name.to_owned();
        for f in self.collect_kb_facts_for_pred("action_alias", Some(action_name)) {
            if f.args.get(0).and_then(TermVal::as_str) == Some(action_name) {
                if let Some(c) = f.args.get(1).and_then(TermVal::as_str) {
                    concept = c.to_owned();
                    break;
                }
            }
        }
        for f in self.collect_kb_facts_for_pred("action_risk", Some(&concept)) {
            if f.args.get(0).and_then(TermVal::as_str) != Some(concept.as_str()) {
                continue;
            }
            let risk = f.args.get(1).and_then(TermVal::as_str).unwrap_or("");
            let req_perm = matches!(f.args.get(3), Some(TermVal::Bool(true)));
            if req_perm || matches!(risk, "irreversible" | "high_stakes" | "lasting") {
                return SAFETY_LASTING;
            }
            if risk == "reversible" {
                return declared.max(SAFETY_REVERSIBLE);
            }
            if risk == "read_only" {
                return declared.max(SAFETY_READ_ONLY);
            }
        }
        declared
    }

    fn resolve_field_value(
        &self,
        field: &str,
        bindings: &Bindings,
        target_nid: Option<&str>,
        select: Option<&GoalSelectIr>,
    ) -> Option<TermVal> {
        if let Some(v) = bindings.get(field) {
            return Some(v.clone());
        }
        let mut nids: Vec<&str> = Vec::new();
        if let Some(sel) = select {
            if let Some(TermVal::NodeId(n)) = bindings.get(&sel.target_var) {
                nids.push(n.as_str());
            }
        }
        if let Some(TermVal::NodeId(n)) = bindings.get("item") {
            if !nids.contains(&n.as_str()) {
                nids.push(n.as_str());
            }
        }
        if let Some(t) = target_nid {
            if !nids.contains(&t) {
                nids.push(t);
            }
        }
        for nid in nids {
            if let Some(v) = self.resolve_node_field(nid, field) {
                return Some(v);
            }
            if let Some(parent) = self.s.node_parents.get(nid) {
                if let Some(v) = self.resolve_node_field(parent, field) {
                    return Some(v);
                }
            }
        }
        None
    }

    fn resolve_node_field(&self, nid: &str, field: &str) -> Option<TermVal> {
        if let Some(v) = self.s.node_attrs.get(nid).and_then(|m| m.get(field)) {
            return Some(v.clone());
        }
        if field == "available" {
            let ph = hash64(b"item_available");
            if let Some(rows) = self.s.derived_by_pred.get(&ph) {
                for r in rows {
                    if r.args.get(0).and_then(TermVal::as_str) == Some(nid) {
                        return Some(TermVal::Bool(r.truth == TruthValue::True));
                    }
                }
            }
            let p_pc = hash64(b"phrase_concept");
            let mut saw_pos = false;
            if let Some(rows) = self.s.l3_by_pred.get(&p_pc) {
                for r in rows {
                    if r.args.get(0).and_then(TermVal::as_str) == Some(nid)
                        && r.args.get(1).and_then(TermVal::as_str) == Some("available")
                    {
                        match r.args.get(2).and_then(TermVal::as_str) {
                            Some("negative") => return Some(TermVal::Bool(false)),
                            Some("positive") => saw_pos = true,
                            _ => {}
                        }
                    }
                }
            }
            if saw_pos {
                return Some(TermVal::Bool(true));
            }
        } else if field == "price" {
            let ph = hash64(b"container_price");
            if let Some(rows) = self.s.derived_by_pred.get(&ph) {
                for r in rows {
                    if r.truth == TruthValue::True
                        && r.args.get(0).and_then(TermVal::as_str) == Some(nid)
                    {
                        if let Some(TermVal::Num(n)) = r.args.get(1) {
                            return Some(TermVal::Num(*n));
                        }
                    }
                }
            }
        }
        None
    }

    fn check_constraints(
        &self,
        constraints: &[GoalConstraintIr],
        select: Option<&GoalSelectIr>,
        bindings: &Bindings,
        target_nid: Option<&str>,
    ) -> Result<(), String> {
        if constraints.is_empty() {
            return Ok(());
        }
        let target_bound = select.map_or(false, |s| bindings.contains_key(&s.target_var));
        if select.is_some() && !target_bound {
            return Ok(());
        }
        for c in constraints {
            let actual = self.resolve_field_value(&c.field, bindings, target_nid, select);
            let expected = match &c.value {
                TermIr::Ground(tv) => Some(tv.clone()),
                TermIr::Var { name, .. } => bindings.get(name).or_else(|| self.s.input_bindings.get(name)).cloned(),
            };
            let Some(act) = actual else {
                if target_bound {
                    return Err(format!("Constraint \"{}\" missing value", c.field));
                }
                continue;
            };
            let Some(exp) = expected else {
                return Err(format!("Constraint \"{}\" unresolved expected value", c.field));
            };
            let ok = match c.operator.as_str() {
                "eq" => act.eq_exact(&exp),
                "neq" => !act.eq_exact(&exp),
                "lt" => matches!((act.as_f64(), exp.as_f64()), (Some(a), Some(b)) if a < b),
                "lte" => matches!((act.as_f64(), exp.as_f64()), (Some(a), Some(b)) if a <= b),
                "gt" => matches!((act.as_f64(), exp.as_f64()), (Some(a), Some(b)) if a > b),
                "gte" => matches!((act.as_f64(), exp.as_f64()), (Some(a), Some(b)) if a >= b),
                "contains" => match (act.as_str(), exp.as_str()) {
                    (Some(a), Some(b)) => analyze_text(a).normalized.contains(&analyze_text(b).normalized),
                    _ => false,
                },
                "matches_concept" => match (act.as_str(), exp.as_str()) {
                    (Some(a), Some(b)) => self.is_subtype_of(&a.to_lowercase(), &b.to_lowercase()),
                    _ => false,
                },
                _ => false,
            };
            if !ok {
                return Err(format!("Constraint failed: {} {}", c.field, c.operator));
            }
        }
        Ok(())
    }
}

#[inline]
fn hash_term_val(tv: &TermVal) -> u64 {
    match tv {
        TermVal::NodeId(s) => mix64(0x1111 ^ hash64(s.as_bytes())),
        TermVal::Str(s) => mix64(0x2222 ^ hash64(s.as_bytes())),
        TermVal::Num(n) => {
            let bits = if *n == 0.0 { 0u64 } else { n.to_bits() };
            mix64(0x3333 ^ bits)
        }
        TermVal::Bool(b) => mix64(0x4444 ^ u64::from(*b)),
        TermVal::Null => 0x5555_5555_5555_5555,
    }
}

#[inline]
fn unify_args_slice(
    world: &StepWorld<'_>,
    pattern: &[TermIr],
    candidate: &[TermVal],
    init: &Bindings,
) -> Option<Bindings> {
    world.unify_args(pattern, candidate, init)
}

#[allow(dead_code)]
fn effective_truth_owned(rows: &[Assertion]) -> TruthValue {
    let mut saw_true = false;
    for r in rows {
        if r.truth == TruthValue::False {
            return TruthValue::False;
        }
        if r.truth == TruthValue::True {
            saw_true = true;
        }
    }
    if saw_true {
        TruthValue::True
    } else {
        TruthValue::Unknown
    }
}

fn avg(vals: &[f64]) -> Option<f64> {
    if vals.is_empty() {
        None
    } else {
        Some(vals.iter().sum::<f64>() / vals.len() as f64)
    }
}

fn collect_records(val: Option<&Value>) -> Vec<&serde_json::Map<String, Value>> {
    let Some(v) = val else { return Vec::new() };
    let mut out = Vec::new();
    match v {
        Value::Array(arr) => {
            for e in arr {
                if let Some(m) = e.as_object() {
                    out.push(m);
                }
            }
        }
        Value::Object(m) => {
            if let Some(Value::Array(rows)) = m.get("rows") {
                for r in rows {
                    if let Some(rm) = r.as_object() {
                        out.push(rm);
                    }
                }
            } else {
                out.push(m);
            }
        }
        _ => {}
    }
    out
}

fn has_more(val: Option<&Value>) -> bool {
    val.and_then(|v| v.as_object())
        .and_then(|o| o.get("coverage"))
        .and_then(|c| c.as_object())
        .and_then(|c| c.get("more"))
        .and_then(Value::as_bool)
        .unwrap_or(false)
}

#[derive(Clone, Debug)]
struct PlannedCand {
    rule_idx: u32,
    rule_id: String,
    rule_kind: RuleKind,
    layer: KnowledgeLayer,
    grade: EvidenceGrade,
    action_id: u16,
    target_slot: u32,
    target_nid: String,
    action_key: String,
    params_json: String,
    safety: u8,
    requires_permission: bool,
    breakdown: ScoreBreakdown8,
    total_score: i64,
    order_val: Option<TermVal>,
    has_select_var: bool,
}

#[derive(Clone, Debug)]
struct RunnerInfo {
    rule_idx: u32,
    rule_id: String,
    score: i64,
    reason: u8,
    failed_clause: u16,
    detail: String,
}

fn cmp_cand(a: &PlannedCand, b: &PlannedCand) -> std::cmp::Ordering {
    b.total_score
        .cmp(&a.total_score)
        .then_with(|| cmp_utf16_code_units(&a.rule_id, &b.rule_id))
        .then_with(|| cmp_utf16_code_units(&a.target_nid, &b.target_nid))
        .then_with(|| cmp_utf16_code_units(&a.action_key, &b.action_key))
}

fn cmp_sel_val(l: Option<&TermVal>, r: Option<&TermVal>, dir: &str) -> std::cmp::Ordering {
    let ord = match (l, r) {
        (None, None) => std::cmp::Ordering::Equal,
        (None, Some(_)) => std::cmp::Ordering::Greater,
        (Some(_), None) => std::cmp::Ordering::Less,
        (Some(TermVal::Num(a)), Some(TermVal::Num(b))) => a.total_cmp(b),
        (Some(a), Some(b)) => cmp_utf16_code_units(
            a.as_str().unwrap_or(""),
            b.as_str().unwrap_or(""),
        ),
    };
    if dir == "desc" {
        ord.reverse()
    } else {
        ord
    }
}

/// Executes full exact symbolic planning step (`goal` -> `MethodRule` + `TransitionRule`
/// -> constraints / safety / cycles / `goal.select` -> exact `i64 ×10_000` scoring).
#[allow(clippy::too_many_arguments)]
pub fn plan_step(
    world: &mut StepWorld<'_>,
    rules: &[RuleIr],
    env: &EnvDefFull,
    goal: &GoalSpecIr,
    allow_lasting: bool,
    block_lasting: bool,
    now_ms: i64,
    state_sig_u64: u64,
    history: &HashSet<(u64, String, String)>,
    decision_us: u32,
) -> (StepDecisionFrame, DecisionAux) {
    let (goal_truth, active_sub) = world.eval_goal(goal);
    if goal_truth == TruthValue::True || goal_truth == TruthValue::False {
        let status = if goal_truth == TruthValue::True {
            DecisionStatus::Achieved
        } else {
            DecisionStatus::Refuted
        };
        let frame = StepDecisionFrame {
            status,
            goal_truth,
            flags: 0,
            decision_us,
            proof_id_hash: mix64(state_sig_u64 ^ ((status as u64) << 40)),
            state_sig_u64,
            total_score_fx10k: 0,
            action: None,
            breakdown: ScoreBreakdown8::default(),
            derivations: Vec::new(),
            runner_ups: Vec::new(),
        };
        return (frame, DecisionAux::default());
    }

    let active_goal = active_sub.as_ref().unwrap_or(goal);
    for (k, v) in active_goal.input_bindings() {
        if let Some(tv) = TermVal::from_json_literal(v) {
            world.s.input_bindings.insert(k.clone(), tv);
        }
    }
    let goal_id = active_goal.id_or_kind().to_owned();
    let p_agk = hash64(b"active_goal_kind");
    world.s.extra_by_pred.entry(p_agk).or_default().push(Assertion {
        id: String::new(),
        pred: String::new(),
        pred_hash: p_agk,
        args: vec![TermVal::Str(active_goal.kind_name().to_owned())],
        truth: TruthValue::True,
        layer: KnowledgeLayer::L3Task,
        match_strength: None,
    });

    let mut runners: Vec<RunnerInfo> = Vec::new();
    let mut valid_cands: Vec<PlannedCand> = Vec::new();
    let mut saw_cycle = false;

    for r in rules {
        if !r.enabled || r.kind == RuleKind::Fact {
            continue;
        }
        let mut init_bindings = BTreeMap::new();
        let action_spec: &ActionSpecIr;
        let declared_safety: u8;

        if r.kind == RuleKind::Method {
            let (Some(ref goal_atom), GoalSpecIr::AchieveFacts { ref facts, .. }) =
                (&r.goal_atom, active_goal)
            else {
                continue;
            };
            let mut matched_goal = false;
            for f in facts {
                if f.atom.pred != goal_atom.pred {
                    continue;
                }
                let mut g_args = Vec::with_capacity(f.atom.args.len());
                let mut ok = true;
                for a in &f.atom.args {
                    if let TermIr::Ground(tv) = a {
                        g_args.push(tv.clone());
                    } else {
                        ok = false;
                        break;
                    }
                }
                if ok {
                    if let Some(ub) = world.unify_args(&goal_atom.args, &g_args, &BTreeMap::new()) {
                        init_bindings = ub;
                        matched_goal = true;
                        break;
                    }
                }
            }
            if !matched_goal {
                continue;
            }
            let Some(act_step) = r.method_steps.iter().find_map(|s| match s {
                MethodStepIr::Action(a) => Some(a),
                _ => None,
            }) else {
                continue;
            };
            action_spec = act_step;
            declared_safety = match env.action_def(&act_step.action) {
                Some(d) if d.lasting => SAFETY_LASTING,
                Some(d) if d.returns_data => SAFETY_READ_ONLY,
                _ => SAFETY_REVERSIBLE,
            };
        } else {
            let Some(ref da) = r.do_action else {
                continue;
            };
            action_spec = da;
            declared_safety = r.safety;
        }

        if r.grade == EvidenceGrade::NeedsRefinement {
            let bd = score_rule_exact(
                r.layer,
                r.grade,
                r.provenance.support_count,
                r.provenance.distinct_contexts,
                r.provenance.specificity,
                r.provenance.recency_ms,
                Some(now_ms),
                r.provenance.linguistic_match,
                r.provenance.counterexample_count,
            );
            runners.push(RunnerInfo {
                rule_idx: r.idx,
                rule_id: r.rule_id.clone(),
                score: bd.total(),
                reason: REASON_NEEDS_REFINEMENT,
                failed_clause: u16::MAX,
                detail: "Rule requires refinement before execution.".to_owned(),
            });
            continue;
        }
        if r.grade == EvidenceGrade::Refuted {
            let bd = score_rule_exact(
                r.layer,
                r.grade,
                r.provenance.support_count,
                r.provenance.distinct_contexts,
                r.provenance.specificity,
                r.provenance.recency_ms,
                Some(now_ms),
                r.provenance.linguistic_match,
                r.provenance.counterexample_count,
            );
            runners.push(RunnerInfo {
                rule_idx: r.idx,
                rule_id: r.rule_id.clone(),
                score: bd.total(),
                reason: REASON_PRECONDITION_FALSE,
                failed_clause: u16::MAX,
                detail: "Rule evidence grade is refuted.".to_owned(),
            });
            continue;
        }

        let (truth, matches, failed_clause) = world.eval_clauses(&r.when, &init_bindings);
        if truth != TruthValue::True || matches.is_empty() {
            let bd = score_rule_exact(
                r.layer,
                r.grade,
                r.provenance.support_count,
                r.provenance.distinct_contexts,
                r.provenance.specificity,
                r.provenance.recency_ms,
                Some(now_ms),
                r.provenance.linguistic_match,
                r.provenance.counterexample_count,
            );
            runners.push(RunnerInfo {
                rule_idx: r.idx,
                rule_id: r.rule_id.clone(),
                score: bd.total(),
                reason: if truth == TruthValue::False {
                    REASON_PRECONDITION_FALSE
                } else {
                    REASON_PRECONDITION_UNKNOWN
                },
                failed_clause: failed_clause.unwrap_or(u16::MAX),
                detail: String::new(),
            });
            continue;
        }

        let eff_safety = world.resolve_effective_safety(declared_safety, &action_spec.action, env);
        let mut rule_valid: Vec<PlannedCand> = Vec::new();
        let mut last_reject: Option<(u8, String)> = None;

        for m in matches {
            let (target_nid, target_slot) = if let Some(ref t) = action_spec.target {
                let tv = match t {
                    TermIr::Ground(g) => Some(g.clone()),
                    TermIr::Var { name, .. } => m.bindings.get(name).cloned(),
                };
                let Some(TermVal::NodeId(nid)) = tv else {
                    last_reject = Some((REASON_PRECONDITION_FALSE, "Target did not resolve to nodeId".to_owned()));
                    continue;
                };
                let Some(&slot) = world.s.node_slots.get(&nid) else {
                    last_reject = Some((REASON_PRECONDITION_FALSE, "Target node missing".to_owned()));
                    continue;
                };
                let offers = world
                    .s
                    .node_actions
                    .get(&nid)
                    .map_or(false, |v| v.contains(&action_spec.action));
                if !offers {
                    last_reject = Some((REASON_PRECONDITION_FALSE, "Target does not offer action".to_owned()));
                    continue;
                }
                if world.s.node_disabled.contains(&nid) {
                    last_reject = Some((REASON_PRECONDITION_FALSE, "Target node is disabled".to_owned()));
                    continue;
                }
                (nid, slot)
            } else {
                (String::new(), NONE_U32)
            };

            let mut resolved_params = Vec::with_capacity(action_spec.params.len());
            let mut params_ok = true;
            for (pk, pv) in &action_spec.params {
                let val = match pv {
                    TermIr::Ground(g) => Some(g.clone()),
                    TermIr::Var { name, .. } => m
                        .bindings
                        .get(name)
                        .or_else(|| world.s.input_bindings.get(name))
                        .cloned(),
                };
                if let Some(v) = val {
                    resolved_params.push((pk.clone(), v));
                } else {
                    params_ok = false;
                    last_reject = Some((REASON_PRECONDITION_FALSE, format!("Param {pk} unbound")));
                    break;
                }
            }
            if !params_ok {
                continue;
            }

            if let Err(detail) = world.check_constraints(
                active_goal.constraints(),
                active_goal.select(),
                &m.bindings,
                if target_nid.is_empty() { None } else { Some(&target_nid) },
            ) {
                last_reject = Some((REASON_PRECONDITION_FALSE, detail));
                continue;
            }

            let ling = avg(&m.match_strengths).unwrap_or(r.provenance.linguistic_match);
            let bd = score_rule_exact(
                r.layer,
                r.grade,
                r.provenance.support_count,
                r.provenance.distinct_contexts,
                r.provenance.specificity,
                r.provenance.recency_ms,
                Some(now_ms),
                ling,
                r.provenance.counterexample_count,
            );
            let total = bd.total();
            let params_json = canonical_params_json(&resolved_params);
            let action_key = format!("{}::{}::{}", action_spec.action, target_nid, params_json);

            if block_lasting && eff_safety == SAFETY_LASTING {
                runners.push(RunnerInfo {
                    rule_idx: r.idx,
                    rule_id: r.rule_id.clone(),
                    score: total,
                    reason: REASON_BLOCKED_BY_SAFETY,
                    failed_clause: u16::MAX,
                    detail: format!("Lasting action \"{}\" blocked by safety policy.", action_spec.action),
                });
                continue;
            }

            if history.contains(&(state_sig_u64, goal_id.clone(), action_key.clone())) {
                saw_cycle = true;
                runners.push(RunnerInfo {
                    rule_idx: r.idx,
                    rule_id: r.rule_id.clone(),
                    score: total,
                    reason: REASON_CYCLE_DETECTED,
                    failed_clause: u16::MAX,
                    detail: format!("Action \"{}\" already attempted in this state.", action_spec.action),
                });
                continue;
            }

            let has_select_var = active_goal
                .select()
                .map_or(false, |s| m.bindings.contains_key(&s.target_var));
            let order_val = active_goal
                .select()
                .and_then(|s| s.order_by.as_deref())
                .and_then(|ob| {
                    world.resolve_field_value(
                        ob,
                        &m.bindings,
                        if target_nid.is_empty() { None } else { Some(&target_nid) },
                        active_goal.select(),
                    )
                });

            let action_id = env.action_id(&action_spec.action).unwrap_or(0);
            rule_valid.push(PlannedCand {
                rule_idx: r.idx,
                rule_id: r.rule_id.clone(),
                rule_kind: r.kind,
                layer: r.layer,
                grade: r.grade,
                action_id,
                target_slot,
                target_nid,
                action_key,
                params_json,
                safety: eff_safety,
                requires_permission: eff_safety == SAFETY_LASTING && !allow_lasting,
                breakdown: bd,
                total_score: total,
                order_val,
                has_select_var,
            });
        }

        if rule_valid.is_empty() {
            if !saw_cycle {
                if let Some((reason, detail)) = last_reject {
                    let bd = score_rule_exact(
                        r.layer,
                        r.grade,
                        r.provenance.support_count,
                        r.provenance.distinct_contexts,
                        r.provenance.specificity,
                        r.provenance.recency_ms,
                        Some(now_ms),
                        r.provenance.linguistic_match,
                        r.provenance.counterexample_count,
                    );
                    runners.push(RunnerInfo {
                        rule_idx: r.idx,
                        rule_id: r.rule_id.clone(),
                        score: bd.total(),
                        reason,
                        failed_clause: u16::MAX,
                        detail,
                    });
                }
            }
            continue;
        }

        if let Some(sel) = active_goal.select() {
            if rule_valid.len() > 1 && rule_valid.iter().any(|c| c.has_select_var) {
                rule_valid.sort_by(|a, b| {
                    if sel.order_by.is_some() {
                        let o = cmp_sel_val(a.order_val.as_ref(), b.order_val.as_ref(), &sel.direction);
                        if o != std::cmp::Ordering::Equal {
                            return o;
                        }
                    }
                    cmp_cand(a, b)
                });
                let lim = sel.limit.unwrap_or(1);
                for (idx, c) in rule_valid.into_iter().enumerate() {
                    if idx < lim {
                        valid_cands.push(c);
                    } else {
                        runners.push(RunnerInfo {
                            rule_idx: c.rule_idx,
                            rule_id: c.rule_id,
                            score: c.total_score,
                            reason: REASON_OUTRANKED,
                            failed_clause: u16::MAX,
                            detail: format!("Outranked by goal.select {}", sel.target_var),
                        });
                    }
                }
                continue;
            }
        }
        valid_cands.extend(rule_valid);
    }

    valid_cands.sort_by(cmp_cand);
    let mut flags = 0u8;
    if saw_cycle {
        flags |= OUT_FLAG_CYCLE_DETECTED;
    }

    if valid_cands.is_empty() {
        sort_runners(&mut runners);
        let (rr, aux) = pack_runners(runners, String::new(), String::new(), String::new());
        let frame = StepDecisionFrame {
            status: DecisionStatus::KnowledgeGap,
            goal_truth,
            flags,
            decision_us,
            proof_id_hash: mix64(state_sig_u64 ^ ((DecisionStatus::KnowledgeGap as u64) << 40)),
            state_sig_u64,
            total_score_fx10k: 0,
            action: None,
            breakdown: ScoreBreakdown8::default(),
            derivations: Vec::new(),
            runner_ups: rr,
        };
        return (frame, aux);
    }

    let winner = valid_cands.remove(0);
    for c in valid_cands {
        runners.push(RunnerInfo {
            rule_idx: c.rule_idx,
            rule_id: c.rule_id,
            score: c.total_score,
            reason: REASON_OUTRANKED,
            failed_clause: u16::MAX,
            detail: format!("Outranked by \"{}\"", winner.rule_id),
        });
    }
    sort_runners(&mut runners);
    if winner.requires_permission {
        flags |= OUT_FLAG_REQUIRES_PERM;
    }
    let proof_id_hash = mix64(
        state_sig_u64
            ^ (winner.rule_idx as u64).rotate_left(19)
            ^ (winner.total_score as u64).rotate_left(7),
    );
    let (rr, aux) = pack_runners(
        runners,
        winner.rule_id,
        winner.params_json,
        winner.action_key,
    );
    let frame = StepDecisionFrame {
        status: DecisionStatus::Act,
        goal_truth,
        flags,
        decision_us,
        proof_id_hash,
        state_sig_u64,
        total_score_fx10k: winner.total_score,
        action: Some(ActionDecision {
            action_id: winner.action_id,
            target_slot: winner.target_slot,
            safety: winner.safety,
            rule_layer: winner.layer,
            rule_grade: winner.grade,
            rule_kind: winner.rule_kind,
            rule_idx: winner.rule_idx,
        }),
        breakdown: winner.breakdown,
        derivations: vec![DerivRef {
            kind: 3,
            layer: winner.layer as u8,
            seq_or_slot: winner.rule_idx,
        }],
        runner_ups: rr,
    };
    (frame, aux)
}

fn sort_runners(runners: &mut [RunnerInfo]) {
    runners.sort_by(|a, b| {
        b.score
            .cmp(&a.score)
            .then_with(|| cmp_utf16_code_units(&a.rule_id, &b.rule_id))
            .then_with(|| cmp_utf16_code_units(&a.detail, &b.detail))
    });
}

fn pack_runners(
    runners: Vec<RunnerInfo>,
    winner_rule_id: String,
    winner_params_json: String,
    winner_action_key: String,
) -> (Vec<RunnerUpRec>, DecisionAux) {
    let mut recs = Vec::with_capacity(runners.len());
    let mut ids = Vec::with_capacity(runners.len());
    let mut details = Vec::with_capacity(runners.len());
    for r in runners {
        recs.push(RunnerUpRec {
            rule_idx: r.rule_idx,
            score_fx10k: r.score,
            reason: r.reason,
            failed_clause_idx: r.failed_clause,
        });
        ids.push(r.rule_id);
        details.push(r.detail);
    }
    (
        recs,
        DecisionAux {
            winner_rule_id,
            winner_params_json,
            winner_action_key,
            runner_up_ids: ids,
            runner_up_details: details,
        },
    )
}
