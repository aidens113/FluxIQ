//! Multi-layer `FxkmLayeredStore` mounting `[L1 .fxkm, L2 .fxkm[], L2.5 base .fxkm + WAL]`
//! inside one Rust handle with strict `L3 > L2.5 > L2 > L1` precedence, semantic-key dedup,
//! explicit tombstones, Windows-safe digest-named atomic `manifest.json` swap on compaction,
//! synchronous planner hot-path queries, and fast Inspector APIs.

use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};
use std::time::Instant;

use serde::{Deserialize, Serialize};

use crate::builder::{BuildOptions, RawFactInput, RawLexiconInput, RawRuleInput, StreamingBuilder};
use crate::format::{
    format_concept_id, format_typed_id, hex_prefix_12, parse_typed_id, semantic_fact_key,
    semantic_lexicon_key, semantic_rule_key, tokenize_lowercase, EvidenceGrade, KnowledgeLayer,
    ParsedTypedId, PartOfSpeech, Polarity, RecordKind, RuleKind, TruthValue, NONE_U32,
};
use crate::reader::FxkmFile;
use crate::wal::L25WalOverlay;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct FxkmManifest {
    pub version: u32,
    pub l1_path: Option<String>,
    pub l2_paths: Vec<String>,
    pub l2_5_base_path: Option<String>,
    pub workspace_epoch: u64,
    pub stale_files: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FactResult {
    pub id: String,
    pub sem_key: u64,
    pub predicate: String,
    pub arg0: String,
    pub arg1: Option<String>,
    pub layer: String,
    pub evidence_grade: String,
    pub truth: String,
    pub has_extra: bool,
    pub extras_json: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LexiconResult {
    pub id: String,
    pub concept: String,
    pub surface_forms: Vec<String>,
    pub polarity: String,
    pub part_of_speech: Option<String>,
    pub layer: String,
    pub evidence_grade: String,
    pub match_weight: f64,
    pub negates_concepts: Vec<String>,
    pub synonyms: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RuleResult {
    pub id: String,
    pub rule_id: String,
    pub name: String,
    pub kind: String,
    pub layer: String,
    pub evidence_grade: String,
    pub enabled: bool,
    pub body_json: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchHit {
    pub id: String,
    pub kind: String,
    pub label: String,
    pub layer: String,
    pub evidence_grade: String,
    pub importance_score: u16,
    pub deg_in: u32,
    pub deg_out: u32,
    pub lex_count: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchResponse {
    pub hits: Vec<SearchHit>,
    pub total_count_estimate: u64,
    pub is_truncated: bool,
    pub mode: String,
    pub elapsed_us: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GraphNodeDto {
    pub id: String,
    pub label: String,
    pub layer: String,
    pub evidence_grade: String,
    pub importance_score: u16,
    pub deg_in: u32,
    pub deg_out: u32,
    pub lex_count: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GraphEdgeDto {
    pub id: String,
    pub source: String,
    pub target: String,
    pub predicate: String,
    pub layer: String,
    pub evidence_grade: String,
    pub truth: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LandmarkResponse {
    pub nodes: Vec<GraphNodeDto>,
    pub edges: Vec<GraphEdgeDto>,
    pub rule_count: usize,
    pub elapsed_us: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NeighborhoodResponse {
    pub center: String,
    pub nodes: Vec<GraphNodeDto>,
    pub edges: Vec<GraphEdgeDto>,
    pub elapsed_us: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ItemDetailResponse {
    pub id: String,
    pub kind: String,
    pub layer: String,
    pub evidence_grade: String,
    pub payload_json: String,
    pub source: Option<String>,
    pub license: Option<String>,
    pub metadata_json: Option<String>,
    pub incoming: Vec<GraphEdgeDto>,
    pub outgoing: Vec<GraphEdgeDto>,
    pub elapsed_us: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LayerFileStats {
    pub sym_count: u32,
    pub fact_count: u32,
    pub lex_count: u32,
    pub rule_count: u32,
    pub file_bytes: u64,
    pub digest_hex: String,
    pub format_version: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoreStats {
    pub layers_mounted: usize,
    pub l1_syms: u32,
    pub l1_facts: u32,
    pub l1_lexicon: u32,
    pub l1_rules: u32,
    pub l1_file_bytes: u64,
    pub l1_format_version: u32,
    pub l1_digest_hex: String,
    pub l2_count: usize,
    pub l2_digest_hexes: Vec<String>,
    pub l2_layer_stats: Vec<LayerFileStats>,
    pub l2_5_base_syms: u32,
    pub l2_5_base_facts: u32,
    pub l2_5_base_lexicon: u32,
    pub l2_5_base_rules: u32,
    pub l2_5_base_file_bytes: u64,
    pub l2_5_base_digest_hex: Option<String>,
    pub l2_5_wal_facts: usize,
    pub l2_5_wal_lexicon: usize,
    pub l2_5_wal_rules: usize,
    pub l2_5_tombstones: usize,
    pub l2_5_wal_bytes: u64,
    pub workspace_epoch: u64,
    pub total_file_bytes: u64,
}

#[derive(Clone)]
struct LayerSnapshot {
    l1: Option<Arc<FxkmFile>>,
    l2: Vec<Arc<FxkmFile>>,
    l2_5_base: Option<Arc<FxkmFile>>,
}

impl LayerSnapshot {
    /// Precedence order highest first: `[L2.5 base, L2..., L1]`.
    fn layers_desc(&self) -> Vec<&Arc<FxkmFile>> {
        let mut out = Vec::with_capacity(2 + self.l2.len());
        if let Some(ref b) = self.l2_5_base {
            out.push(b);
        }
        for l in self.l2.iter().rev() {
            out.push(l);
        }
        if let Some(ref l1) = self.l1 {
            out.push(l1);
        }
        out
    }

    fn find_by_layer(&self, layer: KnowledgeLayer) -> Option<&Arc<FxkmFile>> {
        match layer {
            KnowledgeLayer::L1Global => self.l1.as_ref(),
            KnowledgeLayer::L2Environment => self.l2.first(),
            KnowledgeLayer::L2_5Workspace => self.l2_5_base.as_ref(),
            KnowledgeLayer::L3Task => None,
        }
    }
}

pub struct FxkmLayeredStore {
    root_dir: Option<PathBuf>,
    manifest_path: Option<PathBuf>,
    snapshot: RwLock<Arc<LayerSnapshot>>,
    wal: RwLock<L25WalOverlay>,
}

impl FxkmLayeredStore {
    /// Opens a layered store directly from explicit `.fxkm` paths + optional L2.5 directory.
    pub fn open_paths(
        l1_path: Option<&Path>,
        l2_paths: &[PathBuf],
        workspace_dir: Option<&Path>,
    ) -> Result<Self, String> {
        let l1 = match l1_path {
            Some(p) => Some(FxkmFile::open(p)?),
            None => None,
        };
        let mut l2 = Vec::with_capacity(l2_paths.len());
        for p in l2_paths {
            l2.push(FxkmFile::open(p)?);
        }

        let (root_dir, manifest_path, l2_5_base, wal) = if let Some(dir) = workspace_dir {
            fs::create_dir_all(dir).map_err(|e| e.to_string())?;
            let mp = dir.join("manifest.json");
            let mut base = None;
            if mp.exists() {
                if let Ok(raw) = fs::read_to_string(&mp) {
                    if let Ok(mf) = serde_json::from_str::<FxkmManifest>(&raw) {
                        if let Some(ref bp) = mf.l2_5_base_path {
                            let full = dir.join(bp);
                            if full.exists() {
                                base = Some(FxkmFile::open(&full)?);
                            }
                        }
                        // Best-effort lazy cleanup of unmapped stale files from prior compactions.
                        for stale in &mf.stale_files {
                            let _ = fs::remove_file(dir.join(stale));
                        }
                    }
                }
            }
            let wal = L25WalOverlay::open(dir.join("l2_5.wal"))?;
            (Some(dir.to_path_buf()), Some(mp), base, wal)
        } else {
            (None, None, None, L25WalOverlay::in_memory())
        };

        Ok(Self {
            root_dir,
            manifest_path,
            snapshot: RwLock::new(Arc::new(LayerSnapshot { l1, l2, l2_5_base })),
            wal: RwLock::new(wal),
        })
    }

    pub fn resolve_symbol(&self, text: &str) -> Option<(u8, u32)> {
        let snap = self.snapshot.read().ok()?.clone();
        for f in snap.layers_desc() {
            if let Some(id) = f.dict().lookup(text) {
                return Some((f.header.layer as u8, id));
            }
        }
        None
    }

    /// Exact `is_a` reachability check with strict L2.5 tombstone & addition overlay.
    pub fn is_subtype_of(&self, child: &str, ancestor: &str) -> bool {
        if child == ancestor {
            return true;
        }
        let snap = self.snapshot.read().unwrap().clone();
        let wal = self.wal.read().unwrap();
        let has_deltas = wal.has_is_a_deltas();

        if !has_deltas {
            // Fast zero-overhead path: query mounted taxonomy oracles directly (~40–80 ns!).
            for f in snap.layers_desc() {
                let d = f.dict();
                if let (Some(c), Some(a)) = (d.lookup(child), d.lookup(ancestor)) {
                    if f.taxonomy().is_subtype_of(c, a) {
                        return true;
                    }
                }
            }
            return false;
        }

        // Overlay BFS bridging L2.5 additions, honoring tombstones, and consulting `[S7]` oracles.
        let mut queue = VecDeque::new();
        let mut visited = HashSet::new();
        queue.push_back(child.to_string());
        visited.insert(child.to_string());

        while let Some(cur) = queue.pop_front() {
            if cur == ancestor {
                return true;
            }
            // Check immutable layers' direct `is_a` edges (filtered by tombstones) when tombstones exist.
            if !wal.fact_tombstones.is_empty() {
                for f in snap.layers_desc() {
                    let d = f.dict();
                    if let (Some(cid), Some(pred_id)) = (d.lookup(&cur), d.lookup("is_a")) {
                        let facts = f.facts();
                        for e in facts.lookup_out(cid, Some(pred_id), 256) {
                            if e.truth != TruthValue::True || e.arg1 == NONE_U32 {
                                continue;
                            }
                            if let Some(par) = d.get(e.arg1) {
                                let sk = semantic_fact_key("is_a", &cur, Some(&par), &[]);
                                if wal.fact_tombstones.contains(&sk) {
                                    continue;
                                }
                                if par == ancestor {
                                    return true;
                                }
                                if visited.insert(par.clone()) {
                                    queue.push_back(par);
                                }
                            }
                        }
                    }
                }
            } else {
                // No tombstones: we can safely short-circuit via O(1) `[S7]` oracle from any reached node!
                for f in snap.layers_desc() {
                    let d = f.dict();
                    if let (Some(c), Some(a)) = (d.lookup(&cur), d.lookup(ancestor)) {
                        if f.taxonomy().is_subtype_of(c, a) {
                            return true;
                        }
                    }
                }
            }
            // Follow L2.5 added `is_a` edges.
            if let Some(parents) = wal.is_a_adds.get(&cur) {
                for par in parents {
                    if par == ancestor {
                        return true;
                    }
                    if visited.insert(par.clone()) {
                        queue.push_back(par.clone());
                    }
                }
            }
        }
        false
    }

    pub fn is_subtype_batch(&self, pairs: &[(String, String)]) -> Vec<bool> {
        pairs
            .iter()
            .map(|(c, a)| self.is_subtype_of(c, a))
            .collect()
    }

    /// Lookup facts by `(predicate, arg0)` across all mounted layers + L2.5 WAL with
    /// semantic-key deduplication (`L3 > L2.5 > L2 > L1`) and tombstone filtering.
    pub fn lookup_facts(&self, predicate: &str, arg0: Option<&str>, limit: usize) -> Vec<FactResult> {
        let snap = self.snapshot.read().unwrap().clone();
        let wal = self.wal.read().unwrap();
        let mut seen_keys = HashSet::new();
        let mut out = Vec::with_capacity(limit.min(64));

        // 1. L2.5 WAL (highest precedence)
        if let Some(a0) = arg0 {
            if let Some(keys) = wal.facts_by_arg0.get(a0) {
                for &sk in keys {
                    if out.len() >= limit {
                        return out;
                    }
                    if let Some(wf) = wal.facts.get(&sk) {
                        if wf.predicate == predicate && seen_keys.insert(sk) {
                            out.push(FactResult {
                                id: format_typed_id(wf.layer, RecordKind::Fact, wf.seq),
                                sem_key: sk,
                                predicate: wf.predicate.clone(),
                                arg0: wf.arg0.clone(),
                                arg1: wf.arg1.clone(),
                                layer: wf.layer.as_str().to_owned(),
                                evidence_grade: wf.grade.as_str().to_owned(),
                                truth: wf.truth.as_str().to_owned(),
                                has_extra: wf.extras.is_some(),
                                extras_json: wf.extras.as_ref().map(|b| String::from_utf8_lossy(b).into_owned()),
                            });
                        }
                    }
                }
            }
        } else {
            for (&sk, wf) in &wal.facts {
                if out.len() >= limit {
                    return out;
                }
                if wf.predicate == predicate && seen_keys.insert(sk) {
                    out.push(FactResult {
                        id: format_typed_id(wf.layer, RecordKind::Fact, wf.seq),
                        sem_key: sk,
                        predicate: wf.predicate.clone(),
                        arg0: wf.arg0.clone(),
                        arg1: wf.arg1.clone(),
                        layer: wf.layer.as_str().to_owned(),
                        evidence_grade: wf.grade.as_str().to_owned(),
                        truth: wf.truth.as_str().to_owned(),
                        has_extra: wf.extras.is_some(),
                        extras_json: wf.extras.as_ref().map(|b| String::from_utf8_lossy(b).into_owned()),
                    });
                }
            }
        }

        // 2. Immutable layers descending (`L2.5 base > L2 > L1`).
        for f in snap.layers_desc() {
            if out.len() >= limit {
                break;
            }
            let d = f.dict();
            let Some(pred_id) = d.lookup(predicate) else {
                continue;
            };
            let facts_v = f.facts();
            let edges = if let Some(a0) = arg0 {
                let Some(arg0_id) = d.lookup(a0) else {
                    continue;
                };
                facts_v.lookup_out(arg0_id, Some(pred_id), limit.saturating_sub(out.len()) + 32)
            } else {
                facts_v.lookup_by_sparse_pred(pred_id, limit.saturating_sub(out.len()) + 32)
            };
            for e in edges {
                if out.len() >= limit {
                    break;
                }
                let a0_s = d.get(e.arg0).unwrap_or_default();
                let a1_s = if e.arg1 != NONE_U32 {
                    d.get(e.arg1)
                } else {
                    None
                };
                let extras_b = if e.has_extra {
                    facts_v.get_extras(e.seq).unwrap_or(&[])
                } else {
                    &[]
                };
                let sk = semantic_fact_key(predicate, &a0_s, a1_s.as_deref(), extras_b);
                if wal.fact_tombstones.contains(&sk) || !seen_keys.insert(sk) {
                    continue;
                }
                out.push(FactResult {
                    id: format_typed_id(f.header.layer, RecordKind::Fact, e.seq),
                    sem_key: sk,
                    predicate: predicate.to_owned(),
                    arg0: a0_s,
                    arg1: a1_s,
                    layer: e.layer.as_str().to_owned(),
                    evidence_grade: e.grade.as_str().to_owned(),
                    truth: e.truth.as_str().to_owned(),
                    has_extra: e.has_extra,
                    extras_json: if e.has_extra {
                        Some(String::from_utf8_lossy(extras_b).into_owned())
                    } else {
                        None
                    },
                });
            }
        }
        out
    }

    /// Returns `true` iff every mounted layer either lacks `predicate` as a symbol or stores
    /// all of its facts inside `[S4]`'s sparse predicate index (`<= SPARSE_PRED_MAX_FACTS`).
    pub fn is_predicate_sparse_or_absent(&self, predicate: &str) -> bool {
        let snap = self.snapshot.read().unwrap().clone();
        for f in snap.layers_desc() {
            let d = f.dict();
            let Some(pred_id) = d.lookup(predicate) else {
                continue;
            };
            if f.facts().sparse_pred_count(pred_id).is_none() {
                return false;
            }
        }
        true
    }

    pub fn lookup_facts_for_concept(
        &self,
        concept: &str,
        direction: &str,
        predicate: Option<&str>,
        limit: usize,
    ) -> Vec<FactResult> {
        let want_out = direction == "out" || direction == "both" || direction.is_empty();
        let want_in = direction == "in" || direction == "both";
        let snap = self.snapshot.read().unwrap().clone();
        let wal = self.wal.read().unwrap();
        let mut seen = HashSet::new();
        let mut out = Vec::with_capacity(limit.min(64));

        // 1. WAL overlay
        let mut push_wal = |keys: Option<&std::collections::BTreeSet<u64>>| {
            if let Some(ks) = keys {
                for &sk in ks {
                    if out.len() >= limit {
                        return;
                    }
                    if let Some(wf) = wal.facts.get(&sk) {
                        if predicate.map_or(true, |p| wf.predicate == p) && seen.insert(sk) {
                            out.push(FactResult {
                                id: format_typed_id(wf.layer, RecordKind::Fact, wf.seq),
                                sem_key: sk,
                                predicate: wf.predicate.clone(),
                                arg0: wf.arg0.clone(),
                                arg1: wf.arg1.clone(),
                                layer: wf.layer.as_str().to_owned(),
                                evidence_grade: wf.grade.as_str().to_owned(),
                                truth: wf.truth.as_str().to_owned(),
                                has_extra: wf.extras.is_some(),
                                extras_json: wf.extras.as_ref().map(|b| String::from_utf8_lossy(b).into_owned()),
                            });
                        }
                    }
                }
            }
        };
        if want_out {
            push_wal(wal.facts_by_arg0.get(concept));
        }
        if want_in {
            push_wal(wal.facts_by_arg1.get(concept));
        }

        // 2. Immutable layers descending
        for f in snap.layers_desc() {
            if out.len() >= limit {
                break;
            }
            let d = f.dict();
            let Some(cid) = d.lookup(concept) else {
                continue;
            };
            let pred_id = match predicate {
                Some(p) => match d.lookup(p) {
                    Some(id) => Some(id),
                    None => continue,
                },
                None => None,
            };
            let fv = f.facts();
            if want_out {
                for e in fv.lookup_out(cid, pred_id, limit.saturating_sub(out.len()) + 32) {
                    if out.len() >= limit {
                        break;
                    }
                    let ps = d.get(e.pred).unwrap_or_default();
                    let a0 = d.get(e.arg0).unwrap_or_default();
                    let a1 = if e.arg1 != NONE_U32 { d.get(e.arg1) } else { None };
                    let ex = if e.has_extra { fv.get_extras(e.seq).unwrap_or(&[]) } else { &[] };
                    let sk = semantic_fact_key(&ps, &a0, a1.as_deref(), ex);
                    if wal.fact_tombstones.contains(&sk) || !seen.insert(sk) {
                        continue;
                    }
                    out.push(FactResult {
                        id: format_typed_id(f.header.layer, RecordKind::Fact, e.seq),
                        sem_key: sk,
                        predicate: ps,
                        arg0: a0,
                        arg1: a1,
                        layer: e.layer.as_str().to_owned(),
                        evidence_grade: e.grade.as_str().to_owned(),
                        truth: e.truth.as_str().to_owned(),
                        has_extra: e.has_extra,
                        extras_json: if e.has_extra {
                            Some(String::from_utf8_lossy(ex).into_owned())
                        } else {
                            None
                        },
                    });
                }
            }
            if want_in && out.len() < limit {
                for e in fv.lookup_in(cid, pred_id, limit.saturating_sub(out.len()) + 32) {
                    if out.len() >= limit {
                        break;
                    }
                    let ps = d.get(e.pred).unwrap_or_default();
                    let a0 = d.get(e.arg0).unwrap_or_default();
                    let a1 = if e.arg1 != NONE_U32 { d.get(e.arg1) } else { None };
                    let ex = if e.has_extra { fv.get_extras(e.seq).unwrap_or(&[]) } else { &[] };
                    let sk = semantic_fact_key(&ps, &a0, a1.as_deref(), ex);
                    if wal.fact_tombstones.contains(&sk) || !seen.insert(sk) {
                        continue;
                    }
                    out.push(FactResult {
                        id: format_typed_id(f.header.layer, RecordKind::Fact, e.seq),
                        sem_key: sk,
                        predicate: ps,
                        arg0: a0,
                        arg1: a1,
                        layer: e.layer.as_str().to_owned(),
                        evidence_grade: e.grade.as_str().to_owned(),
                        truth: e.truth.as_str().to_owned(),
                        has_extra: e.has_extra,
                        extras_json: if e.has_extra {
                            Some(String::from_utf8_lossy(ex).into_owned())
                        } else {
                            None
                        },
                    });
                }
            }
        }
        out
    }

    pub fn lookup_lexicon_by_concept(&self, concept: &str, limit: usize) -> Vec<LexiconResult> {
        let snap = self.snapshot.read().unwrap().clone();
        let wal = self.wal.read().unwrap();
        let mut seen = HashSet::new();
        let mut hits = Vec::with_capacity(limit.min(16));

        if let Some(ks) = wal.lex_by_concept.get(concept) {
            for &sk in ks {
                if hits.len() >= limit {
                    break;
                }
                if let Some(wl) = wal.lexicon.get(&sk) {
                    if seen.insert(sk) {
                        hits.push(LexiconResult {
                            id: format_typed_id(wl.layer, RecordKind::Lexicon, wl.seq),
                            concept: wl.concept.clone(),
                            surface_forms: wl.surface_forms.clone(),
                            polarity: wl.polarity.as_str().to_owned(),
                            part_of_speech: wl.pos.map(|p| p.as_str().to_owned()),
                            layer: wl.layer.as_str().to_owned(),
                            evidence_grade: wl.grade.as_str().to_owned(),
                            match_weight: (wl.weight_q8 as f64) / 255.0,
                            negates_concepts: wl.negates.clone(),
                            synonyms: wl.synonyms.clone(),
                        });
                    }
                }
            }
        }

        for f in snap.layers_desc() {
            if hits.len() >= limit {
                break;
            }
            let d = f.dict();
            let Some(cid) = d.lookup(concept) else {
                continue;
            };
            for lh in f.lexicon().lookup_by_concept(cid, limit.saturating_sub(hits.len()) + 8) {
                if hits.len() >= limit {
                    break;
                }
                let primary = lh
                    .surface_forms
                    .first()
                    .map(|s| s.to_ascii_lowercase())
                    .unwrap_or_default();
                let sk = semantic_lexicon_key(concept, &primary, lh.polarity);
                if wal.lex_tombstones.contains(&sk) || !seen.insert(sk) {
                    continue;
                }
                hits.push(LexiconResult {
                    id: format_typed_id(f.header.layer, RecordKind::Lexicon, lh.seq),
                    concept: concept.to_owned(),
                    surface_forms: lh.surface_forms,
                    polarity: lh.polarity.as_str().to_owned(),
                    part_of_speech: lh.pos.map(|p| p.as_str().to_owned()),
                    layer: lh.layer.as_str().to_owned(),
                    evidence_grade: lh.grade.as_str().to_owned(),
                    match_weight: (lh.weight_q8 as f64) / 255.0,
                    negates_concepts: lh.negates,
                    synonyms: lh.synonyms,
                });
            }
        }
        hits
    }

    pub fn get_all_rules(&self, include_disabled: bool) -> Vec<RuleResult> {
        let snap = self.snapshot.read().unwrap().clone();
        let wal = self.wal.read().unwrap();
        let mut seen = HashSet::new();
        let mut out = Vec::new();

        for (&sk, wr) in &wal.rules {
            if !include_disabled && !wr.enabled {
                continue;
            }
            if seen.insert(sk) {
                out.push(RuleResult {
                    id: format_typed_id(wr.layer, RecordKind::Rule, wr.seq),
                    rule_id: wr.rule_id.clone(),
                    name: wr.name.clone(),
                    kind: wr.kind.as_str().to_owned(),
                    layer: wr.layer.as_str().to_owned(),
                    evidence_grade: wr.grade.as_str().to_owned(),
                    enabled: wr.enabled,
                    body_json: String::from_utf8_lossy(&wr.body_json).into_owned(),
                });
            }
        }

        for f in snap.layers_desc() {
            for r in &f.rules.rules {
                if !include_disabled && !r.enabled {
                    continue;
                }
                let sk = semantic_rule_key(&r.rule_id);
                if wal.rule_tombstones.contains(&sk) || !seen.insert(sk) {
                    continue;
                }
                out.push(RuleResult {
                    id: format_typed_id(f.header.layer, RecordKind::Rule, r.seq),
                    rule_id: r.rule_id.clone(),
                    name: r.name.clone(),
                    kind: r.kind.as_str().to_owned(),
                    layer: r.layer.as_str().to_owned(),
                    evidence_grade: r.grade.as_str().to_owned(),
                    enabled: r.enabled,
                    body_json: String::from_utf8_lossy(&r.body_json).into_owned(),
                });
            }
        }
        out
    }

    /// Batched lexicon lookup for live grounding across multiple tokens in ONE call.
    pub fn lookup_lexicon_by_tokens(
        &self,
        tokens: &[String],
        limit_per_token: usize,
    ) -> HashMap<String, Vec<LexiconResult>> {
        let snap = self.snapshot.read().unwrap().clone();
        let wal = self.wal.read().unwrap();
        let layers = snap.layers_desc();
        let views: Vec<_> = layers
            .iter()
            .map(|f| (*f, f.dict(), f.lexicon()))
            .collect();
        let needs_dedup = views.len() > 1 || !wal.lexicon.is_empty();
        let has_tombstones = !wal.lex_tombstones.is_empty();
        let mut res = HashMap::with_capacity(tokens.len());
        let mut concept_buf = Vec::with_capacity(64);

        for tok in tokens {
            let lower = tok.to_ascii_lowercase();
            let mut seen = if needs_dedup {
                HashSet::with_capacity(limit_per_token.min(16))
            } else {
                HashSet::new()
            };
            let mut hits = Vec::with_capacity(limit_per_token.min(16));

            if let Some(ks) = wal.lex_by_token.get(&lower) {
                for &sk in ks {
                    if hits.len() >= limit_per_token {
                        break;
                    }
                    if let Some(wl) = wal.lexicon.get(&sk) {
                        if seen.insert(sk) {
                            hits.push(LexiconResult {
                                id: format_typed_id(wl.layer, RecordKind::Lexicon, wl.seq),
                                concept: wl.concept.clone(),
                                surface_forms: wl.surface_forms.clone(),
                                polarity: wl.polarity.as_str().to_owned(),
                                part_of_speech: wl.pos.map(|p| p.as_str().to_owned()),
                                layer: wl.layer.as_str().to_owned(),
                                evidence_grade: wl.grade.as_str().to_owned(),
                                match_weight: (wl.weight_q8 as f64) / 255.0,
                                negates_concepts: wl.negates.clone(),
                                synonyms: wl.synonyms.clone(),
                            });
                        }
                    }
                }
            }

            let fetch_pad = if needs_dedup || has_tombstones { 8 } else { 0 };
            for &(f, ref d, ref lv) in &views {
                if hits.len() >= limit_per_token {
                    break;
                }
                let ask = limit_per_token.saturating_sub(hits.len()) + fetch_pad;
                for lh in lv.lookup_by_token(&lower, ask) {
                    if hits.len() >= limit_per_token {
                        break;
                    }
                    let concept = d
                        .read_into(lh.concept_id, &mut concept_buf)
                        .unwrap_or("")
                        .to_owned();
                    if needs_dedup || has_tombstones {
                        let primary = lh
                            .surface_forms
                            .first()
                            .map(|s| s.to_ascii_lowercase())
                            .unwrap_or_default();
                        let sk = semantic_lexicon_key(&concept, &primary, lh.polarity);
                        if (has_tombstones && wal.lex_tombstones.contains(&sk))
                            || (needs_dedup && !seen.insert(sk))
                        {
                            continue;
                        }
                    }
                    hits.push(LexiconResult {
                        id: format_typed_id(f.header.layer, RecordKind::Lexicon, lh.seq),
                        concept,
                        surface_forms: lh.surface_forms,
                        polarity: lh.polarity.as_str().to_owned(),
                        part_of_speech: lh.pos.map(|p| p.as_str().to_owned()),
                        layer: lh.layer.as_str().to_owned(),
                        evidence_grade: lh.grade.as_str().to_owned(),
                        match_weight: (lh.weight_q8 as f64) / 255.0,
                        negates_concepts: lh.negates,
                        synonyms: lh.synonyms,
                    });
                }
            }
            res.insert(tok.clone(), hits);
        }
        res
    }

    pub fn lookup_rules_by_triggers(
        &self,
        goal_preds: &[String],
        when_preds: &[String],
        actions: &[String],
        concepts: &[String],
    ) -> Vec<RuleResult> {
        let snap = self.snapshot.read().unwrap().clone();
        let wal = self.wal.read().unwrap();
        let mut seen = HashSet::new();
        let mut out = Vec::new();

        // 1. WAL rules (highest precedence)
        for (&sk, wr) in &wal.rules {
            if !wr.enabled {
                continue;
            }
            let hit = wr.goal_preds.iter().any(|g| goal_preds.contains(g))
                || wr.when_preds.iter().any(|w| when_preds.contains(w))
                || wr.actions.iter().any(|a| actions.contains(a))
                || wr.concepts.iter().any(|c| concepts.contains(c));
            if hit && seen.insert(sk) {
                out.push(RuleResult {
                    id: format_typed_id(wr.layer, RecordKind::Rule, wr.seq),
                    rule_id: wr.rule_id.clone(),
                    name: wr.name.clone(),
                    kind: wr.kind.as_str().to_owned(),
                    layer: wr.layer.as_str().to_owned(),
                    evidence_grade: wr.grade.as_str().to_owned(),
                    enabled: wr.enabled,
                    body_json: String::from_utf8_lossy(&wr.body_json).into_owned(),
                });
            }
        }

        // 2. RAM-cached `[S6]` rules per mounted layer
        for f in snap.layers_desc() {
            let d = f.dict();
            let res_ids = |xs: &[String]| -> Vec<u32> {
                xs.iter().filter_map(|s| d.lookup(s)).collect()
            };
            let gp = res_ids(goal_preds);
            let wp = res_ids(when_preds);
            let ac = res_ids(actions);
            let co = res_ids(concepts);
            for r in f.rules.lookup_by_triggers(&gp, &wp, &ac, &co, false) {
                let sk = semantic_rule_key(&r.rule_id);
                if wal.rule_tombstones.contains(&sk) || !seen.insert(sk) {
                    continue;
                }
                out.push(RuleResult {
                    id: format_typed_id(f.header.layer, RecordKind::Rule, r.seq),
                    rule_id: r.rule_id.clone(),
                    name: r.name.clone(),
                    kind: r.kind.as_str().to_owned(),
                    layer: r.layer.as_str().to_owned(),
                    evidence_grade: r.grade.as_str().to_owned(),
                    enabled: r.enabled,
                    body_json: String::from_utf8_lossy(&r.body_json).into_owned(),
                });
            }
        }
        out
    }

    /// Unified Inspector search: exact -> prefix -> word-token -> bounded trigram (3+ chars).
    /// Returns explicit `totalCountEstimate` and `isTruncated` so broad `*ing*` hits never lie or stall.
    pub fn search(&self, query: &str, limit: usize, offset: usize) -> SearchResponse {
        let t0 = Instant::now();
        let trimmed = query.trim();
        if trimmed.is_empty() || limit == 0 {
            return SearchResponse {
                hits: Vec::new(),
                total_count_estimate: 0,
                is_truncated: false,
                mode: "empty".to_owned(),
                elapsed_us: t0.elapsed().as_secs_f64() * 1e6,
            };
        }

        // Typed ID direct jump (`l1:f:<seq>`, `l1:l:<seq>`, `l1:r:<seq>`, `concept:<name>`).
        if let Some(parsed) = parse_typed_id(trimmed) {
            match parsed {
                ParsedTypedId::Concept(c) => {
                    return self.search_concept_exact(&c, t0);
                }
                ParsedTypedId::Record { layer, kind, seq } => {
                    let snap = self.snapshot.read().unwrap().clone();
                    if let Some(f) = snap.find_by_layer(layer) {
                        if let Some(hit) = self.typed_record_hit(f, kind, seq) {
                            return SearchResponse {
                                hits: vec![hit],
                                total_count_estimate: 1,
                                is_truncated: false,
                                mode: "typed_id".to_owned(),
                                elapsed_us: t0.elapsed().as_secs_f64() * 1e6,
                            };
                        }
                    }
                    return SearchResponse {
                        hits: Vec::new(),
                        total_count_estimate: 0,
                        is_truncated: false,
                        mode: "typed_id".to_owned(),
                        elapsed_us: t0.elapsed().as_secs_f64() * 1e6,
                    };
                }
            }
        }

        let snap = self.snapshot.read().unwrap().clone();
        let fetch = limit.saturating_add(offset);
        let mut hits = Vec::with_capacity(fetch);
        let mut seen_labels = HashSet::new();
        let mut total_est = 0u64;
        let mut is_truncated = false;
        let mut modes: Vec<&'static str> = Vec::new();

        // Wildcard handling: `*foo*` forces bounded trigram; `foo*` forces prefix.
        let is_wildcard_sub = trimmed.starts_with('*') && trimmed.ends_with('*') && trimmed.len() >= 5;
        let is_wildcard_prefix = trimmed.ends_with('*') && !trimmed.starts_with('*') && trimmed.len() >= 2;
        let core = trimmed.trim_matches('*');
        let core_lower = core.to_ascii_lowercase();

        // 0. Check uncompacted L2.5 WAL concepts/records when WAL is non-empty.
        {
            let wal = self.wal.read().unwrap();
            if !wal.facts.is_empty() || !wal.lexicon.is_empty() {
                let mut added_wal = 0usize;
                let matches_wal = |label: &str| -> bool {
                    if is_wildcard_sub {
                        label.to_ascii_lowercase().contains(&core_lower)
                    } else if is_wildcard_prefix {
                        label.to_ascii_lowercase().starts_with(&core_lower)
                    } else {
                        label == core || label.to_ascii_lowercase().contains(&core_lower)
                    }
                };
                for (concept, keys) in &wal.facts_by_arg0 {
                    if hits.len() >= fetch {
                        break;
                    }
                    if keys.is_empty() || !matches_wal(concept) || !seen_labels.insert(concept.clone()) {
                        continue;
                    }
                    hits.push(SearchHit {
                        id: format_concept_id(concept),
                        kind: "concept".to_owned(),
                        label: concept.clone(),
                        layer: KnowledgeLayer::L2_5Workspace.as_str().to_owned(),
                        evidence_grade: EvidenceGrade::ObservedFact.as_str().to_owned(),
                        importance_score: 0,
                        deg_in: 0,
                        deg_out: keys.len() as u32,
                        lex_count: 0,
                    });
                    added_wal += 1;
                }
                for (concept, keys) in &wal.lex_by_concept {
                    if hits.len() >= fetch {
                        break;
                    }
                    if keys.is_empty() || !matches_wal(concept) || !seen_labels.insert(concept.clone()) {
                        continue;
                    }
                    hits.push(SearchHit {
                        id: format_concept_id(concept),
                        kind: "concept".to_owned(),
                        label: concept.clone(),
                        layer: KnowledgeLayer::L2_5Workspace.as_str().to_owned(),
                        evidence_grade: EvidenceGrade::ObservedFact.as_str().to_owned(),
                        importance_score: 0,
                        deg_in: 0,
                        deg_out: 0,
                        lex_count: keys.len() as u32,
                    });
                    added_wal += 1;
                }
                if added_wal > 0 {
                    total_est += added_wal as u64;
                    modes.push("wal");
                }
            }
        }

        if !is_wildcard_sub && !is_wildcard_prefix {
            // 1. Exact lookup (`O(1)` MPHF)
            let mut added_exact = 0usize;
            for f in snap.layers_desc() {
                let d = f.dict();
                if let Some(id) = d.lookup(core) {
                    if seen_labels.insert(core.to_owned()) {
                        hits.push(build_concept_hit(f, id, core.to_owned()));
                        total_est += 1;
                        added_exact += 1;
                    }
                }
            }
            if added_exact > 0 {
                modes.push("exact");
            }
        }

        // 2. Prefix lookup (`O(log(V/32))` front-coded binary search)
        if !is_wildcard_sub && hits.len() < fetch {
            let cap_scan = (fetch * 4).max(256);
            let mut added_pref = 0usize;
            let mut pref_extra_span = 0u64;
            for f in snap.layers_desc() {
                let d = f.dict();
                let (lo, hi) = d.prefix_range(core);
                let span = (hi - lo) as usize;
                if span == 0 {
                    continue;
                }
                let sview = f.summary();
                let mut candidates: Vec<(u32, u16, usize, String)> = Vec::new();
                let take = span.min(cap_scan);
                let mut buf = Vec::with_capacity(64);
                for id in lo..lo + take as u32 {
                    if let Some(label) = d.read_into(id, &mut buf) {
                        let sum = sview.get(id);
                        candidates.push((id, sum.importance_score, label.len(), label.to_owned()));
                    }
                }
                candidates.sort_unstable_by(|a, b| {
                    b.1.cmp(&a.1).then_with(|| a.2.cmp(&b.2)).then_with(|| a.0.cmp(&b.0))
                });
                let before_layer = hits.len();
                for (id, _, _, label) in candidates {
                    if hits.len() >= fetch {
                        break;
                    }
                    if seen_labels.insert(label.clone()) {
                        hits.push(build_concept_hit(f, id, label));
                    }
                }
                let layer_added = hits.len() - before_layer;
                added_pref += layer_added;
                if layer_added > 0 {
                    if span > cap_scan {
                        is_truncated = true;
                    }
                    pref_extra_span += span as u64;
                }
            }
            if added_pref > 0 || (is_wildcard_prefix && pref_extra_span > 0) {
                modes.push("prefix");
                total_est = if modes.contains(&"exact") {
                    total_est.max(pref_extra_span)
                } else {
                    total_est + pref_extra_span
                };
            }
        }

        // 3. Word-token inverted index `[S2]` (pre-sorted top-K head!)
        if !is_wildcard_sub && !is_wildcard_prefix && hits.len() < fetch {
            let toks = tokenize_lowercase(core);
            if !toks.is_empty() {
                let mut added_tok = 0usize;
                let mut tok_est = 0u64;
                let mut tok_trunc = false;
                for f in snap.layers_desc() {
                    if hits.len() >= fetch {
                        break;
                    }
                    let d = f.dict();
                    let qr = f.word_index().query_tokens(&toks, fetch.saturating_sub(hits.len()) + 16);
                    let before_layer = hits.len();
                    for id in qr.ids {
                        if hits.len() >= fetch {
                            break;
                        }
                        if let Some(label) = d.get(id) {
                            if seen_labels.insert(label.clone()) {
                                hits.push(build_concept_hit(f, id, label));
                            }
                        }
                    }
                    if hits.len() > before_layer {
                        added_tok += hits.len() - before_layer;
                        tok_est = tok_est.max(qr.total_count_estimate);
                        tok_trunc |= qr.is_truncated;
                    }
                }
                if added_tok > 0 {
                    modes.push("word_token");
                    total_est = total_est.max(tok_est);
                    is_truncated |= tok_trunc;
                }
            }
        }

        // 4. Optional bounded trigram index `[S3]` for 3+ char substrings
        if (is_wildcard_sub || hits.len() < fetch) && core.len() >= 3 {
            let mut ran_tg = false;
            let mut added_tg = 0usize;
            let mut tg_est = 0u64;
            let mut tg_trunc = false;
            for f in snap.layers_desc() {
                if hits.len() >= fetch {
                    break;
                }
                if let Some(tg) = f.trigram_index() {
                    ran_tg = true;
                    let d = f.dict();
                    let qr = tg.query_substring(core, &d, fetch.saturating_sub(hits.len()) + 16);
                    let before_layer = hits.len();
                    for id in qr.ids {
                        if hits.len() >= fetch {
                            break;
                        }
                        if let Some(label) = d.get(id) {
                            if seen_labels.insert(label.clone()) {
                                hits.push(build_concept_hit(f, id, label));
                            }
                        }
                    }
                    if hits.len() > before_layer || is_wildcard_sub {
                        added_tg += hits.len() - before_layer;
                        tg_est = tg_est.max(qr.total_count_estimate);
                        tg_trunc |= qr.is_truncated;
                    }
                }
            }
            if ran_tg && (added_tg > 0 || is_wildcard_sub) {
                modes.push("trigram");
                total_est = total_est.max(tg_est);
                is_truncated |= tg_trunc;
            }
        }

        let mode = if modes.is_empty() {
            if is_wildcard_sub {
                "trigram".to_owned()
            } else if is_wildcard_prefix {
                "prefix".to_owned()
            } else {
                "exact".to_owned()
            }
        } else {
            modes.join("+")
        };

        let sliced = if offset >= hits.len() {
            Vec::new()
        } else {
            hits[offset..hits.len().min(offset + limit)].to_vec()
        };

        SearchResponse {
            hits: sliced,
            total_count_estimate: total_est.max(hits.len() as u64),
            is_truncated,
            mode,
            elapsed_us: t0.elapsed().as_secs_f64() * 1e6,
        }
    }

    fn search_concept_exact(&self, concept: &str, t0: Instant) -> SearchResponse {
        let snap = self.snapshot.read().unwrap().clone();
        for f in snap.layers_desc() {
            if let Some(id) = f.dict().lookup(concept) {
                return SearchResponse {
                    hits: vec![build_concept_hit(f, id, concept.to_owned())],
                    total_count_estimate: 1,
                    is_truncated: false,
                    mode: "typed_id".to_owned(),
                    elapsed_us: t0.elapsed().as_secs_f64() * 1e6,
                };
            }
        }
        SearchResponse {
            hits: Vec::new(),
            total_count_estimate: 0,
            is_truncated: false,
            mode: "typed_id".to_owned(),
            elapsed_us: t0.elapsed().as_secs_f64() * 1e6,
        }
    }

    fn typed_record_hit(&self, f: &FxkmFile, kind: RecordKind, seq: u32) -> Option<SearchHit> {
        let d = f.dict();
        match kind {
            RecordKind::Fact => {
                let e = f.facts().get_by_seq(seq)?;
                let ps = d.get(e.pred).unwrap_or_default();
                let a0 = d.get(e.arg0).unwrap_or_default();
                let a1 = if e.arg1 != NONE_U32 {
                    d.get(e.arg1).unwrap_or_default()
                } else {
                    String::new()
                };
                Some(SearchHit {
                    id: format_typed_id(f.header.layer, kind, seq),
                    kind: "fact".to_owned(),
                    label: format!("{ps}({a0}, {a1})"),
                    layer: e.layer.as_str().to_owned(),
                    evidence_grade: e.grade.as_str().to_owned(),
                    importance_score: 0,
                    deg_in: 0,
                    deg_out: 0,
                    lex_count: 0,
                })
            }
            RecordKind::Lexicon => {
                let l = f.lexicon().get_by_seq(seq)?;
                let c = d.get(l.concept_id).unwrap_or_default();
                Some(SearchHit {
                    id: format_typed_id(f.header.layer, kind, seq),
                    kind: "lexicon".to_owned(),
                    label: format!("{} -> {c}", l.surface_forms.first().map(|s| s.as_str()).unwrap_or("")),
                    layer: l.layer.as_str().to_owned(),
                    evidence_grade: l.grade.as_str().to_owned(),
                    importance_score: l.weight_q8 as u16,
                    deg_in: 0,
                    deg_out: 0,
                    lex_count: 0,
                })
            }
            RecordKind::Rule => {
                let r = f.rules.get_by_seq(seq)?;
                Some(SearchHit {
                    id: format_typed_id(f.header.layer, kind, seq),
                    kind: "rule".to_owned(),
                    label: r.name.clone(),
                    layer: r.layer.as_str().to_owned(),
                    evidence_grade: r.grade.as_str().to_owned(),
                    importance_score: 0,
                    deg_in: 0,
                    deg_out: 0,
                    lex_count: 0,
                })
            }
        }
    }

    /// Loads pre-materialized `[S8]` `landmark_snapshot` in `<1 ms` (replaces SQLite 1,530 ms `GROUP BY` scan!).
    pub fn get_landmarks(&self, limit_concepts: usize, limit_edges: usize) -> LandmarkResponse {
        let t0 = Instant::now();
        let snap = self.snapshot.read().unwrap().clone();
        let mut nodes = Vec::new();
        let mut edges = Vec::new();
        let mut seen_nodes = HashSet::new();
        let mut rule_count = self.wal.read().unwrap().rules.len();

        for f in snap.layers_desc() {
            rule_count += f.rules.rules.len();
            let d = f.dict();
            let lm = f.summary().load_landmarks(limit_concepts, limit_edges);
            for n in lm.nodes {
                if nodes.len() >= limit_concepts {
                    break;
                }
                if let Some(label) = d.get(n.sym_id) {
                    if seen_nodes.insert(label.clone()) {
                        nodes.push(GraphNodeDto {
                            id: format_concept_id(&label),
                            label,
                            layer: if n.summary.best_layer <= 3 {
                                KnowledgeLayer::from_u8(n.summary.best_layer).as_str().to_owned()
                            } else {
                                f.header.layer.as_str().to_owned()
                            },
                            evidence_grade: if n.summary.best_grade <= 7 {
                                EvidenceGrade::from_u8(n.summary.best_grade).as_str().to_owned()
                            } else {
                                EvidenceGrade::Hypothesis.as_str().to_owned()
                            },
                            importance_score: n.summary.importance_score,
                            deg_in: n.summary.deg_in,
                            deg_out: n.summary.deg_out,
                            lex_count: n.summary.lex_cnt,
                        });
                    }
                }
            }
            for e in lm.edges {
                if edges.len() >= limit_edges {
                    break;
                }
                if let (Some(a0), Some(p), Some(a1)) = (d.get(e.arg0), d.get(e.pred), d.get(e.arg1)) {
                    edges.push(GraphEdgeDto {
                        id: format_typed_id(f.header.layer, RecordKind::Fact, e.seq),
                        source: format_concept_id(&a0),
                        target: format_concept_id(&a1),
                        predicate: p,
                        layer: e.layer.as_str().to_owned(),
                        evidence_grade: e.grade.as_str().to_owned(),
                        truth: e.truth.as_str().to_owned(),
                    });
                }
            }
        }
        LandmarkResponse {
            nodes,
            edges,
            rule_count,
            elapsed_us: t0.elapsed().as_secs_f64() * 1e6,
        }
    }

    pub fn get_neighborhood(&self, concept: &str, hops: usize, limit: usize) -> NeighborhoodResponse {
        let t0 = Instant::now();
        let hops = hops.clamp(1, 2);
        let mut nodes = Vec::new();
        let mut edges = Vec::new();
        let mut visited = HashSet::new();
        let mut frontier = vec![concept.to_owned()];
        visited.insert(concept.to_owned());

        let snap = self.snapshot.read().unwrap().clone();
        let push_node = |label: &str, nodes: &mut Vec<GraphNodeDto>| {
            for f in snap.layers_desc() {
                if let Some(id) = f.dict().lookup(label) {
                    let s = f.summary().get(id);
                    nodes.push(GraphNodeDto {
                        id: format_concept_id(label),
                        label: label.to_owned(),
                        layer: f.header.layer.as_str().to_owned(),
                        evidence_grade: if s.best_grade <= 7 {
                            EvidenceGrade::from_u8(s.best_grade).as_str().to_owned()
                        } else {
                            EvidenceGrade::Hypothesis.as_str().to_owned()
                        },
                        importance_score: s.importance_score,
                        deg_in: s.deg_in,
                        deg_out: s.deg_out,
                        lex_count: s.lex_cnt,
                    });
                    return;
                }
            }
            nodes.push(GraphNodeDto {
                id: format_concept_id(label),
                label: label.to_owned(),
                layer: KnowledgeLayer::L2_5Workspace.as_str().to_owned(),
                evidence_grade: EvidenceGrade::Hypothesis.as_str().to_owned(),
                importance_score: 0,
                deg_in: 0,
                deg_out: 0,
                lex_count: 0,
            });
        };
        push_node(concept, &mut nodes);

        for _ in 0..hops {
            let mut next = Vec::new();
            for cur in &frontier {
                if edges.len() >= limit {
                    break;
                }
                let rem = limit.saturating_sub(edges.len());
                for f in self.lookup_facts_for_concept(cur, "both", None, rem.min(32)) {
                    if let Some(a1) = f.arg1 {
                        edges.push(GraphEdgeDto {
                            id: f.id,
                            source: format_concept_id(&f.arg0),
                            target: format_concept_id(&a1),
                            predicate: f.predicate,
                            layer: f.layer,
                            evidence_grade: f.evidence_grade,
                            truth: f.truth,
                        });
                        if visited.insert(f.arg0.clone()) {
                            push_node(&f.arg0, &mut nodes);
                            next.push(f.arg0);
                        }
                        if visited.insert(a1.clone()) {
                            push_node(&a1, &mut nodes);
                            next.push(a1);
                        }
                    }
                    if edges.len() >= limit {
                        break;
                    }
                }
            }
            frontier = next;
        }

        NeighborhoodResponse {
            center: format_concept_id(concept),
            nodes,
            edges,
            elapsed_us: t0.elapsed().as_secs_f64() * 1e6,
        }
    }

    /// Reads full record detail including `[S9]` cold zstd provenance frames ONLY here.
    pub fn get_item_detail(&self, typed_id: &str) -> Option<ItemDetailResponse> {
        let t0 = Instant::now();
        let parsed = parse_typed_id(typed_id)?;
        let snap = self.snapshot.read().unwrap().clone();

        match parsed {
            ParsedTypedId::Concept(concept) => {
                let inc = self
                    .lookup_facts_for_concept(&concept, "in", None, 25)
                    .into_iter()
                    .filter_map(|f| {
                        let a1 = f.arg1?;
                        Some(GraphEdgeDto {
                            id: f.id,
                            source: format_concept_id(&f.arg0),
                            target: format_concept_id(&a1),
                            predicate: f.predicate,
                            layer: f.layer,
                            evidence_grade: f.evidence_grade,
                            truth: f.truth,
                        })
                    })
                    .collect();
                let out = self
                    .lookup_facts_for_concept(&concept, "out", None, 25)
                    .into_iter()
                    .filter_map(|f| {
                        let a1 = f.arg1?;
                        Some(GraphEdgeDto {
                            id: f.id,
                            source: format_concept_id(&f.arg0),
                            target: format_concept_id(&a1),
                            predicate: f.predicate,
                            layer: f.layer,
                            evidence_grade: f.evidence_grade,
                            truth: f.truth,
                        })
                    })
                    .collect();
                let mut layer = KnowledgeLayer::L1Global;
                let mut grade = EvidenceGrade::Hypothesis;
                let mut found = false;
                for f in snap.layers_desc() {
                    if let Some(id) = f.dict().lookup(&concept) {
                        let s = f.summary().get(id);
                        layer = f.header.layer;
                        if s.best_grade <= 7 {
                            grade = EvidenceGrade::from_u8(s.best_grade);
                        }
                        found = true;
                        break;
                    }
                }
                if !found {
                    return None;
                }
                Some(ItemDetailResponse {
                    id: format_concept_id(&concept),
                    kind: "concept".to_owned(),
                    layer: layer.as_str().to_owned(),
                    evidence_grade: grade.as_str().to_owned(),
                    payload_json: serde_json::json!({ "concept": concept }).to_string(),
                    source: None,
                    license: None,
                    metadata_json: None,
                    incoming: inc,
                    outgoing: out,
                    elapsed_us: t0.elapsed().as_secs_f64() * 1e6,
                })
            }
            ParsedTypedId::Record { layer, kind, seq } => {
                // Check live L2.5 WAL first if layer == L2_5Workspace
                if layer == KnowledgeLayer::L2_5Workspace {
                    let wal = self.wal.read().unwrap();
                    match kind {
                        RecordKind::Fact => {
                            if let Some(sk) = wal.facts_by_seq.get(&seq) {
                                if let Some(wf) = wal.facts.get(sk) {
                                    return Some(ItemDetailResponse {
                                        id: typed_id.to_owned(),
                                        kind: "fact".to_owned(),
                                        layer: wf.layer.as_str().to_owned(),
                                        evidence_grade: wf.grade.as_str().to_owned(),
                                        payload_json: serde_json::json!({
                                            "predicate": wf.predicate,
                                            "arg0": wf.arg0,
                                            "arg1": wf.arg1,
                                            "truth": wf.truth.as_str(),
                                            "extrasJson": wf.extras.as_ref().map(|b| String::from_utf8_lossy(b).into_owned())
                                        })
                                        .to_string(),
                                        source: Some(wf.source.clone()),
                                        license: Some(wf.license.clone()),
                                        metadata_json: Some(wf.metadata_json.clone()),
                                        incoming: Vec::new(),
                                        outgoing: Vec::new(),
                                        elapsed_us: t0.elapsed().as_secs_f64() * 1e6,
                                    });
                                }
                            }
                        }
                        RecordKind::Lexicon => {
                            if let Some(sk) = wal.lex_by_seq.get(&seq) {
                                if let Some(wl) = wal.lexicon.get(sk) {
                                    return Some(ItemDetailResponse {
                                        id: typed_id.to_owned(),
                                        kind: "lexicon".to_owned(),
                                        layer: wl.layer.as_str().to_owned(),
                                        evidence_grade: wl.grade.as_str().to_owned(),
                                        payload_json: serde_json::json!({
                                            "concept": wl.concept,
                                            "surfaceForms": wl.surface_forms,
                                            "polarity": wl.polarity.as_str(),
                                            "partOfSpeech": wl.pos.map(|p| p.as_str()),
                                            "matchWeight": (wl.weight_q8 as f64) / 255.0,
                                            "negatesConcepts": wl.negates,
                                            "synonyms": wl.synonyms
                                        })
                                        .to_string(),
                                        source: Some(wl.source.clone()),
                                        license: Some(wl.license.clone()),
                                        metadata_json: Some(wl.metadata_json.clone()),
                                        incoming: Vec::new(),
                                        outgoing: Vec::new(),
                                        elapsed_us: t0.elapsed().as_secs_f64() * 1e6,
                                    });
                                }
                            }
                        }
                        RecordKind::Rule => {
                            if let Some(sk) = wal.rules_by_seq.get(&seq) {
                                if let Some(wr) = wal.rules.get(sk) {
                                    return Some(ItemDetailResponse {
                                        id: typed_id.to_owned(),
                                        kind: "rule".to_owned(),
                                        layer: wr.layer.as_str().to_owned(),
                                        evidence_grade: wr.grade.as_str().to_owned(),
                                        payload_json: String::from_utf8_lossy(&wr.body_json).into_owned(),
                                        source: Some(wr.source.clone()),
                                        license: Some(wr.license.clone()),
                                        metadata_json: Some(wr.metadata_json.clone()),
                                        incoming: Vec::new(),
                                        outgoing: Vec::new(),
                                        elapsed_us: t0.elapsed().as_secs_f64() * 1e6,
                                    });
                                }
                            }
                        }
                    }
                }
                let f = snap.find_by_layer(layer)?;
                let prov = f.get_provenance(kind, seq);
                let d = f.dict();
                match kind {
                    RecordKind::Fact => {
                        let fv = f.facts();
                        let e = fv.get_by_seq(seq)?;
                        let ps = d.get(e.pred).unwrap_or_default();
                        let a0 = d.get(e.arg0).unwrap_or_default();
                        let a1 = if e.arg1 != NONE_U32 { d.get(e.arg1) } else { None };
                        let extras_json = if e.has_extra {
                            fv.get_extras(seq).map(|b| String::from_utf8_lossy(b).into_owned())
                        } else {
                            None
                        };
                        Some(ItemDetailResponse {
                            id: typed_id.to_owned(),
                            kind: "fact".to_owned(),
                            layer: e.layer.as_str().to_owned(),
                            evidence_grade: e.grade.as_str().to_owned(),
                            payload_json: serde_json::json!({
                                "predicate": ps,
                                "arg0": a0,
                                "arg1": a1,
                                "truth": e.truth.as_str(),
                                "extrasJson": extras_json
                            })
                            .to_string(),
                            source: prov.as_ref().map(|p| p.source.clone()),
                            license: prov.as_ref().map(|p| p.license.clone()),
                            metadata_json: prov.as_ref().map(|p| p.metadata_json.clone()),
                            incoming: Vec::new(),
                            outgoing: Vec::new(),
                            elapsed_us: t0.elapsed().as_secs_f64() * 1e6,
                        })
                    }
                    RecordKind::Lexicon => {
                        let l = f.lexicon().get_by_seq(seq)?;
                        let c = d.get(l.concept_id).unwrap_or_default();
                        Some(ItemDetailResponse {
                            id: typed_id.to_owned(),
                            kind: "lexicon".to_owned(),
                            layer: l.layer.as_str().to_owned(),
                            evidence_grade: l.grade.as_str().to_owned(),
                            payload_json: serde_json::json!({
                                "concept": c,
                                "surfaceForms": l.surface_forms,
                                "polarity": l.polarity.as_str(),
                                "partOfSpeech": l.pos.map(|p| p.as_str()),
                                "matchWeight": (l.weight_q8 as f64) / 255.0,
                                "negatesConcepts": l.negates,
                                "synonyms": l.synonyms
                            })
                            .to_string(),
                            source: prov.as_ref().map(|p| p.source.clone()),
                            license: prov.as_ref().map(|p| p.license.clone()),
                            metadata_json: prov.as_ref().map(|p| p.metadata_json.clone()),
                            incoming: Vec::new(),
                            outgoing: Vec::new(),
                            elapsed_us: t0.elapsed().as_secs_f64() * 1e6,
                        })
                    }
                    RecordKind::Rule => {
                        let r = f.rules.get_by_seq(seq)?;
                        Some(ItemDetailResponse {
                            id: typed_id.to_owned(),
                            kind: "rule".to_owned(),
                            layer: r.layer.as_str().to_owned(),
                            evidence_grade: r.grade.as_str().to_owned(),
                            payload_json: String::from_utf8_lossy(&r.body_json).into_owned(),
                            source: prov.as_ref().map(|p| p.source.clone()),
                            license: prov.as_ref().map(|p| p.license.clone()),
                            metadata_json: prov.as_ref().map(|p| p.metadata_json.clone()),
                            incoming: Vec::new(),
                            outgoing: Vec::new(),
                            elapsed_us: t0.elapsed().as_secs_f64() * 1e6,
                        })
                    }
                }
            }
        }
    }

    // ---- L2.5 Writes & Tombstones ----

    #[allow(clippy::too_many_arguments)]
    pub fn upsert_fact(
        &self,
        predicate: String,
        arg0: String,
        arg1: Option<String>,
        grade: EvidenceGrade,
        truth: TruthValue,
        extras: Option<Vec<u8>>,
        source: String,
        license: String,
        metadata_json: String,
    ) -> Result<(String, u64), String> {
        let mut wal = self.wal.write().unwrap();
        let (seq, sk) = wal.upsert_fact(
            predicate,
            arg0,
            arg1,
            KnowledgeLayer::L2_5Workspace,
            grade,
            truth,
            extras,
            source,
            license,
            metadata_json,
            false,
        )?;
        Ok((format_typed_id(KnowledgeLayer::L2_5Workspace, RecordKind::Fact, seq), sk))
    }

    pub fn tombstone_fact(
        &self,
        predicate: &str,
        arg0: &str,
        arg1: Option<&str>,
        extras: Option<&[u8]>,
    ) -> Result<u64, String> {
        let sk = semantic_fact_key(predicate, arg0, arg1, extras.unwrap_or(&[]));
        self.wal.write().unwrap().tombstone_fact_key(sk, false)?;
        Ok(sk)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn upsert_lexicon(
        &self,
        concept: String,
        surface_forms: Vec<String>,
        polarity: Polarity,
        pos: Option<PartOfSpeech>,
        grade: EvidenceGrade,
        match_weight: f64,
        negates: Vec<String>,
        synonyms: Vec<String>,
        source: String,
        license: String,
        metadata_json: String,
    ) -> Result<(String, u64), String> {
        let weight_q8 = (match_weight.clamp(0.0, 1.0) * 255.0).round() as u8;
        let mut wal = self.wal.write().unwrap();
        let (seq, sk) = wal.upsert_lexicon(
            concept,
            surface_forms,
            polarity,
            pos,
            KnowledgeLayer::L2_5Workspace,
            grade,
            weight_q8,
            negates,
            synonyms,
            source,
            license,
            metadata_json,
            false,
        )?;
        Ok((format_typed_id(KnowledgeLayer::L2_5Workspace, RecordKind::Lexicon, seq), sk))
    }

    pub fn tombstone_lexicon(&self, concept: &str, primary_surface: &str, polarity: Polarity) -> Result<u64, String> {
        let sk = semantic_lexicon_key(concept, &primary_surface.to_ascii_lowercase(), polarity);
        self.wal.write().unwrap().tombstone_lexicon_key(sk, false)?;
        Ok(sk)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn upsert_rule(
        &self,
        rule_id: String,
        name: String,
        kind: RuleKind,
        grade: EvidenceGrade,
        enabled: bool,
        goal_preds: Vec<String>,
        when_preds: Vec<String>,
        actions: Vec<String>,
        concepts: Vec<String>,
        body_json: Vec<u8>,
        source: String,
        license: String,
    ) -> Result<(String, u64), String> {
        let mut wal = self.wal.write().unwrap();
        let (seq, sk) = wal.upsert_rule(
            rule_id,
            name,
            kind,
            KnowledgeLayer::L2_5Workspace,
            grade,
            enabled,
            goal_preds,
            when_preds,
            actions,
            concepts,
            body_json,
            source,
            license,
            "{}".to_owned(),
            false,
        )?;
        Ok((format_typed_id(KnowledgeLayer::L2_5Workspace, RecordKind::Rule, seq), sk))
    }

    pub fn tombstone_rule(&self, rule_id: &str) -> Result<u64, String> {
        let sk = semantic_rule_key(rule_id);
        self.wal.write().unwrap().tombstone_rule_key(sk, false)?;
        Ok(sk)
    }

    /// Windows-safe compaction: merges existing L2.5 base + WAL into a new digest-named `.fxkm`,
    /// atomically swaps `manifest.json` (temp write -> rename), swaps `Arc<LayerSnapshot>`,
    /// resets WAL (keeping L1/L2 tombstones!), and lazily deletes stale unmapped files.
    pub fn compact_l2_5(&self) -> Result<String, String> {
        let dir = self
            .root_dir
            .clone()
            .ok_or_else(|| "Cannot compact L2.5 without a workspaceDir".to_string())?;
        let manifest_path = self.manifest_path.clone().unwrap();

        let old_snap = self.snapshot.read().unwrap().clone();
        let mut wal = self.wal.write().unwrap();

        let mut builder = StreamingBuilder::new(BuildOptions {
            layer: KnowledgeLayer::L2_5Workspace,
            with_trigram: true,
            with_provenance: true,
            scratch_dir: Some(dir.clone()),
            ..BuildOptions::default()
        })?;

        // Track semantic keys written from WAL (they override base!).
        let mut seen_facts = HashSet::new();
        for (&sk, wf) in &wal.facts {
            seen_facts.insert(sk);
            builder.push_fact(&RawFactInput {
                predicate: wf.predicate.clone(),
                arg0: wf.arg0.clone(),
                arg1: wf.arg1.clone(),
                layer: wf.layer,
                grade: wf.grade,
                truth: wf.truth,
                extras: wf.extras.clone(),
                source: wf.source.clone(),
                license: wf.license.clone(),
                metadata_json: wf.metadata_json.clone(),
            })?;
        }
        let mut seen_lex = HashSet::new();
        for (&sk, wl) in &wal.lexicon {
            seen_lex.insert(sk);
            builder.push_lexicon(&RawLexiconInput {
                concept: wl.concept.clone(),
                surface_forms: wl.surface_forms.clone(),
                polarity: wl.polarity,
                pos: wl.pos,
                layer: wl.layer,
                grade: wl.grade,
                weight_q8: wl.weight_q8,
                negates: wl.negates.clone(),
                synonyms: wl.synonyms.clone(),
                source: wl.source.clone(),
                license: wl.license.clone(),
                metadata_json: wl.metadata_json.clone(),
            })?;
        }
        let mut seen_rules = HashSet::new();
        for (&sk, wr) in &wal.rules {
            seen_rules.insert(sk);
            builder.push_rule(&RawRuleInput {
                rule_id: wr.rule_id.clone(),
                name: wr.name.clone(),
                kind: wr.kind,
                layer: wr.layer,
                grade: wr.grade,
                enabled: wr.enabled,
                goal_preds: wr.goal_preds.clone(),
                when_preds: wr.when_preds.clone(),
                actions: wr.actions.clone(),
                concepts: wr.concepts.clone(),
                body_json: wr.body_json.clone(),
                source: wr.source.clone(),
                license: wr.license.clone(),
                metadata_json: wr.metadata_json.clone(),
            })?;
        }

        // Carry forward non-overridden, non-tombstoned records from old L2.5 base.
        if let Some(ref base) = old_snap.l2_5_base {
            let d = base.dict();
            let fv = base.facts();
            for seq in 0..fv.fact_count() {
                if let Some(e) = fv.get_by_seq(seq) {
                    let ps = d.get(e.pred).unwrap_or_default();
                    let a0 = d.get(e.arg0).unwrap_or_default();
                    let a1 = if e.arg1 != NONE_U32 { d.get(e.arg1) } else { None };
                    let ex = if e.has_extra { fv.get_extras(seq).map(|b| b.to_vec()) } else { None };
                    let sk = semantic_fact_key(&ps, &a0, a1.as_deref(), ex.as_deref().unwrap_or(&[]));
                    if wal.fact_tombstones.contains(&sk) || !seen_facts.insert(sk) {
                        continue;
                    }
                    let prov = base.get_provenance(RecordKind::Fact, seq).unwrap_or_default();
                    builder.push_fact(&RawFactInput {
                        predicate: ps,
                        arg0: a0,
                        arg1: a1,
                        layer: e.layer,
                        grade: e.grade,
                        truth: e.truth,
                        extras: ex,
                        source: prov.source,
                        license: prov.license,
                        metadata_json: prov.metadata_json,
                    })?;
                }
            }
            let lv = base.lexicon();
            for seq in 0..lv.lex_count() {
                if let Some(l) = lv.get_by_seq(seq) {
                    let c = d.get(l.concept_id).unwrap_or_default();
                    let primary = l.surface_forms.first().map(|s| s.to_ascii_lowercase()).unwrap_or_default();
                    let sk = semantic_lexicon_key(&c, &primary, l.polarity);
                    if wal.lex_tombstones.contains(&sk) || !seen_lex.insert(sk) {
                        continue;
                    }
                    let prov = base.get_provenance(RecordKind::Lexicon, seq).unwrap_or_default();
                    builder.push_lexicon(&RawLexiconInput {
                        concept: c,
                        surface_forms: l.surface_forms,
                        polarity: l.polarity,
                        pos: l.pos,
                        layer: l.layer,
                        grade: l.grade,
                        weight_q8: l.weight_q8,
                        negates: l.negates,
                        synonyms: l.synonyms,
                        source: prov.source,
                        license: prov.license,
                        metadata_json: prov.metadata_json,
                    })?;
                }
            }
            for r in &base.rules.rules {
                let sk = semantic_rule_key(&r.rule_id);
                if wal.rule_tombstones.contains(&sk) || !seen_rules.insert(sk) {
                    continue;
                }
                let prov = base.get_provenance(RecordKind::Rule, r.seq).unwrap_or_default();
                let res = |xs: &[u32]| xs.iter().filter_map(|&id| d.get(id)).collect();
                builder.push_rule(&RawRuleInput {
                    rule_id: r.rule_id.clone(),
                    name: r.name.clone(),
                    kind: r.kind,
                    layer: r.layer,
                    grade: r.grade,
                    enabled: r.enabled,
                    goal_preds: res(&r.goal_preds),
                    when_preds: res(&r.when_preds),
                    actions: res(&r.actions),
                    concepts: res(&r.concepts),
                    body_json: r.body_json.clone(),
                    source: prov.source,
                    license: prov.license,
                    metadata_json: prov.metadata_json,
                })?;
            }
        }

        let staging_path = dir.join(format!("l2_5.staging.{}.fxkm", wal.epoch));
        let summary = builder.finish(&staging_path)?;
        let file_name = format!("l2_5.{}.fxkm", hex_prefix_12(&summary.build_digest));
        let final_path = dir.join(&file_name);
        if !final_path.exists() {
            fs::rename(&staging_path, &final_path).map_err(|e| e.to_string())?;
        } else {
            let _ = fs::remove_file(&staging_path);
        }

        let new_base = FxkmFile::open(&final_path)?;

        let mut stale = Vec::new();
        if let Some(ref prev) = old_snap.l2_5_base {
            if let Some(name) = prev.path.file_name().and_then(|s| s.to_str()) {
                if name != file_name {
                    stale.push(name.to_owned());
                }
            }
        }
        let manifest = FxkmManifest {
            version: 1,
            l1_path: old_snap.l1.as_ref().map(|f| f.path.to_string_lossy().into_owned()),
            l2_paths: old_snap.l2.iter().map(|f| f.path.to_string_lossy().into_owned()).collect(),
            l2_5_base_path: Some(file_name.clone()),
            workspace_epoch: wal.epoch,
            stale_files: stale.clone(),
        };
        let mf_tmp = manifest_path.with_extension("json.tmp");
        fs::write(&mf_tmp, serde_json::to_string_pretty(&manifest).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        if manifest_path.exists() {
            let _ = fs::remove_file(&manifest_path);
        }
        fs::rename(&mf_tmp, &manifest_path).map_err(|e| e.to_string())?;

        // Swap snapshot (`Arc<Mmap>` old handle drops cleanly when readers finish).
        let mut snap_guard = self.snapshot.write().unwrap();
        *snap_guard = Arc::new(LayerSnapshot {
            l1: old_snap.l1.clone(),
            l2: old_snap.l2.clone(),
            l2_5_base: Some(new_base),
        });
        drop(snap_guard);
        drop(old_snap);

        wal.reset_after_compaction()?;
        for s in &stale {
            let _ = fs::remove_file(dir.join(s));
        }

        Ok(final_path.to_string_lossy().into_owned())
    }

    pub fn get_stats(&self) -> StoreStats {
        let snap = self.snapshot.read().unwrap().clone();
        let wal = self.wal.read().unwrap();
        let (l1_syms, l1_facts, l1_lex, l1_rules, l1_file_bytes, l1_format_version, l1_digest_hex) =
            match snap.l1 {
                Some(ref f) => (
                    f.header.sym_count,
                    f.header.fact_count,
                    f.header.lex_count,
                    f.header.rule_count,
                    f.file_size(),
                    f.header.format_version as u32,
                    f.digest_hex(),
                ),
                None => (0, 0, 0, 0, 0, 0, String::new()),
            };
        let l2_layer_stats: Vec<LayerFileStats> = snap
            .l2
            .iter()
            .map(|f| LayerFileStats {
                sym_count: f.header.sym_count,
                fact_count: f.header.fact_count,
                lex_count: f.header.lex_count,
                rule_count: f.header.rule_count,
                file_bytes: f.file_size(),
                digest_hex: f.digest_hex(),
                format_version: f.header.format_version as u32,
            })
            .collect();
        let l2_digest_hexes: Vec<String> = l2_layer_stats.iter().map(|s| s.digest_hex.clone()).collect();
        let (l2_5_base_syms, l2_5_base_facts, l2_5_base_lexicon, l2_5_base_rules, l2_5_base_file_bytes, l2_5_base_digest_hex) =
            match snap.l2_5_base {
                Some(ref f) => (
                    f.header.sym_count,
                    f.header.fact_count,
                    f.header.lex_count,
                    f.header.rule_count,
                    f.file_size(),
                    Some(f.digest_hex()),
                ),
                None => (0, 0, 0, 0, 0, None),
            };
        let mut total_bytes = l1_file_bytes;
        for s in &l2_layer_stats {
            total_bytes += s.file_bytes;
        }
        total_bytes += l2_5_base_file_bytes;
        total_bytes += wal.wal_bytes();
        StoreStats {
            layers_mounted: snap.layers_desc().len(),
            l1_syms,
            l1_facts,
            l1_lexicon: l1_lex,
            l1_rules,
            l1_file_bytes,
            l1_format_version,
            l1_digest_hex,
            l2_count: snap.l2.len(),
            l2_digest_hexes,
            l2_layer_stats,
            l2_5_base_syms,
            l2_5_base_facts,
            l2_5_base_lexicon,
            l2_5_base_rules,
            l2_5_base_file_bytes,
            l2_5_base_digest_hex,
            l2_5_wal_facts: wal.facts.len(),
            l2_5_wal_lexicon: wal.lexicon.len(),
            l2_5_wal_rules: wal.rules.len(),
            l2_5_tombstones: wal.tombstone_count(),
            l2_5_wal_bytes: wal.wal_bytes(),
            workspace_epoch: wal.epoch,
            total_file_bytes: total_bytes,
        }
    }
}

fn build_concept_hit(f: &FxkmFile, sym_id: u32, label: String) -> SearchHit {
    let s = f.summary().get(sym_id);
    SearchHit {
        id: format_concept_id(&label),
        kind: "concept".to_owned(),
        label,
        layer: if s.best_layer <= 3 {
            KnowledgeLayer::from_u8(s.best_layer).as_str().to_owned()
        } else {
            f.header.layer.as_str().to_owned()
        },
        evidence_grade: if s.best_grade <= 7 {
            EvidenceGrade::from_u8(s.best_grade).as_str().to_owned()
        } else {
            EvidenceGrade::Hypothesis.as_str().to_owned()
        },
        importance_score: s.importance_score,
        deg_in: s.deg_in,
        deg_out: s.deg_out,
        lex_count: s.lex_cnt,
    }
}
