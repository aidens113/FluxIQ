//! `@fluxiq/fxkm` — Zero-copy `mmap` billion-scale symbolic model database engine.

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
pub mod summary;
pub mod synth;
pub mod taxonomy;
pub mod wal;

#[cfg(feature = "napi-bindings")]
mod napi_api {
    use std::path::{Path, PathBuf};
    use std::sync::{Arc, Mutex};

    use napi::bindgen_prelude::*;
    use napi_derive::napi;

    use crate::builder::{
        BuildOptions, RawFactInput, RawLexiconInput, RawRuleInput, StreamingBuilder,
    };
    use crate::format::{
        EvidenceGrade, KnowledgeLayer, PartOfSpeech, Polarity, RuleKind, TruthValue,
    };
    use crate::layered::FxkmLayeredStore;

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
    pub struct FxkmStoreStatsJs {
        pub layers_mounted: u32,
        pub l1_syms: u32,
        pub l1_facts: u32,
        pub l1_lexicon: u32,
        pub l1_rules: u32,
        pub l1_digest_hex: String,
        pub l2_count: u32,
        pub l2_digest_hexes: Vec<String>,
        pub l2_5_base_facts: u32,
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

    #[napi]
    pub struct FxkmStoreHandle {
        inner: Option<Arc<FxkmLayeredStore>>,
    }

    #[napi]
    impl FxkmStoreHandle {
        #[napi(factory)]
        pub fn open(options: FxkmOpenOptionsJs) -> Result<Self> {
            let l1_path = options.l1_path.as_deref().map(Path::new);
            let l2_paths: Vec<PathBuf> = options
                .l2_paths
                .unwrap_or_default()
                .into_iter()
                .map(PathBuf::from)
                .collect();
            let ws_dir = options.workspace_dir.as_deref().map(Path::new);
            let store = FxkmLayeredStore::open_paths(l1_path, &l2_paths, ws_dir).map_err(to_err)?;
            Ok(Self {
                inner: Some(Arc::new(store)),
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
                l1_digest_hex: s.l1_digest_hex,
                l2_count: s.l2_count as u32,
                l2_digest_hexes: s.l2_digest_hexes,
                l2_5_base_facts: s.l2_5_base_facts,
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
            let (id, sk) = self
                .store()?
                .upsert_fact(
                    fact.predicate,
                    fact.arg0,
                    fact.arg1,
                    grade,
                    truth,
                    fact.extras_json.map(|s| s.into_bytes()),
                    fact.source.unwrap_or_default(),
                    fact.license.unwrap_or_default(),
                    fact.metadata_json.unwrap_or_else(|| "{}".to_owned()),
                )
                .map_err(to_err)?;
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
            let sk = self
                .store()?
                .tombstone_fact(
                    &predicate,
                    &arg0,
                    arg1.as_deref(),
                    extras_json.as_deref().map(|s| s.as_bytes()),
                )
                .map_err(to_err)?;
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
            let (id, sk) = self
                .store()?
                .upsert_lexicon(
                    entry.concept,
                    entry.surface_forms,
                    polarity,
                    pos,
                    grade,
                    entry.match_weight.unwrap_or(1.0),
                    entry.negates_concepts.unwrap_or_default(),
                    entry.synonyms.unwrap_or_default(),
                    entry.source.unwrap_or_default(),
                    entry.license.unwrap_or_default(),
                    entry.metadata_json.unwrap_or_else(|| "{}".to_owned()),
                )
                .map_err(to_err)?;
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
            Ok(format!("{sk:016x}"))
        }

        #[napi]
        pub fn upsert_rule(&self, rule: FxkmRuleInput) -> Result<FxkmUpsertResultJs> {
            let kind = RuleKind::from_str_name(&rule.kind).map_err(to_err)?;
            let grade = EvidenceGrade::from_str_name(&rule.evidence_grade).map_err(to_err)?;
            let (id, sk) = self
                .store()?
                .upsert_rule(
                    rule.rule_id,
                    rule.name,
                    kind,
                    grade,
                    rule.enabled.unwrap_or(true),
                    rule.goal_preds.unwrap_or_default(),
                    rule.when_preds.unwrap_or_default(),
                    rule.actions.unwrap_or_default(),
                    rule.concepts.unwrap_or_default(),
                    rule.body_json.into_bytes(),
                    rule.source.unwrap_or_default(),
                    rule.license.unwrap_or_default(),
                )
                .map_err(to_err)?;
            Ok(FxkmUpsertResultJs {
                id,
                sem_key_hex: format!("{sk:016x}"),
            })
        }

        #[napi]
        pub fn tombstone_rule(&self, rule_id: String) -> Result<String> {
            let sk = self.store()?.tombstone_rule(&rule_id).map_err(to_err)?;
            Ok(format!("{sk:016x}"))
        }

        #[napi]
        pub fn compact_l2_5(&self) -> Result<String> {
            self.store()?.compact_l2_5().map_err(to_err)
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
        for entry in raw.sections.values() {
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
}
