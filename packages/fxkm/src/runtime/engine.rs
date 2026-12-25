//! Exact Kleene-K3 symbolic unification, stratified forward chaining, `GoalSpec`
//! evaluation, and multi-rule deterministic planner matching Core TS semantics
//! bit-for-bit (`totalScore` exact to `0.0001`, fail-closed `expectedTruth: "unknown"`,
//! safety/lasting gates, `goal.constraints`/`goal.select`, UTF-16 tie-breaking).

use std::collections::{BTreeMap, HashMap, HashSet};
use std::hash::{BuildHasherDefault, Hasher};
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
    pub alive: bool,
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

/// Identity hasher for keys that are already uniformly mixed via `hash64` / `mix64`.
#[derive(Default)]
pub struct IdentityU64Hasher(u64);

impl Hasher for IdentityU64Hasher {
    #[inline]
    fn write(&mut self, bytes: &[u8]) {
        self.0 = hash64(bytes);
    }

    #[inline]
    fn write_u64(&mut self, i: u64) {
        self.0 = i;
    }

    #[inline]
    fn finish(&self) -> u64 {
        self.0
    }
}

pub type U64HashMap<V> = HashMap<u64, V, BuildHasherDefault<IdentityU64Hasher>>;
pub type U64HashSet = HashSet<u64, BuildHasherDefault<IdentityU64Hasher>>;

#[inline]
fn pair_key(a: u64, b: u64) -> u64 {
    mix64(a.rotate_left(17) ^ b)
}

/// Candidate row iterator descriptor returned by `PredTable` without cloning `Assertion`s
/// or allocating per-key `Vec<u32>` buckets.
pub enum PredRows<'a> {
    All(&'a [Assertion]),
    Chain(&'a [Assertion], u32, &'a [u32]),
    Empty,
}

/// Zero-per-key-allocation intrusive CSR-style linked index (`(head, tail, count)` + flat `next`).
#[derive(Default)]
struct FlatIdx {
    heads: U64HashMap<(u32, u32, u32)>,
    next: Vec<u32>,
    ready: bool,
}

impl FlatIdx {
    #[inline]
    fn invalidate(&mut self) {
        self.ready = false;
    }

    #[inline]
    fn build<F: Fn(&Assertion) -> Option<u64>>(&mut self, rows: &[Assertion], key_fn: F) {
        if self.ready {
            return;
        }
        self.heads.clear();
        self.next.clear();
        self.next.resize(rows.len(), NONE_U32);
        for (i, r) in rows.iter().enumerate() {
            if !r.alive {
                continue;
            }
            if let Some(k) = key_fn(r) {
                let idx = i as u32;
                self.heads
                    .entry(k)
                    .and_modify(|ht| {
                        self.next[ht.1 as usize] = idx;
                        ht.1 = idx;
                        ht.2 += 1;
                    })
                    .or_insert((idx, idx, 1));
            }
        }
        self.ready = true;
    }

    #[inline]
    fn get_chain<'a>(&'a self, rows: &'a [Assertion], key: u64) -> PredRows<'a> {
        match self.heads.get(&key) {
            Some(&(head, _, _)) => PredRows::Chain(rows, head, &self.next),
            None => PredRows::Empty,
        }
    }

    #[inline]
    fn count(&self, key: u64) -> usize {
        self.heads.get(&key).map_or(0, |ht| ht.2 as usize)
    }
}

/// Per-predicate storage with lazy `O(1)` flat secondary indexes on `(arg0)`, `(arg1)`,
/// `(arg2)`, `(arg0, arg1)`, and `(arg1, arg2)`. Zero build cost for unindexed predicates;
/// zero per-key heap allocations; retains allocated capacities across steps.
#[derive(Default)]
pub struct PredTable {
    pub rows: Vec<Assertion>,
    alive_count: usize,
    by_arg0: FlatIdx,
    by_arg1: FlatIdx,
    by_arg2: FlatIdx,
    by_arg01: FlatIdx,
    by_arg12: FlatIdx,
}

impl PredTable {
    #[inline]
    pub fn len(&self) -> usize {
        self.alive_count
    }

    #[inline]
    pub fn total_slots(&self) -> usize {
        self.rows.len()
    }

    #[inline]
    pub fn is_empty(&self) -> bool {
        self.alive_count == 0
    }

    #[inline]
    fn invalidate_all(&mut self) {
        self.by_arg0.invalidate();
        self.by_arg1.invalidate();
        self.by_arg2.invalidate();
        self.by_arg01.invalidate();
        self.by_arg12.invalidate();
    }

    #[inline]
    pub fn clear(&mut self) {
        self.rows.clear();
        self.alive_count = 0;
        self.invalidate_all();
    }

    #[inline]
    pub fn push(&mut self, mut row: Assertion) -> u32 {
        row.alive = true;
        let idx = self.rows.len() as u32;
        self.rows.push(row);
        self.alive_count += 1;
        self.invalidate_all();
        idx
    }

    #[inline]
    pub fn mark_dead(&mut self, idx: u32) -> bool {
        if let Some(r) = self.rows.get_mut(idx as usize) {
            if r.alive {
                r.alive = false;
                self.alive_count = self.alive_count.saturating_sub(1);
                self.invalidate_all();
                return true;
            }
        }
        false
    }

    #[inline]
    pub fn extend_cloned(&mut self, src: &[Assertion]) {
        if !src.is_empty() {
            for r in src {
                let mut c = r.clone();
                c.alive = true;
                self.rows.push(c);
                self.alive_count += 1;
            }
            self.invalidate_all();
        }
    }

    #[inline]
    fn ensure_arg0(&mut self) {
        let rows = &self.rows;
        self.by_arg0
            .build(rows, |r| r.args.first().map(hash_term_val));
    }

    #[inline]
    fn ensure_arg1(&mut self) {
        let rows = &self.rows;
        self.by_arg1
            .build(rows, |r| r.args.get(1).map(hash_term_val));
    }

    #[inline]
    fn ensure_arg2(&mut self) {
        let rows = &self.rows;
        self.by_arg2
            .build(rows, |r| r.args.get(2).map(hash_term_val));
    }

    #[inline]
    fn ensure_arg01(&mut self) {
        let rows = &self.rows;
        self.by_arg01.build(rows, |r| match (r.args.first(), r.args.get(1)) {
            (Some(a0), Some(a1)) => Some(pair_key(hash_term_val(a0), hash_term_val(a1))),
            _ => None,
        });
    }

    #[inline]
    fn ensure_arg12(&mut self) {
        let rows = &self.rows;
        self.by_arg12.build(rows, |r| match (r.args.get(1), r.args.get(2)) {
            (Some(a1), Some(a2)) => Some(pair_key(hash_term_val(a1), hash_term_val(a2))),
            _ => None,
        });
    }

    pub fn lookup_by_arg0(&mut self, h0: u64) -> PredRows<'_> {
        if self.alive_count == 0 {
            return PredRows::Empty;
        }
        if self.rows.len() <= 8 {
            return PredRows::All(&self.rows);
        }
        self.ensure_arg0();
        self.by_arg0.get_chain(&self.rows, h0)
    }

    pub fn lookup_indexed(
        &mut self,
        h0: Option<u64>,
        h1: Option<u64>,
        h2: Option<u64>,
    ) -> PredRows<'_> {
        if self.alive_count == 0 {
            return PredRows::Empty;
        }
        if self.rows.len() <= 8 {
            return PredRows::All(&self.rows);
        }
        if let (Some(a0), Some(a1), Some(a2)) = (h0, h1, h2) {
            if self.by_arg01.ready {
                return self.by_arg01.get_chain(&self.rows, pair_key(a0, a1));
            }
            if self.by_arg12.ready {
                let k12 = pair_key(a1, a2);
                let c = self.by_arg12.count(k12);
                if c == 0 {
                    return PredRows::Empty;
                }
                if c <= 32 {
                    return self.by_arg12.get_chain(&self.rows, k12);
                }
            }
            if self.by_arg0.ready {
                let c = self.by_arg0.count(a0);
                if c == 0 {
                    return PredRows::Empty;
                }
                if c <= 32 {
                    return self.by_arg0.get_chain(&self.rows, a0);
                }
            }
            // Prefer `by_arg0` when not yet built on wide tables (each node has very few attrs/concepts).
            self.ensure_arg0();
            return self.by_arg0.get_chain(&self.rows, a0);
        }
        if let (Some(a0), Some(a1)) = (h0, h1) {
            if self.by_arg0.ready && !self.by_arg01.ready {
                let c = self.by_arg0.count(a0);
                if c == 0 {
                    return PredRows::Empty;
                }
                if c <= 16 {
                    return self.by_arg0.get_chain(&self.rows, a0);
                }
            }
            self.ensure_arg01();
            return self.by_arg01.get_chain(&self.rows, pair_key(a0, a1));
        }
        if let (Some(a1), Some(a2)) = (h1, h2) {
            self.ensure_arg12();
            return self.by_arg12.get_chain(&self.rows, pair_key(a1, a2));
        }
        if let Some(a0) = h0 {
            self.ensure_arg0();
            return self.by_arg0.get_chain(&self.rows, a0);
        }
        if let Some(a2) = h2 {
            self.ensure_arg2();
            return self.by_arg2.get_chain(&self.rows, a2);
        }
        if let Some(a1) = h1 {
            self.ensure_arg1();
            return self.by_arg1.get_chain(&self.rows, a1);
        }
        PredRows::All(&self.rows)
    }

    pub fn estimate_indexed(&mut self, h0: Option<u64>, h1: Option<u64>, h2: Option<u64>) -> usize {
        if self.alive_count == 0 {
            return 0;
        }
        if self.rows.len() <= 8 {
            return self.alive_count;
        }
        if let (Some(a0), Some(a1), Some(a2)) = (h0, h1, h2) {
            if self.by_arg01.ready {
                return self.by_arg01.count(pair_key(a0, a1));
            }
            if self.by_arg12.ready {
                let c = self.by_arg12.count(pair_key(a1, a2));
                if c <= 32 {
                    return c;
                }
            }
            self.ensure_arg0();
            return self.by_arg0.count(a0);
        }
        if let (Some(a0), Some(a1)) = (h0, h1) {
            if self.by_arg0.ready && !self.by_arg01.ready {
                let c = self.by_arg0.count(a0);
                if c <= 16 {
                    return c;
                }
            }
            self.ensure_arg01();
            return self.by_arg01.count(pair_key(a0, a1));
        }
        if let (Some(a1), Some(a2)) = (h1, h2) {
            self.ensure_arg12();
            return self.by_arg12.count(pair_key(a1, a2));
        }
        if let Some(a0) = h0 {
            self.ensure_arg0();
            return self.by_arg0.count(a0);
        }
        if let Some(a2) = h2 {
            self.ensure_arg2();
            return self.by_arg2.count(a2);
        }
        if let Some(a1) = h1 {
            self.ensure_arg1();
            return self.by_arg1.count(a1);
        }
        self.rows.len()
    }
}

/// Persistent reusable per-step scratch buffers owned by `FxkmRuntimeSession` so
/// steady-state ticks incur near-zero `HashMap`/`Vec` allocations or `drop` frees.
#[derive(Default)]
pub struct StepScratch {
    pub l3_by_pred: U64HashMap<PredTable>,
    pub l3_phrase_concepts: U64HashSet,
    pub l3_attr_keys: U64HashSet,
    pub derived_by_pred: U64HashMap<PredTable>,
    pub extra_by_pred: U64HashMap<PredTable>,
    pub input_bindings: BTreeMap<String, TermVal>,
    pub node_attrs: HashMap<String, HashMap<String, TermVal>>,
    pub node_parents: HashMap<String, String>,
    pub node_actions: HashMap<String, Vec<String>>,
    pub node_slots: HashMap<String, u32>,
    pub node_disabled: HashSet<String>,
    // Incremental sync metadata (exact invalidation per predicate / attr / concept / rule).
    pub index_valid: bool,
    pub indexed_env_handle: u16,
    pub indexed_goal_handle: u32,
    pub indexed_wal_epoch: u64,
    pub indexed_demand_hash: u64,
    pub indexed_ctx_sig: u64,
    pub indexed_node_ids: HashMap<u32, String>,
    pub l3_rows_by_node: HashMap<u32, Vec<(u64, u32)>>,
    pub derived_rows_by_rule: HashMap<u32, Vec<(u64, u32)>>,
    pub l3_total_slots: usize,
    pub l3_alive_rows: usize,
    pub last_incremental: bool,
    pub changed_preds: U64HashSet,
    pub changed_attr_keys: U64HashSet,
    pub changed_attr_wild: bool,
    pub changed_concepts: U64HashSet,
    pub changed_nids_by_pred: U64HashMap<HashSet<String>>,
    pub changed_nids_overflow: bool,
    pub derived_rows_by_rule_seed: HashMap<(u32, u64), Vec<(u64, u32)>>,
}

impl StepScratch {
    pub fn new() -> Self {
        Self {
            l3_by_pred: U64HashMap::default(),
            l3_phrase_concepts: U64HashSet::default(),
            l3_attr_keys: U64HashSet::default(),
            derived_by_pred: U64HashMap::default(),
            extra_by_pred: U64HashMap::default(),
            input_bindings: BTreeMap::new(),
            node_attrs: HashMap::with_capacity(32),
            node_parents: HashMap::with_capacity(16),
            node_actions: HashMap::with_capacity(32),
            node_slots: HashMap::with_capacity(32),
            node_disabled: HashSet::with_capacity(8),
            index_valid: false,
            indexed_env_handle: u16::MAX,
            indexed_goal_handle: u32::MAX,
            indexed_wal_epoch: u64::MAX,
            indexed_demand_hash: u64::MAX,
            indexed_ctx_sig: u64::MAX,
            indexed_node_ids: HashMap::with_capacity(32),
            l3_rows_by_node: HashMap::with_capacity(32),
            derived_rows_by_rule: HashMap::with_capacity(32),
            l3_total_slots: 0,
            l3_alive_rows: 0,
            last_incremental: false,
            changed_preds: U64HashSet::default(),
            changed_attr_keys: U64HashSet::default(),
            changed_attr_wild: false,
            changed_concepts: U64HashSet::default(),
            changed_nids_by_pred: U64HashMap::default(),
            changed_nids_overflow: false,
            derived_rows_by_rule_seed: HashMap::with_capacity(64),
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
        self.index_valid = false;
        self.indexed_node_ids.clear();
        for v in self.l3_rows_by_node.values_mut() {
            v.clear();
        }
        for v in self.derived_rows_by_rule.values_mut() {
            v.clear();
        }
        for v in self.derived_rows_by_rule_seed.values_mut() {
            v.clear();
        }
        self.l3_total_slots = 0;
        self.l3_alive_rows = 0;
        self.last_incremental = false;
        self.changed_preds.clear();
        self.changed_attr_keys.clear();
        self.changed_attr_wild = false;
        self.changed_concepts.clear();
        for v in self.changed_nids_by_pred.values_mut() {
            v.clear();
        }
        self.changed_nids_overflow = false;
    }

    pub fn clear_for_incremental(&mut self) {
        for v in self.extra_by_pred.values_mut() {
            v.clear();
        }
        self.input_bindings.clear();
        self.last_incremental = true;
        self.changed_preds.clear();
        self.changed_attr_keys.clear();
        self.changed_attr_wild = false;
        self.changed_concepts.clear();
        for v in self.changed_nids_by_pred.values_mut() {
            v.clear();
        }
        self.changed_nids_overflow = false;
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

/// Exact dead-fact demand mask derived from active `RuleIr`s and `GoalSpecIr`.
/// Automatically falls back to retaining all facts whenever any rule or goal uses a
/// variable in `phrase_concept`'s concept position or references `text_tokens` / `node_parent`.
#[derive(Clone, Debug)]
pub struct RuleDemand {
    pub hash: u64,
    pub phrase_concepts: Option<HashSet<String>>,
    pub need_text_tokens: bool,
    pub need_node_parent: bool,
    pub need_parsed_file_ext: bool,
    pub need_parsed_datetime: bool,
    pub need_parsed_date: bool,
    pub need_parsed_rating: bool,
    pub need_parsed_percent: bool,
    pub need_parsed_count: bool,
    pub need_parsed_currency: bool,
}

impl Default for RuleDemand {
    fn default() -> Self {
        Self::all()
    }
}

impl RuleDemand {
    pub fn all() -> Self {
        Self {
            hash: 0,
            phrase_concepts: None,
            need_text_tokens: true,
            need_node_parent: true,
            need_parsed_file_ext: true,
            need_parsed_datetime: true,
            need_parsed_date: true,
            need_parsed_rating: true,
            need_parsed_percent: true,
            need_parsed_count: true,
            need_parsed_currency: true,
        }
    }

    pub fn from_rules_and_goal(rules: &[RuleIr], goal: Option<&GoalSpecIr>) -> Self {
        let mut concepts: HashSet<String> = HashSet::new();
        // `resolve_node_field` directly checks `phrase_concept(_, "available", _)`.
        concepts.insert("available".to_owned());
        let mut concepts_open = false;
        let mut need_text_tokens = false;
        let mut need_node_parent = false;
        let mut need_parsed_file_ext = false;
        let mut need_parsed_datetime = false;
        let mut need_parsed_date = false;
        let mut need_parsed_rating = false;
        let mut need_parsed_percent = false;
        let mut need_parsed_count = false;
        let mut need_parsed_currency = false;

        let mut visit_atom = |atom: &AtomIr| match atom.pred.as_str() {
            "phrase_concept" => match atom.args.get(1) {
                Some(TermIr::Ground(TermVal::Str(c))) => {
                    concepts.insert(c.clone());
                }
                _ => {
                    concepts_open = true;
                }
            },
            "text_tokens" => need_text_tokens = true,
            "node_parent" => need_node_parent = true,
            "parsed_file_extension" => need_parsed_file_ext = true,
            "parsed_datetime" => need_parsed_datetime = true,
            "parsed_date" => need_parsed_date = true,
            "parsed_rating" => need_parsed_rating = true,
            "parsed_percent" => need_parsed_percent = true,
            "parsed_count" => need_parsed_count = true,
            "parsed_currency" => need_parsed_currency = true,
            _ => {}
        };

        for r in rules {
            if !r.enabled {
                continue;
            }
            for c in &r.when {
                visit_atom(&c.atom);
            }
            if let Some(ref a) = r.assert_atom {
                visit_atom(a);
            }
            if let Some(ref g) = r.goal_atom {
                visit_atom(g);
            }
            for step in &r.method_steps {
                if let MethodStepIr::Subgoal(ref sg) = step {
                    visit_atom(sg);
                }
            }
        }

        fn visit_goal(g: &GoalSpecIr, f: &mut impl FnMut(&AtomIr)) {
            for c in g.verify() {
                f(&c.atom);
            }
            match g {
                GoalSpecIr::AchieveFacts { facts, .. } => {
                    for c in facts {
                        f(&c.atom);
                    }
                }
                GoalSpecIr::ExtractData { .. } => {}
                GoalSpecIr::Sequence { steps, .. } => {
                    for s in steps {
                        visit_goal(s, f);
                    }
                }
                GoalSpecIr::AnyOf { alternatives, .. } => {
                    for a in alternatives {
                        visit_goal(a, f);
                    }
                }
            }
        }
        if let Some(g) = goal {
            visit_goal(g, &mut visit_atom);
        }

        let mut h = 0xcbf2_9ce4_8422_2325u64;
        h = mix64(h ^ u64::from(concepts_open));
        h = mix64(h ^ u64::from(need_text_tokens));
        h = mix64(h ^ u64::from(need_node_parent));
        h = mix64(h ^ u64::from(need_parsed_file_ext));
        h = mix64(h ^ u64::from(need_parsed_datetime));
        h = mix64(h ^ u64::from(need_parsed_date));
        h = mix64(h ^ u64::from(need_parsed_rating));
        h = mix64(h ^ u64::from(need_parsed_percent));
        h = mix64(h ^ u64::from(need_parsed_count));
        h = mix64(h ^ u64::from(need_parsed_currency));
        if !concepts_open {
            let mut sorted: Vec<&String> = concepts.iter().collect();
            sorted.sort();
            for c in sorted {
                h = mix64(h ^ hash64(c.as_bytes()));
            }
        }
        Self {
            hash: h,
            phrase_concepts: if concepts_open { None } else { Some(concepts) },
            need_text_tokens,
            need_node_parent,
            need_parsed_file_ext,
            need_parsed_datetime,
            need_parsed_date,
            need_parsed_rating,
            need_parsed_percent,
            need_parsed_count,
            need_parsed_currency,
        }
    }

    #[inline]
    pub fn wants_obs_pred(&self, pred: &str) -> bool {
        match pred {
            "text_tokens" => self.need_text_tokens,
            "parsed_file_extension" => self.need_parsed_file_ext,
            "parsed_datetime" => self.need_parsed_datetime,
            "parsed_date" => self.need_parsed_date,
            "parsed_rating" => self.need_parsed_rating,
            "parsed_percent" => self.need_parsed_percent,
            "parsed_count" => self.need_parsed_count,
            "parsed_currency" => self.need_parsed_currency,
            _ => true,
        }
    }
}

impl<'a> StepWorld<'a> {
    fn push_l3_row(
        s: &mut StepScratch,
        slot: u32,
        ph: u64,
        args: Vec<TermVal>,
        match_strength: Option<f64>,
    ) {
        let idx = s.l3_by_pred.entry(ph).or_default().push(Assertion {
            id: String::new(),
            pred: String::new(),
            pred_hash: ph,
            args,
            truth: TruthValue::True,
            layer: KnowledgeLayer::L3Task,
            match_strength,
            alive: true,
        });
        s.l3_rows_by_node.entry(slot).or_default().push((ph, idx));
        s.l3_total_slots += 1;
        s.l3_alive_rows += 1;
    }

    fn compute_ctx_sig(arena: &L3Arena, env: &EnvDefFull) -> u64 {
        let mut h = 0xcbf2_9ce4_8422_2325u64;
        for (cid, key) in env.ctx_keys.iter().enumerate() {
            if let Some(val) = arena.ctx_value(cid as u16) {
                h = mix64(h ^ hash64(key.as_bytes()));
                h = mix64(h ^ hash64(val.as_bytes()));
            }
        }
        h
    }

    fn index_one_node(
        slot: u32,
        arena: &L3Arena,
        env: &EnvDefFull,
        attr_obs: &HashMap<u32, Vec<RichObs>>,
        demand: &RuleDemand,
        s: &mut StepScratch,
        diff_sigs: Option<&mut U64HashMap<usize>>,
    ) {
        let n = &arena.nodes[slot as usize];
        if !n.alive {
            return;
        }
        let p_node_attr = hash64(b"node_attr");
        let p_node_parent = hash64(b"node_parent");
        let p_child_of = hash64(b"child_of");
        let p_offers_action = hash64(b"offers_action");
        let p_phrase_concept = hash64(b"phrase_concept");
        let p_text_tokens = hash64(b"text_tokens");
        let p_parsed_currency = hash64(b"parsed_currency");
        let p_parsed_rating = hash64(b"parsed_rating");
        let p_parsed_percent = hash64(b"parsed_percent");
        let p_parsed_count = hash64(b"parsed_count");
        let p_parsed_date = hash64(b"parsed_date");
        let p_parsed_datetime = hash64(b"parsed_datetime");
        let p_parsed_file_ext = hash64(b"parsed_file_extension");

        let nid_str = arena.get_node_id(slot);
        let nid = nid_str.to_owned();
        s.indexed_node_ids.insert(slot, nid.clone());
        s.node_slots.insert(nid.clone(), slot);

        let mark_new = |ph: u64, args: &[TermVal], s: &mut StepScratch, diff: &mut Option<&mut U64HashMap<usize>>| {
            if let Some(ref mut prev_map) = diff {
                let bk = bucket_key_for_args(ph, args);
                if let Some(cnt) = prev_map.get_mut(&bk) {
                    if *cnt > 0 {
                        *cnt -= 1;
                        return;
                    }
                }
                s.changed_preds.insert(ph);
                if let Some(TermVal::NodeId(ref n0)) = args.first() {
                    let set = s.changed_nids_by_pred.entry(ph).or_default();
                    if set.len() <= 16 {
                        set.insert(n0.clone());
                    } else {
                        s.changed_nids_overflow = true;
                    }
                } else {
                    s.changed_nids_overflow = true;
                }
                if ph == p_node_attr {
                    if let Some(TermVal::Str(ref ak)) = args.get(1) {
                        s.changed_attr_keys.insert(hash64(ak.as_bytes()));
                    } else {
                        s.changed_attr_wild = true;
                    }
                } else if ph == p_phrase_concept {
                    if let Some(TermVal::Str(ref c)) = args.get(1) {
                        s.changed_concepts.insert(hash64(c.as_bytes()));
                    }
                }
            }
        };
        let mut diff_opt = diff_sigs;

        if n.parent != NONE_U32 {
            let pid = arena.get_node_id(n.parent);
            if !pid.is_empty() {
                let pid_owned = pid.to_owned();
                s.node_parents.insert(nid.clone(), pid_owned.clone());
                if demand.need_node_parent {
                    let args = vec![TermVal::NodeId(nid.clone()), TermVal::NodeId(pid_owned.clone())];
                    mark_new(p_node_parent, &args, s, &mut diff_opt);
                    Self::push_l3_row(s, slot, p_node_parent, args, None);
                }
                let args = vec![TermVal::NodeId(nid.clone()), TermVal::NodeId(pid_owned)];
                mark_new(p_child_of, &args, s, &mut diff_opt);
                Self::push_l3_row(s, slot, p_child_of, args, None);
            }
        }
        let acts = s.node_actions.entry(nid.clone()).or_default();
        acts.clear();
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
        let acts_len = acts.len();
        for ai in 0..acts_len {
            let act_name = s.node_actions[&nid][ai].clone();
            let args = vec![TermVal::NodeId(nid.clone()), TermVal::Str(act_name)];
            mark_new(p_offers_action, &args, s, &mut diff_opt);
            Self::push_l3_row(s, slot, p_offers_action, args, None);
        }
        s.node_attrs.entry(nid.clone()).or_default().clear();

        if let Some(a_list) = arena.attrs_by_node.get(&slot) {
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
                s.node_attrs.get_mut(&nid).unwrap().insert(aname.clone(), tv.clone());
                let args = vec![TermVal::NodeId(nid.clone()), TermVal::Str(aname.clone()), tv];
                mark_new(p_node_attr, &args, s, &mut diff_opt);
                Self::push_l3_row(s, slot, p_node_attr, args, None);

                if let Some(obs_list) = attr_obs.get(&idx_u32) {
                    for ro in obs_list {
                        if !demand.wants_obs_pred(ro.pred) {
                            continue;
                        }
                        let ph = match ro.pred {
                            "phrase_concept" => p_phrase_concept,
                            "text_tokens" => p_text_tokens,
                            "parsed_currency" => p_parsed_currency,
                            "parsed_rating" => p_parsed_rating,
                            "parsed_percent" => p_parsed_percent,
                            "parsed_count" => p_parsed_count,
                            "parsed_date" => p_parsed_date,
                            "parsed_datetime" => p_parsed_datetime,
                            "parsed_file_extension" => p_parsed_file_ext,
                            other => hash64(other.as_bytes()),
                        };
                        if ph == p_phrase_concept {
                            if let Some(TermVal::Str(ref c)) = ro.args.get(1) {
                                s.l3_phrase_concepts.insert(hash64(c.as_bytes()));
                            }
                        }
                        mark_new(ph, &ro.args, s, &mut diff_opt);
                        Self::push_l3_row(s, slot, ph, ro.args.clone(), ro.match_strength);
                    }
                }
            }
        }
    }

    pub fn build_l3_index_into(
        arena: &L3Arena,
        env: &EnvDefFull,
        attr_obs: &HashMap<u32, Vec<RichObs>>,
        demand: &RuleDemand,
        s: &mut StepScratch,
    ) {
        s.clear_for_step();
        for slot in 0..arena.nodes.len() {
            Self::index_one_node(slot as u32, arena, env, attr_obs, demand, s, None);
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
                        alive: true,
                    });
                    s.l3_total_slots += 1;
                    s.l3_alive_rows += 1;
                }
            }
        }
        s.indexed_ctx_sig = Self::compute_ctx_sig(arena, env);
        s.index_valid = true;
    }

    /// Incrementally updates `StepScratch` strictly for `dirty_nodes` and `removed_slots`,
    /// recording exact changed `(pred_hash, attr_key, concept)` sets via row-signature diffing.
    /// Falls back transparently to `build_l3_index_into` on full resets, schema/WAL/goal changes,
    /// large deltas, or >50% dead rows.
    #[allow(clippy::too_many_arguments)]
    pub fn sync_l3_index(
        arena: &L3Arena,
        env: &EnvDefFull,
        attr_obs: &HashMap<u32, Vec<RichObs>>,
        demand: &RuleDemand,
        env_handle: u16,
        goal_handle: u32,
        wal_epoch: u64,
        full_reset: bool,
        dirty_nodes: &[u32],
        removed_slots: &[u32],
        s: &mut StepScratch,
    ) {
        let total_touched = dirty_nodes.len() + removed_slots.len();
        let can_inc = !full_reset
            && s.index_valid
            && s.indexed_env_handle == env_handle
            && s.indexed_goal_handle == goal_handle
            && s.indexed_wal_epoch == wal_epoch
            && s.indexed_demand_hash == demand.hash
            && total_touched <= 256
            && !(s.l3_total_slots > 1024 && s.l3_alive_rows * 2 < s.l3_total_slots);

        if !can_inc {
            Self::build_l3_index_into(arena, env, attr_obs, demand, s);
            s.indexed_env_handle = env_handle;
            s.indexed_goal_handle = goal_handle;
            s.indexed_wal_epoch = wal_epoch;
            s.indexed_demand_hash = demand.hash;
            return;
        }

        s.clear_for_incremental();
        let p_node_attr = hash64(b"node_attr");
        let p_phrase_concept = hash64(b"phrase_concept");

        let next_ctx_sig = Self::compute_ctx_sig(arena, env);
        if next_ctx_sig != s.indexed_ctx_sig {
            let p_ctx = hash64(b"view_context");
            if let Some(tbl) = s.l3_by_pred.get_mut(&p_ctx) {
                tbl.clear();
            }
            if !env.ctx_keys.is_empty() {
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
                            alive: true,
                        });
                    }
                }
            }
            s.changed_preds.insert(p_ctx);
            s.changed_nids_overflow = true;
            s.indexed_ctx_sig = next_ctx_sig;
        }

        let mut all_slots: Vec<u32> = Vec::with_capacity(total_touched);
        all_slots.extend_from_slice(dirty_nodes);
        all_slots.extend_from_slice(removed_slots);
        all_slots.sort_unstable();
        all_slots.dedup();

        let mut prev_sigs: U64HashMap<usize> = U64HashMap::default();
        let mut prev_meta: Vec<(u64, u64, Option<u64>, Option<String>)> = Vec::new();
        for slot in all_slots {
            prev_sigs.clear();
            prev_meta.clear();
            if let Some(old_nid) = s.indexed_node_ids.remove(&slot) {
                s.node_attrs.remove(&old_nid);
                s.node_parents.remove(&old_nid);
                s.node_actions.remove(&old_nid);
                s.node_slots.remove(&old_nid);
                s.node_disabled.remove(&old_nid);
            }
            if let Some(old_rows) = s.l3_rows_by_node.get_mut(&slot) {
                for (ph, ridx) in old_rows.drain(..) {
                    if let Some(tbl) = s.l3_by_pred.get_mut(&ph) {
                        if let Some(r) = tbl.rows.get(ridx as usize) {
                            if r.alive {
                                let bk = bucket_key_for_args(ph, &r.args);
                                *prev_sigs.entry(bk).or_insert(0) += 1;
                                let extra_key = if ph == p_node_attr || ph == p_phrase_concept {
                                    r.args.get(1).and_then(TermVal::as_str).map(|k| hash64(k.as_bytes()))
                                } else {
                                    None
                                };
                                let nid0 = match r.args.first() {
                                    Some(TermVal::NodeId(n)) => Some(n.clone()),
                                    _ => None,
                                };
                                prev_meta.push((bk, ph, extra_key, nid0));
                            }
                        }
                        if tbl.mark_dead(ridx) {
                            s.l3_alive_rows = s.l3_alive_rows.saturating_sub(1);
                        }
                    }
                }
            }
            if (slot as usize) < arena.nodes.len() && arena.nodes[slot as usize].alive {
                Self::index_one_node(slot, arena, env, attr_obs, demand, s, Some(&mut prev_sigs));
            }
            // Any old row NOT matched by a new row is genuinely deleted -> record changed predicate/key!
            for (bk, ph, extra_key, nid0) in &prev_meta {
                if let Some(cnt) = prev_sigs.get_mut(bk) {
                    if *cnt > 0 {
                        *cnt -= 1;
                        s.changed_preds.insert(*ph);
                        if let Some(ref n0) = nid0 {
                            let set = s.changed_nids_by_pred.entry(*ph).or_default();
                            if set.len() <= 16 {
                                set.insert(n0.clone());
                            } else {
                                s.changed_nids_overflow = true;
                            }
                        } else {
                            s.changed_nids_overflow = true;
                        }
                        if *ph == p_node_attr {
                            if let Some(ak) = extra_key {
                                s.changed_attr_keys.insert(*ak);
                            } else {
                                s.changed_attr_wild = true;
                            }
                        } else if *ph == p_phrase_concept {
                            if let Some(ck) = extra_key {
                                s.changed_concepts.insert(*ck);
                            }
                        }
                    }
                }
            }
        }
    }

    pub fn is_subtype_of(&self, child: &str, ancestor: &str) -> bool {
        if child == ancestor {
            return true;
        }
        // Check WAL additions first (skip scan when WAL has no facts)
        if !self.wal.facts.is_empty() {
            for wf in self.wal.facts.values() {
                if wf.predicate == "is_a" && wf.truth == TruthValue::True && wf.arg0 == child {
                    if wf.arg1.as_deref() == Some(ancestor) {
                        return true;
                    }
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
                alive: true,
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
                    alive: true,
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
    fn resolved_arg_hashes(atom: &AtomIr, bindings: &Bindings) -> (Option<u64>, Option<u64>, Option<u64>) {
        let h_at = |i: usize| -> Option<u64> {
            match atom.args.get(i)? {
                TermIr::Ground(tv) => Some(hash_term_val(tv)),
                TermIr::Var { name, .. } => bindings.get(name).map(hash_term_val),
            }
        };
        (h_at(0), h_at(1), h_at(2))
    }

    fn estimate_clause_cost_dyn(&mut self, cl: &ClauseIr, bindings: &Bindings) -> usize {
        if cl.expected == TruthValue::Unknown {
            return 100_000_000;
        }
        if cl.expected == TruthValue::False {
            return 90_000_000;
        }
        let ph = cl.atom.pred_hash;
        let has_local = self.s.l3_by_pred.get(&ph).map_or(false, |t| !t.is_empty())
            || self.s.derived_by_pred.get(&ph).map_or(false, |t| !t.is_empty())
            || self.s.extra_by_pred.get(&ph).map_or(false, |t| !t.is_empty());
        if has_local {
            let (h0, h1, h2) = Self::resolved_arg_hashes(&cl.atom, bindings);
            let mut total = 0usize;
            if let Some(t) = self.s.l3_by_pred.get_mut(&ph) {
                total += t.estimate_indexed(h0, h1, h2);
            }
            if let Some(t) = self.s.derived_by_pred.get_mut(&ph) {
                total += t.estimate_indexed(h0, h1, h2);
            }
            if let Some(t) = self.s.extra_by_pred.get_mut(&ph) {
                total += t.estimate_indexed(h0, h1, h2);
            }
            return total;
        }
        if let Some(kb) = self.kb_cache.facts_all.get(&ph) {
            return 500 + kb.len();
        }
        match cl.atom.pred.as_str() {
            "input_binding" => 1 + self.s.input_bindings.len(),
            "is_a" => 50,
            "matches_query" | "text_contains" => 200,
            "sibling_of" => 150,
            _ => 1_000,
        }
    }

    #[inline]
    fn is_l3_only_pred(pred: &str) -> bool {
        matches!(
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
        )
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
                        alive: true,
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
                        alive: true,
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
                        alive: true,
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
                            alive: true,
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

        if let Some(tbl) = self.s.l3_by_pred.get(&atom.pred_hash) {
            out.extend(tbl.rows.iter().filter(|r| r.alive).cloned());
        }
        if let Some(tbl) = self.s.derived_by_pred.get(&atom.pred_hash) {
            out.extend(tbl.rows.iter().filter(|r| r.alive).cloned());
        }
        if let Some(tbl) = self.s.extra_by_pred.get(&atom.pred_hash) {
            out.extend(tbl.rows.iter().filter(|r| r.alive).cloned());
        }
        if !Self::is_l3_only_pred(pred) {
            let hint = sub_arg(0).and_then(|t| t.as_str().map(str::to_owned));
            out.extend(self.collect_kb_facts_for_pred(pred, hint.as_deref()));
        }
        out
    }

    /// Indexed zero-clone assertion collector: probes `PredTable` secondary indexes
    /// and validates ground/bound terms BEFORE cloning `Bindings` (never clones `Assertion.args`).
    fn collect_matching_assertions(
        &mut self,
        atom: &AtomIr,
        bindings: &Bindings,
        out: &mut Vec<(Bindings, TruthValue, Option<f64>, u64)>,
    ) {
        out.clear();
        let pred = atom.pred.as_str();
        let ph = atom.pred_hash;
        let (h0, h1, h2) = Self::resolved_arg_hashes(atom, bindings);

        let scan_table = |l1: Option<&FxkmFile>,
                          l2: &[Arc<FxkmFile>],
                          l2_5_base: Option<&FxkmFile>,
                          wal: &WalMirror,
                          tombs: &FastTombstoneSet,
                          isa_oracle: &UnifiedIsaOracle,
                          tbl: &mut PredTable,
                          out: &mut Vec<(Bindings, TruthValue, Option<f64>, u64)>| {
            match tbl.lookup_indexed(h0, h1, h2) {
                PredRows::Empty => {}
                PredRows::All(rows) => {
                    for a in rows {
                        if !a.alive {
                            continue;
                        }
                        if let Some(u) = unify_args_with_kb(l1, l2, l2_5_base, wal, tombs, isa_oracle, &atom.args, &a.args, bindings) {
                            out.push((u, a.truth, a.match_strength, bucket_key_for_args(ph, &a.args)));
                        }
                    }
                }
                PredRows::Chain(rows, mut cur, next) => {
                    while cur != NONE_U32 {
                        let a = &rows[cur as usize];
                        if a.alive {
                            if let Some(u) = unify_args_with_kb(l1, l2, l2_5_base, wal, tombs, isa_oracle, &atom.args, &a.args, bindings) {
                                out.push((u, a.truth, a.match_strength, bucket_key_for_args(ph, &a.args)));
                            }
                        }
                        cur = next[cur as usize];
                    }
                }
            }
        };

        if Self::is_l3_only_pred(pred) {
            if let Some(tbl) = self.s.l3_by_pred.get_mut(&ph) {
                if !tbl.is_empty() {
                    scan_table(self.l1, self.l2, self.l2_5_base, self.wal, self.tombs, self.isa_oracle, tbl, out);
                }
            }
            if let Some(tbl) = self.s.derived_by_pred.get_mut(&ph) {
                if !tbl.is_empty() {
                    scan_table(self.l1, self.l2, self.l2_5_base, self.wal, self.tombs, self.isa_oracle, tbl, out);
                }
            }
            if let Some(tbl) = self.s.extra_by_pred.get_mut(&ph) {
                if !tbl.is_empty() {
                    scan_table(self.l1, self.l2, self.l2_5_base, self.wal, self.tombs, self.isa_oracle, tbl, out);
                }
            }
            return;
        }
        let has_local = self.s.l3_by_pred.get(&ph).map_or(false, |t| !t.is_empty())
            || self.s.derived_by_pred.get(&ph).map_or(false, |t| !t.is_empty())
            || self.s.extra_by_pred.get(&ph).map_or(false, |t| !t.is_empty());
        if has_local {
            if let Some(tbl) = self.s.l3_by_pred.get_mut(&ph) {
                if !tbl.is_empty() {
                    scan_table(self.l1, self.l2, self.l2_5_base, self.wal, self.tombs, self.isa_oracle, tbl, out);
                }
            }
            if let Some(tbl) = self.s.derived_by_pred.get_mut(&ph) {
                if !tbl.is_empty() {
                    scan_table(self.l1, self.l2, self.l2_5_base, self.wal, self.tombs, self.isa_oracle, tbl, out);
                }
            }
            if let Some(tbl) = self.s.extra_by_pred.get_mut(&ph) {
                if !tbl.is_empty() {
                    scan_table(self.l1, self.l2, self.l2_5_base, self.wal, self.tombs, self.isa_oracle, tbl, out);
                }
            }
            if matches!(pred, "is_a" | "input_binding" | "sibling_of" | "matches_query" | "text_contains") {
                let raw = self.collect_assertions_builtin_only(atom, bindings);
                for a in raw {
                    if let Some(u) = self.unify_args(&atom.args, &a.args, bindings) {
                        out.push((u, a.truth, a.match_strength, bucket_key_for_args(ph, &a.args)));
                    }
                }
            } else {
                let hint = match atom.args.first() {
                    Some(TermIr::Ground(tv)) => tv.as_str().map(str::to_owned),
                    Some(TermIr::Var { name, .. }) => bindings.get(name).and_then(TermVal::as_str).map(str::to_owned),
                    None => None,
                };
                if self.has_kb_pred_cached(pred, ph) {
                    let kb_rows = self.collect_kb_facts_for_pred(pred, hint.as_deref());
                    for a in kb_rows {
                        if let Some(u) = self.unify_args(&atom.args, &a.args, bindings) {
                            out.push((u, a.truth, a.match_strength, bucket_key_for_args(ph, &a.args)));
                        }
                    }
                }
            }
            return;
        }
        let raw = self.collect_assertions(atom, bindings);
        for a in raw {
            if let Some(u) = self.unify_args(&atom.args, &a.args, bindings) {
                out.push((u, a.truth, a.match_strength, bucket_key_for_args(ph, &a.args)));
            }
        }
    }

    fn collect_assertions_builtin_only(&self, atom: &AtomIr, bindings: &Bindings) -> Vec<Assertion> {
        let mut out = Vec::new();
        let pred = atom.pred.as_str();
        let sub_arg = |i: usize| -> Option<TermVal> {
            match atom.args.get(i)? {
                TermIr::Ground(tv) => Some(tv.clone()),
                TermIr::Var { name, .. } => bindings.get(name).cloned(),
            }
        };
        if pred == "is_a" && atom.args.len() == 2 {
            if let (Some(TermVal::Str(c)), Some(TermVal::Str(a))) = (sub_arg(0), sub_arg(1)) {
                if self.is_subtype_of(&c, &a) {
                    out.push(Assertion {
                        id: format!("tax:{c}:{a}"),
                        pred: "is_a".to_owned(),
                        pred_hash: atom.pred_hash,
                        args: vec![TermVal::Str(c), TermVal::Str(a)],
                        truth: TruthValue::True,
                        layer: KnowledgeLayer::L1Global,
                        match_strength: None,
                        alive: true,
                    });
                }
            }
        } else if pred == "input_binding" && atom.args.len() == 2 {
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
                        alive: true,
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
                        alive: true,
                    });
                }
            }
        } else if pred == "sibling_of" && atom.args.len() == 2 {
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
                            alive: true,
                        });
                    });
                }
            }
        } else if pred == "matches_query" || pred == "text_contains" {
            self.collect_text_match_assertions(atom, &sub_arg, &mut out);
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
                        alive: true,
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
        unify_args_with_kb(self.l1, self.l2, self.l2_5_base, self.wal, self.tombs, self.isa_oracle, pattern, candidate, init)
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
        // Track remaining clause indices (stack array for <=16 clauses) and pick the
        // cheapest clause dynamically based on indexed cardinality under current bindings.
        let mut stack_rem = [0usize; 16];
        let mut heap_rem: Vec<usize>;
        let rem_buf: &mut [usize] = if clauses.len() <= 16 {
            for i in 0..clauses.len() {
                stack_rem[i] = i;
            }
            &mut stack_rem[..clauses.len()]
        } else {
            heap_rem = (0..clauses.len()).collect();
            &mut heap_rem[..]
        };
        let mut rem_len = clauses.len();

        let mut matches = vec![MatchRow {
            bindings: init.clone(),
            match_strengths: Vec::new(),
        }];
        let mut overall = TruthValue::True;
        let mut failed_idx = None;
        let mut matched_buf: Vec<(Bindings, TruthValue, Option<f64>, u64)> = Vec::new();
        let mut bucket_map: U64HashMap<usize> = U64HashMap::default();
        let mut buckets: Vec<(u64, Bindings, TruthValue, Option<f64>)> = Vec::new();

        while rem_len > 0 {
            let mut best_pos = 0usize;
            if rem_len > 1 {
                let sample_b = &matches[0].bindings;
                let mut best_cost = usize::MAX;
                for pos in 0..rem_len {
                    let ci = rem_buf[pos];
                    let cost = self.estimate_clause_cost_dyn(&clauses[ci], sample_b);
                    if cost < best_cost {
                        best_cost = cost;
                        best_pos = pos;
                        if cost == 0 {
                            break;
                        }
                    }
                }
            }
            let ci = rem_buf[best_pos];
            rem_len -= 1;
            rem_buf.copy_within(best_pos + 1..rem_len + 1, best_pos);

            let cl = &clauses[ci];
            if cl.expected == TruthValue::Unknown
                && !self.has_any_pred_fast(&cl.atom.pred, cl.atom.pred_hash)
            {
                let ct = if !self.completeness.is_complete(cl.atom.pred_hash) {
                    TruthValue::Unknown
                } else {
                    TruthValue::True
                };
                if ct != TruthValue::True && failed_idx.is_none() {
                    failed_idx = Some(ci as u16);
                }
                overall = k3_and(overall, ct);
                if overall == TruthValue::False || ct != TruthValue::True {
                    return (overall, Vec::new(), failed_idx);
                }
                continue;
            }

            let mut next_matches = Vec::new();
            let mut ct = TruthValue::Unknown;
            for m in &matches {
                self.collect_matching_assertions(&cl.atom, &m.bindings, &mut matched_buf);
                buckets.clear();
                let use_map = matched_buf.len() > 16;
                if use_map {
                    bucket_map.clear();
                }
                for (u, truth, ms, key) in matched_buf.drain(..) {
                    let existing_idx = if use_map {
                        bucket_map.get(&key).copied()
                    } else {
                        buckets.iter().position(|b| b.0 == key)
                    };
                    if let Some(slot_idx) = existing_idx {
                        let slot = &mut buckets[slot_idx];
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
                        if use_map {
                            bucket_map.insert(key, buckets.len());
                        }
                        buckets.push((key, u, truth, ms));
                    }
                }
                if cl.expected == TruthValue::Unknown {
                    let any_known = buckets.iter().any(|b| b.2 != TruthValue::Unknown);
                    if any_known {
                        ct = k3_or(ct, TruthValue::False);
                    } else if !self.completeness.is_complete(cl.atom.pred_hash) {
                        ct = k3_or(ct, TruthValue::Unknown);
                    } else {
                        ct = k3_or(ct, TruthValue::True);
                        next_matches.push(m.clone());
                    }
                    continue;
                }
                if buckets.is_empty() {
                    ct = k3_or(ct, TruthValue::Unknown);
                    continue;
                }
                for (_, ub, eff, rep_ms) in buckets.drain(..) {
                    if eff == cl.expected {
                        ct = k3_or(ct, TruthValue::True);
                        let mut ms = m.match_strengths.clone();
                        if let Some(s) = rep_ms {
                            ms.push(s);
                        }
                        next_matches.push(MatchRow {
                            bindings: ub,
                            match_strengths: ms,
                        });
                    } else if eff == TruthValue::Unknown {
                        ct = k3_or(ct, TruthValue::Unknown);
                    } else {
                        ct = k3_or(ct, TruthValue::False);
                    }
                }
            }
            if ct != TruthValue::True && failed_idx.is_none() {
                failed_idx = Some(ci as u16);
            }
            overall = k3_and(overall, ct);
            if overall == TruthValue::False || next_matches.is_empty() {
                return (overall, Vec::new(), failed_idx);
            }
            if next_matches.len() > 1 {
                let mut seen_b = U64HashSet::with_capacity_and_hasher(
                    next_matches.len(),
                    BuildHasherDefault::<IdentityU64Hasher>::default(),
                );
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
                            dk = mix64(dk ^ hash_term_val(g));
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
                                alive: true,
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
        } else if !self.s.last_incremental && !self.kb_cache.static_derived.is_empty() {
            for (&ph, rows) in &self.kb_cache.static_derived {
                self.s.derived_by_pred.entry(ph).or_default().extend_cloned(rows);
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
        let is_inc = self.s.last_incremental;
        let p_node_attr = hash64(b"node_attr");
        let p_phrase_concept = hash64(b"phrase_concept");
        let p_child_of = hash64(b"child_of");
        let rule_affected = |r: &RuleIr,
                             changed_preds: &U64HashSet,
                             changed_attr_keys: &U64HashSet,
                             changed_attr_wild: bool,
                             changed_concepts: &U64HashSet|
         -> bool {
            if changed_preds.is_empty() {
                return false;
            }
            for c in &r.when {
                let p = c.atom.pred.as_str();
                if p == "node_attr" {
                    if !changed_preds.contains(&p_node_attr) {
                        continue;
                    }
                    if changed_attr_wild {
                        return true;
                    }
                    if let Some(TermIr::Ground(TermVal::Str(ref ak))) = c.atom.args.get(1) {
                        if changed_attr_keys.contains(&hash64(ak.as_bytes())) {
                            return true;
                        }
                    } else {
                        return true;
                    }
                } else if p == "phrase_concept" {
                    if !changed_preds.contains(&p_phrase_concept) {
                        continue;
                    }
                    if let Some(TermIr::Ground(TermVal::Str(ref ck))) = c.atom.args.get(1) {
                        if changed_concepts.contains(&hash64(ck.as_bytes())) {
                            return true;
                        }
                    } else {
                        return true;
                    }
                } else if p == "matches_query" || p == "text_contains" {
                    if changed_preds.contains(&p_node_attr) {
                        return true;
                    }
                } else if p == "sibling_of" {
                    if changed_preds.contains(&p_child_of) {
                        return true;
                    }
                } else if changed_preds.contains(&c.atom.pred_hash) {
                    return true;
                }
            }
            false
        };

        fn rule_seed_var(r: &RuleIr) -> Option<&str> {
            let first = r.when.first()?;
            if r.when.iter().any(|c| {
                c.expected != TruthValue::True
                    || matches!(
                        c.atom.pred.as_str(),
                        "view_context"
                            | "input_binding"
                            | "matches_query"
                            | "text_contains"
                            | "sibling_of"
                    )
            }) {
                return None;
            }
            match first.atom.args.first()? {
                TermIr::Var {
                    name,
                    value_type: Some(vt),
                } if vt == "nodeId" => Some(name.as_str()),
                _ => None,
            }
        }

        let mut seen_rule: U64HashSet = U64HashSet::default();
        for (_stratum, bucket) in by_stratum {
            let mut batch: Vec<(u32, Option<u64>, Assertion)> = Vec::new();
            let mut dirty_heads: Vec<(u64, Option<String>)> = Vec::new();
            let mut dirty_heads_wild: Vec<u64> = Vec::new();
            for r in bucket {
                let Some(ref head) = r.assert_atom else {
                    continue;
                };
                let seed_var = rule_seed_var(r);
                let mut seed_list: Option<Vec<String>> = None;

                if is_inc {
                    if !rule_affected(
                        r,
                        &self.s.changed_preds,
                        &self.s.changed_attr_keys,
                        self.s.changed_attr_wild,
                        &self.s.changed_concepts,
                    ) {
                        continue;
                    }
                    // Attempt exact per-node seeding when every affected clause binds `seed_var` at `args[0]`.
                    if !self.s.changed_nids_overflow {
                        if let Some(sv) = seed_var {
                            let mut seeds: HashSet<String> = HashSet::new();
                            let mut ok = true;
                            for c in &r.when {
                                let p = c.atom.pred.as_str();
                                let clause_changed = if p == "node_attr" {
                                    self.s.changed_preds.contains(&p_node_attr)
                                        && (self.s.changed_attr_wild
                                            || match c.atom.args.get(1) {
                                                Some(TermIr::Ground(TermVal::Str(ref ak))) => self
                                                    .s
                                                    .changed_attr_keys
                                                    .contains(&hash64(ak.as_bytes())),
                                                _ => true,
                                            })
                                } else if p == "phrase_concept" {
                                    self.s.changed_preds.contains(&p_phrase_concept)
                                        && match c.atom.args.get(1) {
                                            Some(TermIr::Ground(TermVal::Str(ref ck))) => self
                                                .s
                                                .changed_concepts
                                                .contains(&hash64(ck.as_bytes())),
                                            _ => true,
                                        }
                                } else {
                                    self.s.changed_preds.contains(&c.atom.pred_hash)
                                };
                                if !clause_changed {
                                    continue;
                                }
                                let binds_sv_at_0 = matches!(
                                    c.atom.args.first(),
                                    Some(TermIr::Var { name, .. }) if name == sv
                                );
                                if !binds_sv_at_0 {
                                    ok = false;
                                    break;
                                }
                                if let Some(ns) = self.s.changed_nids_by_pred.get(&c.atom.pred_hash) {
                                    for n in ns {
                                        seeds.insert(n.clone());
                                    }
                                    if seeds.len() > 16 {
                                        ok = false;
                                        break;
                                    }
                                } else {
                                    ok = false;
                                    break;
                                }
                            }
                            if ok && !seeds.is_empty() {
                                seed_list = Some(seeds.into_iter().collect());
                            }
                        }
                    }

                    if let Some(ref seeds) = seed_list {
                        for sn in seeds {
                            let sn_hash = hash64(sn.as_bytes());
                            if let Some(old_rows) = self
                                .s
                                .derived_rows_by_rule_seed
                                .get_mut(&(r.idx, sn_hash))
                            {
                                for (ph, ridx) in old_rows.drain(..) {
                                    if let Some(tbl) = self.s.derived_by_pred.get_mut(&ph) {
                                        let h0 = tbl.rows.get(ridx as usize).and_then(|row| {
                                            match row.args.first() {
                                                Some(TermVal::NodeId(n)) => Some(n.clone()),
                                                _ => None,
                                            }
                                        });
                                        if tbl.mark_dead(ridx) {
                                            if let Some(n0) = h0 {
                                                dirty_heads.push((ph, Some(n0)));
                                            } else {
                                                dirty_heads_wild.push(ph);
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    } else if let Some(old_rows) = self.s.derived_rows_by_rule.get_mut(&r.idx) {
                        let mut retracted_any = false;
                        for (ph, ridx) in old_rows.drain(..) {
                            if let Some(tbl) = self.s.derived_by_pred.get_mut(&ph) {
                                if tbl.mark_dead(ridx) {
                                    retracted_any = true;
                                }
                            }
                        }
                        // Also clear seed index entries for this rule so later seeded edits stay consistent.
                        if let Some(sv) = seed_var {
                            let _ = sv;
                            self.s
                                .derived_rows_by_rule_seed
                                .retain(|&(ri, _), _| ri != r.idx);
                        }
                        if retracted_any {
                            dirty_heads_wild.push(head.pred_hash);
                        }
                    }
                }

                seen_rule.clear();
                let emit_match = |m: MatchRow,
                                      batch: &mut Vec<(u32, Option<u64>, Assertion)>,
                                      seen_rule: &mut U64HashSet| {
                    let mut g_args = Vec::with_capacity(head.args.len());
                    for a in &head.args {
                        match a {
                            TermIr::Ground(tv) => g_args.push(tv.clone()),
                            TermIr::Var { name, .. } => {
                                if let Some(bv) = m.bindings.get(name) {
                                    g_args.push(bv.clone());
                                } else {
                                    return;
                                }
                            }
                        }
                    }
                    let mut dk = head.pred_hash;
                    for g in &g_args {
                        dk = mix64(dk ^ hash_term_val(g));
                    }
                    dk = mix64(dk ^ (r.assert_truth as u64));
                    if seen_rule.insert(dk) {
                        let seed_h = seed_var.and_then(|sv| match m.bindings.get(sv) {
                            Some(TermVal::NodeId(sn)) => Some(hash64(sn.as_bytes())),
                            _ => None,
                        });
                        let ms = avg(&m.match_strengths);
                        batch.push((
                            r.idx,
                            seed_h,
                            Assertion {
                                id: format!("drv_{}_{}", r.rule_id, seen_rule.len()),
                                pred: head.pred.clone(),
                                pred_hash: head.pred_hash,
                                args: g_args,
                                truth: r.assert_truth,
                                layer: r.layer,
                                match_strength: ms,
                                alive: true,
                            },
                        ));
                    }
                };

                if let (Some(seeds), Some(sv)) = (seed_list.as_ref(), seed_var) {
                    for sn in seeds {
                        let mut init_b = BTreeMap::new();
                        init_b.insert(sv.to_owned(), TermVal::NodeId(sn.clone()));
                        let (t, matches, _) = self.eval_clauses(&r.when, &init_b);
                        if t == TruthValue::True {
                            for m in matches {
                                emit_match(m, &mut batch, &mut seen_rule);
                            }
                        }
                    }
                } else {
                    let (t, matches, _) = self.eval_clauses(&r.when, &BTreeMap::new());
                    if t == TruthValue::True {
                        for m in matches {
                            emit_match(m, &mut batch, &mut seen_rule);
                        }
                    }
                }
            }
            for (ridx, seed_h, a) in batch {
                let ph = a.pred_hash;
                let head_nid = match a.args.first() {
                    Some(TermVal::NodeId(n)) => Some(n.clone()),
                    _ => None,
                };
                let row_idx = self.s.derived_by_pred.entry(ph).or_default().push(a);
                self.s
                    .derived_rows_by_rule
                    .entry(ridx)
                    .or_default()
                    .push((ph, row_idx));
                if let Some(sh) = seed_h {
                    self.s
                        .derived_rows_by_rule_seed
                        .entry((ridx, sh))
                        .or_default()
                        .push((ph, row_idx));
                }
                if is_inc {
                    if let Some(n0) = head_nid {
                        dirty_heads.push((ph, Some(n0)));
                    } else {
                        dirty_heads_wild.push(ph);
                    }
                }
            }
            if is_inc {
                for ph in dirty_heads_wild {
                    self.s.changed_preds.insert(ph);
                    self.s.changed_nids_overflow = true;
                }
                for (ph, nid_opt) in dirty_heads {
                    self.s.changed_preds.insert(ph);
                    if let Some(n0) = nid_opt {
                        let set = self.s.changed_nids_by_pred.entry(ph).or_default();
                        if set.len() <= 16 {
                            set.insert(n0);
                        } else {
                            self.s.changed_nids_overflow = true;
                        }
                    } else {
                        self.s.changed_nids_overflow = true;
                    }
                }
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
        &mut self,
        field: &str,
        bindings: &Bindings,
        target_nid: Option<&str>,
        select: Option<&GoalSelectIr>,
    ) -> Option<TermVal> {
        if let Some(v) = bindings.get(field) {
            return Some(v.clone());
        }
        let mut nids: Vec<String> = Vec::new();
        if let Some(sel) = select {
            if let Some(TermVal::NodeId(n)) = bindings.get(&sel.target_var) {
                nids.push(n.clone());
            }
        }
        if let Some(TermVal::NodeId(n)) = bindings.get("item") {
            if !nids.iter().any(|x| x == n) {
                nids.push(n.clone());
            }
        }
        if let Some(t) = target_nid {
            if !nids.iter().any(|x| x == t) {
                nids.push(t.to_owned());
            }
        }
        for nid in nids {
            if let Some(v) = self.resolve_node_field(&nid, field) {
                return Some(v);
            }
            let parent_opt = self.s.node_parents.get(&nid).cloned();
            if let Some(parent) = parent_opt {
                if let Some(v) = self.resolve_node_field(&parent, field) {
                    return Some(v);
                }
            }
        }
        None
    }

    fn resolve_node_field(&mut self, nid: &str, field: &str) -> Option<TermVal> {
        if let Some(v) = self.s.node_attrs.get(nid).and_then(|m| m.get(field)) {
            return Some(v.clone());
        }
        let nid_hash = hash_term_val(&TermVal::NodeId(nid.to_owned()));
        if field == "available" {
            let ph = hash64(b"item_available");
            if let Some(tbl) = self.s.derived_by_pred.get_mut(&ph) {
                match tbl.lookup_by_arg0(nid_hash) {
                    PredRows::Empty => {}
                    PredRows::All(rows) => {
                        for r in rows {
                            if r.alive && r.args.first().and_then(TermVal::as_str) == Some(nid) {
                                return Some(TermVal::Bool(r.truth == TruthValue::True));
                            }
                        }
                    }
                    PredRows::Chain(rows, mut cur, next) => {
                        while cur != NONE_U32 {
                            let r = &rows[cur as usize];
                            if r.alive && r.args.first().and_then(TermVal::as_str) == Some(nid) {
                                return Some(TermVal::Bool(r.truth == TruthValue::True));
                            }
                            cur = next[cur as usize];
                        }
                    }
                }
            }
            let p_pc = hash64(b"phrase_concept");
            let mut saw_pos = false;
            if let Some(tbl) = self.s.l3_by_pred.get_mut(&p_pc) {
                match tbl.lookup_by_arg0(nid_hash) {
                    PredRows::Empty => {}
                    PredRows::All(rows) => {
                        for r in rows {
                            if r.alive
                                && r.args.first().and_then(TermVal::as_str) == Some(nid)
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
                    PredRows::Chain(rows, mut cur, next) => {
                        while cur != NONE_U32 {
                            let r = &rows[cur as usize];
                            if r.alive
                                && r.args.first().and_then(TermVal::as_str) == Some(nid)
                                && r.args.get(1).and_then(TermVal::as_str) == Some("available")
                            {
                                match r.args.get(2).and_then(TermVal::as_str) {
                                    Some("negative") => return Some(TermVal::Bool(false)),
                                    Some("positive") => saw_pos = true,
                                    _ => {}
                                }
                            }
                            cur = next[cur as usize];
                        }
                    }
                }
            }
            if saw_pos {
                return Some(TermVal::Bool(true));
            }
        } else if field == "price" {
            let ph = hash64(b"container_price");
            if let Some(tbl) = self.s.derived_by_pred.get_mut(&ph) {
                match tbl.lookup_by_arg0(nid_hash) {
                    PredRows::Empty => {}
                    PredRows::All(rows) => {
                        for r in rows {
                            if r.alive
                                && r.truth == TruthValue::True
                                && r.args.first().and_then(TermVal::as_str) == Some(nid)
                            {
                                if let Some(TermVal::Num(n)) = r.args.get(1) {
                                    return Some(TermVal::Num(*n));
                                }
                            }
                        }
                    }
                    PredRows::Chain(rows, mut cur, next) => {
                        while cur != NONE_U32 {
                            let r = &rows[cur as usize];
                            if r.alive
                                && r.truth == TruthValue::True
                                && r.args.first().and_then(TermVal::as_str) == Some(nid)
                            {
                                if let Some(TermVal::Num(n)) = r.args.get(1) {
                                    return Some(TermVal::Num(*n));
                                }
                            }
                            cur = next[cur as usize];
                        }
                    }
                }
            }
        }
        None
    }

    fn check_constraints(
        &mut self,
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
fn bucket_key_for_args(pred_hash: u64, args: &[TermVal]) -> u64 {
    let mut key = pred_hash;
    for tv in args {
        key = mix64(key ^ hash_term_val(tv));
    }
    key
}

fn is_subtype_with_kb(
    l1: Option<&FxkmFile>,
    l2: &[Arc<FxkmFile>],
    l2_5_base: Option<&FxkmFile>,
    wal: &WalMirror,
    tombs: &FastTombstoneSet,
    isa_oracle: &UnifiedIsaOracle,
    child: &str,
    ancestor: &str,
) -> bool {
    if child == ancestor {
        return true;
    }
    if !wal.facts.is_empty() {
        for wf in wal.facts.values() {
            if wf.predicate == "is_a" && wf.truth == TruthValue::True && wf.arg0 == child {
                if wf.arg1.as_deref() == Some(ancestor) {
                    return true;
                }
            }
        }
    }
    if let Some(f1) = l1 {
        let d = f1.dict();
        if let (Some(c), Some(a)) = (d.lookup(child), d.lookup(ancestor)) {
            let tax = f1.taxonomy();
            if isa_oracle.is_subtype_l1(f1, c, tax.scc_of_pub(c), a, tax.scc_of_pub(a), tombs) {
                return true;
            }
        }
    }
    for f2 in l2.iter().rev() {
        let d = f2.dict();
        if let (Some(c), Some(a)) = (d.lookup(child), d.lookup(ancestor)) {
            if f2.taxonomy().is_subtype_of(c, a) {
                return true;
            }
        }
    }
    if let Some(fb) = l2_5_base {
        let d = fb.dict();
        if let (Some(c), Some(a)) = (d.lookup(child), d.lookup(ancestor)) {
            if fb.taxonomy().is_subtype_of(c, a) {
                return true;
            }
        }
    }
    false
}

#[allow(clippy::too_many_arguments)]
fn unify_args_with_kb(
    l1: Option<&FxkmFile>,
    l2: &[Arc<FxkmFile>],
    l2_5_base: Option<&FxkmFile>,
    wal: &WalMirror,
    tombs: &FastTombstoneSet,
    isa_oracle: &UnifiedIsaOracle,
    pattern: &[TermIr],
    candidate: &[TermVal],
    init: &Bindings,
) -> Option<Bindings> {
    if pattern.len() != candidate.len() {
        return None;
    }
    let mut needs_insert = false;
    for (p, c) in pattern.iter().zip(candidate.iter()) {
        match p {
            TermIr::Ground(gt) => {
                if !gt.eq_exact(c) {
                    return None;
                }
            }
            TermIr::Var { name, value_type } => {
                if let Some(bound) = init.get(name) {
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
                            other => c.as_str().map_or(false, |s| {
                                is_subtype_with_kb(l1, l2, l2_5_base, wal, tombs, isa_oracle, s, other)
                            }),
                        };
                        if !ok {
                            return None;
                        }
                    }
                    needs_insert = true;
                }
            }
        }
    }
    if !needs_insert {
        return Some(init.clone());
    }
    let mut next = init.clone();
    for (p, c) in pattern.iter().zip(candidate.iter()) {
        if let TermIr::Var { name, .. } = p {
            if let Some(existing) = next.get(name) {
                if !existing.eq_exact(c) {
                    return None;
                }
            } else {
                next.insert(name.clone(), c.clone());
            }
        }
    }
    Some(next)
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
        alive: true,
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
    let mut recs = Vec::with_capacity(runners.len().min(256));
    let mut ids = Vec::with_capacity(runners.len().min(256));
    let mut details = Vec::with_capacity(runners.len().min(256));
    // Collapse identical `(rule_idx, reason, failed_clause, detail)` entries (keeping highest score, since `runners` is sorted descending).
    let mut seen: HashSet<(u32, u8, u16, String)> = HashSet::with_capacity(runners.len().min(256));
    for r in runners {
        if !seen.insert((r.rule_idx, r.reason, r.failed_clause, r.detail.clone())) {
            continue;
        }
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
