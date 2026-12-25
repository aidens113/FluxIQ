//! `@fluxiq/fxkm` — Zero-copy `mmap` billion-scale symbolic model database engine.

pub mod bitpack;
pub mod builder;
pub mod dict;
pub mod facts;
pub mod format;
pub mod inverted;
pub mod layered;
pub mod lexicon;
pub mod provenance;
pub mod reader;
pub mod rules;
pub mod runtime;
pub mod summary;
pub mod synth;
pub mod taxonomy;
pub mod wal;

#[cfg(feature = "napi-bindings")]
mod napi_api {
    use std::path::PathBuf;
    use std::sync::{Arc, Mutex, RwLock};

    use napi::bindgen_prelude::*;
    use napi_derive::napi;

    use crate::builder::{
        BuildOptions, RawFactInput, RawLexiconInput, RawRuleInput, StreamingBuilder,
    };
    use crate::format::{
        EvidenceGrade, KnowledgeLayer, PartOfSpeech, Polarity, RuleKind, TruthValue,
    };
    use crate::layered::FxkmLayeredStore;
    use crate::runtime::rule_ir::WalMirror;
    use crate::runtime::session::FxkmRuntimeSession;
    use crate::wal::L25WalOverlay;

    #[napi(object)]
    pub struct FxkmFactInput {
        pub predicate: String,
        pub arg0: String,
        pub arg1: Option<String>,
        pub layer: Option<String>,
        pub evidence_grade: String,
        pub truth: Option<String>,
        pub extras_json: Option<String>,
        pub source: Option<String>,
        pub license: Option<String>,
        pub metadata_json: Option<String>,
    }

    #[napi(object)]
    pub struct FxkmLexiconInput {
        pub concept: String,
        pub surface_forms: Vec<String>,
        pub polarity: String,
        pub part_of_speech: Option<String>,
        pub layer: Option<String>,
        pub evidence_grade: String,
        pub match_weight: Option<f64>,
        pub negates_concepts: Option<Vec<String>>,
        pub synonyms: Option<Vec<String>>,
        pub source: Option<String>,
        pub license: Option<String>,
        pub metadata_json: Option<String>,
    }

    #[napi(object)]
    pub struct FxkmRuleInput {
        pub rule_id: String,
        pub name: String,
        pub kind: String,
        pub layer: Option<String>,
        pub evidence_grade: String,
        pub enabled: Option<bool>,
        pub goal_preds: Option<Vec<String>>,
        pub when_preds: Option<Vec<String>>,
        pub actions: Option<Vec<String>>,
        pub concepts: Option<Vec<String>>,
        pub body_json: String,
        pub source: Option<String>,
        pub license: Option<String>,
        pub metadata_json: Option<String>,
    }

    #[napi(object)]
    pub struct FxkmBuildOptionsJs {
        pub layer: Option<String>,
        pub with_trigram: Option<bool>,
        pub with_provenance: Option<bool>,
        pub trigram_max_tail: Option<u32>,
        pub mem_budget_mb: Option<u32>,
        pub scratch_dir: Option<String>,
        pub cycles_quarantined: Option<bool>,
    }

    #[napi(object)]
    pub struct FxkmBuildResultJs {
        pub file_size: f64,
        pub sym_count: u32,
        pub fact_count: u32,
        pub lex_count: u32,
        pub rule_count: u32,
        pub digest_hex: String,
        pub taxonomy_node_count: u32,
        pub taxonomy_edge_count: u32,
        pub taxonomy_scc_count: u32,
        pub taxonomy_nontrivial_sccs: u32,
        pub taxonomy_largest_scc_size: u32,
        pub taxonomy_cyclic_node_count: u32,
    }

    #[napi(object)]
    pub struct FxkmSymbolRefJs {
        pub layer: u8,
        pub sym_id: u32,
    }

    #[napi(object)]
    pub struct FxkmFactJs {
        pub id: String,
        pub sem_key_hex: String,
        pub predicate: String,
        pub arg0: String,
        pub arg1: Option<String>,
        pub layer: String,
        pub evidence_grade: String,
        pub truth: String,
        pub has_extra: bool,
        pub extras_json: Option<String>,
    }

    #[napi(object)]
    pub struct FxkmLexiconJs {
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

    #[napi(object)]
    pub struct FxkmRuleJs {
        pub id: String,
        pub rule_id: String,
        pub name: String,
        pub kind: String,
        pub layer: String,
        pub evidence_grade: String,
        pub enabled: bool,
        pub body_json: String,
    }

    #[napi(object)]
    pub struct FxkmSearchHitJs {
        pub id: String,
        pub kind: String,
        pub label: String,
        pub layer: String,
        pub evidence_grade: String,
        pub importance_score: u32,
        pub deg_in: u32,
        pub deg_out: u32,
        pub lex_count: u32,
    }

    #[napi(object)]
    pub struct FxkmSearchResponseJs {
        pub hits: Vec<FxkmSearchHitJs>,
        pub total_count_estimate: f64,
        pub is_truncated: bool,
        pub mode: String,
        pub elapsed_us: f64,
    }

    #[napi(object)]
    pub struct FxkmGraphNodeJs {
        pub id: String,
        pub label: String,
        pub layer: String,
        pub evidence_grade: String,
        pub importance_score: u32,
        pub deg_in: u32,
        pub deg_out: u32,
        pub lex_count: u32,
    }

    #[napi(object)]
    pub struct FxkmGraphEdgeJs {
        pub id: String,
        pub source: String,
        pub target: String,
        pub predicate: String,
        pub layer: String,
        pub evidence_grade: String,
        pub truth: String,
    }

    #[napi(object)]
    pub struct FxkmLandmarkResponseJs {
        pub nodes: Vec<FxkmGraphNodeJs>,
        pub edges: Vec<FxkmGraphEdgeJs>,
        pub rule_count: u32,
        pub elapsed_us: f64,
    }

    #[napi(object)]
    pub struct FxkmNeighborhoodResponseJs {
        pub center: String,
        pub nodes: Vec<FxkmGraphNodeJs>,
        pub edges: Vec<FxkmGraphEdgeJs>,
        pub elapsed_us: f64,
    }

    #[napi(object)]
    pub struct FxkmItemDetailJs {
        pub id: String,
        pub kind: String,
        pub layer: String,
        pub evidence_grade: String,
        pub payload_json: String,
        pub source: Option<String>,
        pub license: Option<String>,
        pub metadata_json: Option<String>,
        pub incoming: Vec<FxkmGraphEdgeJs>,
        pub outgoing: Vec<FxkmGraphEdgeJs>,
        pub elapsed_us: f64,
    }

    #[napi(object)]
    pub struct FxkmLayerFileStatsJs {
        pub sym_count: u32,
        pub fact_count: u32,
        pub lex_count: u32,
        pub rule_count: u32,
        pub file_bytes: f64,
        pub digest_hex: String,
        pub format_version: u32,
    }

    #[napi(object)]
    pub struct FxkmStoreStatsJs {
        pub layers_mounted: u32,
        pub l1_syms: u32,
        pub l1_facts: u32,
        pub l1_lexicon: u32,
        pub l1_rules: u32,
        pub l1_file_bytes: f64,
        pub l1_format_version: u32,
        pub l1_digest_hex: String,
        pub l2_count: u32,
        pub l2_digest_hexes: Vec<String>,
        pub l2_layer_stats: Vec<FxkmLayerFileStatsJs>,
        pub l2_5_base_syms: u32,
        pub l2_5_base_facts: u32,
        pub l2_5_base_lexicon: u32,
        pub l2_5_base_rules: u32,
        pub l2_5_base_file_bytes: f64,
        pub l2_5_base_digest_hex: Option<String>,
        pub l2_5_wal_facts: u32,
        pub l2_5_wal_lexicon: u32,
        pub l2_5_wal_rules: u32,
        pub l2_5_tombstones: u32,
        pub l2_5_wal_bytes: f64,
        pub workspace_epoch: f64,
        pub total_file_bytes: f64,
    }

    #[napi(object)]
    pub struct FxkmUpsertResultJs {
        pub id: String,
        pub sem_key_hex: String,
    }

    #[napi(object)]
    pub struct FxkmOpenOptionsJs {
        pub l1_path: Option<String>,
        pub l2_paths: Option<Vec<String>>,
        pub workspace_dir: Option<String>,
    }

    fn to_err(msg: String) -> Error {
        Error::from_reason(msg)
    }

    #[napi]
    pub struct FxkmBuilderHandle {
        inner: Mutex<Option<StreamingBuilder>>,
    }

    #[napi]
    impl FxkmBuilderHandle {
        #[napi(constructor)]
        pub fn new(options: Option<FxkmBuildOptionsJs>) -> Result<Self> {
            let mut opts = BuildOptions::default();
            if let Some(o) = options {
                if let Some(ref l) = o.layer {
                    opts.layer = KnowledgeLayer::from_str_name(l).map_err(to_err)?;
                }
                if let Some(v) = o.with_trigram {
                    opts.with_trigram = v;
                }
                if let Some(v) = o.with_provenance {
                    opts.with_provenance = v;
                }
                if let Some(v) = o.trigram_max_tail {
                    opts.trigram_max_tail = v as usize;
                }
                if let Some(v) = o.mem_budget_mb {
                    opts.mem_budget_bytes = (v as usize) * 1024 * 1024;
                }
                if let Some(ref d) = o.scratch_dir {
                    opts.scratch_dir = Some(PathBuf::from(d));
                }
                if let Some(v) = o.cycles_quarantined {
                    opts.cycles_quarantined = v;
                }
            }
            let builder = StreamingBuilder::new(opts).map_err(to_err)?;
            Ok(Self {
                inner: Mutex::new(Some(builder)),
            })
        }

        #[napi]
        pub fn push_fact(&self, fact: FxkmFactInput) -> Result<u32> {
            let mut guard = self.inner.lock().unwrap();
            let b = guard
                .as_mut()
                .ok_or_else(|| Error::from_reason("Builder already finished"))?;
            let layer = fact
                .layer
                .as_deref()
                .map(KnowledgeLayer::from_str_name)
                .transpose()
                .map_err(to_err)?
                .unwrap_or(KnowledgeLayer::L1Global);
            let grade = EvidenceGrade::from_str_name(&fact.evidence_grade).map_err(to_err)?;
            let truth = fact
                .truth
                .as_deref()
                .map(TruthValue::from_str_name)
                .transpose()
                .map_err(to_err)?
                .unwrap_or(TruthValue::True);
            b.push_fact(&RawFactInput {
                predicate: fact.predicate,
                arg0: fact.arg0,
                arg1: fact.arg1,
                layer,
                grade,
                truth,
                extras: fact.extras_json.map(|s| s.into_bytes()),
                source: fact.source.unwrap_or_default(),
                license: fact.license.unwrap_or_default(),
                metadata_json: fact.metadata_json.unwrap_or_else(|| "{}".to_owned()),
            })
            .map_err(to_err)
        }

        #[napi]
        pub fn push_lexicon(&self, entry: FxkmLexiconInput) -> Result<u32> {
            let mut guard = self.inner.lock().unwrap();
            let b = guard
                .as_mut()
                .ok_or_else(|| Error::from_reason("Builder already finished"))?;
            let polarity = Polarity::from_str_name(&entry.polarity).map_err(to_err)?;
            let pos = entry
                .part_of_speech
                .as_deref()
                .map(PartOfSpeech::from_str_name)
                .transpose()
                .map_err(to_err)?;
            let layer = entry
                .layer
                .as_deref()
                .map(KnowledgeLayer::from_str_name)
                .transpose()
                .map_err(to_err)?
                .unwrap_or(KnowledgeLayer::L1Global);
            let grade = EvidenceGrade::from_str_name(&entry.evidence_grade).map_err(to_err)?;
            let weight_q8 = (entry.match_weight.unwrap_or(1.0).clamp(0.0, 1.0) * 255.0).round() as u8;
            b.push_lexicon(&RawLexiconInput {
                concept: entry.concept,
                surface_forms: entry.surface_forms,
                polarity,
                pos,
                layer,
                grade,
                weight_q8,
                negates: entry.negates_concepts.unwrap_or_default(),
                synonyms: entry.synonyms.unwrap_or_default(),
                source: entry.source.unwrap_or_default(),
                license: entry.license.unwrap_or_default(),
                metadata_json: entry.metadata_json.unwrap_or_else(|| "{}".to_owned()),
            })
            .map_err(to_err)
        }

        #[napi]
        pub fn push_rule(&self, rule: FxkmRuleInput) -> Result<u32> {
            let mut guard = self.inner.lock().unwrap();
            let b = guard
                .as_mut()
                .ok_or_else(|| Error::from_reason("Builder already finished"))?;
            let kind = RuleKind::from_str_name(&rule.kind).map_err(to_err)?;
            let layer = rule
                .layer
                .as_deref()
                .map(KnowledgeLayer::from_str_name)
                .transpose()
                .map_err(to_err)?
                .unwrap_or(KnowledgeLayer::L1Global);
            let grade = EvidenceGrade::from_str_name(&rule.evidence_grade).map_err(to_err)?;
            b.push_rule(&RawRuleInput {
                rule_id: rule.rule_id,
                name: rule.name,
                kind,
                layer,
                grade,
                enabled: rule.enabled.unwrap_or(true),
                goal_preds: rule.goal_preds.unwrap_or_default(),
                when_preds: rule.when_preds.unwrap_or_default(),
                actions: rule.actions.unwrap_or_default(),
                concepts: rule.concepts.unwrap_or_default(),
                body_json: rule.body_json.into_bytes(),
                source: rule.source.unwrap_or_default(),
                license: rule.license.unwrap_or_default(),
                metadata_json: rule.metadata_json.unwrap_or_else(|| "{}".to_owned()),
            })
            .map_err(to_err)
        }

        #[napi]
        pub fn finish(&self, out_path: String) -> Result<FxkmBuildResultJs> {
            let builder = self
                .inner
                .lock()
                .unwrap()
                .take()
                .ok_or_else(|| Error::from_reason("Builder already finished"))?;
            let s = builder.finish(out_path).map_err(to_err)?;
            let mut hex = String::with_capacity(64);
            for b in &s.build_digest {
                hex.push_str(&format!("{b:02x}"));
            }
            Ok(FxkmBuildResultJs {
                file_size: s.file_size as f64,
                sym_count: s.sym_count,
                fact_count: s.fact_count,
                lex_count: s.lex_count,
                rule_count: s.rule_count,
                digest_hex: hex,
                taxonomy_node_count: s.taxonomy.node_count,
                taxonomy_edge_count: s.taxonomy.edge_count,
                taxonomy_scc_count: s.taxonomy.scc_count,
                taxonomy_nontrivial_sccs: s.taxonomy.nontrivial_sccs,
                taxonomy_largest_scc_size: s.taxonomy.largest_scc_size,
                taxonomy_cyclic_node_count: s.taxonomy.cyclic_node_count,
            })
        }
    }

    pub struct SearchTask {
        store: Arc<FxkmLayeredStore>,
        query: String,
        limit: usize,
        offset: usize,
    }

    #[napi]
    impl Task for SearchTask {
        type Output = crate::layered::SearchResponse;
        type JsValue = FxkmSearchResponseJs;

        fn compute(&mut self) -> Result<Self::Output> {
            Ok(self.store.search(&self.query, self.limit, self.offset))
        }

        fn resolve(&mut self, _env: Env, out: Self::Output) -> Result<Self::JsValue> {
            Ok(convert_search(out))
        }
    }

    fn convert_search(r: crate::layered::SearchResponse) -> FxkmSearchResponseJs {
        FxkmSearchResponseJs {
            hits: r
                .hits
                .into_iter()
                .map(|h| FxkmSearchHitJs {
                    id: h.id,
                    kind: h.kind,
                    label: h.label,
                    layer: h.layer,
                    evidence_grade: h.evidence_grade,
                    importance_score: h.importance_score as u32,
                    deg_in: h.deg_in,
                    deg_out: h.deg_out,
                    lex_count: h.lex_count,
                })
                .collect(),
            total_count_estimate: r.total_count_estimate as f64,
            is_truncated: r.is_truncated,
            mode: r.mode,
            elapsed_us: r.elapsed_us,
        }
    }

    fn convert_edge(e: crate::layered::GraphEdgeDto) -> FxkmGraphEdgeJs {
        FxkmGraphEdgeJs {
            id: e.id,
            source: e.source,
            target: e.target,
            predicate: e.predicate,
            layer: e.layer,
            evidence_grade: e.evidence_grade,
            truth: e.truth,
        }
    }

    fn convert_node(n: crate::layered::GraphNodeDto) -> FxkmGraphNodeJs {
        FxkmGraphNodeJs {
            id: n.id,
            label: n.label,
            layer: n.layer,
            evidence_grade: n.evidence_grade,
            importance_score: n.importance_score as u32,
            deg_in: n.deg_in,
            deg_out: n.deg_out,
            lex_count: n.lex_count,
        }
    }

    #[napi(object)]
    pub struct FxkmSessionStatsJs {
        pub l1_syms: u32,
        pub l1_facts: u32,
        pub l1_lexicon: u32,
        pub l1_rules: u32,
        pub l2_count: u32,
        pub compiled_rules: u32,
        pub l2_5_facts: u32,
        pub l2_5_tombstones: u32,
        pub sym_cache_len: u32,
        pub sym_cache_hits: f64,
        pub sym_cache_misses: f64,
        pub has_s10_mmap: bool,
    }

    #[derive(Clone)]
    struct StoreSessionMeta {
        l1_path: Option<PathBuf>,
        l2_paths: Vec<PathBuf>,
        workspace_dir: Option<PathBuf>,
        wal_mirror: Arc<RwLock<WalMirror>>,
    }

    #[napi]
    pub struct FxkmStoreHandle {
        inner: Option<Arc<FxkmLayeredStore>>,
        meta: StoreSessionMeta,
    }

    #[napi]
    impl FxkmStoreHandle {
        #[napi(factory)]
        pub fn open(options: FxkmOpenOptionsJs) -> Result<Self> {
            let l1_path_buf = options.l1_path.as_deref().map(PathBuf::from);
            let l2_paths: Vec<PathBuf> = options
                .l2_paths
                .unwrap_or_default()
                .into_iter()
                .map(PathBuf::from)
                .collect();
            let ws_dir_buf = options.workspace_dir.as_deref().map(PathBuf::from);
            let store = FxkmLayeredStore::open_paths(
                l1_path_buf.as_deref(),
                &l2_paths,
                ws_dir_buf.as_deref(),
            )
            .map_err(to_err)?;
            let initial_mirror = if let Some(ref ws) = ws_dir_buf {
                let wal_file = ws.join("l2_5.wal");
                if wal_file.exists() {
                    L25WalOverlay::open(wal_file)
                        .map(|w| WalMirror::from_wal_overlay(&w))
                        .unwrap_or_default()
                } else {
                    WalMirror::default()
                }
            } else {
                WalMirror::default()
            };
            Ok(Self {
                inner: Some(Arc::new(store)),
                meta: StoreSessionMeta {
                    l1_path: l1_path_buf,
                    l2_paths,
                    workspace_dir: ws_dir_buf,
                    wal_mirror: Arc::new(RwLock::new(initial_mirror)),
                },
            })
        }

        fn store(&self) -> Result<&Arc<FxkmLayeredStore>> {
            self.inner
                .as_ref()
                .ok_or_else(|| Error::from_reason("FXKM store is closed"))
        }

        #[napi]
        pub fn close(&mut self) {
            self.inner.take();
        }

        // ---- Synchronous Planner Hot-Path Methods ----

        #[napi]
        pub fn resolve_symbol(&self, text: String) -> Result<Option<FxkmSymbolRefJs>> {
            Ok(self
                .store()?
                .resolve_symbol(&text)
                .map(|(layer, sym_id)| FxkmSymbolRefJs { layer, sym_id }))
        }

        #[napi]
        pub fn is_subtype_of(&self, child: String, ancestor: String) -> Result<bool> {
            Ok(self.store()?.is_subtype_of(&child, &ancestor))
        }

        #[napi]
        pub fn is_subtype_batch(&self, flat_pairs: Vec<String>) -> Result<Vec<bool>> {
            let mut pairs = Vec::with_capacity(flat_pairs.len() / 2);
            let mut iter = flat_pairs.into_iter();
            while let (Some(c), Some(a)) = (iter.next(), iter.next()) {
                pairs.push((c, a));
            }
            Ok(self.store()?.is_subtype_batch(&pairs))
        }

        #[napi]
        pub fn lookup_facts(
            &self,
            predicate: String,
            arg0: Option<String>,
            limit: Option<u32>,
        ) -> Result<Vec<FxkmFactJs>> {
            let rows = self.store()?.lookup_facts(
                &predicate,
                arg0.as_deref(),
                limit.unwrap_or(64) as usize,
            );
            Ok(rows
                .into_iter()
                .map(|f| FxkmFactJs {
                    id: f.id,
                    sem_key_hex: format!("{:016x}", f.sem_key),
                    predicate: f.predicate,
                    arg0: f.arg0,
                    arg1: f.arg1,
                    layer: f.layer,
                    evidence_grade: f.evidence_grade,
                    truth: f.truth,
                    has_extra: f.has_extra,
                    extras_json: f.extras_json,
                })
                .collect())
        }

        #[napi]
        pub fn is_predicate_sparse_or_absent(&self, predicate: String) -> Result<bool> {
            Ok(self.store()?.is_predicate_sparse_or_absent(&predicate))
        }

        #[napi]
        pub fn lookup_facts_for_concept(
            &self,
            concept: String,
            direction: Option<String>,
            predicate: Option<String>,
            limit: Option<u32>,
        ) -> Result<Vec<FxkmFactJs>> {
            let rows = self.store()?.lookup_facts_for_concept(
                &concept,
                direction.as_deref().unwrap_or("both"),
                predicate.as_deref(),
                limit.unwrap_or(64) as usize,
            );
            Ok(rows
                .into_iter()
                .map(|f| FxkmFactJs {
                    id: f.id,
                    sem_key_hex: format!("{:016x}", f.sem_key),
                    predicate: f.predicate,
                    arg0: f.arg0,
                    arg1: f.arg1,
                    layer: f.layer,
                    evidence_grade: f.evidence_grade,
                    truth: f.truth,
                    has_extra: f.has_extra,
                    extras_json: f.extras_json,
                })
                .collect())
        }

        #[napi]
        pub fn lookup_lexicon_by_concept(
            &self,
            concept: String,
            limit: Option<u32>,
        ) -> Result<Vec<FxkmLexiconJs>> {
            let rows = self
                .store()?
                .lookup_lexicon_by_concept(&concept, limit.unwrap_or(64) as usize);
            Ok(rows
                .into_iter()
                .map(|l| FxkmLexiconJs {
                    id: l.id,
                    concept: l.concept,
                    surface_forms: l.surface_forms,
                    polarity: l.polarity,
                    part_of_speech: l.part_of_speech,
                    layer: l.layer,
                    evidence_grade: l.evidence_grade,
                    match_weight: l.match_weight,
                    negates_concepts: l.negates_concepts,
                    synonyms: l.synonyms,
                })
                .collect())
        }

        #[napi]
        pub fn get_all_rules(&self, include_disabled: Option<bool>) -> Result<Vec<FxkmRuleJs>> {
            let rows = self
                .store()?
                .get_all_rules(include_disabled.unwrap_or(false));
            Ok(rows
                .into_iter()
                .map(|r| FxkmRuleJs {
                    id: r.id,
                    rule_id: r.rule_id,
                    name: r.name,
                    kind: r.kind,
                    layer: r.layer,
                    evidence_grade: r.evidence_grade,
                    enabled: r.enabled,
                    body_json: r.body_json,
                })
                .collect())
        }

        #[napi]
        pub fn lookup_lexicon_by_tokens(
            &self,
            tokens: Vec<String>,
            limit_per_token: Option<u32>,
        ) -> Result<serde_json::Value> {
            let map = self
                .store()?
                .lookup_lexicon_by_tokens(&tokens, limit_per_token.unwrap_or(16) as usize);
            serde_json::to_value(map).map_err(|e| Error::from_reason(e.to_string()))
        }

        #[napi]
        pub fn lookup_rules_by_triggers(
            &self,
            goal_preds: Vec<String>,
            when_preds: Vec<String>,
            actions: Vec<String>,
            concepts: Vec<String>,
        ) -> Result<Vec<FxkmRuleJs>> {
            let rows = self
                .store()?
                .lookup_rules_by_triggers(&goal_preds, &when_preds, &actions, &concepts);
            Ok(rows
                .into_iter()
                .map(|r| FxkmRuleJs {
                    id: r.id,
                    rule_id: r.rule_id,
                    name: r.name,
                    kind: r.kind,
                    layer: r.layer,
                    evidence_grade: r.evidence_grade,
                    enabled: r.enabled,
                    body_json: r.body_json,
                })
                .collect())
        }

        #[napi]
        pub fn get_stats(&self) -> Result<FxkmStoreStatsJs> {
            let s = self.store()?.get_stats();
            Ok(FxkmStoreStatsJs {
                layers_mounted: s.layers_mounted as u32,
                l1_syms: s.l1_syms,
                l1_facts: s.l1_facts,
                l1_lexicon: s.l1_lexicon,
                l1_rules: s.l1_rules,
                l1_file_bytes: s.l1_file_bytes as f64,
                l1_format_version: s.l1_format_version,
                l1_digest_hex: s.l1_digest_hex,
                l2_count: s.l2_count as u32,
                l2_digest_hexes: s.l2_digest_hexes,
                l2_layer_stats: s
                    .l2_layer_stats
                    .into_iter()
                    .map(|ls| FxkmLayerFileStatsJs {
                        sym_count: ls.sym_count,
                        fact_count: ls.fact_count,
                        lex_count: ls.lex_count,
                        rule_count: ls.rule_count,
                        file_bytes: ls.file_bytes as f64,
                        digest_hex: ls.digest_hex,
                        format_version: ls.format_version,
                    })
                    .collect(),
                l2_5_base_syms: s.l2_5_base_syms,
                l2_5_base_facts: s.l2_5_base_facts,
                l2_5_base_lexicon: s.l2_5_base_lexicon,
                l2_5_base_rules: s.l2_5_base_rules,
                l2_5_base_file_bytes: s.l2_5_base_file_bytes as f64,
                l2_5_base_digest_hex: s.l2_5_base_digest_hex,
                l2_5_wal_facts: s.l2_5_wal_facts as u32,
                l2_5_wal_lexicon: s.l2_5_wal_lexicon as u32,
                l2_5_wal_rules: s.l2_5_wal_rules as u32,
                l2_5_tombstones: s.l2_5_tombstones as u32,
                l2_5_wal_bytes: s.l2_5_wal_bytes as f64,
                workspace_epoch: s.workspace_epoch as f64,
                total_file_bytes: s.total_file_bytes as f64,
            })
        }

        // ---- Fast Inspector Methods (sync + AsyncTask) ----

        #[napi]
        pub fn search(
            &self,
            query: String,
            limit: Option<u32>,
            offset: Option<u32>,
        ) -> Result<FxkmSearchResponseJs> {
            Ok(convert_search(self.store()?.search(
                &query,
                limit.unwrap_or(25) as usize,
                offset.unwrap_or(0) as usize,
            )))
        }

        #[napi]
        pub fn search_async(
            &self,
            query: String,
            limit: Option<u32>,
            offset: Option<u32>,
        ) -> Result<AsyncTask<SearchTask>> {
            Ok(AsyncTask::new(SearchTask {
                store: self.store()?.clone(),
                query,
                limit: limit.unwrap_or(25) as usize,
                offset: offset.unwrap_or(0) as usize,
            }))
        }

        #[napi]
        pub fn get_landmarks(
            &self,
            limit_concepts: Option<u32>,
            limit_edges: Option<u32>,
        ) -> Result<FxkmLandmarkResponseJs> {
            let r = self.store()?.get_landmarks(
                limit_concepts.unwrap_or(64) as usize,
                limit_edges.unwrap_or(128) as usize,
            );
            Ok(FxkmLandmarkResponseJs {
                nodes: r.nodes.into_iter().map(convert_node).collect(),
                edges: r.edges.into_iter().map(convert_edge).collect(),
                rule_count: r.rule_count as u32,
                elapsed_us: r.elapsed_us,
            })
        }

        #[napi]
        pub fn get_neighborhood(
            &self,
            concept: String,
            hops: Option<u32>,
            limit: Option<u32>,
        ) -> Result<FxkmNeighborhoodResponseJs> {
            let r = self.store()?.get_neighborhood(
                &concept,
                hops.unwrap_or(1) as usize,
                limit.unwrap_or(50) as usize,
            );
            Ok(FxkmNeighborhoodResponseJs {
                center: r.center,
                nodes: r.nodes.into_iter().map(convert_node).collect(),
                edges: r.edges.into_iter().map(convert_edge).collect(),
                elapsed_us: r.elapsed_us,
            })
        }

        #[napi]
        pub fn get_item_detail(&self, typed_id: String) -> Result<Option<FxkmItemDetailJs>> {
            Ok(self.store()?.get_item_detail(&typed_id).map(|d| FxkmItemDetailJs {
                id: d.id,
                kind: d.kind,
                layer: d.layer,
                evidence_grade: d.evidence_grade,
                payload_json: d.payload_json,
                source: d.source,
                license: d.license,
                metadata_json: d.metadata_json,
                incoming: d.incoming.into_iter().map(convert_edge).collect(),
                outgoing: d.outgoing.into_iter().map(convert_edge).collect(),
                elapsed_us: d.elapsed_us,
            }))
        }

        // ---- L2.5 Mutable WAL & Compaction ----

        #[napi]
        pub fn upsert_fact(&self, fact: FxkmFactInput) -> Result<FxkmUpsertResultJs> {
            let grade = EvidenceGrade::from_str_name(&fact.evidence_grade).map_err(to_err)?;
            let truth = fact
                .truth
                .as_deref()
                .map(TruthValue::from_str_name)
                .transpose()
                .map_err(to_err)?
                .unwrap_or(TruthValue::True);
            let extras = fact.extras_json.map(|s| s.into_bytes());
            let (id, sk) = self
                .store()?
                .upsert_fact(
                    fact.predicate.clone(),
                    fact.arg0.clone(),
                    fact.arg1.clone(),
                    grade,
                    truth,
                    extras.clone(),
                    fact.source.unwrap_or_default(),
                    fact.license.unwrap_or_default(),
                    fact.metadata_json.unwrap_or_else(|| "{}".to_owned()),
                )
                .map_err(to_err)?;
            if let Ok(mut m) = self.meta.wal_mirror.write() {
                m.record_upsert_fact(fact.predicate, fact.arg0, fact.arg1, grade, truth, extras, sk);
            }
            Ok(FxkmUpsertResultJs {
                id,
                sem_key_hex: format!("{sk:016x}"),
            })
        }

        #[napi]
        pub fn tombstone_fact(
            &self,
            predicate: String,
            arg0: String,
            arg1: Option<String>,
            extras_json: Option<String>,
        ) -> Result<String> {
            let extras_bytes = extras_json.as_deref().map(|s| s.as_bytes());
            let sk = self
                .store()?
                .tombstone_fact(&predicate, &arg0, arg1.as_deref(), extras_bytes)
                .map_err(to_err)?;
            if let Ok(mut m) = self.meta.wal_mirror.write() {
                m.record_tombstone_fact(&predicate, &arg0, arg1.as_deref(), extras_bytes);
            }
            Ok(format!("{sk:016x}"))
        }

        #[napi]
        pub fn upsert_lexicon(&self, entry: FxkmLexiconInput) -> Result<FxkmUpsertResultJs> {
            let polarity = Polarity::from_str_name(&entry.polarity).map_err(to_err)?;
            let pos = entry
                .part_of_speech
                .as_deref()
                .map(PartOfSpeech::from_str_name)
                .transpose()
                .map_err(to_err)?;
            let grade = EvidenceGrade::from_str_name(&entry.evidence_grade).map_err(to_err)?;
            let mw = entry.match_weight.unwrap_or(1.0);
            let neg = entry.negates_concepts.unwrap_or_default();
            let syn = entry.synonyms.unwrap_or_default();
            let (id, sk) = self
                .store()?
                .upsert_lexicon(
                    entry.concept.clone(),
                    entry.surface_forms.clone(),
                    polarity,
                    pos,
                    grade,
                    mw,
                    neg.clone(),
                    syn.clone(),
                    entry.source.unwrap_or_default(),
                    entry.license.unwrap_or_default(),
                    entry.metadata_json.unwrap_or_else(|| "{}".to_owned()),
                )
                .map_err(to_err)?;
            if let Ok(mut m) = self.meta.wal_mirror.write() {
                m.record_upsert_lexicon(entry.concept, entry.surface_forms, polarity, pos, grade, mw, neg, syn, sk);
            }
            Ok(FxkmUpsertResultJs {
                id,
                sem_key_hex: format!("{sk:016x}"),
            })
        }

        #[napi]
        pub fn tombstone_lexicon(
            &self,
            concept: String,
            primary_surface: String,
            polarity: String,
        ) -> Result<String> {
            let pol = Polarity::from_str_name(&polarity).map_err(to_err)?;
            let sk = self
                .store()?
                .tombstone_lexicon(&concept, &primary_surface, pol)
                .map_err(to_err)?;
            if let Ok(mut m) = self.meta.wal_mirror.write() {
                m.record_tombstone_lexicon(&concept, &primary_surface, pol);
            }
            Ok(format!("{sk:016x}"))
        }

        #[napi]
        pub fn upsert_rule(&self, rule: FxkmRuleInput) -> Result<FxkmUpsertResultJs> {
            let kind = RuleKind::from_str_name(&rule.kind).map_err(to_err)?;
            let grade = EvidenceGrade::from_str_name(&rule.evidence_grade).map_err(to_err)?;
            let enabled = rule.enabled.unwrap_or(true);
            let gp = rule.goal_preds.unwrap_or_default();
            let wp = rule.when_preds.unwrap_or_default();
            let act = rule.actions.unwrap_or_default();
            let con = rule.concepts.unwrap_or_default();
            let body_bytes = rule.body_json.into_bytes();
            let (id, sk) = self
                .store()?
                .upsert_rule(
                    rule.rule_id.clone(),
                    rule.name.clone(),
                    kind,
                    grade,
                    enabled,
                    gp.clone(),
                    wp.clone(),
                    act.clone(),
                    con.clone(),
                    body_bytes.clone(),
                    rule.source.unwrap_or_default(),
                    rule.license.unwrap_or_default(),
                )
                .map_err(to_err)?;
            if let Ok(mut m) = self.meta.wal_mirror.write() {
                m.record_upsert_rule(rule.rule_id, rule.name, kind, grade, enabled, gp, wp, act, con, body_bytes, sk);
            }
            Ok(FxkmUpsertResultJs {
                id,
                sem_key_hex: format!("{sk:016x}"),
            })
        }

        #[napi]
        pub fn tombstone_rule(&self, rule_id: String) -> Result<String> {
            let sk = self.store()?.tombstone_rule(&rule_id).map_err(to_err)?;
            if let Ok(mut m) = self.meta.wal_mirror.write() {
                m.record_tombstone_rule(&rule_id);
            }
            Ok(format!("{sk:016x}"))
        }

        #[napi]
        pub fn compact_l2_5(&self) -> Result<String> {
            let path = self.store()?.compact_l2_5().map_err(to_err)?;
            if let Ok(mut m) = self.meta.wal_mirror.write() {
                m.bump_compacted();
            }
            Ok(path)
        }
    }

    /// Zero-copy binary decision session wrapping `FxkmRuntimeSession` over `napi-rs`.
    #[napi]
    pub struct FxkmSessionHandle {
        inner: Option<FxkmRuntimeSession>,
    }

    #[napi]
    impl FxkmSessionHandle {
        #[napi(factory)]
        pub fn open(store: &FxkmStoreHandle, enable_speculative: Option<bool>) -> Result<Self> {
            if store.inner.is_none() {
                return Err(Error::from_reason("FXKM store is closed"));
            }
            let sess = FxkmRuntimeSession::open_with_wal_mirror(
                store.meta.l1_path.as_deref(),
                &store.meta.l2_paths,
                store.meta.workspace_dir.as_deref(),
                store.meta.wal_mirror.clone(),
                enable_speculative.unwrap_or(false),
            )
            .map_err(to_err)?;
            Ok(Self { inner: Some(sess) })
        }

        fn sess_mut(&mut self) -> Result<&mut FxkmRuntimeSession> {
            self.inner
                .as_mut()
                .ok_or_else(|| Error::from_reason("FXKM session is closed"))
        }

        fn sess_ref(&self) -> Result<&FxkmRuntimeSession> {
            self.inner
                .as_ref()
                .ok_or_else(|| Error::from_reason("FXKM session is closed"))
        }

        #[napi]
        pub fn register_environment(&mut self, env_bin: Uint8Array) -> Result<u32> {
            let h = self
                .sess_mut()?
                .register_environment_bin(env_bin.as_ref())
                .map_err(to_err)?;
            Ok(u32::from(h))
        }

        #[napi]
        pub fn register_goal(&mut self, goal_bin: Uint8Array) -> Result<u32> {
            self.sess_mut()?
                .register_goal_bin(goal_bin.as_ref())
                .map_err(to_err)
        }

        #[napi]
        pub fn decide_step(&mut self, delta_buf: Uint8Array) -> Result<Buffer> {
            let slice = self
                .sess_mut()?
                .decide_step_delta_bytes(delta_buf.as_ref())
                .map_err(to_err)?;
            Ok(Buffer::from(slice))
        }

        #[napi]
        pub fn checkpoint(&mut self) -> Result<u32> {
            Ok(self.sess_mut()?.checkpoint_id())
        }

        #[napi]
        pub fn rollback(&mut self, cp: u32) -> Result<()> {
            self.sess_mut()?.rollback_id(cp).map_err(to_err)
        }

        #[napi]
        pub fn record_action_attempt(&mut self, goal_handle: u32, action_key: String) -> Result<()> {
            self.sess_mut()?.record_action_attempt(goal_handle, &action_key);
            Ok(())
        }

        #[napi]
        pub fn set_predicate_incomplete(&mut self, predicate: String, incomplete: bool) -> Result<()> {
            self.sess_mut()?.set_predicate_incomplete(&predicate, incomplete);
            Ok(())
        }

        #[napi]
        pub fn warm_hot_set(&self, include_all_data: Option<bool>) -> Result<u32> {
            let reports = self.sess_ref()?.warm_hot_set(include_all_data.unwrap_or(false));
            Ok(reports.len() as u32)
        }

        #[napi]
        pub fn get_session_stats(&self) -> Result<FxkmSessionStatsJs> {
            let s = self.sess_ref()?.stats();
            Ok(FxkmSessionStatsJs {
                l1_syms: s.l1_syms,
                l1_facts: s.l1_facts,
                l1_lexicon: s.l1_lexicon,
                l1_rules: s.l1_rules,
                l2_count: s.l2_count as u32,
                compiled_rules: s.compiled_rules as u32,
                l2_5_facts: s.l25_facts as u32,
                l2_5_tombstones: s.l25_tombstones as u32,
                sym_cache_len: s.sym_cache_len as u32,
                sym_cache_hits: s.sym_cache_hits as f64,
                sym_cache_misses: s.sym_cache_misses as f64,
                has_s10_mmap: s.has_s10_mmap,
            })
        }

        #[napi]
        pub fn close(&mut self) {
            self.inner.take();
        }
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::PathBuf;

    use crate::builder::{
        BuildOptions, RawFactInput, RawLexiconInput, RawRuleInput, StreamingBuilder,
    };
    use crate::format::{
        EvidenceGrade, KnowledgeLayer, PartOfSpeech, Polarity, RecordKind, RuleKind, TruthValue,
    };
    use crate::layered::FxkmLayeredStore;
    use crate::reader::FxkmFile;

    fn temp_test_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("fxkm-unit-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn roundtrip_all_nine_sections_and_cycle_oracle() {
        let dir = temp_test_dir("sections");
        let fxkm_path = dir.join("l1.fxkm");

        let mut builder = StreamingBuilder::new(BuildOptions {
            layer: KnowledgeLayer::L1Global,
            with_trigram: true,
            with_provenance: true,
            scratch_dir: Some(dir.clone()),
            ..BuildOptions::default()
        })
        .unwrap();

        // Multi-parent DAG + explicit cycle (alpha <-> beta)
        let facts = [
            ("is_a", "widget_item", "control_node", TruthValue::True),
            ("is_a", "widget_item", "input_node", TruthValue::True),
            ("is_a", "control_node", "entity", TruthValue::True),
            ("is_a", "input_node", "entity", TruthValue::True),
            ("is_a", "alpha", "beta", TruthValue::True),
            ("is_a", "beta", "alpha", TruthValue::True),
            ("is_a", "beta", "entity", TruthValue::True),
            ("used_for", "widget_item", "entering_data", TruthValue::True),
            ("negates", "disabled_state", "enabled_state", TruthValue::False),
        ];
        for (p, a0, a1, truth) in facts {
            builder
                .push_fact(&RawFactInput {
                    predicate: p.to_owned(),
                    arg0: a0.to_owned(),
                    arg1: Some(a1.to_owned()),
                    layer: KnowledgeLayer::L1Global,
                    grade: EvidenceGrade::Validated,
                    truth,
                    extras: None,
                    source: "unit_suite".to_owned(),
                    license: "Apache-2.0".to_owned(),
                    metadata_json: "{\"ok\":true}".to_owned(),
                })
                .unwrap();
        }
        builder
            .push_lexicon(&RawLexiconInput {
                concept: "widget_item".to_owned(),
                surface_forms: vec!["entering box".to_owned(), "field".to_owned()],
                polarity: Polarity::Positive,
                pos: Some(PartOfSpeech::Noun),
                layer: KnowledgeLayer::L1Global,
                grade: EvidenceGrade::ObservedFact,
                weight_q8: 240,
                negates: vec!["disabled_state".to_owned()],
                synonyms: vec!["control".to_owned()],
                source: "unit_lex".to_owned(),
                license: "CC0-1.0".to_owned(),
                metadata_json: "{}".to_owned(),
            })
            .unwrap();
        builder
            .push_rule(&RawRuleInput {
                rule_id: "r_enter".to_owned(),
                name: "Enter value rule".to_owned(),
                kind: RuleKind::Transition,
                layer: KnowledgeLayer::L1Global,
                grade: EvidenceGrade::Promoted,
                enabled: true,
                goal_preds: vec!["has_value".to_owned()],
                when_preds: vec!["is_a".to_owned()],
                actions: vec!["set_value".to_owned()],
                concepts: vec!["widget_item".to_owned()],
                body_json: br#"{"kind":"transition","id":"r_enter"}"#.to_vec(),
                source: "unit_rules".to_owned(),
                license: "Apache-2.0".to_owned(),
                metadata_json: "{}".to_owned(),
            })
            .unwrap();

        let summary = builder.finish(&fxkm_path).unwrap();
        assert_eq!(summary.fact_count, 9);
        assert_eq!(summary.lex_count, 1);
        assert_eq!(summary.rule_count, 1);
        assert_eq!(summary.taxonomy.nontrivial_sccs, 1);
        assert_eq!(summary.taxonomy.largest_scc_size, 2);

        // Verify raw mmap file integrity & section alignment
        let raw = FxkmFile::open(&fxkm_path).unwrap();
        raw.verify_all_checksums().unwrap();
        assert!(raw.dict().is_sorted());
        for entry in raw.section_entries() {
            assert_eq!(entry.offset % 4096, 0, "section {} not 4KB-aligned", entry.kind);
        }
        // Cold provenance frame decode check
        let prov = raw.get_provenance(RecordKind::Fact, 0).unwrap();
        assert_eq!(prov.source, "unit_suite");
        assert_eq!(prov.license, "Apache-2.0");
        drop(raw);

        // Layered store checks
        let ws_dir = dir.join("ws");
        let store = FxkmLayeredStore::open_paths(Some(&fxkm_path), &[], Some(&ws_dir)).unwrap();
        assert!(store.is_subtype_of("widget_item", "entity"));
        assert!(store.is_subtype_of("widget_item", "input_node"));
        assert!(store.is_subtype_of("alpha", "beta"));
        assert!(store.is_subtype_of("beta", "alpha"));
        assert!(store.is_subtype_of("alpha", "entity"));
        assert!(!store.is_subtype_of("entity", "widget_item"));
        assert!(!store.is_subtype_of("enabled_state", "disabled_state"));

        // Exact, prefix, token, bounded trigram (`*ing*`) search
        assert_eq!(store.search("widget_item", 10, 0).hits[0].label, "widget_item");
        assert!(store
            .search("widget*", 10, 0)
            .hits
            .iter()
            .any(|h| h.label == "widget_item"));
        assert!(store
            .search("entering", 10, 0)
            .hits
            .iter()
            .any(|h| h.label == "entering_data"));
        assert!(store
            .search("*ing*", 10, 0)
            .hits
            .iter()
            .any(|h| h.label == "entering_data"));

        // Landmarks, rules, lexicon, typed ID item detail
        assert!(!store.get_landmarks(16, 32).nodes.is_empty());
        let rules = store.lookup_rules_by_triggers(&[], &[], &["set_value".to_owned()], &[]);
        assert_eq!(rules.len(), 1);
        assert_eq!(rules[0].rule_id, "r_enter");
        let lex = store.lookup_lexicon_by_tokens(&["entering".to_owned()], 8);
        assert_eq!(lex["entering"].len(), 1);
        assert_eq!(lex["entering"][0].concept, "widget_item");
        let detail = store.get_item_detail("l1:f:0").unwrap();
        assert_eq!(detail.source.as_deref(), Some("unit_suite"));

        // L2.5 upsert override + tombstone + compaction + reopen check
        store
            .upsert_fact(
                "used_for".to_owned(),
                "widget_item".to_owned(),
                Some("entering_data".to_owned()),
                EvidenceGrade::ObservedFact,
                TruthValue::False,
                None,
                "ws_override".to_owned(),
                "Apache-2.0".to_owned(),
                "{}".to_owned(),
            )
            .unwrap();
        let merged = store.lookup_facts("used_for", Some("widget_item"), 10);
        assert_eq!(merged.len(), 1);
        assert_eq!(merged[0].layer, "l2_5_workspace");
        assert_eq!(merged[0].truth, "false");

        store
            .tombstone_fact("is_a", "widget_item", Some("input_node"), None)
            .unwrap();
        assert!(store.is_subtype_of("widget_item", "control_node"));
        assert!(!store.is_subtype_of("widget_item", "input_node"));

        let compacted = store.compact_l2_5().unwrap();
        assert!(PathBuf::from(&compacted).exists());
        drop(store);

        // Reopen and verify compacted base + preserved L1 tombstone survived!
        let reopened = FxkmLayeredStore::open_paths(Some(&fxkm_path), &[], Some(&ws_dir)).unwrap();
        let merged2 = reopened.lookup_facts("used_for", Some("widget_item"), 10);
        assert_eq!(merged2.len(), 1);
        assert_eq!(merged2[0].truth, "false");
        assert!(!reopened.is_subtype_of("widget_item", "input_node"));
        drop(reopened);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn external_merge_sort_spills_symbol_runs_cleanly() {
        let dir = temp_test_dir("spill");
        let fxkm_path = dir.join("spill.fxkm");
        let mut builder = StreamingBuilder::new(BuildOptions {
            layer: KnowledgeLayer::L1Global,
            with_trigram: true,
            with_provenance: false,
            mem_budget_bytes: 1024, // forces tiny spill runs!
            scratch_dir: Some(dir.clone()),
            ..BuildOptions::default()
        })
        .unwrap();

        for i in 0..1000u32 {
            builder
                .push_fact(&RawFactInput {
                    predicate: "rel".to_owned(),
                    arg0: format!("node_{:04}", i),
                    arg1: Some(format!("target_{:04}", i % 50)),
                    layer: KnowledgeLayer::L1Global,
                    grade: EvidenceGrade::Hypothesis,
                    truth: TruthValue::True,
                    extras: None,
                    source: String::new(),
                    license: String::new(),
                    metadata_json: String::new(),
                })
                .unwrap();
        }
        let s = builder.finish(&fxkm_path).unwrap();
        assert_eq!(s.fact_count, 1000);
        let raw = FxkmFile::open(&fxkm_path).unwrap();
        assert!(raw.dict().is_sorted());
        assert!(raw.dict().lookup("node_0500").is_some());
        assert!(raw.dict().lookup("target_0049").is_some());
        drop(raw);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn v2_compact_encoding_hubs_duplicates_codebook_and_all_pass_spilling() {
        let dir = temp_test_dir("v2-stress");
        let fxkm_path = dir.join("v2_stress.fxkm");
        let mut builder = StreamingBuilder::new(BuildOptions {
            layer: KnowledgeLayer::L1Global,
            with_trigram: true,
            with_provenance: true,
            mem_budget_bytes: 64 * 1024, // forces multi-run spilling in ALL passes!
            scratch_dir: Some(dir.clone()),
            ..BuildOptions::default()
        })
        .unwrap();

        // 1. Mega-hub `super_hub` with 320 outgoing and 320 incoming edges across predicates
        //    (exercises chunk skip directories >64, `hub_seq_index` >256, `hub_topk` >256).
        let mut hub_out_seqs = Vec::new();
        for i in 0..320u32 {
            let pred = match i % 3 {
                0 => "is_a",
                1 => "used_for",
                _ => "rel_aux",
            };
            let target = format!("item_{:04}", i);
            let seq = builder
                .push_fact(&RawFactInput {
                    predicate: pred.to_owned(),
                    arg0: "super_hub".to_owned(),
                    arg1: Some(target.clone()),
                    layer: KnowledgeLayer::L1Global,
                    grade: EvidenceGrade::from_u8((i % 5) as u8),
                    truth: if i % 17 == 0 {
                        TruthValue::False
                    } else {
                        TruthValue::True
                    },
                    extras: if i % 19 == 0 {
                        Some(format!("{{\"i\":{i}}}").into_bytes())
                    } else {
                        None
                    },
                    source: "hub_out".to_owned(),
                    license: "Apache-2.0".to_owned(),
                    metadata_json: format!("{{\"i\":{i}}}"),
                })
                .unwrap();
            hub_out_seqs.push((seq, pred, target));

            builder
                .push_fact(&RawFactInput {
                    predicate: pred.to_owned(),
                    arg0: format!("src_{:04}", i),
                    arg1: Some("super_hub".to_owned()),
                    layer: KnowledgeLayer::L1Global,
                    grade: EvidenceGrade::Validated,
                    truth: TruthValue::True,
                    extras: None,
                    source: "hub_in".to_owned(),
                    license: "Apache-2.0".to_owned(),
                    metadata_json: "{}".to_owned(),
                })
                .unwrap();
        }

        // 2. Duplicate `(arg0, pred, arg1)` facts with distinct `extras` and `seq`.
        let dup_seq_a = builder
            .push_fact(&RawFactInput {
                predicate: "dup_rel".to_owned(),
                arg0: "super_hub".to_owned(),
                arg1: Some("item_0001".to_owned()),
                layer: KnowledgeLayer::L1Global,
                grade: EvidenceGrade::Corroborated,
                truth: TruthValue::True,
                extras: Some(b"{\"v\":1}".to_vec()),
                source: "dup_a".to_owned(),
                license: "CC0-1.0".to_owned(),
                metadata_json: "{}".to_owned(),
            })
            .unwrap();
        let dup_seq_b = builder
            .push_fact(&RawFactInput {
                predicate: "dup_rel".to_owned(),
                arg0: "super_hub".to_owned(),
                arg1: Some("item_0001".to_owned()),
                layer: KnowledgeLayer::L1Global,
                grade: EvidenceGrade::ObservedFact,
                truth: TruthValue::True,
                extras: Some(b"{\"v\":2}".to_vec()),
                source: "dup_b".to_owned(),
                license: "CC0-1.0".to_owned(),
                metadata_json: "{}".to_owned(),
            })
            .unwrap();

        // 3. Arity-1 fact (`arg1 = None`).
        let unary_seq = builder
            .push_fact(&RawFactInput {
                predicate: "is_terminal".to_owned(),
                arg0: "item_0002".to_owned(),
                arg1: None,
                layer: KnowledgeLayer::L1Global,
                grade: EvidenceGrade::ObservedFact,
                truth: TruthValue::True,
                extras: None,
                source: "unary".to_owned(),
                license: "CC0-1.0".to_owned(),
                metadata_json: "{}".to_owned(),
            })
            .unwrap();

        // 4. Dense predicate (>4096 facts) verifying `NONE_U32` sentinel.
        for i in 0..4100u32 {
            builder
                .push_fact(&RawFactInput {
                    predicate: "dense_pred".to_owned(),
                    arg0: format!("d_{:04}", i),
                    arg1: Some(format!("t_{:03}", i % 500)),
                    layer: KnowledgeLayer::L1Global,
                    grade: EvidenceGrade::Hypothesis,
                    truth: TruthValue::True,
                    extras: None,
                    source: "dense".to_owned(),
                    license: "CC0-1.0".to_owned(),
                    metadata_json: "{}".to_owned(),
                })
                .unwrap();
        }

        // 5. Lexicon entries testing codebook multi-word, uppercase, punctuation, Unicode,
        //    negates, synonyms, >6 surface forms, and >64 entries for one token (tail varints!).
        for i in 0..100u32 {
            builder
                .push_lexicon(&RawLexiconInput {
                    concept: format!("item_{:04}", i),
                    surface_forms: if i == 0 {
                        vec![
                            "confirm action".to_owned(),
                            "Confirm Action!".to_owned(),
                            "café menu".to_owned(),
                            "sf4".to_owned(),
                            "sf5".to_owned(),
                            "sf6".to_owned(),
                            "sf7".to_owned(),
                            "sf8".to_owned(),
                        ]
                    } else {
                        vec![format!("confirm entry_{i}"), "confirm action".to_owned()]
                    },
                    polarity: if i % 5 == 0 {
                        Polarity::Negative
                    } else {
                        Polarity::Positive
                    },
                    pos: if i == 1 {
                        None
                    } else {
                        Some(PartOfSpeech::from_u8((i % 6) as u8).unwrap())
                    },
                    layer: if i == 2 {
                        KnowledgeLayer::L2Environment
                    } else {
                        KnowledgeLayer::L1Global
                    },
                    grade: EvidenceGrade::from_u8((i % 8) as u8),
                    weight_q8: (150 + (i % 106)) as u8,
                    negates: if i == 0 {
                        vec!["cancel".to_owned()]
                    } else {
                        Vec::new()
                    },
                    synonyms: if i == 0 {
                        vec!["apply now".to_owned()]
                    } else {
                        Vec::new()
                    },
                    source: "lex_v2".to_owned(),
                    license: "CC-BY-4.0".to_owned(),
                    metadata_json: "{}".to_owned(),
                })
                .unwrap();
        }

        let summary = builder.finish(&fxkm_path).unwrap();
        assert_eq!(summary.rule_count, 0);

        let raw = FxkmFile::open(&fxkm_path).unwrap();
        raw.verify_all_checksums().unwrap();
        assert_eq!(raw.header.format_version, 2);

        let dict = raw.dict();
        let fv = raw.facts();
        let lv = raw.lexicon();

        // Verify dense predicate returns `None` (NOT `Some(0)`)!
        let dense_id = dict.lookup("dense_pred").unwrap();
        assert_eq!(fv.sparse_pred_count(dense_id), None);
        let dup_id = dict.lookup("dup_rel").unwrap();
        assert_eq!(fv.sparse_pred_count(dup_id), Some(2));

        // Verify mega-hub `get_by_seq` via `hub_seq_index` for every single pushed hub edge.
        for (seq, pred, target) in &hub_out_seqs {
            let e = fv.get_by_seq(*seq).expect("missing hub seq");
            assert_eq!(dict.get(e.arg0).as_deref(), Some("super_hub"));
            assert_eq!(dict.get(e.pred).as_deref(), Some(*pred));
            assert_eq!(dict.get(e.arg1).as_deref(), Some(target.as_str()));
        }

        // Verify unary fact.
        let ue = fv.get_by_seq(unary_seq).unwrap();
        assert_eq!(ue.arg1, crate::format::NONE_U32);
        assert_eq!(dict.get(ue.arg0).as_deref(), Some("item_0002"));

        // Verify duplicate `(super_hub, dup_rel, item_0001)` edges resolve EXACT distinct `seq`s via `CSR-In`!
        let item1_id = dict.lookup("item_0001").unwrap();
        let dup_in = fv.lookup_in(item1_id, Some(dup_id), 10);
        assert_eq!(dup_in.len(), 2);
        assert_eq!(dup_in[0].seq, dup_seq_a);
        assert_eq!(dup_in[1].seq, dup_seq_b);
        assert_eq!(fv.get_extras(dup_seq_a), Some(b"{\"v\":1}".as_slice()));
        assert_eq!(fv.get_extras(dup_seq_b), Some(b"{\"v\":2}".as_slice()));

        // Verify mega-hub `lookup_out(super_hub, Some(used_for))` returns all ~107 edges.
        let hub_id = dict.lookup("super_hub").unwrap();
        let uf_id = dict.lookup("used_for").unwrap();
        let hub_uf = fv.lookup_out(hub_id, Some(uf_id), 500);
        assert_eq!(hub_uf.len(), 107);
        // Verify mega-hub `lookup_in(super_hub, None)` serves top-64 head directly.
        let hub_in_topk = fv.lookup_in(hub_id, None, 64);
        assert_eq!(hub_in_topk.len(), 64);
        // Verify mega-hub `lookup_in(super_hub, Some(used_for))` resolves all incoming edges.
        let hub_in_uf = fv.lookup_in(hub_id, Some(uf_id), 500);
        assert_eq!(hub_in_uf.len(), 107);

        // Verify lexicon lossless round-trip for entry 0, None pos (1), custom layer (2), and tail (>64).
        let l0 = lv.get_by_seq(0).unwrap();
        assert_eq!(l0.surface_forms.len(), 8);
        assert_eq!(l0.surface_forms[0], "confirm action");
        assert_eq!(l0.surface_forms[1], "Confirm Action!");
        assert_eq!(l0.surface_forms[2], "café menu");
        assert_eq!(l0.surface_forms[7], "sf8");
        assert_eq!(l0.negates, vec!["cancel".to_owned()]);
        assert_eq!(l0.synonyms, vec!["apply now".to_owned()]);
        let l1 = lv.get_by_seq(1).unwrap();
        assert_eq!(l1.pos, None);
        let l2 = lv.get_by_seq(2).unwrap();
        assert_eq!(l2.layer, KnowledgeLayer::L2Environment);
        let tok_hits = lv.lookup_by_token("confirm", 100);
        assert_eq!(tok_hits.len(), 100);
        let mut sorted_weights: Vec<u8> = tok_hits.iter().take(64).map(|h| h.weight_q8).collect();
        let mut expected_sorted = sorted_weights.clone();
        expected_sorted.sort_unstable_by(|a, b| b.cmp(a));
        assert_eq!(sorted_weights, expected_sorted);
        sorted_weights.clear();

        drop(raw);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn v2_taxonomy_matches_brute_force_reachability_on_dag_with_cycles_and_leaves() {
        use crate::taxonomy::build_taxonomy_section;
        use crate::taxonomy::TaxonomyView;
        use std::collections::VecDeque;

        let n = 80usize;
        let mut edges: Vec<(u32, u32)> = Vec::new();
        // Build multi-parent DAG with single-parent leaves, multi-parent leaves, and 2 cycles!
        for i in 1..40u32 {
            edges.push((i, i / 2));
            if i % 3 == 0 && i > 3 {
                edges.push((i, (i / 3) - 1));
            }
        }
        // Single-parent leaves (40..60)
        for i in 40..60u32 {
            edges.push((i, i - 25));
        }
        // Multi-parent leaves (60..72)
        for i in 60..72u32 {
            edges.push((i, i - 50));
            edges.push((i, i - 35));
        }
        // Non-trivial cycle inside Core (10 -> 11 -> 12 -> 10) + isolated leaf cycle (72 <-> 73)
        edges.push((10, 11));
        edges.push((11, 12));
        edges.push((12, 10));
        edges.push((72, 73));
        edges.push((73, 72));
        // Node 74 attaches to leaf cycle (making 72/73 Core!)
        edges.push((74, 72));
        // Nodes 75..80 are disconnected (not in taxonomy)

        let (bytes, diag) = build_taxonomy_section(n, &edges);
        assert_eq!(diag.nontrivial_sccs, 2);
        let view = TaxonomyView::open(&bytes).unwrap();

        // Brute-force BFS ground truth for all 80x80 pairs!
        let mut adj = vec![Vec::new(); n];
        for &(c, p) in &edges {
            adj[c as usize].push(p as usize);
        }
        for u in 0..n {
            let mut seen = vec![false; n];
            let mut q = VecDeque::new();
            seen[u] = true;
            q.push_back(u);
            while let Some(cur) = q.pop_front() {
                for &nxt in &adj[cur] {
                    if !seen[nxt] {
                        seen[nxt] = true;
                        q.push_back(nxt);
                    }
                }
            }
            for v in 0..n {
                assert_eq!(
                    view.is_subtype_of(u as u32, v as u32),
                    seen[v],
                    "mismatch for ({u}, {v})"
                );
            }
        }
    }
}
