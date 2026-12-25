//! `FxkmRuntimeSession` — fused 4-layer (`L1 + L2[] + L2.5 + L3`) sub-1ms decision
//! engine combining `[S10]` skip filters, `UnifiedSymTable`, `L3Arena`, cached
//! multi-word phrase grounding, exact Kleene-K3 `RuleIr` unification/planning,
//! `WalMirror` live overlay sync, and undo-logged `checkpoint`/`rollback`.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, SyncSender};
use std::sync::{Arc, RwLock};
use std::thread;
use std::time::Instant;

use crate::format::{hash64, semantic_rule_key, TruthValue, NONE_U32};
use crate::reader::FxkmFile;
use crate::runtime::arena::{ArenaObs, L3Arena};
use crate::runtime::bytecode::{trigger_bit, RuleProgram};
use crate::runtime::engine::{plan_step, KbStepCache, RuleDemand, StepScratch, StepWorld};
use crate::runtime::filters::{ExactHashSet, FastTombstoneSet, OwnedSkipFilters, PartitionedXor8};
use crate::runtime::ground_match::{ground_attribute_rich, PhraseGroundingCache, RichObs};
use crate::runtime::grounder::{
    ground_tokens_wsd, parse_typed_values, GroundedConcept, GroundedSense, ParsedValue,
    OBS_CONCEPT, OBS_COUNT, OBS_CURRENCY, OBS_DATE, OBS_DATETIME, OBS_FILE_EXT,
    OBS_NEGATED_CONCEPT, OBS_PERCENT, OBS_RATING,
};
use crate::runtime::prefetch::{warm_hot_sections, WarmReport};
use crate::runtime::relations::UnifiedIsaOracle;
use crate::runtime::rete_k3::ReteK3Engine;
use crate::runtime::rule_ir::{
    compile_fxkm_rule_ir, compile_wal_rule_ir, parse_goal_spec_json, EnvDefFull, GoalSpecIr,
    RuleIr, WalMirror,
};
use crate::runtime::scorer::{build_decision_frame, score_rule, CandidateRecord};
use crate::runtime::sym_cache::{SymMeta, UnifiedSymHandle, UnifiedSymTable, SYM_FLAG_IN_L1_PRED};
use crate::runtime::wire::{
    decode_framed_json, encode_step_decision, encode_step_decision_with_aux, DecisionAux,
    DecisionStatus, EnvDef, GoalSpec, StepDecisionFrame, StepDeltaView, FXKE_MAGIC, FXKG_MAGIC,
    IN_FLAG_ALLOW_LASTING, IN_FLAG_BLOCK_LASTING, IN_FLAG_FULL_RESET,
    OUT_FLAG_UNCHANGED_SHORTCUT,
};

#[derive(Clone, Debug)]
pub struct SessionStats {
    pub l1_syms: u32,
    pub l1_facts: u32,
    pub l1_lexicon: u32,
    pub l1_rules: u32,
    pub l2_count: usize,
    pub compiled_rules: usize,
    pub l25_facts: usize,
    pub l25_tombstones: usize,
    pub sym_cache_len: usize,
    pub sym_cache_hits: u64,
    pub sym_cache_misses: u64,
    pub has_s10_mmap: bool,
}

#[derive(Clone, Copy, Debug)]
struct SpeculativeHint {
    state_sig: u64,
    rule_idx: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct ShortcutKey {
    state_sig: u64,
    env_handle: u16,
    goal_handle: u32,
    allow_lasting: bool,
    block_lasting: bool,
    wal_epoch: u64,
    history_len: usize,
    incomplete_epoch: u64,
}

struct SessionCheckpoint {
    arena_cp: usize,
    rete_cp: usize,
    seen_sigs_len: usize,
    attr_obs_undo_len: usize,
    history: HashSet<(u64, String, String)>,
    last_key: Option<ShortcutKey>,
    last_frame: Option<StepDecisionFrame>,
    last_aux: Option<DecisionAux>,
}

/// Fused unified runtime session owning all 4 layers + grounding + Rete-K3 + exact `RuleIr` VM.
pub struct FxkmRuntimeSession {
    l1: Option<Arc<FxkmFile>>,
    l2: Vec<Arc<FxkmFile>>,
    l2_5_base: Option<Arc<FxkmFile>>,
    workspace_dir: Option<PathBuf>,
    wal_mirror: Option<Arc<RwLock<WalMirror>>>,
    wal_snapshot: WalMirror,
    synced_wal_epoch: u64,
    applied_tombs_len: usize,
    fallback_filters: Option<OwnedSkipFilters>,
    pub tombs: FastTombstoneSet,
    l25_fact_presence: HashSet<u64>,
    l25_is_a_adds: HashMap<String, Vec<String>>,
    pub sym_cache: UnifiedSymTable,
    pub arena: L3Arena,
    pub program: RuleProgram,
    base_rules_ir: Vec<RuleIr>,
    active_rules_ir: Vec<RuleIr>,
    pub rete: ReteK3Engine,
    pub isa_oracle: UnifiedIsaOracle,
    envs: Vec<EnvDef>,
    envs_full: Vec<Option<Arc<EnvDefFull>>>,
    goals: Vec<GoalSpec>,
    goals_full: Vec<Option<Arc<GoalSpecIr>>>,
    ground_cache: PhraseGroundingCache,
    kb_cache: KbStepCache,
    step_scratch: StepScratch,
    attr_obs: HashMap<u32, Vec<RichObs>>,
    attr_obs_undo: Vec<(u32, Option<Vec<RichObs>>)>,
    manual_incomplete: HashSet<String>,
    manual_incomplete_epoch: u64,
    action_history: HashSet<(u64, String, String)>,
    checkpoints: Vec<SessionCheckpoint>,
    seen_sigs: Vec<u64>,
    lex_epoch: u32,
    cached_demand: Option<(u64, u32, Arc<RuleDemand>)>,
    last_shortcut_key: Option<ShortcutKey>,
    last_decision_sig: Option<u64>,
    last_decision_frame: Option<StepDecisionFrame>,
    last_decision_aux: Option<DecisionAux>,
    out_buf: Vec<u8>,
    tok_buf: Vec<String>,
    val_buf: Vec<ParsedValue>,
    con_buf: Vec<GroundedConcept>,
    active_rule_buf: Vec<u32>,
    active_pred_hashes: HashSet<u64>,
    text_buf: String,
    concept_name_buf: Vec<u8>,
    offered_action_buf: Vec<u64>,
    speculative_tx: Option<SyncSender<SpeculativeHint>>,
}

impl FxkmRuntimeSession {
    pub fn open_paths(
        l1_path: Option<&Path>,
        l2_paths: &[PathBuf],
        l2_5_base_path: Option<&Path>,
        enable_speculative: bool,
    ) -> Result<Self, String> {
        let l1 = match l1_path {
            Some(p) => Some(FxkmFile::open(p)?),
            None => None,
        };
        let mut l2 = Vec::with_capacity(l2_paths.len());
        for p in l2_paths {
            l2.push(FxkmFile::open(p)?);
        }
        let l2_5_base = match l2_5_base_path {
            Some(p) => Some(FxkmFile::open(p)?),
            None => None,
        };
        Self::from_files(l1, l2, l2_5_base, enable_speculative)
    }

    /// Opens a session bound to a `FxkmStoreHandle`'s paths and live `WalMirror`.
    pub fn open_with_wal_mirror(
        l1_path: Option<&Path>,
        l2_paths: &[PathBuf],
        workspace_dir: Option<&Path>,
        wal_mirror: Arc<RwLock<WalMirror>>,
        enable_speculative: bool,
    ) -> Result<Self, String> {
        let l2_5_base_path = workspace_dir.and_then(resolve_compacted_base_path);
        let mut sess = Self::open_paths(l1_path, l2_paths, l2_5_base_path.as_deref(), enable_speculative)?;
        sess.workspace_dir = workspace_dir.map(Path::to_path_buf);
        sess.wal_mirror = Some(wal_mirror);
        sess.sync_wal_if_dirty()?;
        Ok(sess)
    }

    pub fn from_files(
        l1: Option<Arc<FxkmFile>>,
        l2: Vec<Arc<FxkmFile>>,
        l2_5_base: Option<Arc<FxkmFile>>,
        enable_speculative: bool,
    ) -> Result<Self, String> {
        let mut fallback_filters = None;
        let mut is_a_sym_l1 = NONE_U32;
        let mut program = RuleProgram::new();
        let mut base_rules_ir = Vec::new();

        let mut push_file_rules = |f: &FxkmFile| {
            let dict = f.dict();
            let mut buf = Vec::with_capacity(64);
            for rec in &f.rules.rules {
                let idx = program.compile_from_fxkm_rule(rec, |id| {
                    dict.read_into(id, &mut buf).map(|s| s.to_owned())
                });
                if let Some(ir) = compile_fxkm_rule_ir(idx, rec) {
                    base_rules_ir.push(ir);
                }
            }
        };

        if let Some(ref f1) = l1 {
            let dict = f1.dict();
            is_a_sym_l1 = dict.lookup("is_a").unwrap_or(NONE_U32);
            if f1.filters().is_none() {
                let fv = f1.facts();
                let mut pred_hashes = Vec::with_capacity(fv.num_preds());
                let mut buf = Vec::with_capacity(64);
                for pi in 0..fv.num_preds() {
                    if let Some(s) = dict.read_into(fv.pred_sym_at(pi), &mut buf) {
                        pred_hashes.push(hash64(s.as_bytes()));
                    }
                }
                fallback_filters = Some(OwnedSkipFilters {
                    pred_exact: ExactHashSet::from_hashes(pred_hashes),
                    hot_xor: PartitionedXor8::empty(),
                    all_xor: PartitionedXor8::empty(),
                });
            }
            push_file_rules(f1);
        }
        for f2 in &l2 {
            push_file_rules(f2);
        }
        if let Some(ref fb) = l2_5_base {
            push_file_rules(fb);
        }

        let active_rules_ir = base_rules_ir.clone();
        let mut rete = ReteK3Engine::new();
        rete.index_program(&program);

        let speculative_tx = if enable_speculative {
            let (tx, rx) = mpsc::sync_channel::<SpeculativeHint>(64);
            let l1_bg = l1.clone();
            let _ = thread::Builder::new()
                .name("fxkm-spec-warm".to_owned())
                .spawn(move || {
                    while let Ok(hint) = rx.recv() {
                        if let Some(ref f1) = l1_bg {
                            let _ = std::hint::black_box((
                                hint.state_sig,
                                hint.rule_idx,
                                f1.rules.rules.len(),
                            ));
                        }
                    }
                });
            Some(tx)
        } else {
            None
        };

        Ok(Self {
            l1,
            l2,
            l2_5_base,
            workspace_dir: None,
            wal_mirror: None,
            wal_snapshot: WalMirror::default(),
            synced_wal_epoch: u64::MAX,
            applied_tombs_len: 0,
            fallback_filters,
            tombs: FastTombstoneSet::with_capacity(8192),
            l25_fact_presence: HashSet::with_capacity(1024),
            l25_is_a_adds: HashMap::new(),
            sym_cache: UnifiedSymTable::default_bounded(),
            arena: L3Arena::new(),
            program,
            base_rules_ir,
            active_rules_ir,
            rete,
            isa_oracle: UnifiedIsaOracle::new(is_a_sym_l1),
            envs: Vec::new(),
            envs_full: Vec::new(),
            goals: Vec::new(),
            goals_full: Vec::new(),
            ground_cache: PhraseGroundingCache::new(),
            kb_cache: KbStepCache::new(),
            step_scratch: StepScratch::new(),
            attr_obs: HashMap::with_capacity(128),
            attr_obs_undo: Vec::new(),
            manual_incomplete: HashSet::new(),
            manual_incomplete_epoch: 0,
            action_history: HashSet::new(),
            checkpoints: Vec::new(),
            seen_sigs: Vec::with_capacity(64),
            lex_epoch: 1,
            cached_demand: None,
            last_shortcut_key: None,
            last_decision_sig: None,
            last_decision_frame: None,
            last_decision_aux: None,
            out_buf: Vec::with_capacity(4096),
            tok_buf: Vec::with_capacity(64),
            val_buf: Vec::with_capacity(16),
            con_buf: Vec::with_capacity(32),
            active_rule_buf: Vec::with_capacity(128),
            active_pred_hashes: HashSet::with_capacity(128),
            text_buf: String::with_capacity(128),
            concept_name_buf: Vec::with_capacity(64),
            offered_action_buf: Vec::with_capacity(16),
            speculative_tx,
        })
    }

    pub fn sync_wal_if_dirty(&mut self) -> Result<(), String> {
        let Some(ref mirror_arc) = self.wal_mirror else {
            return Ok(());
        };
        let remote_epoch = mirror_arc.read().map_err(|_| "WalMirror poisoned")?.epoch;
        if remote_epoch == self.synced_wal_epoch {
            return Ok(());
        }
        let snap = mirror_arc.read().map_err(|_| "WalMirror poisoned")?.clone();
        self.synced_wal_epoch = snap.epoch;

        // Reload compacted L2.5 base if `manifest.json` changed.
        if let Some(ref ws) = self.workspace_dir {
            if let Some(bp) = resolve_compacted_base_path(ws) {
                let needs_reload = self
                    .l2_5_base
                    .as_ref()
                    .map_or(true, |cur| cur.path != bp);
                if needs_reload {
                    if let Ok(new_base) = FxkmFile::open(&bp) {
                        let start_idx = self.base_rules_ir.len() as u32;
                        for (off, rec) in new_base.rules.rules.iter().enumerate() {
                            if let Some(ir) = compile_fxkm_rule_ir(start_idx + off as u32, rec) {
                                self.base_rules_ir.push(ir);
                            }
                        }
                        self.l2_5_base = Some(new_base);
                    }
                }
            }
        }

        // Apply any newly recorded L1 tombstones into `FastTombstoneSet` + `UnifiedIsaOracle`.
        let new_tombs: Vec<(String, String, Option<String>)> = snap
            .tombstone_triples
            .iter()
            .skip(self.applied_tombs_len)
            .cloned()
            .collect();
        self.applied_tombs_len = snap.tombstone_triples.len();
        for (pred, a0, a1_opt) in new_tombs {
            if let Some(a1) = a1_opt {
                self.tombstone_l25_fact(&pred, &a0, &a1);
            }
        }

        // Rebuild active IR rules applying rule tombstones + live WAL rules.
        let mut active: Vec<RuleIr> = Vec::with_capacity(self.base_rules_ir.len() + snap.rules.len());
        for r in &self.base_rules_ir {
            let sk = semantic_rule_key(&r.rule_id);
            if !snap.rule_tombstones.contains(&sk) {
                active.push(r.clone());
            }
        }
        let mut next_idx = active.len() as u32;
        for wr in snap.rules.values() {
            if snap.rule_tombstones.contains(&wr.sem_key) {
                continue;
            }
            // Override same `rule_id` from lower layer.
            active.retain(|r| r.rule_id != wr.rule_id);
            if let Some(ir) = compile_wal_rule_ir(next_idx, wr) {
                active.push(ir);
                next_idx += 1;
            }
        }
        self.active_rules_ir = active;
        self.wal_snapshot = snap;
        self.sym_cache.bump_l25_epoch();
        self.lex_epoch = self.lex_epoch.wrapping_add(1);
        self.cached_demand = None;
        self.last_shortcut_key = None;
        Ok(())
    }

    pub fn warm_hot_set(&self, include_all_data: bool) -> Vec<WarmReport> {
        let mut reports = Vec::new();
        if let Some(ref f1) = self.l1 {
            reports.push(warm_hot_sections(f1, include_all_data));
        }
        for f2 in &self.l2 {
            reports.push(warm_hot_sections(f2, include_all_data));
        }
        if let Some(ref fb) = self.l2_5_base {
            reports.push(warm_hot_sections(fb, include_all_data));
        }
        reports
    }

    pub fn register_environment(&mut self, env: EnvDef) -> u16 {
        let handle = self.envs.len() as u16;
        self.envs.push(env);
        self.envs_full.push(None);
        handle
    }

    pub fn register_environment_bin(&mut self, bytes: &[u8]) -> Result<u16, String> {
        let json = decode_framed_json(bytes, FXKE_MAGIC)?;
        let full: EnvDefFull =
            serde_json::from_str(json).map_err(|e| format!("Invalid EnvDef JSON: {e}"))?;
        let slim = EnvDef {
            env_id: full.env_id.clone(),
            attr_version: full.attr_version,
            action_names: full.actions.iter().map(|a| a.name.clone()).collect(),
            attr_names: full.attr_names.clone(),
        };
        let handle = self.envs.len() as u16;
        self.envs.push(slim);
        self.envs_full.push(Some(Arc::new(full)));
        Ok(handle)
    }

    pub fn register_goal(&mut self, goal: GoalSpec) -> u32 {
        let handle = self.goals.len() as u32;
        self.goals.push(goal);
        self.goals_full.push(None);
        handle
    }

    pub fn register_goal_bin(&mut self, bytes: &[u8]) -> Result<u32, String> {
        let json = decode_framed_json(bytes, FXKG_MAGIC)?;
        let full = parse_goal_spec_json(json)?;
        let slim = GoalSpec {
            goal_id: full.id_or_kind().to_owned(),
            target_pred: String::new(),
            target_concept: None,
            min_truth: TruthValue::True,
            allow_lasting: false,
            max_steps: 64,
        };
        let handle = self.goals.len() as u32;
        self.goals.push(slim);
        self.goals_full.push(Some(Arc::new(full)));
        Ok(handle)
    }

    pub fn record_action_attempt(&mut self, goal_handle: u32, action_key: &str) {
        let gid = self
            .goals_full
            .get(goal_handle as usize)
            .and_then(Option::as_ref)
            .map(|g| g.id_or_kind())
            .or_else(|| self.goals.get(goal_handle as usize).map(|g| g.goal_id.as_str()))
            .unwrap_or("achieve_facts")
            .to_owned();
        self.action_history
            .insert((self.arena.state_sig_u64(), gid, action_key.to_owned()));
        self.last_shortcut_key = None;
    }

    pub fn set_predicate_incomplete(&mut self, predicate: &str, incomplete: bool) {
        let changed = if incomplete {
            self.manual_incomplete.insert(predicate.to_owned())
        } else {
            self.manual_incomplete.remove(predicate)
        };
        if changed {
            self.manual_incomplete_epoch = self.manual_incomplete_epoch.wrapping_add(1);
            self.last_shortcut_key = None;
        }
    }

    pub fn upsert_l25_fact(&mut self, predicate: &str, arg0: &str, arg1: Option<&str>) {
        self.l25_fact_presence.insert(hash64(predicate.as_bytes()));
        if predicate == "is_a" {
            if let Some(a1) = arg1 {
                self.l25_is_a_adds
                    .entry(arg0.to_owned())
                    .or_default()
                    .push(a1.to_owned());
            }
        }
        self.sym_cache.bump_l25_epoch();
        self.lex_epoch = self.lex_epoch.wrapping_add(1);
        self.cached_demand = None;
        self.last_shortcut_key = None;
    }

    pub fn tombstone_l25_fact(&mut self, predicate: &str, arg0: &str, arg1: &str) {
        let Some(ref f1) = self.l1 else { return };
        let dict = f1.dict();
        let (Some(p_id), Some(a0_id), Some(a1_id)) =
            (dict.lookup(predicate), dict.lookup(arg0), dict.lookup(arg1))
        else {
            return;
        };
        if predicate == "is_a" {
            let tax = f1.taxonomy();
            self.isa_oracle.record_isa_tombstone(
                &mut self.tombs,
                a0_id,
                a1_id,
                tax.scc_of_pub(a0_id),
                tax.scc_of_pub(a1_id),
            );
        } else {
            self.tombs.insert_l1_triple(p_id, a0_id, a1_id);
        }
        self.last_shortcut_key = None;
    }

    #[inline]
    pub fn resolve_cached(&mut self, text: &str) -> (u32, UnifiedSymHandle, SymMeta) {
        let h = hash64(text.as_bytes());
        if let Some(hit) = self.sym_cache.lookup_prehashed(text, h) {
            return hit;
        }
        let mut handle = UnifiedSymHandle::default();
        let mut meta = SymMeta::default();
        if let Some(ref f1) = self.l1 {
            let may_exist = if let Some(fv) = f1.filters() {
                fv.may_contain_all_hash(h)
            } else if let Some(ref fb) = self.fallback_filters {
                fb.all_xor.is_empty() || fb.all_xor.may_contain_hash(h)
            } else {
                true
            };
            if may_exist {
                if let Some(id) = f1.dict().lookup(text) {
                    handle.l1_id = id;
                    handle.tax_scc_l1 = f1.taxonomy().scc_of_pub(id);
                    if let Some(fv) = f1.filters() {
                        if fv.contains_pred_hash(h) {
                            meta.flags |= SYM_FLAG_IN_L1_PRED;
                        }
                    } else if let Some(ref fb) = self.fallback_filters {
                        if fb.pred_exact.contains_hash(h) {
                            meta.flags |= SYM_FLAG_IN_L1_PRED;
                        }
                    }
                }
            }
        }
        if let Some(f2) = self.l2.first() {
            if f2.filters().map_or(true, |fv| fv.may_contain_all_hash(h)) {
                if let Some(id) = f2.dict().lookup(text) {
                    handle.l2_id = id;
                }
            }
        }
        if let Some(ref fb) = self.l2_5_base {
            if fb.filters().map_or(true, |fv| fv.may_contain_all_hash(h)) {
                if let Some(id) = fb.dict().lookup(text) {
                    handle.l25_id = id;
                }
            }
        }
        let slot = self.sym_cache.insert(text, h, handle, meta);
        (slot, handle, meta)
    }

    pub fn is_subtype_of_unified(&mut self, child: &str, ancestor: &str) -> bool {
        if child == ancestor {
            return true;
        }
        let (_, ch, _) = self.resolve_cached(child);
        let (_, an, _) = self.resolve_cached(ancestor);
        if let Some(ref f1) = self.l1 {
            if ch.l1_id != NONE_U32 && an.l1_id != NONE_U32 {
                if self.isa_oracle.is_subtype_l1(
                    f1,
                    ch.l1_id,
                    ch.tax_scc_l1,
                    an.l1_id,
                    an.tax_scc_l1,
                    &self.tombs,
                ) {
                    return true;
                }
            }
        }
        for f2 in &self.l2 {
            let d = f2.dict();
            if let (Some(c), Some(a)) = (d.lookup(child), d.lookup(ancestor)) {
                if f2.taxonomy().is_subtype_of(c, a) {
                    return true;
                }
            }
        }
        if let Some(ref fb) = self.l2_5_base {
            let d = fb.dict();
            if let (Some(c), Some(a)) = (d.lookup(child), d.lookup(ancestor)) {
                if fb.taxonomy().is_subtype_of(c, a) {
                    return true;
                }
            }
        }
        self.l25_is_a_adds
            .get(child)
            .map_or(false, |pars| pars.iter().any(|p| p == ancestor))
    }

    #[inline]
    pub fn checkpoint(&mut self) -> (usize, usize) {
        (self.arena.checkpoint(), self.rete.checkpoint())
    }

    #[inline]
    pub fn rollback(&mut self, cp: (usize, usize)) {
        self.arena.rollback(cp.0);
        self.rete.rollback(cp.1);
        self.step_scratch.index_valid = false;
        self.last_shortcut_key = None;
        self.last_decision_sig = None;
        self.last_decision_frame = None;
    }

    pub fn checkpoint_id(&mut self) -> u32 {
        let id = self.checkpoints.len() as u32;
        self.checkpoints.push(SessionCheckpoint {
            arena_cp: self.arena.checkpoint(),
            rete_cp: self.rete.checkpoint(),
            seen_sigs_len: self.seen_sigs.len(),
            attr_obs_undo_len: self.attr_obs_undo.len(),
            history: self.action_history.clone(),
            last_key: self.last_shortcut_key,
            last_frame: self.last_decision_frame.clone(),
            last_aux: self.last_decision_aux.clone(),
        });
        id
    }

    pub fn rollback_id(&mut self, cp_id: u32) -> Result<(), String> {
        let idx = cp_id as usize;
        if idx >= self.checkpoints.len() {
            return Err(format!("Unknown checkpoint id {cp_id}"));
        }
        let cp = self.checkpoints.swap_remove(idx);
        self.checkpoints.truncate(idx);
        self.arena.rollback(cp.arena_cp);
        self.rete.rollback(cp.rete_cp);
        self.seen_sigs.truncate(cp.seen_sigs_len);
        while self.attr_obs_undo.len() > cp.attr_obs_undo_len {
            let (attr_idx, prev) = self.attr_obs_undo.pop().unwrap();
            match prev {
                Some(v) => {
                    self.attr_obs.insert(attr_idx, v);
                }
                None => {
                    self.attr_obs.remove(&attr_idx);
                }
            }
        }
        self.action_history = cp.history;
        self.step_scratch.index_valid = false;
        self.last_shortcut_key = cp.last_key;
        self.last_decision_sig = cp.last_key.map(|k| k.state_sig);
        self.last_decision_frame = cp.last_frame;
        self.last_decision_aux = cp.last_aux;
        Ok(())
    }

    /// Zero-extra-copy napi entrypoint: writes encoded `StepDecisionFrame` into `self.out_buf`.
    pub fn decide_step_delta_bytes(&mut self, delta_bytes: &[u8]) -> Result<&[u8], String> {
        let mut scratch = std::mem::take(&mut self.out_buf);
        let res = self.decide_step_delta_inner(delta_bytes, &mut scratch, false);
        self.out_buf = scratch;
        res?;
        Ok(&self.out_buf)
    }

    pub fn decide_step_delta(
        &mut self,
        delta_bytes: &[u8],
        out_buf: &mut Vec<u8>,
    ) -> Result<StepDecisionFrame, String> {
        self.decide_step_delta_inner(delta_bytes, out_buf, true)
            .map(|opt| opt.expect("return_frame=true"))
    }

    fn decide_step_delta_inner(
        &mut self,
        delta_bytes: &[u8],
        out_buf: &mut Vec<u8>,
        return_frame: bool,
    ) -> Result<Option<StepDecisionFrame>, String> {
        let t0 = Instant::now();
        self.sync_wal_if_dirty()?;
        let delta = StepDeltaView::decode(delta_bytes)?;
        let env_attr_ver = self
            .envs
            .get(delta.env_handle as usize)
            .map(|e| e.attr_version)
            .unwrap_or(1);
        let full_reset = (delta.flags & IN_FLAG_FULL_RESET) != 0;
        let allow_lasting = (delta.flags & IN_FLAG_ALLOW_LASTING) != 0;
        let block_lasting = (delta.flags & IN_FLAG_BLOCK_LASTING) != 0;

        let use_full_ir = self
            .envs_full
            .get(delta.env_handle as usize)
            .and_then(Option::as_ref)
            .is_some()
            && self
                .goals_full
                .get(delta.goal_handle as usize)
                .and_then(Option::as_ref)
                .is_some();

        let demand_opt = if use_full_ir {
            let need_rebuild = match &self.cached_demand {
                Some((ep, gh, _)) => *ep != self.synced_wal_epoch || *gh != delta.goal_handle,
                None => true,
            };
            if need_rebuild {
                let goal_ref = self.goals_full[delta.goal_handle as usize].as_ref().unwrap();
                let next_d = Arc::new(RuleDemand::from_rules_and_goal(&self.active_rules_ir, Some(goal_ref)));
                if let Some((_, _, ref prev_d)) = self.cached_demand {
                    if prev_d.hash != next_d.hash {
                        self.lex_epoch = self.lex_epoch.wrapping_add(1);
                    }
                }
                self.cached_demand = Some((self.synced_wal_epoch, delta.goal_handle, Arc::clone(&next_d)));
                Some(next_d)
            } else {
                self.cached_demand.as_ref().map(|(_, _, d)| Arc::clone(d))
            }
        } else {
            None
        };

        let ingest = self
            .arena
            .apply_delta(&delta, env_attr_ver, self.lex_epoch, full_reset)?;
        if full_reset {
            if !self.checkpoints.is_empty() {
                for (&k, v) in self.attr_obs.iter() {
                    self.attr_obs_undo.push((k, Some(v.clone())));
                }
            }
            self.attr_obs.clear();
        }

        let sc_key = ShortcutKey {
            state_sig: ingest.state_sig_u64,
            env_handle: delta.env_handle,
            goal_handle: delta.goal_handle,
            allow_lasting,
            block_lasting,
            wal_epoch: self.synced_wal_epoch,
            history_len: self.action_history.len(),
            incomplete_epoch: self.manual_incomplete_epoch,
        };
        if !ingest.changed && delta.data_returned_json().is_none() {
            if let (Some(prev_key), Some(last_frame)) =
                (self.last_shortcut_key, self.last_decision_frame.as_mut())
            {
                if prev_key == sc_key {
                    last_frame.decision_us = t0.elapsed().as_micros() as u32;
                    last_frame.flags |= OUT_FLAG_UNCHANGED_SHORTCUT;
                    encode_step_decision_with_aux(
                        last_frame,
                        self.last_decision_aux.as_ref(),
                        out_buf,
                    );
                    return Ok(if return_frame {
                        Some(last_frame.clone())
                    } else {
                        None
                    });
                }
            }
        }

        if let Some(demand) = demand_opt {
            return self.decide_full_ir(
                &delta,
                &ingest,
                &demand,
                env_attr_ver,
                full_reset,
                allow_lasting,
                block_lasting,
                sc_key,
                t0,
                out_buf,
                return_frame,
            );
        }

        let f = self.decide_fast_bytecode(&delta, &ingest, env_attr_ver, t0, out_buf)?;
        Ok(if return_frame { Some(f) } else { None })
    }

    #[allow(clippy::too_many_arguments)]
    fn decide_full_ir(
        &mut self,
        delta: &StepDeltaView<'_>,
        ingest: &crate::runtime::arena::DeltaIngestResult,
        demand: &RuleDemand,
        env_attr_ver: u32,
        full_reset: bool,
        allow_lasting: bool,
        block_lasting: bool,
        sc_key: ShortcutKey,
        t0: Instant,
        out_buf: &mut Vec<u8>,
        return_frame: bool,
    ) -> Result<Option<StepDecisionFrame>, String> {
        let env_full = Arc::clone(self.envs_full[delta.env_handle as usize].as_ref().unwrap());
        let goal_full = Arc::clone(self.goals_full[delta.goal_handle as usize].as_ref().unwrap());
        self.ground_cache.sync_demand(self.lex_epoch, demand.hash);

        for &attr_idx in &ingest.dirty_attrs {
            let attr = self.arena.attrs[attr_idx as usize];
            if !attr.alive {
                continue;
            }
            let prev = self.attr_obs.remove(&attr_idx);
            if !self.checkpoints.is_empty() {
                self.attr_obs_undo.push((attr_idx, prev));
            }
            if attr.str_len > 0 {
                let text = self.arena.get_attr_str(attr_idx);
                let nid = self.arena.get_node_id(attr.node_slot);
                let aname = env_full
                    .attr_names
                    .get(attr.attr_id as usize)
                    .map(String::as_str)
                    .unwrap_or("");
                let mut obs_vec = Vec::with_capacity(8);
                ground_attribute_rich(
                    &mut self.ground_cache,
                    nid,
                    aname,
                    text,
                    self.l1.as_deref(),
                    &self.l2,
                    self.l2_5_base.as_deref(),
                    &self.wal_snapshot,
                    demand.phrase_concepts.as_ref(),
                    demand.need_text_tokens,
                    &mut obs_vec,
                );
                if !obs_vec.is_empty() {
                    self.attr_obs.insert(attr_idx, obs_vec);
                }
            }
            self.arena
                .mark_attr_grounded(attr_idx, env_attr_ver, self.lex_epoch);
        }

        self.rete.completeness.clear();
        for pred in &self.manual_incomplete {
            self.rete.completeness.mark_incomplete(hash64(pred.as_bytes()));
        }

        let mut removed_slots: Vec<u32> = Vec::new();
        for i in 0..delta.node_ops_count {
            if let Ok(op) = delta.node_op(i) {
                if op.op == crate::runtime::wire::NodeOpKind::Remove {
                    removed_slots.push(op.node_slot);
                }
            }
        }
        StepWorld::sync_l3_index(
            &self.arena,
            &env_full,
            &self.attr_obs,
            demand,
            delta.env_handle,
            delta.goal_handle,
            self.synced_wal_epoch,
            full_reset,
            &ingest.dirty_nodes,
            &removed_slots,
            &mut self.step_scratch,
        );
        for (k, v) in goal_full.input_bindings() {
            if let Some(tv) = crate::runtime::rule_ir::TermVal::from_json_literal(v) {
                self.step_scratch.input_bindings.insert(k.clone(), tv);
            }
        }
        let data_returned = delta
            .data_returned_json()
            .and_then(|s| serde_json::from_str::<serde_json::Value>(s).ok());

        self.kb_cache.sync_epoch(self.synced_wal_epoch);
        let mut world = StepWorld {
            arena: &self.arena,
            l1: self.l1.as_deref(),
            l2: &self.l2,
            l2_5_base: self.l2_5_base.as_deref(),
            wal: &self.wal_snapshot,
            tombs: &self.tombs,
            fallback_preds: self.fallback_filters.as_ref().map(|f| &f.pred_exact),
            isa_oracle: &self.isa_oracle,
            completeness: &self.rete.completeness,
            kb_cache: &mut self.kb_cache,
            s: &mut self.step_scratch,
            data_returned,
        };
        world.run_fact_rules(&self.active_rules_ir);
        let decision_us = t0.elapsed().as_micros() as u32;
        let (frame, aux) = plan_step(
            &mut world,
            &self.active_rules_ir,
            &env_full,
            &goal_full,
            allow_lasting,
            block_lasting,
            delta.observed_at_ms,
            ingest.state_sig_u64,
            &self.action_history,
            decision_us,
        );
        if self.checkpoints.is_empty() && self.arena.nodes.len() > 256 {
            self.arena.clear_undo();
        }
        encode_step_decision_with_aux(&frame, Some(&aux), out_buf);
        self.last_shortcut_key = Some(sc_key);
        self.last_decision_sig = Some(ingest.state_sig_u64);
        let ret = if return_frame {
            Some(frame.clone())
        } else {
            None
        };
        self.last_decision_frame = Some(frame);
        self.last_decision_aux = Some(aux);
        Ok(ret)
    }

    fn decide_fast_bytecode(
        &mut self,
        delta: &StepDeltaView<'_>,
        ingest: &crate::runtime::arena::DeltaIngestResult,
        env_attr_ver: u32,
        t0: Instant,
        out_buf: &mut Vec<u8>,
    ) -> Result<StepDecisionFrame, String> {
        let mut active_mask = [0u64; 4];
        self.active_pred_hashes.clear();
        let lex_epoch = self.lex_epoch;

        for &attr_idx in &ingest.dirty_attrs {
            let attr = self.arena.attrs[attr_idx as usize];
            if !attr.alive {
                continue;
            }
            self.text_buf.clear();
            if attr.str_len > 0 {
                self.text_buf.push_str(self.arena.get_attr_str(attr_idx));
            }
            if !self.text_buf.is_empty() {
                self.val_buf.clear();
                parse_typed_values(&self.text_buf, &mut self.val_buf);
                for pv in &self.val_buf {
                    let (pred_code, num_val, aux_val, sym_hash, tag) = match *pv {
                        ParsedValue::Currency { amount, code } => (OBS_CURRENCY, amount, 0.0, hash64(&code), 0),
                        ParsedValue::Rating { score, max } => (OBS_RATING, score, max, 0, 0),
                        ParsedValue::Percent(v) => (OBS_PERCENT, v, 0.0, 0, 0),
                        ParsedValue::Count(v) => (OBS_COUNT, v, 0.0, 0, 0),
                        ParsedValue::Date { y, m, d } => (OBS_DATE, y as f64, (m as f64) * 100.0 + (d as f64), 0, 0),
                        ParsedValue::DateTime { y, m, d, hh, mm, ss } => (
                            OBS_DATETIME,
                            (y as f64) * 10000.0 + (m as f64) * 100.0 + (d as f64),
                            (hh as f64) * 10000.0 + (mm as f64) * 100.0 + (ss as f64),
                            0,
                            0,
                        ),
                        ParsedValue::FileExt { ext, len } => (OBS_FILE_EXT, 0.0, 0.0, hash64(&ext[..len as usize]), len),
                    };
                    self.arena.push_obs(
                        attr_idx,
                        ArenaObs {
                            next: NONE_U32,
                            pred_code,
                            node_slot: attr.node_slot,
                            sym_hash,
                            num_val,
                            aux_val,
                            tag,
                            alive: true,
                        },
                    );
                }
                self.con_buf.clear();
                let l1_ref = self.l1.as_deref();
                let l2_slice = &self.l2;
                let l25_ref = self.l2_5_base.as_deref();
                let cbuf = &mut self.concept_name_buf;
                ground_tokens_wsd(&self.text_buf, 2, &mut self.tok_buf, &mut self.con_buf, |tok, senses| {
                    if let Some(f1) = l1_ref {
                        let lv = f1.lexicon();
                        let dict = f1.dict();
                        for lh in lv.lookup_by_token(tok, 4) {
                            let ch = dict.read_into(lh.concept_id, cbuf).map(|s| hash64(s.as_bytes())).unwrap_or(lh.concept_id as u64);
                            senses.push(GroundedSense {
                                concept_hash: ch,
                                weight_q8: lh.weight_q8,
                                polarity: lh.polarity,
                                negates_hashes: lh.negates.iter().map(|n| hash64(n.as_bytes())).collect(),
                                surface_tokens: 1,
                            });
                        }
                    }
                    for f2 in l2_slice {
                        let lv = f2.lexicon();
                        let dict = f2.dict();
                        for lh in lv.lookup_by_token(tok, 2) {
                            let ch = dict.read_into(lh.concept_id, cbuf).map(|s| hash64(s.as_bytes())).unwrap_or(lh.concept_id as u64);
                            senses.push(GroundedSense { concept_hash: ch, weight_q8: lh.weight_q8, polarity: lh.polarity, negates_hashes: vec![], surface_tokens: 1 });
                        }
                    }
                    if let Some(fb) = l25_ref {
                        let lv = fb.lexicon();
                        let dict = fb.dict();
                        for lh in lv.lookup_by_token(tok, 2) {
                            let ch = dict.read_into(lh.concept_id, cbuf).map(|s| hash64(s.as_bytes())).unwrap_or(lh.concept_id as u64);
                            senses.push(GroundedSense { concept_hash: ch, weight_q8: lh.weight_q8, polarity: lh.polarity, negates_hashes: vec![], surface_tokens: 1 });
                        }
                    }
                });
                for gc in &self.con_buf {
                    active_mask[2] |= trigger_bit(gc.concept_hash);
                    self.arena.push_obs(
                        attr_idx,
                        ArenaObs {
                            next: NONE_U32,
                            pred_code: if gc.negated { OBS_NEGATED_CONCEPT } else { OBS_CONCEPT },
                            node_slot: attr.node_slot,
                            sym_hash: gc.concept_hash,
                            num_val: gc.weight_q8 as f64 / 255.0,
                            aux_val: 0.0,
                            tag: u8::from(gc.negated),
                            alive: true,
                        },
                    );
                }
            }
            self.arena.mark_attr_grounded(attr_idx, env_attr_ver, lex_epoch);
        }

        let goal_pred_hash = self
            .goals
            .get(delta.goal_handle as usize)
            .filter(|g| !g.target_pred.is_empty())
            .map(|g| hash64(g.target_pred.as_bytes()));
        if let Some(gp) = goal_pred_hash {
            active_mask[3] |= trigger_bit(gp);
        }
        let is_a_hash = hash64(b"is_a");
        active_mask[0] |= trigger_bit(is_a_hash);
        self.active_pred_hashes.insert(is_a_hash);
        for &ph in &self.l25_fact_presence {
            active_mask[0] |= trigger_bit(ph);
            self.active_pred_hashes.insert(ph);
        }
        self.offered_action_buf.clear();
        if let Some(env) = self.envs.get(delta.env_handle as usize) {
            let mut union_mask = 0u64;
            for n in &self.arena.nodes {
                if n.alive {
                    union_mask |= n.action_mask;
                }
            }
            for (aid, name) in env.action_names.iter().enumerate() {
                if aid < 64 && ((union_mask >> aid) & 1) != 0 {
                    let ah = hash64(name.as_bytes());
                    active_mask[1] |= trigger_bit(ah);
                    self.offered_action_buf.push(ah);
                }
            }
        }
        self.program.select_active_rules(
            goal_pred_hash,
            &self.offered_action_buf,
            active_mask,
            &mut self.active_rule_buf,
        );
        self.rete.completeness.clear();
        let active_preds = &self.active_pred_hashes;
        let l1_filter = self.l1.as_ref().and_then(|f| f.filters());
        let fb_pred = self.fallback_filters.as_ref().map(|f| &f.pred_exact);
        let eval_results = self.rete.run_stratified(&self.program, &self.active_rule_buf, |ph| {
            if active_preds.contains(&ph) {
                return TruthValue::True;
            }
            if let Some(fv) = l1_filter {
                if fv.contains_pred_hash(ph) {
                    return TruthValue::True;
                }
            } else if let Some(exact) = fb_pred {
                if exact.contains_hash(ph) {
                    return TruthValue::True;
                }
            }
            TruthValue::Unknown
        });
        let mut candidates = Vec::with_capacity(eval_results.len());
        for (ridx, truth, failed_clause) in eval_results {
            let r = &self.program.rules[ridx as usize];
            if r.kind == crate::format::RuleKind::Fact {
                continue;
            }
            let bd = score_rule(r);
            let total = bd.total();
            candidates.push(CandidateRecord {
                rule_idx: ridx,
                rule_id: r.rule_id.clone(),
                truth,
                failed_clause,
                breakdown: bd,
                total_score: total,
                action_id: r.action_id,
                target_slot: 0,
                safety: r.safety,
                rule_layer: r.layer,
                rule_grade: r.grade,
                rule_kind: r.kind,
            });
        }
        let goal_truth = goal_pred_hash
            .map(|gp| if self.rete.has_derived(gp) { TruthValue::True } else { TruthValue::Unknown })
            .unwrap_or(TruthValue::Unknown);
        let cycle_detected = self.seen_sigs.contains(&ingest.state_sig_u64);
        if !cycle_detected {
            self.seen_sigs.push(ingest.state_sig_u64);
        }
        let decision_us = t0.elapsed().as_micros() as u32;
        let frame = build_decision_frame(candidates, goal_truth, ingest.state_sig_u64, cycle_detected, decision_us, 8);
        if frame.status == DecisionStatus::Act {
            if let (Some(tx), Some(act)) = (&self.speculative_tx, frame.action) {
                let _ = tx.try_send(SpeculativeHint { state_sig: ingest.state_sig_u64, rule_idx: act.rule_idx });
            }
        }
        self.last_decision_sig = Some(ingest.state_sig_u64);
        self.last_decision_frame = Some(frame.clone());
        self.last_shortcut_key = Some(ShortcutKey {
            state_sig: ingest.state_sig_u64,
            env_handle: delta.env_handle,
            goal_handle: delta.goal_handle,
            allow_lasting: false,
            block_lasting: false,
            wal_epoch: self.synced_wal_epoch,
            history_len: self.action_history.len(),
            incomplete_epoch: self.manual_incomplete_epoch,
        });
        encode_step_decision(&frame, out_buf);
        Ok(frame)
    }

    pub fn stats(&self) -> SessionStats {
        let (l1_syms, l1_facts, l1_lexicon, l1_rules, has_s10_mmap) = match &self.l1 {
            Some(f) => (f.header.sym_count, f.header.fact_count, f.header.lex_count, f.header.rule_count, f.filters().is_some()),
            None => (0, 0, 0, 0, false),
        };
        SessionStats {
            l1_syms,
            l1_facts,
            l1_lexicon,
            l1_rules,
            l2_count: self.l2.len(),
            compiled_rules: self.active_rules_ir.len().max(self.program.rules.len()),
            l25_facts: self.wal_snapshot.facts.len() + self.l25_fact_presence.len(),
            l25_tombstones: self.tombs.total_l1_tombstones() + self.wal_snapshot.fact_tombstones.len(),
            sym_cache_len: self.sym_cache.len(),
            sym_cache_hits: self.sym_cache.hits,
            sym_cache_misses: self.sym_cache.misses,
            has_s10_mmap,
        }
    }
}

fn resolve_compacted_base_path(ws_dir: &Path) -> Option<PathBuf> {
    let mp = ws_dir.join("manifest.json");
    let raw = std::fs::read_to_string(mp).ok()?;
    let val: serde_json::Value = serde_json::from_str(&raw).ok()?;
    let rel = val.get("l2_5_base_path")?.as_str()?;
    let full = ws_dir.join(rel);
    if full.exists() {
        Some(full)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::builder::{BuildOptions, RawFactInput, RawLexiconInput, RawRuleInput, StreamingBuilder};
    use crate::format::{EvidenceGrade, KnowledgeLayer, PartOfSpeech, Polarity, RuleKind};
    use crate::runtime::wire::{decode_step_decision, encode_step_delta, AttrOpOwned, AttrValKind, NodeOpKind, NodeOpOwned, StepDeltaOwned};

    fn build_sample_fxkm(path: &Path, with_filters: bool) {
        let mut b = StreamingBuilder::new(BuildOptions {
            layer: KnowledgeLayer::L1Global,
            with_trigram: false,
            with_provenance: false,
            with_filters,
            ..BuildOptions::default()
        })
        .unwrap();
        for (c, p) in [("widget_item", "control_node"), ("control_node", "entity"), ("branch_a", "entity"), ("branch_b", "branch_a")] {
            b.push_fact(&RawFactInput { predicate: "is_a".to_owned(), arg0: c.to_owned(), arg1: Some(p.to_owned()), layer: KnowledgeLayer::L1Global, grade: EvidenceGrade::Validated, truth: TruthValue::True, extras: None, source: String::new(), license: String::new(), metadata_json: "{}".to_owned() }).unwrap();
        }
        b.push_lexicon(&RawLexiconInput { concept: "widget_item".to_owned(), surface_forms: vec!["confirm".to_owned()], polarity: Polarity::Positive, pos: Some(PartOfSpeech::Verb), layer: KnowledgeLayer::L1Global, grade: EvidenceGrade::Validated, weight_q8: 220, negates: vec![], synonyms: vec![], source: String::new(), license: String::new(), metadata_json: "{}".to_owned() }).unwrap();
        b.push_rule(&RawRuleInput { rule_id: "r_confirm".to_owned(), name: "Confirm".to_owned(), kind: RuleKind::Transition, layer: KnowledgeLayer::L1Global, grade: EvidenceGrade::Validated, enabled: true, goal_preds: vec!["done".to_owned()], when_preds: vec!["is_a".to_owned()], actions: vec!["invoke".to_owned()], concepts: vec!["widget_item".to_owned()], body_json: br#"{"when":[{"predicate":"is_a","expectedTruth":"true"}]}"#.to_vec(), source: String::new(), license: String::new(), metadata_json: "{}".to_owned() }).unwrap();
        b.finish(path).unwrap();
    }

    #[test]
    fn session_reads_legacy_v2_and_s10_with_tombstones_and_rollback() {
        let dir = std::env::temp_dir().join(format!("fxkm-session-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let legacy_path = dir.join("legacy.fxkm");
        let s10_path = dir.join("with_s10.fxkm");
        build_sample_fxkm(&legacy_path, false);
        build_sample_fxkm(&s10_path, true);

        let s_legacy = FxkmRuntimeSession::open_paths(Some(&legacy_path), &[], None, false).unwrap();
        assert!(!s_legacy.stats().has_s10_mmap);
        drop(s_legacy);

        let mut sess = FxkmRuntimeSession::open_paths(Some(&s10_path), &[], None, false).unwrap();
        assert!(sess.stats().has_s10_mmap);
        assert_eq!(sess.warm_hot_set(false).len(), 1);
        let env_h = sess.register_environment(EnvDef { env_id: "env_test".to_owned(), attr_version: 1, action_names: vec!["invoke".to_owned()], attr_names: vec!["label".to_owned()] });
        let goal_h = sess.register_goal(GoalSpec { goal_id: "g1".to_owned(), target_pred: "done".to_owned(), ..Default::default() });
        let mut in_buf = Vec::new();
        let mut out_buf = Vec::new();
        let d0 = StepDeltaOwned { flags: IN_FLAG_FULL_RESET, env_handle: env_h, goal_handle: goal_h, step_index: 0, observed_at_ms: 1000, node_ops: vec![NodeOpOwned { op: NodeOpKind::Add, node_slot: 0, parent_slot: NONE_U32, action_mask: 1, node_id: "n0".to_owned() }], attr_ops: vec![AttrOpOwned { node_slot: 0, attr_id: 0, kind: AttrValKind::Str, str_val: "confirm $49.99".to_owned(), f64_val: 0.0, bool_val: false, node_ref: NONE_U32 }], ctx_ops: vec![] };
        encode_step_delta(&d0, &mut in_buf);
        let f0 = sess.decide_step_delta(&in_buf, &mut out_buf).unwrap();
        assert_eq!(f0.status, DecisionStatus::Act);
        assert_eq!(decode_step_decision(&out_buf).unwrap().status, DecisionStatus::Act);

        let d_same = StepDeltaOwned { flags: 0, env_handle: env_h, goal_handle: goal_h, step_index: 1, observed_at_ms: 1001, node_ops: vec![], attr_ops: d0.attr_ops.clone(), ctx_ops: vec![] };
        encode_step_delta(&d_same, &mut in_buf);
        assert_ne!(sess.decide_step_delta(&in_buf, &mut out_buf).unwrap().flags & OUT_FLAG_UNCHANGED_SHORTCUT, 0);

        let cp = sess.checkpoint();
        let d_edit = StepDeltaOwned { flags: 0, env_handle: env_h, goal_handle: goal_h, step_index: 2, observed_at_ms: 1002, node_ops: vec![], attr_ops: vec![AttrOpOwned { node_slot: 0, attr_id: 0, kind: AttrValKind::Str, str_val: "other 100%".to_owned(), f64_val: 0.0, bool_val: false, node_ref: NONE_U32 }], ctx_ops: vec![] };
        encode_step_delta(&d_edit, &mut in_buf);
        assert_ne!(sess.decide_step_delta(&in_buf, &mut out_buf).unwrap().state_sig_u64, f0.state_sig_u64);
        sess.rollback(cp);
        assert_eq!(sess.arena.state_sig_u64(), f0.state_sig_u64);

        assert!(sess.is_subtype_of_unified("widget_item", "entity"));
        sess.tombstone_l25_fact("is_a", "widget_item", "control_node");
        assert!(!sess.is_subtype_of_unified("widget_item", "entity"));
        assert!(sess.is_subtype_of_unified("branch_b", "entity"));
        drop(sess);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn session_full_ir_5500_nodes_scales_linearly_and_incremental_matches_full_reset() {
        let dir = std::env::temp_dir().join(format!("fxkm-session-5500-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let l1_path = dir.join("l1.fxkm");
        let l2_path = dir.join("l2.fxkm");

        let mut b1 = StreamingBuilder::new(BuildOptions {
            layer: KnowledgeLayer::L1Global,
            with_trigram: false,
            with_provenance: false,
            with_filters: true,
            ..BuildOptions::default()
        })
        .unwrap();
        b1.push_fact(&RawFactInput {
            predicate: "unit_of".to_owned(),
            arg0: "USD".to_owned(),
            arg1: Some("currency".to_owned()),
            layer: KnowledgeLayer::L1Global,
            grade: EvidenceGrade::Promoted,
            truth: TruthValue::True,
            extras: None,
            source: String::new(),
            license: String::new(),
            metadata_json: "{}".to_owned(),
        })
        .unwrap();
        b1.finish(&l1_path).unwrap();

        let mut b2 = StreamingBuilder::new(BuildOptions {
            layer: KnowledgeLayer::L2Environment,
            with_trigram: false,
            with_provenance: false,
            with_filters: true,
            ..BuildOptions::default()
        })
        .unwrap();
        // Fact rules exercising indexed joins on `parsed_currency`, `parsed_count`, `unit_of`, `child_of`, `node_attr`, and `offers_action`.
        let r_price = serde_json::json!({
            "kind": "fact",
            "id": "r.container-price",
            "stratum": 0,
            "layer": "l2_environment",
            "evidenceGrade": "validated",
            "provenance": { "supportCount": 1, "distinctContextCount": 1, "logicalCounterexampleCount": 0, "environmentFaultCount": 0, "specificity": 1, "recencyMs": 1, "linguisticMatchStrength": 1, "supportIds": [], "logicalCounterexampleIds": [] },
            "when": [
                { "atom": { "predicate": "parsed_currency", "args": [{ "kind": "variable", "name": "node", "valueType": "nodeId" }, { "kind": "variable", "name": "amount", "valueType": "number" }, { "kind": "variable", "name": "currency", "valueType": "string" }] }, "expectedTruth": "true" },
                { "atom": { "predicate": "child_of", "args": [{ "kind": "variable", "name": "node", "valueType": "nodeId" }, { "kind": "variable", "name": "parent", "valueType": "nodeId" }] }, "expectedTruth": "true" }
            ],
            "assert": { "predicate": "container_price", "args": [{ "kind": "variable", "name": "parent", "valueType": "nodeId" }, { "kind": "variable", "name": "amount", "valueType": "number" }, { "kind": "variable", "name": "currency", "valueType": "string" }] }
        });
        let r_unit = serde_json::json!({
            "kind": "fact",
            "id": "r.unit-dimension",
            "stratum": 0,
            "layer": "l2_environment",
            "evidenceGrade": "validated",
            "provenance": { "supportCount": 1, "distinctContextCount": 1, "logicalCounterexampleCount": 0, "environmentFaultCount": 0, "specificity": 1, "recencyMs": 1, "linguisticMatchStrength": 1, "supportIds": [], "logicalCounterexampleIds": [] },
            "when": [
                { "atom": { "predicate": "parsed_count", "args": [{ "kind": "variable", "name": "node", "valueType": "nodeId" }, { "kind": "variable", "name": "count", "valueType": "number" }, { "kind": "variable", "name": "unit", "valueType": "string" }] }, "expectedTruth": "true" },
                { "atom": { "predicate": "unit_of", "args": [{ "kind": "variable", "name": "unit", "valueType": "string" }, { "kind": "variable", "name": "dimension", "valueType": "string" }] }, "expectedTruth": "true" },
                { "atom": { "predicate": "child_of", "args": [{ "kind": "variable", "name": "node", "valueType": "nodeId" }, { "kind": "variable", "name": "parent", "valueType": "nodeId" }] }, "expectedTruth": "true" }
            ],
            "assert": { "predicate": "container_dim", "args": [{ "kind": "variable", "name": "parent", "valueType": "nodeId" }, { "kind": "variable", "name": "dimension", "valueType": "string" }] }
        });
        let r_act = serde_json::json!({
            "kind": "transition",
            "id": "r.inspect-ready",
            "name": "Inspect ready",
            "layer": "l2_environment",
            "evidenceGrade": "validated",
            "provenance": { "supportCount": 5, "distinctContextCount": 2, "logicalCounterexampleCount": 0, "environmentFaultCount": 0, "specificity": 2, "recencyMs": 1, "linguisticMatchStrength": 1, "supportIds": [], "logicalCounterexampleIds": [] },
            "when": [
                { "atom": { "predicate": "offers_action", "args": [{ "kind": "variable", "name": "n", "valueType": "nodeId" }, { "kind": "literal", "value": "inspect" }] } },
                { "atom": { "predicate": "node_attr", "args": [{ "kind": "variable", "name": "n", "valueType": "nodeId" }, { "kind": "literal", "value": "role" }, { "kind": "literal", "value": "collection" }] } },
                { "atom": { "predicate": "container_price", "args": [{ "kind": "variable", "name": "n", "valueType": "nodeId" }, { "kind": "variable", "name": "p", "valueType": "number" }, { "kind": "literal", "value": "USD" }] } }
            ],
            "do": { "action": "inspect", "target": { "kind": "variable", "name": "n", "valueType": "nodeId" } },
            "expect": [],
            "safety": "read_only",
            "enabled": true
        });
        b2.push_rule(&RawRuleInput { rule_id: "r.container-price".to_owned(), name: "price".to_owned(), kind: RuleKind::Fact, layer: KnowledgeLayer::L2Environment, grade: EvidenceGrade::Validated, enabled: true, goal_preds: vec![], when_preds: vec!["parsed_currency".to_owned(), "child_of".to_owned()], actions: vec![], concepts: vec![], body_json: serde_json::to_vec(&r_price).unwrap(), source: String::new(), license: String::new(), metadata_json: "{}".to_owned() }).unwrap();
        b2.push_rule(&RawRuleInput { rule_id: "r.unit-dimension".to_owned(), name: "unit".to_owned(), kind: RuleKind::Fact, layer: KnowledgeLayer::L2Environment, grade: EvidenceGrade::Validated, enabled: true, goal_preds: vec![], when_preds: vec!["parsed_count".to_owned(), "unit_of".to_owned(), "child_of".to_owned()], actions: vec![], concepts: vec![], body_json: serde_json::to_vec(&r_unit).unwrap(), source: String::new(), license: String::new(), metadata_json: "{}".to_owned() }).unwrap();
        b2.push_rule(&RawRuleInput { rule_id: "r.inspect-ready".to_owned(), name: "inspect".to_owned(), kind: RuleKind::Transition, layer: KnowledgeLayer::L2Environment, grade: EvidenceGrade::Validated, enabled: true, goal_preds: vec![], when_preds: vec!["offers_action".to_owned(), "node_attr".to_owned(), "container_price".to_owned()], actions: vec!["inspect".to_owned()], concepts: vec![], body_json: serde_json::to_vec(&r_act).unwrap(), source: String::new(), license: String::new(), metadata_json: "{}".to_owned() }).unwrap();
        b2.finish(&l2_path).unwrap();

        let mut sess = FxkmRuntimeSession::open_paths(Some(&l1_path), &[l2_path], None, false).unwrap();
        let env_json = serde_json::json!({
            "envId": "scale-env",
            "attrVersion": 1,
            "actions": [{ "name": "inspect", "offeredOnShown": false, "lasting": false, "returnsData": true }],
            "attrNames": ["role", "label"],
            "ctxKeys": []
        });
        let mut env_bin = Vec::with_capacity(4 + 4 + 128);
        env_bin.extend_from_slice(&FXKE_MAGIC.to_le_bytes());
        env_bin.extend_from_slice(&1u32.to_le_bytes());
        let ej = serde_json::to_vec(&env_json).unwrap();
        env_bin.extend_from_slice(&(ej.len() as u32).to_le_bytes());
        env_bin.extend_from_slice(&ej);
        let env_h = sess.register_environment_bin(&env_bin).unwrap();

        let goal_json = serde_json::json!({ "id": "g1", "kind": "extract_data", "fields": ["id"] });
        let mut goal_bin = Vec::with_capacity(4 + 4 + 64);
        goal_bin.extend_from_slice(&FXKG_MAGIC.to_le_bytes());
        goal_bin.extend_from_slice(&1u32.to_le_bytes());
        let gj = serde_json::to_vec(&goal_json).unwrap();
        goal_bin.extend_from_slice(&(gj.len() as u32).to_le_bytes());
        goal_bin.extend_from_slice(&gj);
        let goal_h = sess.register_goal_bin(&goal_bin).unwrap();

        let n_nodes = 5_500usize;
        let mut node_ops = Vec::with_capacity(n_nodes);
        let mut attr_ops = Vec::with_capacity(n_nodes * 2);
        for i in 0..n_nodes {
            let parent_slot = if i == 0 { NONE_U32 } else { ((i - 1) / 6) as u32 };
            let is_target_collection = i == 5;
            node_ops.push(NodeOpOwned {
                op: NodeOpKind::Add,
                node_slot: i as u32,
                parent_slot,
                action_mask: u64::from(is_target_collection),
                node_id: format!("n{i:06}"),
            });
            attr_ops.push(AttrOpOwned {
                node_slot: i as u32,
                attr_id: 0,
                kind: AttrValKind::Str,
                str_val: if is_target_collection { "collection".to_owned() } else { "entry".to_owned() },
                f64_val: 0.0,
                bool_val: false,
                node_ref: NONE_U32,
            });
            attr_ops.push(AttrOpOwned {
                node_slot: i as u32,
                attr_id: 1,
                kind: AttrValKind::Str,
                str_val: if i == 31 { "Item $19.99 ready".to_owned() } else { format!("Record {i} detail") },
                f64_val: 0.0,
                bool_val: false,
                node_ref: NONE_U32,
            });
        }
        let mut in_buf = Vec::new();
        let mut out_buf = Vec::new();
        let d0 = StepDeltaOwned {
            flags: IN_FLAG_FULL_RESET,
            env_handle: env_h,
            goal_handle: goal_h,
            step_index: 0,
            observed_at_ms: 1000,
            node_ops,
            attr_ops,
            ctx_ops: vec![],
        };
        encode_step_delta(&d0, &mut in_buf);
        let f0 = sess.decide_step_delta(&in_buf, &mut out_buf).unwrap();
        assert_eq!(f0.status, DecisionStatus::Act);
        assert_eq!(f0.action.unwrap().target_slot, 5);

        // Warm incremental edit removing the price on child 31 -> must flip to KnowledgeGap in <15ms!
        let d1 = StepDeltaOwned {
            flags: 0,
            env_handle: env_h,
            goal_handle: goal_h,
            step_index: 1,
            observed_at_ms: 1100,
            node_ops: vec![],
            attr_ops: vec![AttrOpOwned {
                node_slot: 31,
                attr_id: 1,
                kind: AttrValKind::Str,
                str_val: "No amount here".to_owned(),
                f64_val: 0.0,
                bool_val: false,
                node_ref: NONE_U32,
            }],
            ctx_ops: vec![],
        };
        encode_step_delta(&d1, &mut in_buf);
        let t_warm = Instant::now();
        let f1 = sess.decide_step_delta(&in_buf, &mut out_buf).unwrap();
        let warm_ms = t_warm.elapsed().as_secs_f64() * 1000.0;
        assert_eq!(f1.status, DecisionStatus::KnowledgeGap);
        assert!(warm_ms < 15.0, "expected warm 5500-node decide < 15ms, got {warm_ms:.3}ms");

        // Warm incremental edit restoring a price on child 31 -> must return Act in <15ms!
        let d2 = StepDeltaOwned {
            flags: 0,
            env_handle: env_h,
            goal_handle: goal_h,
            step_index: 2,
            observed_at_ms: 1200,
            node_ops: vec![],
            attr_ops: vec![AttrOpOwned {
                node_slot: 31,
                attr_id: 1,
                kind: AttrValKind::Str,
                str_val: "Updated $42.50".to_owned(),
                f64_val: 0.0,
                bool_val: false,
                node_ref: NONE_U32,
            }],
            ctx_ops: vec![],
        };
        encode_step_delta(&d2, &mut in_buf);
        let t_warm2 = Instant::now();
        let f2 = sess.decide_step_delta(&in_buf, &mut out_buf).unwrap();
        let warm2_ms = t_warm2.elapsed().as_secs_f64() * 1000.0;
        assert_eq!(f2.status, DecisionStatus::Act);
        assert_eq!(f2.action.unwrap().target_slot, 5);
        assert!(warm2_ms < 15.0, "expected warm2 5500-node decide < 15ms, got {warm2_ms:.3}ms");

        drop(sess);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
