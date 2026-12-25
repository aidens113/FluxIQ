//! Streaming bounded-RAM external merge-sort builder for 4 KB-aligned immutable `.fxkm` v1 files.
//! Spills sorted symbol runs to scratch files during Pass 1, k-way merges unique symbols into `[S1]`,
//! then resolves Pass 2 strings directly via the mapped `[S1]` MPHF with zero giant `HashMap`.

use std::cmp::Reverse;
use std::collections::BinaryHeap;
use std::fs::{self, File};
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering as AtomicOrdering};

use memmap2::Mmap;
use sha2::{Digest, Sha256};

use crate::dict::{build_dict_section, DictView};
use crate::facts::{build_facts_section, FactBuildRecord};
use crate::format::{
    align_up_u64, cmp_symbol_order, EvidenceGrade, FxkmHeader, KnowledgeLayer, PartOfSpeech,
    Polarity, RuleKind, SectionDirEntry, TruthValue, FLAG_CYCLES_QUARANTINED, FLAG_HAS_PROVENANCE,
    FLAG_HAS_TRIGRAM, FXKM_DIR_ENTRY_SIZE, FXKM_DIR_HEADER_SIZE, FXKM_FORMAT_VERSION,
    FXKM_HEADER_SIZE, FXKM_PAGE_ALIGN, FXKM_TRAILER_MAGIC, NONE_U32, SECTION_DICT,
    SECTION_FACTS_CSR, SECTION_LEXICON_CSR, SECTION_PROVENANCE, SECTION_RULES, SECTION_SUMMARY,
    SECTION_TAXONOMY, SECTION_TRIGRAM_INDEX, SECTION_WORD_INDEX, TRIGRAM_MAX_TAIL,
};
use crate::inverted::{build_trigram_index_section, build_word_index_section};
use crate::lexicon::{build_lexicon_section, LexiconBuildRecord};
use crate::provenance::{build_provenance_section, ProvenanceRecord};
use crate::rules::{build_rules_section, RuleRecord};
use crate::summary::{
    build_summary_section, compute_importance, ConceptSummary, LandmarkEdge, LandmarkNode,
    LandmarkSnapshot,
};
use crate::taxonomy::{build_taxonomy_section, TaxonomyDiagnostics};

static SCRATCH_COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone)]
pub struct BuildOptions {
    pub layer: KnowledgeLayer,
    pub with_trigram: bool,
    pub with_provenance: bool,
    pub trigram_max_tail: usize,
    pub mem_budget_bytes: usize,
    pub scratch_dir: Option<PathBuf>,
    pub landmark_node_limit: usize,
    pub landmark_edge_limit: usize,
    pub cycles_quarantined: bool,
}

impl Default for BuildOptions {
    fn default() -> Self {
        Self {
            layer: KnowledgeLayer::L1Global,
            with_trigram: true,
            with_provenance: true,
            trigram_max_tail: TRIGRAM_MAX_TAIL,
            mem_budget_bytes: 512 * 1024 * 1024,
            scratch_dir: None,
            landmark_node_limit: 128,
            landmark_edge_limit: 512,
            cycles_quarantined: false,
        }
    }
}

#[derive(Debug, Clone)]
pub struct BuildSummary {
    pub file_size: u64,
    pub sym_count: u32,
    pub fact_count: u32,
    pub lex_count: u32,
    pub rule_count: u32,
    pub build_digest: [u8; 32],
    pub taxonomy: TaxonomyDiagnostics,
    pub section_sizes: Vec<(u32, u64)>,
}

#[derive(Debug, Clone)]
pub struct RawFactInput {
    pub predicate: String,
    pub arg0: String,
    pub arg1: Option<String>,
    pub layer: KnowledgeLayer,
    pub grade: EvidenceGrade,
    pub truth: TruthValue,
    pub extras: Option<Vec<u8>>,
    pub source: String,
    pub license: String,
    pub metadata_json: String,
}

#[derive(Debug, Clone)]
pub struct RawLexiconInput {
    pub concept: String,
    pub surface_forms: Vec<String>,
    pub polarity: Polarity,
    pub pos: Option<PartOfSpeech>,
    pub layer: KnowledgeLayer,
    pub grade: EvidenceGrade,
    pub weight_q8: u8,
    pub negates: Vec<String>,
    pub synonyms: Vec<String>,
    pub source: String,
    pub license: String,
    pub metadata_json: String,
}

#[derive(Debug, Clone)]
pub struct RawRuleInput {
    pub rule_id: String,
    pub name: String,
    pub kind: RuleKind,
    pub layer: KnowledgeLayer,
    pub grade: EvidenceGrade,
    pub enabled: bool,
    pub goal_preds: Vec<String>,
    pub when_preds: Vec<String>,
    pub actions: Vec<String>,
    pub concepts: Vec<String>,
    pub body_json: Vec<u8>,
    pub source: String,
    pub license: String,
    pub metadata_json: String,
}

pub struct StreamingBuilder {
    options: BuildOptions,
    work_dir: PathBuf,
    facts_writer: BufWriter<File>,
    lex_writer: BufWriter<File>,
    rules_writer: BufWriter<File>,
    sym_buf: Vec<String>,
    sym_buf_bytes: usize,
    sym_run_paths: Vec<PathBuf>,
    fact_count: u32,
    lex_count: u32,
    rule_count: u32,
}

impl StreamingBuilder {
    pub fn new(options: BuildOptions) -> Result<Self, String> {
        let base = options
            .scratch_dir
            .clone()
            .unwrap_or_else(std::env::temp_dir);
        let id = SCRATCH_COUNTER.fetch_add(1, AtomicOrdering::Relaxed);
        let work_dir = base.join(format!("fxkm-build-{}-{id}", std::process::id()));
        fs::create_dir_all(&work_dir)
            .map_err(|e| format!("Failed to create scratch dir '{}': {e}", work_dir.display()))?;

        let facts_writer = BufWriter::with_capacity(
            1024 * 1024,
            File::create(work_dir.join("facts.bin")).map_err(|e| e.to_string())?,
        );
        let lex_writer = BufWriter::with_capacity(
            1024 * 1024,
            File::create(work_dir.join("lex.bin")).map_err(|e| e.to_string())?,
        );
        let rules_writer = BufWriter::with_capacity(
            256 * 1024,
            File::create(work_dir.join("rules.bin")).map_err(|e| e.to_string())?,
        );

        Ok(Self {
            options,
            work_dir,
            facts_writer,
            lex_writer,
            rules_writer,
            sym_buf: Vec::new(),
            sym_buf_bytes: 0,
            sym_run_paths: Vec::new(),
            fact_count: 0,
            lex_count: 0,
            rule_count: 0,
        })
    }

    #[inline]
    fn note_symbol(&mut self, sym: &str) -> Result<(), String> {
        if sym.is_empty() {
            return Ok(());
        }
        self.sym_buf_bytes += sym.len() + 24;
        self.sym_buf.push(sym.to_owned());
        let spill_threshold = (self.options.mem_budget_bytes / 6).max(8 * 1024 * 1024);
        if self.sym_buf_bytes >= spill_threshold {
            self.spill_sym_run()?;
        }
        Ok(())
    }

    fn spill_sym_run(&mut self) -> Result<(), String> {
        if self.sym_buf.is_empty() {
            return Ok(());
        }
        self.sym_buf.sort_unstable_by(|a, b| cmp_symbol_order(a, b));
        self.sym_buf.dedup();
        let path = self
            .work_dir
            .join(format!("sym_run_{}.bin", self.sym_run_paths.len()));
        let mut w =
            BufWriter::with_capacity(512 * 1024, File::create(&path).map_err(|e| e.to_string())?);
        for s in &self.sym_buf {
            let b = s.as_bytes();
            w.write_all(&(b.len() as u32).to_le_bytes())
                .map_err(|e| e.to_string())?;
            w.write_all(b).map_err(|e| e.to_string())?;
        }
        w.flush().map_err(|e| e.to_string())?;
        self.sym_run_paths.push(path);
        self.sym_buf.clear();
        self.sym_buf_bytes = 0;
        Ok(())
    }

    pub fn push_fact(&mut self, f: &RawFactInput) -> Result<u32, String> {
        let seq = self.fact_count;
        self.fact_count += 1;
        self.note_symbol(&f.predicate)?;
        self.note_symbol(&f.arg0)?;
        if let Some(ref a1) = f.arg1 {
            self.note_symbol(a1)?;
        }
        write_str(&mut self.facts_writer, &f.predicate)?;
        write_str(&mut self.facts_writer, &f.arg0)?;
        match &f.arg1 {
            Some(a1) => {
                self.facts_writer.write_all(&[1]).map_err(|e| e.to_string())?;
                write_str(&mut self.facts_writer, a1)?;
            }
            None => {
                self.facts_writer.write_all(&[0]).map_err(|e| e.to_string())?;
            }
        }
        self.facts_writer
            .write_all(&[f.layer as u8, f.grade as u8, f.truth as u8])
            .map_err(|e| e.to_string())?;
        match &f.extras {
            Some(b) => {
                self.facts_writer
                    .write_all(&(b.len() as u32).to_le_bytes())
                    .map_err(|e| e.to_string())?;
                self.facts_writer.write_all(b).map_err(|e| e.to_string())?;
            }
            None => {
                self.facts_writer
                    .write_all(&0u32.to_le_bytes())
                    .map_err(|e| e.to_string())?;
            }
        }
        if self.options.with_provenance {
            write_str(&mut self.facts_writer, &f.source)?;
            write_str(&mut self.facts_writer, &f.license)?;
            write_str(&mut self.facts_writer, &f.metadata_json)?;
        }
        Ok(seq)
    }

    pub fn push_lexicon(&mut self, l: &RawLexiconInput) -> Result<u32, String> {
        let seq = self.lex_count;
        self.lex_count += 1;
        self.note_symbol(&l.concept)?;
        write_str(&mut self.lex_writer, &l.concept)?;
        write_str_vec(&mut self.lex_writer, &l.surface_forms)?;
        self.lex_writer
            .write_all(&[
                l.polarity as u8,
                l.pos.map(|p| p as u8).unwrap_or(255),
                l.layer as u8,
                l.grade as u8,
                l.weight_q8,
            ])
            .map_err(|e| e.to_string())?;
        write_str_vec(&mut self.lex_writer, &l.negates)?;
        write_str_vec(&mut self.lex_writer, &l.synonyms)?;
        if self.options.with_provenance {
            write_str(&mut self.lex_writer, &l.source)?;
            write_str(&mut self.lex_writer, &l.license)?;
            write_str(&mut self.lex_writer, &l.metadata_json)?;
        }
        Ok(seq)
    }

    pub fn push_rule(&mut self, r: &RawRuleInput) -> Result<u32, String> {
        let seq = self.rule_count;
        self.rule_count += 1;
        for s in r
            .goal_preds
            .iter()
            .chain(r.when_preds.iter())
            .chain(r.actions.iter())
            .chain(r.concepts.iter())
        {
            self.note_symbol(s)?;
        }
        write_str(&mut self.rules_writer, &r.rule_id)?;
        write_str(&mut self.rules_writer, &r.name)?;
        self.rules_writer
            .write_all(&[
                r.kind as u8,
                r.layer as u8,
                r.grade as u8,
                if r.enabled { 1 } else { 0 },
            ])
            .map_err(|e| e.to_string())?;
        write_str_vec(&mut self.rules_writer, &r.goal_preds)?;
        write_str_vec(&mut self.rules_writer, &r.when_preds)?;
        write_str_vec(&mut self.rules_writer, &r.actions)?;
        write_str_vec(&mut self.rules_writer, &r.concepts)?;
        self.rules_writer
            .write_all(&(r.body_json.len() as u32).to_le_bytes())
            .map_err(|e| e.to_string())?;
        self.rules_writer
            .write_all(&r.body_json)
            .map_err(|e| e.to_string())?;
        if self.options.with_provenance {
            write_str(&mut self.rules_writer, &r.source)?;
            write_str(&mut self.rules_writer, &r.license)?;
            write_str(&mut self.rules_writer, &r.metadata_json)?;
        }
        Ok(seq)
    }

    pub fn finish<P: AsRef<Path>>(mut self, out_path: P) -> Result<BuildSummary, String> {
        self.facts_writer.flush().map_err(|e| e.to_string())?;
        self.lex_writer.flush().map_err(|e| e.to_string())?;
        self.rules_writer.flush().map_err(|e| e.to_string())?;

        // Pass 1: Produce unique sorted symbols via k-way merge of spilled runs.
        let sorted_syms = if self.sym_run_paths.is_empty() {
            let mut v = std::mem::take(&mut self.sym_buf);
            v.sort_unstable_by(|a, b| cmp_symbol_order(a, b));
            v.dedup();
            v
        } else {
            self.spill_sym_run()?;
            kway_merge_symbols(&self.sym_run_paths)?
        };
        let sym_count = sorted_syms.len();

        // Build [S1] and mmap it so Pass 2 resolves strings with O(1) MPHF lookup.
        let s1_bytes = build_dict_section(&sorted_syms);
        let s1_path = self.work_dir.join("s1.bin");
        fs::write(&s1_path, &s1_bytes).map_err(|e| e.to_string())?;
        let s1_file = File::open(&s1_path).map_err(|e| e.to_string())?;
        let s1_mmap = unsafe { Mmap::map(&s1_file) }.map_err(|e| e.to_string())?;
        let dict = DictView::open(&s1_mmap)?;

        let is_a_sym = dict.lookup("is_a").unwrap_or(NONE_U32);

        // Pass 2: Read streamed records & map symbols -> u32 IDs.
        let mut facts = Vec::with_capacity(self.fact_count as usize);
        let mut facts_prov = Vec::with_capacity(if self.options.with_provenance {
            self.fact_count as usize
        } else {
            0
        });
        let mut is_a_edges: Vec<(u32, u32)> = Vec::new();
        let mut deg_out = vec![0u32; sym_count];
        let mut deg_in = vec![0u32; sym_count];
        let mut lex_cnt = vec![0u32; sym_count];
        let mut best_layer = vec![255u8; sym_count];
        let mut best_grade = vec![255u8; sym_count];

        let update_meta = |s: u32,
                           layer: KnowledgeLayer,
                           grade: EvidenceGrade,
                           bl: &mut [u8],
                           bg: &mut [u8]| {
            let idx = s as usize;
            if idx < bl.len() {
                if bl[idx] == 255 || (layer as u8) > bl[idx] {
                    bl[idx] = layer as u8;
                }
                if bg[idx] == 255 || (grade as u8) < bg[idx] {
                    bg[idx] = grade as u8;
                }
            }
        };

        {
            let mut r = BufReader::with_capacity(
                1024 * 1024,
                File::open(self.work_dir.join("facts.bin")).map_err(|e| e.to_string())?,
            );
            for seq in 0..self.fact_count {
                let pred_s = read_str(&mut r)?;
                let arg0_s = read_str(&mut r)?;
                let mut has_a1 = [0u8; 1];
                r.read_exact(&mut has_a1).map_err(|e| e.to_string())?;
                let arg1_s = if has_a1[0] != 0 {
                    Some(read_str(&mut r)?)
                } else {
                    None
                };
                let mut meta = [0u8; 3];
                r.read_exact(&mut meta).map_err(|e| e.to_string())?;
                let layer = KnowledgeLayer::from_u8(meta[0]);
                let grade = EvidenceGrade::from_u8(meta[1]);
                let truth = TruthValue::from_u8(meta[2]);
                let mut elen = [0u8; 4];
                r.read_exact(&mut elen).map_err(|e| e.to_string())?;
                let elen = u32::from_le_bytes(elen) as usize;
                let extras = if elen > 0 {
                    let mut b = vec![0u8; elen];
                    r.read_exact(&mut b).map_err(|e| e.to_string())?;
                    Some(b)
                } else {
                    None
                };
                if self.options.with_provenance {
                    let source = read_str(&mut r)?;
                    let license = read_str(&mut r)?;
                    let metadata_json = read_str(&mut r)?;
                    facts_prov.push(ProvenanceRecord {
                        source,
                        license,
                        metadata_json,
                    });
                }

                let pred = dict.lookup(&pred_s).unwrap_or(NONE_U32);
                let arg0 = dict.lookup(&arg0_s).unwrap_or(NONE_U32);
                let arg1 = arg1_s
                    .as_deref()
                    .and_then(|s| dict.lookup(s))
                    .unwrap_or(NONE_U32);

                if (arg0 as usize) < sym_count {
                    deg_out[arg0 as usize] += 1;
                    update_meta(arg0, layer, grade, &mut best_layer, &mut best_grade);
                }
                if arg1 != NONE_U32 && (arg1 as usize) < sym_count {
                    deg_in[arg1 as usize] += 1;
                    update_meta(arg1, layer, grade, &mut best_layer, &mut best_grade);
                }
                if pred == is_a_sym && truth == TruthValue::True && arg0 != NONE_U32 && arg1 != NONE_U32 {
                    is_a_edges.push((arg0, arg1));
                }

                facts.push(FactBuildRecord {
                    seq,
                    arg0,
                    pred,
                    arg1,
                    layer,
                    grade,
                    truth,
                    extras,
                });
            }
        }

        let mut lex_entries = Vec::with_capacity(self.lex_count as usize);
        let mut lex_prov = Vec::with_capacity(if self.options.with_provenance {
            self.lex_count as usize
        } else {
            0
        });
        {
            let mut r = BufReader::with_capacity(
                1024 * 1024,
                File::open(self.work_dir.join("lex.bin")).map_err(|e| e.to_string())?,
            );
            for seq in 0..self.lex_count {
                let concept_s = read_str(&mut r)?;
                let surface_forms = read_str_vec(&mut r)?;
                let mut m = [0u8; 5];
                r.read_exact(&mut m).map_err(|e| e.to_string())?;
                let polarity = Polarity::from_u8(m[0]);
                let pos = PartOfSpeech::from_u8(m[1]);
                let layer = KnowledgeLayer::from_u8(m[2]);
                let grade = EvidenceGrade::from_u8(m[3]);
                let weight_q8 = m[4];
                let negates = read_str_vec(&mut r)?;
                let synonyms = read_str_vec(&mut r)?;
                if self.options.with_provenance {
                    let source = read_str(&mut r)?;
                    let license = read_str(&mut r)?;
                    let metadata_json = read_str(&mut r)?;
                    lex_prov.push(ProvenanceRecord {
                        source,
                        license,
                        metadata_json,
                    });
                }
                let concept_id = dict.lookup(&concept_s).unwrap_or(NONE_U32);
                if (concept_id as usize) < sym_count {
                    lex_cnt[concept_id as usize] += 1;
                    update_meta(concept_id, layer, grade, &mut best_layer, &mut best_grade);
                }
                lex_entries.push(LexiconBuildRecord {
                    seq,
                    concept_id,
                    surface_forms,
                    polarity,
                    pos,
                    layer,
                    grade,
                    weight_q8,
                    negates,
                    synonyms,
                });
            }
        }

        let mut rules = Vec::with_capacity(self.rule_count as usize);
        let mut rules_prov = Vec::with_capacity(if self.options.with_provenance {
            self.rule_count as usize
        } else {
            0
        });
        {
            let mut r = BufReader::with_capacity(
                256 * 1024,
                File::open(self.work_dir.join("rules.bin")).map_err(|e| e.to_string())?,
            );
            for seq in 0..self.rule_count {
                let rule_id = read_str(&mut r)?;
                let name = read_str(&mut r)?;
                let mut m = [0u8; 4];
                r.read_exact(&mut m).map_err(|e| e.to_string())?;
                let kind = RuleKind::from_u8(m[0]);
                let layer = KnowledgeLayer::from_u8(m[1]);
                let grade = EvidenceGrade::from_u8(m[2]);
                let enabled = m[3] != 0;
                let gp_s = read_str_vec(&mut r)?;
                let wp_s = read_str_vec(&mut r)?;
                let act_s = read_str_vec(&mut r)?;
                let con_s = read_str_vec(&mut r)?;
                let mut blen = [0u8; 4];
                r.read_exact(&mut blen).map_err(|e| e.to_string())?;
                let mut body_json = vec![0u8; u32::from_le_bytes(blen) as usize];
                r.read_exact(&mut body_json).map_err(|e| e.to_string())?;
                if self.options.with_provenance {
                    let source = read_str(&mut r)?;
                    let license = read_str(&mut r)?;
                    let metadata_json = read_str(&mut r)?;
                    rules_prov.push(ProvenanceRecord {
                        source,
                        license,
                        metadata_json,
                    });
                }
                let resolve_vec = |xs: Vec<String>| -> Vec<u32> {
                    xs.into_iter().filter_map(|s| dict.lookup(&s)).collect()
                };
                rules.push(RuleRecord {
                    seq,
                    rule_id,
                    name,
                    kind,
                    layer,
                    grade,
                    enabled,
                    goal_preds: resolve_vec(gp_s),
                    when_preds: resolve_vec(wp_s),
                    actions: resolve_vec(act_s),
                    concepts: resolve_vec(con_s),
                    body_json,
                });
            }
        }

        drop(s1_mmap);
        drop(s1_file);

        // Compute [S8] concept summaries & importance scores.
        let mut summaries = Vec::with_capacity(sym_count);
        let mut importance = Vec::with_capacity(sym_count);
        for i in 0..sym_count {
            let imp = compute_importance(deg_in[i], deg_out[i], lex_cnt[i], best_layer[i], best_grade[i]);
            importance.push(imp);
            summaries.push(ConceptSummary {
                deg_in: deg_in[i],
                deg_out: deg_out[i],
                lex_cnt: lex_cnt[i],
                best_layer: best_layer[i],
                best_grade: best_grade[i],
                importance_score: imp,
            });
        }

        // Pre-materialize top landmark concepts & connecting edges.
        let mut top_ids: Vec<u32> = (0..sym_count as u32)
            .filter(|&i| deg_in[i as usize] + deg_out[i as usize] + lex_cnt[i as usize] > 0)
            .collect();
        let lm_n = top_ids.len().min(self.options.landmark_node_limit);
        if top_ids.len() > lm_n {
            top_ids.select_nth_unstable_by(lm_n, |&a, &b| {
                importance[b as usize]
                    .cmp(&importance[a as usize])
                    .then_with(|| a.cmp(&b))
            });
            top_ids.truncate(lm_n);
        }
        top_ids.sort_unstable_by(|&a, &b| {
            importance[b as usize]
                .cmp(&importance[a as usize])
                .then_with(|| a.cmp(&b))
        });
        let mut lm_flag = vec![false; sym_count];
        for &id in &top_ids {
            lm_flag[id as usize] = true;
        }
        let lm_nodes: Vec<LandmarkNode> = top_ids
            .iter()
            .map(|&id| LandmarkNode {
                sym_id: id,
                summary: summaries[id as usize],
            })
            .collect();
        let mut lm_edges = Vec::new();
        for f in &facts {
            if lm_edges.len() >= self.options.landmark_edge_limit {
                break;
            }
            if f.arg1 != NONE_U32
                && (f.arg0 as usize) < sym_count
                && (f.arg1 as usize) < sym_count
                && lm_flag[f.arg0 as usize]
                && lm_flag[f.arg1 as usize]
            {
                lm_edges.push(LandmarkEdge {
                    seq: f.seq,
                    arg0: f.arg0,
                    pred: f.pred,
                    arg1: f.arg1,
                    layer: f.layer,
                    grade: f.grade,
                    truth: f.truth,
                });
            }
        }
        let landmarks = LandmarkSnapshot {
            nodes: lm_nodes,
            edges: lm_edges,
        };

        // Build all sections.
        let s2_bytes = build_word_index_section(&sorted_syms, &importance);
        let s3_bytes = if self.options.with_trigram {
            Some(build_trigram_index_section(
                &sorted_syms,
                &importance,
                self.options.trigram_max_tail,
            ))
        } else {
            None
        };
        let s4_bytes = build_facts_section(sym_count, &facts, &importance);
        let s5_bytes = build_lexicon_section(sym_count, &lex_entries);
        let s6_bytes = build_rules_section(&rules);
        let (s7_bytes, taxonomy_diag) = build_taxonomy_section(sym_count, &is_a_edges);
        let s8_bytes = build_summary_section(&summaries, &landmarks);
        let s9_bytes = if self.options.with_provenance {
            Some(build_provenance_section(&facts_prov, &lex_prov, &rules_prov))
        } else {
            None
        };

        // Assemble 4 KB-aligned `.fxkm` file with SHA-256 digest + CRC32C + `MKXF` trailer.
        let out_path = out_path.as_ref();
        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let tmp_out = out_path.with_extension("fxkm.tmp");
        let mut out =
            BufWriter::with_capacity(2 * 1024 * 1024, File::create(&tmp_out).map_err(|e| e.to_string())?);
        let mut digest_hasher = Sha256::new();
        let mut section_entries = Vec::with_capacity(9);
        let mut section_sizes = Vec::with_capacity(9);

        // Placeholder header padded to 4 KB so [S1] starts at offset 4096.
        let zeros = vec![0u8; FXKM_PAGE_ALIGN];
        out.write_all(&zeros).map_err(|e| e.to_string())?;
        let mut cursor = FXKM_PAGE_ALIGN as u64;

        let mut write_section = |kind: u32, data: &[u8]| -> Result<(), String> {
            let aligned = align_up_u64(cursor, FXKM_PAGE_ALIGN as u64);
            if aligned > cursor {
                let pad = vec![0u8; (aligned - cursor) as usize];
                out.write_all(&pad).map_err(|e| e.to_string())?;
                cursor = aligned;
            }
            let crc = crc32c::crc32c(data);
            digest_hasher.update(kind.to_le_bytes());
            digest_hasher.update(data);
            out.write_all(data).map_err(|e| e.to_string())?;
            section_entries.push(SectionDirEntry {
                kind,
                flags: 0,
                offset: cursor,
                len: data.len() as u64,
                uncompressed_len: data.len() as u64,
                crc32c: crc,
            });
            section_sizes.push((kind, data.len() as u64));
            cursor += data.len() as u64;
            Ok(())
        };

        write_section(SECTION_DICT, &s1_bytes)?;
        drop(s1_bytes);
        write_section(SECTION_WORD_INDEX, &s2_bytes)?;
        drop(s2_bytes);
        if let Some(ref s3) = s3_bytes {
            write_section(SECTION_TRIGRAM_INDEX, s3)?;
        }
        drop(s3_bytes);
        write_section(SECTION_FACTS_CSR, &s4_bytes)?;
        drop(s4_bytes);
        write_section(SECTION_LEXICON_CSR, &s5_bytes)?;
        drop(s5_bytes);
        write_section(SECTION_RULES, &s6_bytes)?;
        drop(s6_bytes);
        write_section(SECTION_TAXONOMY, &s7_bytes)?;
        drop(s7_bytes);
        write_section(SECTION_SUMMARY, &s8_bytes)?;
        drop(s8_bytes);
        if let Some(ref s9) = s9_bytes {
            write_section(SECTION_PROVENANCE, s9)?;
        }
        drop(s9_bytes);

        let build_digest: [u8; 32] = digest_hasher.finalize().into();

        // 4 KB-aligned Section Directory
        let dir_off = align_up_u64(cursor, FXKM_PAGE_ALIGN as u64);
        if dir_off > cursor {
            let pad = vec![0u8; (dir_off - cursor) as usize];
            out.write_all(&pad).map_err(|e| e.to_string())?;
            cursor = dir_off;
        }
        let mut entries_bytes = Vec::with_capacity(section_entries.len() * FXKM_DIR_ENTRY_SIZE);
        for e in &section_entries {
            entries_bytes.extend_from_slice(&e.encode());
        }
        let dir_crc = crc32c::crc32c(&entries_bytes);
        let mut dir_hdr = [0u8; FXKM_DIR_HEADER_SIZE];
        dir_hdr[0..32].copy_from_slice(&build_digest);
        dir_hdr[32..36].copy_from_slice(&(section_entries.len() as u32).to_le_bytes());
        dir_hdr[36..40].copy_from_slice(&dir_crc.to_le_bytes());
        out.write_all(&dir_hdr).map_err(|e| e.to_string())?;
        out.write_all(&entries_bytes).map_err(|e| e.to_string())?;
        cursor += (FXKM_DIR_HEADER_SIZE + entries_bytes.len()) as u64;

        // 16-byte Trailer
        let total_len = cursor + 16;
        out.write_all(&total_len.to_le_bytes())
            .map_err(|e| e.to_string())?;
        out.write_all(&dir_crc.to_le_bytes())
            .map_err(|e| e.to_string())?;
        out.write_all(&FXKM_TRAILER_MAGIC)
            .map_err(|e| e.to_string())?;
        out.flush().map_err(|e| e.to_string())?;
        drop(out);

        // Patch 64-byte header at offset 0.
        let mut flags = 0u8;
        if self.options.with_trigram {
            flags |= FLAG_HAS_TRIGRAM;
        }
        if self.options.with_provenance {
            flags |= FLAG_HAS_PROVENANCE;
        }
        if self.options.cycles_quarantined {
            flags |= FLAG_CYCLES_QUARANTINED;
        }
        let mut digest_prefix = [0u8; 16];
        digest_prefix.copy_from_slice(&build_digest[0..16]);
        let header = FxkmHeader {
            format_version: FXKM_FORMAT_VERSION,
            layer: self.options.layer,
            flags,
            digest_prefix,
            sym_count: sym_count as u32,
            fact_count: self.fact_count,
            lex_count: self.lex_count,
            rule_count: self.rule_count,
            section_dir_offset: dir_off,
            section_count: section_entries.len() as u32,
            sym_id_width: 4,
        };
        let hdr_bytes: [u8; FXKM_HEADER_SIZE] = header.encode();
        {
            use std::io::{Seek, SeekFrom};
            let mut f = fs::OpenOptions::new()
                .write(true)
                .open(&tmp_out)
                .map_err(|e| e.to_string())?;
            f.seek(SeekFrom::Start(0)).map_err(|e| e.to_string())?;
            f.write_all(&hdr_bytes).map_err(|e| e.to_string())?;
            f.sync_all().map_err(|e| e.to_string())?;
        }
        if out_path.exists() {
            let _ = fs::remove_file(out_path);
        }
        fs::rename(&tmp_out, out_path)
            .map_err(|e| format!("Failed to finalize .fxkm '{}': {e}", out_path.display()))?;

        // Clean scratch directory.
        let _ = fs::remove_dir_all(&self.work_dir);

        Ok(BuildSummary {
            file_size: total_len,
            sym_count: sym_count as u32,
            fact_count: self.fact_count,
            lex_count: self.lex_count,
            rule_count: self.rule_count,
            build_digest,
            taxonomy: taxonomy_diag,
            section_sizes,
        })
    }
}

impl Drop for StreamingBuilder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.work_dir);
    }
}

struct MergeItem {
    key: String,
    run_idx: usize,
}

impl PartialEq for MergeItem {
    fn eq(&self, other: &Self) -> bool {
        self.key == other.key
    }
}
impl Eq for MergeItem {}
impl PartialOrd for MergeItem {
    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}
impl Ord for MergeItem {
    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        cmp_symbol_order(&self.key, &other.key)
    }
}

fn kway_merge_symbols(paths: &[PathBuf]) -> Result<Vec<String>, String> {
    let mut readers: Vec<BufReader<File>> = Vec::with_capacity(paths.len());
    let mut heap: BinaryHeap<Reverse<MergeItem>> = BinaryHeap::with_capacity(paths.len());

    for (idx, p) in paths.iter().enumerate() {
        let mut r = BufReader::with_capacity(256 * 1024, File::open(p).map_err(|e| e.to_string())?);
        if let Some(s) = read_opt_str(&mut r)? {
            heap.push(Reverse(MergeItem {
                key: s,
                run_idx: idx,
            }));
        }
        readers.push(r);
    }

    let mut out: Vec<String> = Vec::new();
    while let Some(Reverse(item)) = heap.pop() {
        if out.last().map(|p| p.as_str()) != Some(item.key.as_str()) {
            out.push(item.key);
        }
        if let Some(next_s) = read_opt_str(&mut readers[item.run_idx])? {
            heap.push(Reverse(MergeItem {
                key: next_s,
                run_idx: item.run_idx,
            }));
        }
    }
    Ok(out)
}

fn read_opt_str(r: &mut BufReader<File>) -> Result<Option<String>, String> {
    let mut lb = [0u8; 4];
    match r.read_exact(&mut lb) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(e) => return Err(e.to_string()),
    }
    let len = u32::from_le_bytes(lb) as usize;
    let mut buf = vec![0u8; len];
    r.read_exact(&mut buf).map_err(|e| e.to_string())?;
    String::from_utf8(buf).map(Some).map_err(|e| e.to_string())
}

fn write_str<W: Write>(w: &mut W, s: &str) -> Result<(), String> {
    let b = s.as_bytes();
    w.write_all(&(b.len() as u32).to_le_bytes())
        .map_err(|e| e.to_string())?;
    w.write_all(b).map_err(|e| e.to_string())
}

fn read_str<R: Read>(r: &mut R) -> Result<String, String> {
    let mut lb = [0u8; 4];
    r.read_exact(&mut lb).map_err(|e| e.to_string())?;
    let len = u32::from_le_bytes(lb) as usize;
    let mut buf = vec![0u8; len];
    r.read_exact(&mut buf).map_err(|e| e.to_string())?;
    String::from_utf8(buf).map_err(|e| e.to_string())
}

fn write_str_vec<W: Write>(w: &mut W, xs: &[String]) -> Result<(), String> {
    w.write_all(&(xs.len() as u32).to_le_bytes())
        .map_err(|e| e.to_string())?;
    for s in xs {
        write_str(w, s)?;
    }
    Ok(())
}

fn read_str_vec<R: Read>(r: &mut R) -> Result<Vec<String>, String> {
    let mut cb = [0u8; 4];
    r.read_exact(&mut cb).map_err(|e| e.to_string())?;
    let cnt = u32::from_le_bytes(cb) as usize;
    let mut out = Vec::with_capacity(cnt);
    for _ in 0..cnt {
        out.push(read_str(r)?);
    }
    Ok(out)
}
