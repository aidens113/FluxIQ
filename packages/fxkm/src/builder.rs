//! Streaming bounded-RAM external merge-sort builder for 4 KB-aligned immutable `.fxkm` v2 files.
//! Spills sorted runs to scratch files across ALL passes (Pass 1 symbols, Pass 2/3 `[S2]`/`[S3]`
//! inverted indexes, `[S4]` Fact CSR-Out/In, `[S5]` Lexicon concept/token CSR, `[S9]` 64 KB zstd
//! provenance frames) and builds + streams each section one at a time before dropping it.

use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap};
use std::fs::{self, File};
use std::io::{BufReader, BufWriter, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering as AtomicOrdering};

use memmap2::Mmap;
use sha2::{Digest, Sha256};

use crate::dict::{build_dict_section_streaming, DictView};
use crate::facts::{
    build_facts_section_streaming, make_spilled_meta, write_spilled_edge_run, SpilledFactEdge,
};
use crate::format::{
    align_up_u64, cmp_symbol_order, EvidenceGrade, FxkmHeader, KnowledgeLayer, PartOfSpeech,
    Polarity, RuleKind, SectionDirEntry, TruthValue, FLAG_CYCLES_QUARANTINED, FLAG_HAS_PROVENANCE,
    FLAG_HAS_TRIGRAM, FXKM_DIR_ENTRY_SIZE, FXKM_DIR_HEADER_SIZE, FXKM_FORMAT_VERSION,
    FXKM_HEADER_SIZE, FXKM_PAGE_ALIGN, FXKM_TRAILER_MAGIC, NONE_U32, SECTION_DICT,
    SECTION_FACTS_CSR, SECTION_FILTERS, SECTION_LEXICON_CSR, SECTION_PROVENANCE, SECTION_RULES,
    SECTION_SUMMARY, SECTION_TAXONOMY, SECTION_TRIGRAM_INDEX, SECTION_WORD_INDEX, TRIGRAM_MAX_TAIL,
};
use crate::inverted::{build_trigram_index_streaming, build_word_index_streaming};
use crate::lexicon::{build_lexicon_section_streaming, write_slim_lex_record, LexiconBuildRecord};
use crate::provenance::{assemble_provenance_section_streaming, ProvenanceFrameStream};
use crate::rules::{build_rules_section, RuleRecord};
use crate::runtime::filters::build_filters_section_streaming;
use crate::summary::{
    build_summary_section, compute_importance, ConceptSummary, LandmarkEdge, LandmarkNode,
    LandmarkSnapshot, CONCEPT_SUMMARY_SIZE,
};
use crate::taxonomy::{build_taxonomy_section_from_file, TaxonomyDiagnostics};

static SCRATCH_COUNTER: AtomicU64 = AtomicU64::new(0);
const MAX_MERGE_FANIN: usize = 64;

#[derive(Debug, Clone)]
pub struct BuildOptions {
    pub layer: KnowledgeLayer,
    pub with_trigram: bool,
    pub with_provenance: bool,
    pub with_filters: bool,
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
            with_filters: true,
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
    fn sym_spill_threshold(&self) -> usize {
        if self.options.mem_budget_bytes < 1024 * 1024 {
            (self.options.mem_budget_bytes / 2).max(1024)
        } else {
            (self.options.mem_budget_bytes / 6).max(16 * 1024)
        }
    }

    #[inline]
    fn note_symbol(&mut self, sym: &str) -> Result<(), String> {
        if sym.is_empty() {
            return Ok(());
        }
        self.sym_buf_bytes += sym.len() + 24;
        self.sym_buf.push(sym.to_owned());
        if self.sym_buf_bytes >= self.sym_spill_threshold() {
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

        let run_budget = (self.options.mem_budget_bytes / 6).max(32 * 1024);

        // Pass 1: Stream deduplicated sorted symbols straight into `[S1]` on disk (zero Vec<String>!).
        let s1_path = self.work_dir.join("s1.bin");
        let sym_count = if self.sym_run_paths.is_empty() {
            let mut v = std::mem::take(&mut self.sym_buf);
            v.sort_unstable_by(|a, b| cmp_symbol_order(a, b));
            v.dedup();
            let mut idx = 0usize;
            build_dict_section_streaming(
                || {
                    if idx < v.len() {
                        let s = std::mem::take(&mut v[idx]);
                        idx += 1;
                        Ok(Some(s))
                    } else {
                        Ok(None)
                    }
                },
                &self.work_dir,
                &s1_path,
                "s1",
            )
            .map_err(|e| format!("[pass1-dict-mem] {e}"))? as usize
        } else {
            self.spill_sym_run()?;
            let runs = reduce_sym_runs(std::mem::take(&mut self.sym_run_paths), &self.work_dir)
                .map_err(|e| format!("[pass1-sym-reduce] {e}"))?;
            let mut merger =
                SymMerger::open(&runs).map_err(|e| format!("[pass1-sym-open] {e}"))?;
            let cnt = build_dict_section_streaming(
                || merger.next_unique(),
                &self.work_dir,
                &s1_path,
                "s1",
            )
            .map_err(|e| format!("[pass1-dict-stream] {e}"))? as usize;
            drop(merger);
            for p in runs {
                let _ = fs::remove_file(p);
            }
            cnt
        };

        // Memory-map `[S1]` for O(1) Pass 2 symbol ID resolution.
        let s1_file = File::open(&s1_path).map_err(|e| e.to_string())?;
        let s1_mmap = unsafe { Mmap::map(&s1_file) }.map_err(|e| e.to_string())?;
        let dict = DictView::open(&s1_mmap)?;
        let is_a_sym = dict.lookup("is_a").unwrap_or(NONE_U32);

        // Pass 2: Stream facts, lexicon, rules into compact binary runs + 64 KB zstd provenance streams.
        let mut deg_out = vec![0u32; sym_count];
        let mut deg_in = vec![0u32; sym_count];
        let mut lex_cnt = vec![0u32; sym_count];
        let mut best_layer = vec![255u8; sym_count];
        let mut best_grade = vec![255u8; sym_count];
        let mut pred_counts: HashMap<u32, u32> = HashMap::new();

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

        let s4_seq_arg0_path = self.work_dir.join("s4_seq_arg0.bin");
        let s4_extras_blob_path = self.work_dir.join("s4_extras_blob.bin");
        let s7_isa_path = self.work_dir.join("s7_isa.bin");
        let mut extras_idx: Vec<(u32, u64, u32)> = Vec::new();
        let mut out_runs: Vec<PathBuf> = Vec::new();
        let mut in_runs: Vec<PathBuf> = Vec::new();

        let mut s9_facts_stream = if self.options.with_provenance {
            Some(ProvenanceFrameStream::new(&self.work_dir.join("s9_f.comp"))?)
        } else {
            None
        };

        let max_edge_items = (run_budget / 2 / std::mem::size_of::<SpilledFactEdge>()).max(1024);
        {
            let mut r = BufReader::with_capacity(
                1024 * 1024,
                File::open(self.work_dir.join("facts.bin")).map_err(|e| e.to_string())?,
            );
            let mut seq_arg0_w = BufWriter::with_capacity(
                512 * 1024,
                File::create(&s4_seq_arg0_path).map_err(|e| e.to_string())?,
            );
            let mut extras_w = BufWriter::with_capacity(
                256 * 1024,
                File::create(&s4_extras_blob_path).map_err(|e| e.to_string())?,
            );
            let mut extras_off = 0u64;
            let mut isa_w = BufWriter::with_capacity(
                512 * 1024,
                File::create(&s7_isa_path).map_err(|e| e.to_string())?,
            );
            let mut out_buf: Vec<SpilledFactEdge> =
                Vec::with_capacity(max_edge_items.min(2_000_000));
            let mut in_buf: Vec<SpilledFactEdge> =
                Vec::with_capacity(max_edge_items.min(2_000_000));

            for seq in 0..self.fact_count {
                let pred_s = read_str(&mut r).map_err(|e| format!("[pass2-fact-pred seq={seq}] {e}"))?;
                let arg0_s = read_str(&mut r).map_err(|e| format!("[pass2-fact-arg0 seq={seq}] {e}"))?;
                let mut has_a1 = [0u8; 1];
                r.read_exact(&mut has_a1).map_err(|e| format!("[pass2-fact-a1flag seq={seq}] {e}"))?;
                let arg1_s = if has_a1[0] != 0 {
                    Some(read_str(&mut r).map_err(|e| {
                        let fsize = fs::metadata(self.work_dir.join("facts.bin"))
                            .map(|m| m.len())
                            .unwrap_or(0);
                        let pos = r.stream_position().unwrap_or(0);
                        format!(
                            "[pass2-fact-arg1 seq={seq}/{} pred={pred_s:?} arg0={arg0_s:?} pos={pos} fsize={fsize}] {e}",
                            self.fact_count
                        )
                    })?)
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
                let elen = u32::from_le_bytes(elen);
                let has_extra = elen > 0;
                if has_extra {
                    let mut b = vec![0u8; elen as usize];
                    r.read_exact(&mut b).map_err(|e| e.to_string())?;
                    extras_idx.push((seq, extras_off, elen));
                    extras_w.write_all(&b).map_err(|e| e.to_string())?;
                    extras_off += elen as u64;
                }
                if self.options.with_provenance {
                    let source = read_str(&mut r)?;
                    let license = read_str(&mut r)?;
                    let metadata_json = read_str(&mut r)?;
                    if let Some(ref mut st) = s9_facts_stream {
                        st.push(&source, &license, &metadata_json)?;
                    }
                }

                let pred = dict.lookup(&pred_s).unwrap_or(NONE_U32);
                let arg0 = dict.lookup(&arg0_s).unwrap_or(NONE_U32);
                let arg1 = arg1_s
                    .as_deref()
                    .and_then(|s| dict.lookup(s))
                    .unwrap_or(NONE_U32);

                seq_arg0_w
                    .write_all(&arg0.to_le_bytes())
                    .map_err(|e| e.to_string())?;
                if pred != NONE_U32 {
                    *pred_counts.entry(pred).or_insert(0) += 1;
                }
                if (arg0 as usize) < sym_count {
                    deg_out[arg0 as usize] += 1;
                    update_meta(arg0, layer, grade, &mut best_layer, &mut best_grade);
                }
                if arg1 != NONE_U32 && (arg1 as usize) < sym_count {
                    deg_in[arg1 as usize] += 1;
                    update_meta(arg1, layer, grade, &mut best_layer, &mut best_grade);
                }
                if pred == is_a_sym
                    && truth == TruthValue::True
                    && arg0 != NONE_U32
                    && arg1 != NONE_U32
                {
                    isa_w
                        .write_all(&arg0.to_le_bytes())
                        .map_err(|e| e.to_string())?;
                    isa_w
                        .write_all(&arg1.to_le_bytes())
                        .map_err(|e| e.to_string())?;
                }

                let mbyte = make_spilled_meta(layer, grade, truth, has_extra);
                if (arg0 as usize) < sym_count {
                    out_buf.push(SpilledFactEdge {
                        owner: arg0,
                        pred,
                        target: arg1,
                        seq,
                        meta: mbyte,
                    });
                    if out_buf.len() >= max_edge_items {
                        let p = self.work_dir.join(format!("s4_or_{}.bin", out_runs.len()));
                        write_spilled_edge_run(&p, &mut out_buf)?;
                        out_runs.push(p);
                    }
                }
                if arg1 != NONE_U32 && (arg1 as usize) < sym_count {
                    in_buf.push(SpilledFactEdge {
                        owner: arg1,
                        pred,
                        target: arg0,
                        seq,
                        meta: mbyte,
                    });
                    if in_buf.len() >= max_edge_items {
                        let p = self.work_dir.join(format!("s4_ir_{}.bin", in_runs.len()));
                        write_spilled_edge_run(&p, &mut in_buf)?;
                        in_runs.push(p);
                    }
                }
            }
            if !out_buf.is_empty() {
                let p = self.work_dir.join(format!("s4_or_{}.bin", out_runs.len()));
                write_spilled_edge_run(&p, &mut out_buf)?;
                out_runs.push(p);
            }
            if !in_buf.is_empty() {
                let p = self.work_dir.join(format!("s4_ir_{}.bin", in_runs.len()));
                write_spilled_edge_run(&p, &mut in_buf)?;
                in_runs.push(p);
            }
            seq_arg0_w.flush().map_err(|e| e.to_string())?;
            extras_w.flush().map_err(|e| e.to_string())?;
            isa_w.flush().map_err(|e| e.to_string())?;
        }
        let _ = fs::remove_file(self.work_dir.join("facts.bin"));

        // Stream lexicon -> `lex_slim.bin` + `tok_counts` + 64 KB zstd provenance stream.
        let lex_slim_path = self.work_dir.join("lex_slim.bin");
        let mut lex_tok_counts: HashMap<String, u32> = HashMap::new();
        let mut s9_lex_stream = if self.options.with_provenance {
            Some(ProvenanceFrameStream::new(&self.work_dir.join("s9_l.comp"))?)
        } else {
            None
        };
        {
            let mut r = BufReader::with_capacity(
                1024 * 1024,
                File::open(self.work_dir.join("lex.bin")).map_err(|e| e.to_string())?,
            );
            let mut sw = BufWriter::with_capacity(
                1024 * 1024,
                File::create(&lex_slim_path).map_err(|e| e.to_string())?,
            );
            for seq in 0..self.lex_count {
                let concept_s = read_str(&mut r).map_err(|e| format!("[pass2-lex-con seq={seq}] {e}"))?;
                let surface_forms = read_str_vec(&mut r).map_err(|e| format!("[pass2-lex-sf seq={seq}] {e}"))?;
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
                    if let Some(ref mut st) = s9_lex_stream {
                        st.push(&source, &license, &metadata_json)?;
                    }
                }
                let concept_id = dict.lookup(&concept_s).unwrap_or(NONE_U32);
                if (concept_id as usize) < sym_count {
                    lex_cnt[concept_id as usize] += 1;
                    update_meta(concept_id, layer, grade, &mut best_layer, &mut best_grade);
                }
                for sf in surface_forms.iter().chain(synonyms.iter()) {
                    for tok in crate::format::tokenize_lowercase(sf) {
                        *lex_tok_counts.entry(tok).or_insert(0) += 1;
                    }
                }
                let rec = LexiconBuildRecord {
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
                };
                write_slim_lex_record(&mut sw, &rec)?;
            }
            sw.flush().map_err(|e| e.to_string())?;
        }
        let _ = fs::remove_file(self.work_dir.join("lex.bin"));

        // Stream rules -> `[S6]` file + 64 KB zstd provenance stream.
        let s6_path = self.work_dir.join("s6.bin");
        let mut s9_rules_stream = if self.options.with_provenance {
            Some(ProvenanceFrameStream::new(&self.work_dir.join("s9_r.comp"))?)
        } else {
            None
        };
        {
            let mut rules = Vec::with_capacity(self.rule_count as usize);
            let mut r = BufReader::with_capacity(
                256 * 1024,
                File::open(self.work_dir.join("rules.bin")).map_err(|e| e.to_string())?,
            );
            for seq in 0..self.rule_count {
                let rule_id = read_str(&mut r).map_err(|e| format!("[pass2-rule-id seq={seq}] {e}"))?;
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
                    if let Some(ref mut st) = s9_rules_stream {
                        st.push(&source, &license, &metadata_json)?;
                    }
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
            let s6_bytes = build_rules_section(&rules);
            fs::write(&s6_path, &s6_bytes).map_err(|e| e.to_string())?;
        }
        let _ = fs::remove_file(self.work_dir.join("rules.bin"));

        // Finalize `[S9]` provenance immediately to free scratch streams.
        let s9_path = if let (Some(sf), Some(sl), Some(sr)) =
            (s9_facts_stream, s9_lex_stream, s9_rules_stream)
        {
            let mf = sf.finish()?;
            let ml = sl.finish()?;
            let mr = sr.finish()?;
            let p = self.work_dir.join("s9.bin");
            assemble_provenance_section_streaming(mf, ml, mr, &p)?;
            Some(p)
        } else {
            None
        };

        // Compute `[S8]` summaries, `importance`, `top_hub_syms`, and `lm_nodes`, then write `s8_sum.bin`.
        let mut importance = Vec::with_capacity(sym_count);
        let s8_sum_path = self.work_dir.join("s8_sum.bin");
        let mut top_hub_cands: Vec<(u32, u32)> = Vec::new();
        {
            let mut sum_w = BufWriter::with_capacity(
                512 * 1024,
                File::create(&s8_sum_path).map_err(|e| e.to_string())?,
            );
            for i in 0..sym_count {
                let imp = compute_importance(
                    deg_out[i].max(0) * 0 + deg_in[i],
                    deg_out[i],
                    lex_cnt[i],
                    best_layer[i],
                    best_grade[i],
                );
                importance.push(imp);
                let mut sb = [0u8; CONCEPT_SUMMARY_SIZE];
                sb[0..4].copy_from_slice(&deg_in[i].to_le_bytes());
                sb[4..8].copy_from_slice(&deg_out[i].to_le_bytes());
                sb[8..12].copy_from_slice(&lex_cnt[i].to_le_bytes());
                sb[12] = best_layer[i];
                sb[13] = best_grade[i];
                sb[14..16].copy_from_slice(&imp.to_le_bytes());
                sum_w.write_all(&sb).map_err(|e| e.to_string())?;
                let tot_deg = deg_in[i].saturating_add(deg_out[i]);
                if tot_deg >= 4 {
                    top_hub_cands.push((i as u32, tot_deg));
                }
            }
            sum_w.flush().map_err(|e| e.to_string())?;
        }
        // Pick top-255 hubs for `[S4]` compact target coding.
        top_hub_cands.sort_unstable_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        let top_hub_syms: Vec<u32> = top_hub_cands
            .into_iter()
            .take(255)
            .map(|(s, _)| s)
            .collect();

        // Pick top landmark nodes.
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
        let mut lm_nodes = Vec::with_capacity(top_ids.len());
        for &id in &top_ids {
            let iu = id as usize;
            lm_flag[iu] = true;
            lm_nodes.push(LandmarkNode {
                sym_id: id,
                summary: ConceptSummary {
                    deg_in: deg_in[iu],
                    deg_out: deg_out[iu],
                    lex_cnt: lex_cnt[iu],
                    best_layer: best_layer[iu],
                    best_grade: best_grade[iu],
                    importance_score: importance[iu],
                },
            });
        }
        // Build optional `[S10]` skip filters (`T0-Pred`, `T0-L1-Hot`, `T1-L1-All`) while `lex_cnt` and `s1_mmap` are live.
        let s10_path = if self.options.with_filters {
            let mut pred_hashes = Vec::with_capacity(pred_counts.len());
            let mut hot_flags = vec![false; sym_count];
            let mut name_buf = Vec::with_capacity(64);
            for &psym in pred_counts.keys() {
                if (psym as usize) < sym_count {
                    hot_flags[psym as usize] = true;
                }
                if let Some(s) = dict.read_into(psym, &mut name_buf) {
                    pred_hashes.push(crate::format::hash64(s.as_bytes()));
                }
            }
            for (idx, &lc) in lex_cnt.iter().enumerate() {
                if lc > 0 {
                    hot_flags[idx] = true;
                }
            }
            if let Ok(f_isa) = File::open(&s7_isa_path) {
                let mut r_isa = BufReader::with_capacity(256 * 1024, f_isa);
                let mut b8 = [0u8; 8];
                while r_isa.read_exact(&mut b8).is_ok() {
                    let c = u32::from_le_bytes([b8[0], b8[1], b8[2], b8[3]]) as usize;
                    let p = u32::from_le_bytes([b8[4], b8[5], b8[6], b8[7]]) as usize;
                    if c < sym_count {
                        hot_flags[c] = true;
                    }
                    if p < sym_count {
                        hot_flags[p] = true;
                    }
                }
            }
            let p = self.work_dir.join("s10.bin");
            build_filters_section_streaming(&dict, pred_hashes, &hot_flags, &self.work_dir, &p)
                .map_err(|e| format!("[pass2-s10-filters] {e}"))?;
            Some(p)
        } else {
            None
        };

        drop(deg_in);
        drop(deg_out);
        drop(lex_cnt);
        drop(best_layer);
        drop(best_grade);

        // Build `[S2]` Word Index & `[S3]` Trigram Index directly from mapped `[S1]`.
        let s2_path = self.work_dir.join("s2.bin");
        build_word_index_streaming(&dict, &importance, &self.work_dir, run_budget, &s2_path)?;
        let s3_path = if self.options.with_trigram {
            let p = self.work_dir.join("s3.bin");
            build_trigram_index_streaming(
                &dict,
                &importance,
                self.options.trigram_max_tail,
                &self.work_dir,
                run_budget,
                &p,
            )?;
            Some(p)
        } else {
            None
        };
        drop(s1_mmap);
        drop(s1_file);

        // Build `[S4]` Compressed Fact CSR via streaming k-way merge -> returns landmark edges.
        let s4_path = self.work_dir.join("s4.bin");
        let lm_edges: Vec<LandmarkEdge> = build_facts_section_streaming(
            sym_count,
            self.fact_count,
            self.options.layer,
            &pred_counts,
            &top_hub_syms,
            &importance,
            &lm_flag,
            self.options.landmark_edge_limit,
            out_runs,
            in_runs,
            &s4_seq_arg0_path,
            &extras_idx,
            &s4_extras_blob_path,
            &self.work_dir,
            &s4_path,
        )
        .map_err(|e| format!("[pass3-s4-facts] {e}"))?;
        let _ = fs::remove_file(&s4_seq_arg0_path);
        let _ = fs::remove_file(&s4_extras_blob_path);
        drop(pred_counts);
        drop(extras_idx);
        drop(importance);
        drop(lm_flag);

        // Assemble `[S8]` straight from `s8_sum.bin` + `LandmarkSnapshot`.
        let s8_path = self.work_dir.join("s8.bin");
        {
            let lm_snap = LandmarkSnapshot {
                nodes: lm_nodes,
                edges: lm_edges,
            };
            let lm_bytes = build_summary_section(&[], &lm_snap);
            // `build_summary_section(&[], &lm_snap)` has a 32-byte header followed immediately by `lm_bytes[32..]`.
            let lm_payload = &lm_bytes[32..];
            let sum_data_len = (sym_count as u64) * (CONCEPT_SUMMARY_SIZE as u64);
            let sum_off = 32u64;
            let lm_off = sum_off + sum_data_len;
            let mut out = BufWriter::with_capacity(
                1024 * 1024,
                File::create(&s8_path).map_err(|e| e.to_string())?,
            );
            out.write_all(&(sym_count as u32).to_le_bytes()).map_err(|e| e.to_string())?;
            out.write_all(&0u32.to_le_bytes()).map_err(|e| e.to_string())?;
            out.write_all(&sum_off.to_le_bytes()).map_err(|e| e.to_string())?;
            out.write_all(&lm_off.to_le_bytes()).map_err(|e| e.to_string())?;
            out.write_all(&(lm_payload.len() as u64).to_le_bytes()).map_err(|e| e.to_string())?;
            let mut src = File::open(&s8_sum_path).map_err(|e| e.to_string())?;
            let mut cbuf = vec![0u8; 512 * 1024];
            loop {
                let n = src.read(&mut cbuf).map_err(|e| e.to_string())?;
                if n == 0 {
                    break;
                }
                out.write_all(&cbuf[..n]).map_err(|e| e.to_string())?;
            }
            out.write_all(lm_payload).map_err(|e| e.to_string())?;
            out.flush().map_err(|e| e.to_string())?;
        }
        let _ = fs::remove_file(&s8_sum_path);

        // Build `[S5]` Compressed Lexicon CSR via streaming k-way merge.
        let s5_path = self.work_dir.join("s5.bin");
        build_lexicon_section_streaming(
            sym_count,
            self.lex_count,
            self.options.layer,
            lex_tok_counts,
            &lex_slim_path,
            &self.work_dir,
            run_budget,
            &s5_path,
        )
        .map_err(|e| format!("[pass4-s5-lexicon] {e}"))?;
        let _ = fs::remove_file(&lex_slim_path);

        // Build `[S7]` Compact Taxonomy Oracle.
        let s7_path = self.work_dir.join("s7.bin");
        let taxonomy_diag = {
            let (s7_bytes, diag) = build_taxonomy_section_from_file(sym_count, &s7_isa_path)?;
            fs::write(&s7_path, &s7_bytes).map_err(|e| e.to_string())?;
            diag
        };
        let _ = fs::remove_file(&s7_isa_path);

        // Stream-assemble 4 KB-aligned `.fxkm` v2 file with incremental SHA-256 & CRC32C!
        let out_path = out_path.as_ref();
        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let tmp_out = out_path.with_extension("fxkm.tmp");
        let mut out = BufWriter::with_capacity(
            2 * 1024 * 1024,
            File::create(&tmp_out).map_err(|e| e.to_string())?,
        );
        let mut digest_hasher = Sha256::new();
        let mut section_entries = Vec::with_capacity(9);
        let mut section_sizes = Vec::with_capacity(9);

        let zeros = vec![0u8; FXKM_PAGE_ALIGN];
        out.write_all(&zeros).map_err(|e| e.to_string())?;
        let mut cursor = FXKM_PAGE_ALIGN as u64;
        let mut copy_buf = vec![0u8; 1024 * 1024];

        let mut stream_section = |kind: u32, path: &Path| -> Result<(), String> {
            let aligned = align_up_u64(cursor, FXKM_PAGE_ALIGN as u64);
            if aligned > cursor {
                let pad = vec![0u8; (aligned - cursor) as usize];
                out.write_all(&pad).map_err(|e| e.to_string())?;
                cursor = aligned;
            }
            let mut crc = 0u32;
            let mut sec_len = 0u64;
            digest_hasher.update(kind.to_le_bytes());
            {
                let mut src = File::open(path).map_err(|e| e.to_string())?;
                loop {
                    let n = src.read(&mut copy_buf).map_err(|e| e.to_string())?;
                    if n == 0 {
                        break;
                    }
                    let slice = &copy_buf[..n];
                    crc = crc32c::crc32c_append(crc, slice);
                    digest_hasher.update(slice);
                    out.write_all(slice).map_err(|e| e.to_string())?;
                    sec_len += n as u64;
                }
            }
            let _ = fs::remove_file(path);
            section_entries.push(SectionDirEntry {
                kind,
                flags: 0,
                offset: cursor,
                len: sec_len,
                uncompressed_len: sec_len,
                crc32c: crc,
            });
            section_sizes.push((kind, sec_len));
            cursor += sec_len;
            Ok(())
        };

        stream_section(SECTION_DICT, &s1_path)?;
        stream_section(SECTION_WORD_INDEX, &s2_path)?;
        if let Some(ref p) = s3_path {
            stream_section(SECTION_TRIGRAM_INDEX, p)?;
        }
        stream_section(SECTION_FACTS_CSR, &s4_path)?;
        stream_section(SECTION_LEXICON_CSR, &s5_path)?;
        stream_section(SECTION_RULES, &s6_path)?;
        stream_section(SECTION_TAXONOMY, &s7_path)?;
        stream_section(SECTION_SUMMARY, &s8_path)?;
        if let Some(ref p) = s9_path {
            stream_section(SECTION_PROVENANCE, p)?;
        }
        if let Some(ref p) = s10_path {
            stream_section(SECTION_FILTERS, p)?;
        }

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

fn reduce_sym_runs(mut runs: Vec<PathBuf>, work_dir: &Path) -> Result<Vec<PathBuf>, String> {
    let mut pass = 0usize;
    while runs.len() > MAX_MERGE_FANIN {
        let mut next = Vec::new();
        for (ci, chunk) in runs.chunks(MAX_MERGE_FANIN).enumerate() {
            let out_p = work_dir.join(format!("sym_merge_{pass}_{ci}.bin"));
            let mut merger = SymMerger::open(chunk)?;
            let mut w = BufWriter::with_capacity(
                512 * 1024,
                File::create(&out_p).map_err(|e| e.to_string())?,
            );
            while let Some(s) = merger.next_unique()? {
                let b = s.as_bytes();
                w.write_all(&(b.len() as u32).to_le_bytes())
                    .map_err(|e| e.to_string())?;
                w.write_all(b).map_err(|e| e.to_string())?;
            }
            w.flush().map_err(|e| e.to_string())?;
            drop(merger);
            for p in chunk {
                let _ = fs::remove_file(p);
            }
            next.push(out_p);
        }
        runs = next;
        pass += 1;
    }
    Ok(runs)
}

struct SymMerger {
    readers: Vec<BufReader<File>>,
    heap: BinaryHeap<Reverse<MergeItem>>,
    last: Option<String>,
}

impl SymMerger {
    fn open(paths: &[PathBuf]) -> Result<Self, String> {
        let mut readers = Vec::with_capacity(paths.len());
        let mut heap = BinaryHeap::with_capacity(paths.len());
        for (idx, p) in paths.iter().enumerate() {
            let mut r =
                BufReader::with_capacity(256 * 1024, File::open(p).map_err(|e| e.to_string())?);
            if let Some(s) = read_opt_str(&mut r)? {
                heap.push(Reverse(MergeItem {
                    key: s,
                    run_idx: idx,
                }));
            }
            readers.push(r);
        }
        Ok(Self {
            readers,
            heap,
            last: None,
        })
    }

    fn next_unique(&mut self) -> Result<Option<String>, String> {
        while let Some(Reverse(item)) = self.heap.pop() {
            if let Some(next_s) = read_opt_str(&mut self.readers[item.run_idx])? {
                self.heap.push(Reverse(MergeItem {
                    key: next_s,
                    run_idx: item.run_idx,
                }));
            }
            if self.last.as_deref() != Some(item.key.as_str()) {
                self.last = Some(item.key.clone());
                return Ok(Some(item.key));
            }
        }
        Ok(None)
    }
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
    r.read_exact(&mut lb).map_err(|e| format!("len_hdr: {e}"))?;
    let len = u32::from_le_bytes(lb) as usize;
    if len > 16 * 1024 * 1024 {
        return Err(format!("corrupt_str_len={len} (raw={lb:?})"));
    }
    let mut buf = vec![0u8; len];
    r.read_exact(&mut buf)
        .map_err(|e| format!("body(len={len}, raw={lb:?}): {e}"))?;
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
