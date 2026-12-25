//! `[S4]` Compressed Bidirectional Fact CSR (`.fxkm` v2):
//! - Dense frequency-ordered predicate table (`pred_idx`) + top-255 frequent hub symbol table
//! - 64-symbol blocked bitmap `indptr` (`BlockedOffsetView`, ~0.85 B/sym vs 4 B/sym)
//! - Bit-packed run-grouped delta-encoded `CSR-Out` (`(pred_idx, enc_arg1, meta, seq)`)
//! - Bit-packed run-grouped delta-encoded `CSR-In` (`(pred_idx, enc_arg0, meta)`, resolving `seq`
//!   via `CSR-Out` with exact `dup_ord` handling — saves ~17–18 MiB at 10M / ~1.7 GiB at 1B!)
//! - Mega-hub chunk skip directories (`deg > 64`) + `hub_topk` heads (`in_deg > 256`, full tuples)
//! - Bit-packed `seq -> arg0` + `hub_seq_index` (`out_deg > 256`) replacing 78 MiB `seq_*` arrays
//! - Rare extras sidecar + sparse predicate index (preserving `NONE_U32` dense-predicate sentinel!)
//! - Bounded-RAM streaming k-way merge builder (`build_facts_section_streaming`).

use std::cmp::{Ordering, Reverse};
use std::collections::{BinaryHeap, HashMap};
use std::fs::{self, File};
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::{Path, PathBuf};

use crate::bitpack::{
    bits_needed, bytes_needed_u32, read_packed_u32, read_width_u32, write_width_u32, BitReader,
    BitWriter, BlockedOffsetView, BlockedOffsetWriter, PackedU32Stream,
};
use crate::format::{
    pack_fact_meta, read_u32, read_u64, unpack_fact_meta, EvidenceGrade, KnowledgeLayer,
    TruthValue, NONE_U32,
};
use crate::summary::LandmarkEdge;

pub const MEGA_HUB_DEGREE_THRESHOLD: usize = 256;
pub const MEGA_HUB_TOPK_LEN: usize = 64;
pub const SPARSE_PRED_MAX_FACTS: usize = 4096;
pub const EDGE_CHUNK_SIZE: usize = 64;
const MAX_HUB_SYMS: usize = 255;
const MAX_MERGE_FANIN: usize = 64;
const FACT_HDR_LEN: usize = 192;
const HUB_TOPK_ENTRY_SIZE: usize = 13; // [pred_sym: u32][arg0: u32][seq: u32][meta: u8]

#[derive(Debug, Clone)]
pub struct FactBuildRecord {
    pub seq: u32,
    pub arg0: u32,
    pub pred: u32,
    pub arg1: u32, // NONE_U32 if arity 1 or non-symbol arg1
    pub layer: KnowledgeLayer,
    pub grade: EvidenceGrade,
    pub truth: TruthValue,
    pub extras: Option<Vec<u8>>,
}

#[derive(Debug, Clone, Copy)]
pub struct FactEdge {
    pub seq: u32,
    pub arg0: u32,
    pub pred: u32,
    pub arg1: u32,
    pub layer: KnowledgeLayer,
    pub grade: EvidenceGrade,
    pub truth: TruthValue,
    pub has_extra: bool,
}

/// Fixed 17-byte binary run record spilled during Pass 2 (`owner`, `pred_sym`, `target`, `seq`, `meta`).
#[derive(Clone, Copy, Eq, PartialEq, Ord, PartialOrd)]
pub struct SpilledFactEdge {
    pub owner: u32,
    pub pred: u32,
    pub target: u32,
    pub seq: u32,
    pub meta: u8,
}

impl SpilledFactEdge {
    #[inline]
    pub fn write_to<W: Write>(&self, w: &mut W) -> Result<(), String> {
        let mut b = [0u8; 17];
        b[0..4].copy_from_slice(&self.owner.to_le_bytes());
        b[4..8].copy_from_slice(&self.pred.to_le_bytes());
        b[8..12].copy_from_slice(&self.target.to_le_bytes());
        b[12..16].copy_from_slice(&self.seq.to_le_bytes());
        b[16] = self.meta;
        w.write_all(&b).map_err(|e| e.to_string())
    }

    #[inline]
    pub fn read_opt(r: &mut BufReader<File>) -> Result<Option<Self>, String> {
        let mut b = [0u8; 17];
        match r.read_exact(&mut b) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => return Ok(None),
            Err(e) => return Err(e.to_string()),
        }
        Ok(Some(Self {
            owner: u32::from_le_bytes([b[0], b[1], b[2], b[3]]),
            pred: u32::from_le_bytes([b[4], b[5], b[6], b[7]]),
            target: u32::from_le_bytes([b[8], b[9], b[10], b[11]]),
            seq: u32::from_le_bytes([b[12], b[13], b[14], b[15]]),
            meta: b[16],
        }))
    }
}

#[derive(Clone, Copy)]
struct FactEncodingParams {
    default_layer: u8,
    num_hub_syms: u32,
    pred_bits: u32,
    pred_bytes: u8,
    hub_bits: u32,
    non_hub_bits: u32,
    seq_bits: u32,
    sym_bits: u32,
}

impl FactEncodingParams {
    fn new(sym_count: u32, fact_count: u32, num_preds: u32, num_hub_syms: u32, default_layer: u8) -> Self {
        let pred_max = num_preds.saturating_sub(1);
        Self {
            default_layer,
            num_hub_syms,
            pred_bits: bits_needed(pred_max as u64),
            pred_bytes: bytes_needed_u32(pred_max),
            hub_bits: bits_needed(num_hub_syms.saturating_sub(1) as u64),
            non_hub_bits: bits_needed(sym_count as u64).max(1),
            seq_bits: bits_needed(fact_count.saturating_sub(1) as u64).max(1),
            sym_bits: bits_needed(sym_count as u64).max(1),
        }
    }

    #[inline]
    fn encode_target(&self, sym_id: u32, hub_map: &HashMap<u32, u32>) -> u32 {
        if sym_id == NONE_U32 {
            0
        } else if let Some(&hidx) = hub_map.get(&sym_id) {
            1 + hidx
        } else {
            1 + self.num_hub_syms + sym_id
        }
    }

    #[inline]
    fn decode_target(&self, enc: u32, hub_table_bytes: &[u8], hub_table_off: usize) -> u32 {
        if enc == 0 {
            NONE_U32
        } else if enc <= self.num_hub_syms {
            read_u32(hub_table_bytes, hub_table_off + (enc as usize - 1) * 4)
        } else {
            enc - 1 - self.num_hub_syms
        }
    }
}

#[derive(Clone, Copy)]
struct EncodedEdge {
    pred_idx: u32,
    enc_target: u32,
    seq: u32,
    meta: u8,
}

fn write_run_stream(
    bw: &mut BitWriter,
    edges: &[EncodedEdge],
    p: FactEncodingParams,
    include_seq: bool,
) {
    let mut i = 0usize;
    let std_mask = (p.default_layer & 0x03) | ((TruthValue::True as u8) << 5);
    while i < edges.len() {
        let pred_idx = edges[i].pred_idx;
        let mut j = i + 1;
        while j < edges.len() && edges[j].pred_idx == pred_idx {
            j += 1;
        }
        let run = &edges[i..j];
        let run_len_m1 = run.len() - 1;
        let all_std = run.iter().all(|e| (e.meta & 0xE3) == std_mask);

        bw.write(pred_idx as u64, p.pred_bits);
        if run_len_m1 < 7 {
            bw.write(run_len_m1 as u64, 3);
        } else {
            bw.write(7, 3);
            bw.write_varint((run_len_m1 - 7) as u64);
        }
        bw.write(if all_std { 1 } else { 0 }, 1);

        // First edge target
        let first_t = run[0].enc_target;
        if p.num_hub_syms > 0 {
            if first_t >= 1 && first_t <= p.num_hub_syms {
                bw.write(1, 1);
                bw.write((first_t - 1) as u64, p.hub_bits);
            } else {
                bw.write(0, 1);
                let raw = if first_t == 0 {
                    0
                } else {
                    first_t - p.num_hub_syms
                };
                bw.write(raw as u64, p.non_hub_bits);
            }
        } else {
            let raw = if first_t == 0 { 0 } else { first_t };
            bw.write(raw as u64, p.non_hub_bits);
        }

        let delta_bits = if run.len() > 1 {
            let mut max_d = 0u64;
            for k in 1..run.len() {
                let d = (run[k].enc_target - run[k - 1].enc_target) as u64;
                if d > max_d {
                    max_d = d;
                }
            }
            let db = bits_needed(max_d);
            bw.write(db as u64, 6);
            db
        } else {
            0
        };

        for (k, e) in run.iter().enumerate() {
            if k > 0 {
                let d = (e.enc_target - run[k - 1].enc_target) as u64;
                bw.write(d, delta_bits);
            }
            if all_std {
                bw.write(((e.meta >> 2) & 0x07) as u64, 3);
            } else {
                bw.write(e.meta as u64, 8);
            }
            if include_seq {
                bw.write(e.seq as u64, p.seq_bits);
            }
        }
        i = j;
    }
}

fn encode_symbol_payload(
    edges: &[EncodedEdge],
    p: FactEncodingParams,
    include_seq: bool,
    out: &mut Vec<u8>,
    hub_seq_out: Option<&mut Vec<(u32, u32)>>,
) {
    out.clear();
    if edges.is_empty() {
        return;
    }
    if edges.len() == 1 {
        let e = edges[0];
        let std_mask = (p.default_layer & 0x03) | ((TruthValue::True as u8) << 5);
        let is_std = (e.meta & 0xE3) == std_mask;
        let mut bw = BitWriter::with_capacity(16);
        bw.write(0, 1); // unchunked
        bw.write(1, 1); // single edge
        bw.write(e.pred_idx as u64, p.pred_bits);
        if p.num_hub_syms > 0 {
            if e.enc_target >= 1 && e.enc_target <= p.num_hub_syms {
                bw.write(1, 1);
                bw.write((e.enc_target - 1) as u64, p.hub_bits);
            } else {
                bw.write(0, 1);
                let raw = if e.enc_target == 0 {
                    0
                } else {
                    e.enc_target - p.num_hub_syms
                };
                bw.write(raw as u64, p.non_hub_bits);
            }
        } else {
            bw.write(e.enc_target as u64, p.non_hub_bits);
        }
        if is_std {
            bw.write(1, 1);
            bw.write(((e.meta >> 2) & 0x07) as u64, 3);
        } else {
            bw.write(0, 1);
            bw.write(e.meta as u64, 8);
        }
        if include_seq {
            bw.write(e.seq as u64, p.seq_bits);
        }
        bw.finish();
        out.extend_from_slice(&bw.buf);
        return;
    }

    if edges.len() <= EDGE_CHUNK_SIZE {
        let mut bw = BitWriter::with_capacity(edges.len() * 8 + 4);
        bw.write(0, 1); // unchunked
        bw.write(0, 1); // multi-edge
        bw.write((edges.len() - 2) as u64, 6);
        write_run_stream(&mut bw, edges, p, include_seq);
        bw.finish();
        out.extend_from_slice(&bw.buf);
        return;
    }

    // Chunked mega-hub payload: [0x01][total: varint][num_chunks: varint][dir...][chunks_data...]
    let num_chunks = (edges.len() + EDGE_CHUNK_SIZE - 1) / EDGE_CHUNK_SIZE;
    let mut chunks_data = Vec::with_capacity(edges.len() * 6);
    let mut dir_entries = Vec::with_capacity(num_chunks * (p.pred_bytes as usize + 12));
    let mut seq_entries = hub_seq_out.filter(|_| edges.len() > MEGA_HUB_DEGREE_THRESHOLD);
    if let Some(ref mut se) = seq_entries {
        se.clear();
        se.reserve(edges.len());
    }

    for (cidx, chunk) in edges.chunks(EDGE_CHUNK_SIZE).enumerate() {
        let coff = chunks_data.len() as u64;
        write_width_u32(&mut dir_entries, chunk[0].pred_idx, p.pred_bytes);
        dir_entries.extend_from_slice(&chunk[0].enc_target.to_le_bytes());
        dir_entries.extend_from_slice(&coff.to_le_bytes());
        if let Some(ref mut se) = seq_entries {
            for e in chunk {
                se.push((e.seq, cidx as u32));
            }
        }
        chunks_data.push(chunk.len() as u8);
        let mut bw = BitWriter::with_capacity(chunk.len() * 8);
        write_run_stream(&mut bw, chunk, p, include_seq);
        bw.finish();
        chunks_data.extend_from_slice(&bw.buf);
    }

    out.push(0x01);
    crate::format::put_varint(out, edges.len() as u64);
    crate::format::put_varint(out, num_chunks as u64);
    out.extend_from_slice(&dir_entries);
    out.extend_from_slice(&chunks_data);
}

#[derive(Clone, Copy, Eq, PartialEq)]
struct EdgeMergeItem {
    owner: u32,
    pred_idx: u32,
    enc_target: u32,
    seq: u32,
    meta: u8,
    pred_sym: u32,
    target_sym: u32,
    run_idx: usize,
}

impl Ord for EdgeMergeItem {
    fn cmp(&self, other: &Self) -> Ordering {
        self.owner
            .cmp(&other.owner)
            .then_with(|| self.pred_idx.cmp(&other.pred_idx))
            .then_with(|| self.enc_target.cmp(&other.enc_target))
            .then_with(|| self.seq.cmp(&other.seq))
    }
}

impl PartialOrd for EdgeMergeItem {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

pub fn write_spilled_edge_run(path: &Path, items: &mut Vec<SpilledFactEdge>) -> Result<(), String> {
    items.sort_unstable_by(|a, b| {
        a.owner
            .cmp(&b.owner)
            .then_with(|| a.pred.cmp(&b.pred))
            .then_with(|| a.target.cmp(&b.target))
            .then_with(|| a.seq.cmp(&b.seq))
    });
    let mut w = BufWriter::with_capacity(
        512 * 1024,
        File::create(path).map_err(|e| e.to_string())?,
    );
    for it in items.iter() {
        it.write_to(&mut w)?;
    }
    w.flush().map_err(|e| e.to_string())?;
    items.clear();
    Ok(())
}

/// Multi-pass reduces spilled runs whenever `runs.len() > MAX_MERGE_FANIN` so we never hit EMFILE.
fn reduce_edge_runs(
    mut runs: Vec<PathBuf>,
    work_dir: &Path,
    tag: &str,
) -> Result<Vec<PathBuf>, String> {
    let mut pass = 0usize;
    while runs.len() > MAX_MERGE_FANIN {
        let mut next = Vec::new();
        for (ci, chunk) in runs.chunks(MAX_MERGE_FANIN).enumerate() {
            let out_p = work_dir.join(format!("{tag}_merge_{pass}_{ci}.bin"));
            let mut readers = Vec::with_capacity(chunk.len());
            let mut heap: BinaryHeap<Reverse<((u32, u32, u32, u32), SpilledFactEdge, usize)>> =
                BinaryHeap::new();
            for (ri, p) in chunk.iter().enumerate() {
                let mut r =
                    BufReader::with_capacity(128 * 1024, File::open(p).map_err(|e| e.to_string())?);
                if let Some(it) = SpilledFactEdge::read_opt(&mut r)? {
                    heap.push(Reverse(((it.owner, it.pred, it.target, it.seq), it, ri)));
                }
                readers.push(r);
            }
            let mut w = BufWriter::with_capacity(
                512 * 1024,
                File::create(&out_p).map_err(|e| e.to_string())?,
            );
            while let Some(Reverse((_, it, ri))) = heap.pop() {
                it.write_to(&mut w)?;
                if let Some(nxt) = SpilledFactEdge::read_opt(&mut readers[ri])? {
                    heap.push(Reverse(((nxt.owner, nxt.pred, nxt.target, nxt.seq), nxt, ri)));
                }
            }
            w.flush().map_err(|e| e.to_string())?;
            drop(readers);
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

#[derive(Clone)]
struct HubSeqEntry {
    sym: u32,
    data_off: u64,
    len: u32,
    chunk_bytes: u8,
}

#[allow(clippy::too_many_arguments)]
/// Bounded-RAM streaming builder for `[S4]` v2 reading spilled `out`/`in` run files,
/// raw `seq_arg0`, and `extras`, emitting the final serialized section straight to `out_path`.
/// Returns any collected landmark edges between `lm_flag` nodes.
pub fn build_facts_section_streaming(
    sym_count: usize,
    fact_count: u32,
    default_layer: KnowledgeLayer,
    pred_counts: &HashMap<u32, u32>,
    top_hub_syms: &[u32],
    importance: &[u16],
    lm_flag: &[bool],
    landmark_edge_limit: usize,
    out_runs: Vec<PathBuf>,
    in_runs: Vec<PathBuf>,
    seq_arg0_path: &Path,
    extras_idx: &[(u32, u64, u32)],
    extras_blob_path: &Path,
    work_dir: &Path,
    out_path: &Path,
) -> Result<Vec<LandmarkEdge>, String> {
    // 1. Predicate table ordered by frequency DESC so hottest 16 predicates use 4-bit codes.
    let mut pred_freq: Vec<(u32, u32)> = pred_counts.iter().map(|(&p, &c)| (p, c)).collect();
    pred_freq.sort_unstable_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    let pred_table: Vec<u32> = pred_freq.iter().map(|&(p, _)| p).collect();
    let mut pred_to_idx: HashMap<u32, u32> = HashMap::with_capacity(pred_table.len());
    for (i, &psym) in pred_table.iter().enumerate() {
        pred_to_idx.insert(psym, i as u32);
    }
    let mut pred_sym_map: Vec<(u32, u32)> = pred_table
        .iter()
        .enumerate()
        .map(|(i, &ps)| (ps, i as u32))
        .collect();
    pred_sym_map.sort_unstable_by_key(|&(ps, _)| ps);

    // 2. Top-255 frequent hub symbol table sorted by sym_id ASC.
    let mut hub_syms: Vec<u32> = top_hub_syms.iter().copied().take(MAX_HUB_SYMS).collect();
    hub_syms.sort_unstable();
    hub_syms.dedup();
    let mut hub_map: HashMap<u32, u32> = HashMap::with_capacity(hub_syms.len());
    for (i, &s) in hub_syms.iter().enumerate() {
        hub_map.insert(s, i as u32);
    }

    let params = FactEncodingParams::new(
        sym_count as u32,
        fact_count,
        pred_table.len() as u32,
        hub_syms.len() as u32,
        default_layer as u8,
    );

    // Sparse predicate seq buckets (only allocated for predicates with count <= SPARSE_PRED_MAX_FACTS).
    let mut sparse_buckets: HashMap<u32, Vec<u32>> = HashMap::new();
    for (&psym, &cnt) in pred_counts {
        if cnt as usize <= SPARSE_PRED_MAX_FACTS {
            sparse_buckets.insert(psym, Vec::with_capacity(cnt as usize));
        }
    }

    // 3. K-way merge CSR-Out runs (re-ordered by (owner, pred_idx, enc_target, seq) per symbol!).
    let out_runs = reduce_edge_runs(out_runs, work_dir, "s4_out")?;
    let out_data_path = work_dir.join("s4_out_data.bin");
    let hub_seq_data_path = work_dir.join("s4_hub_seq_data.bin");
    let mut out_bw = BlockedOffsetWriter::new(
        BufWriter::with_capacity(512 * 1024, File::create(&out_data_path).map_err(|e| e.to_string())?),
        sym_count,
    );
    let mut hub_seq_w = BufWriter::with_capacity(
        256 * 1024,
        File::create(&hub_seq_data_path).map_err(|e| e.to_string())?,
    );
    let mut hub_seq_meta: Vec<HubSeqEntry> = Vec::new();
    let mut hub_seq_data_len = 0u64;
    let mut lm_edges: Vec<LandmarkEdge> = Vec::with_capacity(landmark_edge_limit.min(512));

    {
        let mut readers = Vec::with_capacity(out_runs.len());
        let mut heap: BinaryHeap<Reverse<((u32, u32), EdgeMergeItem)>> = BinaryHeap::new();
        for (ri, p) in out_runs.iter().enumerate() {
            let mut r =
                BufReader::with_capacity(128 * 1024, File::open(p).map_err(|e| e.to_string())?);
            if let Some(sp) = SpilledFactEdge::read_opt(&mut r)? {
                let pred_idx = pred_to_idx.get(&sp.pred).copied().unwrap_or(0);
                let enc_target = params.encode_target(sp.target, &hub_map);
                heap.push(Reverse((
                    (sp.owner, sp.seq),
                    EdgeMergeItem {
                        owner: sp.owner,
                        pred_idx,
                        enc_target,
                        seq: sp.seq,
                        meta: sp.meta,
                        pred_sym: sp.pred,
                        target_sym: sp.target,
                        run_idx: ri,
                    },
                )));
            }
            readers.push(r);
        }

        let mut next_sym = 0usize;
        let mut sym_edges: Vec<EncodedEdge> = Vec::new();
        let mut payload_buf: Vec<u8> = Vec::new();
        let mut seq_tmp: Vec<(u32, u32)> = Vec::new();

        // Peek helper: because spilled runs are ordered by `(owner, pred_sym, target_sym, seq)`,
        // we group ALL edges for one `owner` from the min-heap (keyed strictly by `owner` first!),
        // then sort that single symbol's edges by `(pred_idx, enc_target, seq)`.
        while let Some(Reverse((_, first))) = heap.pop() {
            let owner = first.owner as usize;
            while next_sym < owner {
                out_bw.push_item(&[])?;
                next_sym += 1;
            }
            sym_edges.clear();
            let mut push_edge = |it: EdgeMergeItem| {
                sym_edges.push(EncodedEdge {
                    pred_idx: it.pred_idx,
                    enc_target: it.enc_target,
                    seq: it.seq,
                    meta: it.meta,
                });
                if let Some(bucket) = sparse_buckets.get_mut(&it.pred_sym) {
                    bucket.push(it.seq);
                }
                if lm_edges.len() < landmark_edge_limit
                    && it.target_sym != NONE_U32
                    && (it.owner as usize) < lm_flag.len()
                    && (it.target_sym as usize) < lm_flag.len()
                    && lm_flag[it.owner as usize]
                    && lm_flag[it.target_sym as usize]
                {
                    let (layer, grade, truth, _) = unpack_fact_meta(it.meta);
                    lm_edges.push(LandmarkEdge {
                        seq: it.seq,
                        arg0: it.owner,
                        pred: it.pred_sym,
                        arg1: it.target_sym,
                        layer,
                        grade,
                        truth,
                    });
                }
            };
            push_edge(first);
            if let Some(sp) = SpilledFactEdge::read_opt(&mut readers[first.run_idx])? {
                let pred_idx = pred_to_idx.get(&sp.pred).copied().unwrap_or(0);
                let enc_target = params.encode_target(sp.target, &hub_map);
                heap.push(Reverse((
                    (sp.owner, sp.seq),
                    EdgeMergeItem {
                        owner: sp.owner,
                        pred_idx,
                        enc_target,
                        seq: sp.seq,
                        meta: sp.meta,
                        pred_sym: sp.pred,
                        target_sym: sp.target,
                        run_idx: first.run_idx,
                    },
                )));
            }
            while let Some(&Reverse(((peek_owner, _), _))) = heap.peek() {
                if peek_owner as usize != owner {
                    break;
                }
                let Reverse((_, it)) = heap.pop().unwrap();
                push_edge(it);
                if let Some(sp) = SpilledFactEdge::read_opt(&mut readers[it.run_idx])? {
                    let pred_idx = pred_to_idx.get(&sp.pred).copied().unwrap_or(0);
                    let enc_target = params.encode_target(sp.target, &hub_map);
                    heap.push(Reverse((
                        (sp.owner, sp.seq),
                        EdgeMergeItem {
                            owner: sp.owner,
                            pred_idx,
                            enc_target,
                            seq: sp.seq,
                            meta: sp.meta,
                            pred_sym: sp.pred,
                            target_sym: sp.target,
                            run_idx: it.run_idx,
                        },
                    )));
                }
            }

            if sym_edges.len() > 1 {
                sym_edges.sort_unstable_by(|a, b| {
                    a.pred_idx
                        .cmp(&b.pred_idx)
                        .then_with(|| a.enc_target.cmp(&b.enc_target))
                        .then_with(|| a.seq.cmp(&b.seq))
                });
            }
            let want_hub_seq = sym_edges.len() > MEGA_HUB_DEGREE_THRESHOLD;
            encode_symbol_payload(
                &sym_edges,
                params,
                true,
                &mut payload_buf,
                if want_hub_seq {
                    Some(&mut seq_tmp)
                } else {
                    None
                },
            );
            out_bw.push_item(&payload_buf)?;
            next_sym += 1;

            if want_hub_seq && !seq_tmp.is_empty() {
                seq_tmp.sort_unstable_by_key(|&(seq, _)| seq);
                let num_chunks = (sym_edges.len() + EDGE_CHUNK_SIZE - 1) / EDGE_CHUNK_SIZE;
                let chunk_bytes: u8 = if num_chunks <= 0xFFFF { 2 } else { 4 };
                let off = hub_seq_data_len;
                for &(seq, cidx) in &seq_tmp {
                    hub_seq_w
                        .write_all(&seq.to_le_bytes())
                        .map_err(|e| e.to_string())?;
                    let cb = cidx.to_le_bytes();
                    hub_seq_w
                        .write_all(&cb[..chunk_bytes as usize])
                        .map_err(|e| e.to_string())?;
                }
                hub_seq_data_len += seq_tmp.len() as u64 * (4 + chunk_bytes as u64);
                hub_seq_meta.push(HubSeqEntry {
                    sym: owner as u32,
                    data_off: off,
                    len: seq_tmp.len() as u32,
                    chunk_bytes,
                });
            }
        }
        while next_sym < sym_count {
            out_bw.push_item(&[])?;
            next_sym += 1;
        }
    }
    for p in out_runs {
        let _ = fs::remove_file(p);
    }
    hub_seq_w.flush().map_err(|e| e.to_string())?;
    drop(hub_seq_w);
    let (_, out_offsets, out_data_len, _) = out_bw.finish()?;

    // 4. K-way merge CSR-In runs (NO `seq` stored in payload; top-64 hub heads store full 13 B tuples).
    let in_runs = reduce_edge_runs(in_runs, work_dir, "s4_in")?;
    let in_data_path = work_dir.join("s4_in_data.bin");
    let hub_topk_data_path = work_dir.join("s4_hub_topk_data.bin");
    let mut in_bw = BlockedOffsetWriter::new(
        BufWriter::with_capacity(512 * 1024, File::create(&in_data_path).map_err(|e| e.to_string())?),
        sym_count,
    );
    let mut hub_topk_w = BufWriter::with_capacity(
        64 * 1024,
        File::create(&hub_topk_data_path).map_err(|e| e.to_string())?,
    );
    let mut hub_topk_meta: Vec<(u32, u64, u32)> = Vec::new();
    let mut hub_topk_data_len = 0u64;

    {
        let mut readers = Vec::with_capacity(in_runs.len());
        let mut heap: BinaryHeap<Reverse<((u32, u32), EdgeMergeItem)>> = BinaryHeap::new();
        for (ri, p) in in_runs.iter().enumerate() {
            let mut r =
                BufReader::with_capacity(128 * 1024, File::open(p).map_err(|e| e.to_string())?);
            if let Some(sp) = SpilledFactEdge::read_opt(&mut r)? {
                let pred_idx = pred_to_idx.get(&sp.pred).copied().unwrap_or(0);
                let enc_target = params.encode_target(sp.target, &hub_map);
                heap.push(Reverse((
                    (sp.owner, sp.seq),
                    EdgeMergeItem {
                        owner: sp.owner,
                        pred_idx,
                        enc_target,
                        seq: sp.seq,
                        meta: sp.meta,
                        pred_sym: sp.pred,
                        target_sym: sp.target,
                        run_idx: ri,
                    },
                )));
            }
            readers.push(r);
        }

        let mut next_sym = 0usize;
        let mut sym_edges: Vec<EncodedEdge> = Vec::new();
        let mut hub_raw: Vec<(u32, u32, u32, u8)> = Vec::new();
        let mut payload_buf: Vec<u8> = Vec::new();

        while let Some(Reverse((_, first))) = heap.pop() {
            let owner = first.owner as usize;
            while next_sym < owner {
                in_bw.push_item(&[])?;
                next_sym += 1;
            }
            sym_edges.clear();
            hub_raw.clear();
            let mut push_edge = |it: EdgeMergeItem| {
                sym_edges.push(EncodedEdge {
                    pred_idx: it.pred_idx,
                    enc_target: it.enc_target,
                    seq: it.seq,
                    meta: it.meta,
                });
                hub_raw.push((it.pred_sym, it.target_sym, it.seq, it.meta));
            };
            push_edge(first);
            if let Some(sp) = SpilledFactEdge::read_opt(&mut readers[first.run_idx])? {
                let pred_idx = pred_to_idx.get(&sp.pred).copied().unwrap_or(0);
                let enc_target = params.encode_target(sp.target, &hub_map);
                heap.push(Reverse((
                    (sp.owner, sp.seq),
                    EdgeMergeItem {
                        owner: sp.owner,
                        pred_idx,
                        enc_target,
                        seq: sp.seq,
                        meta: sp.meta,
                        pred_sym: sp.pred,
                        target_sym: sp.target,
                        run_idx: first.run_idx,
                    },
                )));
            }
            while let Some(&Reverse(((peek_owner, _), _))) = heap.peek() {
                if peek_owner as usize != owner {
                    break;
                }
                let Reverse((_, it)) = heap.pop().unwrap();
                push_edge(it);
                if let Some(sp) = SpilledFactEdge::read_opt(&mut readers[it.run_idx])? {
                    let pred_idx = pred_to_idx.get(&sp.pred).copied().unwrap_or(0);
                    let enc_target = params.encode_target(sp.target, &hub_map);
                    heap.push(Reverse((
                        (sp.owner, sp.seq),
                        EdgeMergeItem {
                            owner: sp.owner,
                            pred_idx,
                            enc_target,
                            seq: sp.seq,
                            meta: sp.meta,
                            pred_sym: sp.pred,
                            target_sym: sp.target,
                            run_idx: it.run_idx,
                        },
                    )));
                }
            }

            if sym_edges.len() > MEGA_HUB_DEGREE_THRESHOLD {
                let k = hub_raw.len().min(MEGA_HUB_TOPK_LEN);
                let cmp_hub = |a: &(u32, u32, u32, u8), b: &(u32, u32, u32, u8)| {
                    let ia = importance.get(a.1 as usize).copied().unwrap_or(0);
                    let ib = importance.get(b.1 as usize).copied().unwrap_or(0);
                    let (_, ga, _, _) = unpack_fact_meta(a.3);
                    let (_, gb, _, _) = unpack_fact_meta(b.3);
                    ib.cmp(&ia)
                        .then_with(|| (ga as u8).cmp(&(gb as u8)))
                        .then_with(|| a.2.cmp(&b.2))
                };
                if hub_raw.len() > k {
                    hub_raw.select_nth_unstable_by(k, cmp_hub);
                    hub_raw.truncate(k);
                }
                hub_raw.sort_unstable_by(cmp_hub);
                let off = hub_topk_data_len;
                for &(ps, a0, seq, meta) in &hub_raw {
                    let mut entry = [0u8; HUB_TOPK_ENTRY_SIZE];
                    entry[0..4].copy_from_slice(&ps.to_le_bytes());
                    entry[4..8].copy_from_slice(&a0.to_le_bytes());
                    entry[8..12].copy_from_slice(&seq.to_le_bytes());
                    entry[12] = meta;
                    hub_topk_w.write_all(&entry).map_err(|e| e.to_string())?;
                }
                hub_topk_data_len += (hub_raw.len() * HUB_TOPK_ENTRY_SIZE) as u64;
                hub_topk_meta.push((owner as u32, off, hub_raw.len() as u32));
            }

            if sym_edges.len() > 1 {
                sym_edges.sort_unstable_by(|a, b| {
                    a.pred_idx
                        .cmp(&b.pred_idx)
                        .then_with(|| a.enc_target.cmp(&b.enc_target))
                        .then_with(|| a.seq.cmp(&b.seq))
                });
            }
            encode_symbol_payload(&sym_edges, params, false, &mut payload_buf, None);
            in_bw.push_item(&payload_buf)?;
            next_sym += 1;
        }
        while next_sym < sym_count {
            in_bw.push_item(&[])?;
            next_sym += 1;
        }
    }
    for p in in_runs {
        let _ = fs::remove_file(p);
    }
    hub_topk_w.flush().map_err(|e| e.to_string())?;
    drop(hub_topk_w);
    let (_, in_offsets, in_data_len, _) = in_bw.finish()?;

    // 5. Pack `seq -> arg0` at exact `sym_bits`.
    let seq_arg0_packed_path = work_dir.join("s4_seq_arg0_packed.bin");
    let seq_arg0_len = {
        let mut r = BufReader::with_capacity(
            512 * 1024,
            File::open(seq_arg0_path).map_err(|e| e.to_string())?,
        );
        let mut ps = PackedU32Stream::new(
            BufWriter::with_capacity(
                512 * 1024,
                File::create(&seq_arg0_packed_path).map_err(|e| e.to_string())?,
            ),
            params.sym_bits,
        );
        let mut b = [0u8; 4];
        for _ in 0..fact_count {
            r.read_exact(&mut b).map_err(|e| e.to_string())?;
            let a0 = u32::from_le_bytes(b);
            let enc = if a0 == NONE_U32 { sym_count as u32 } else { a0 };
            ps.push(enc).map_err(|e| e.to_string())?;
        }
        let (_, written) = ps.finish().map_err(|e| e.to_string())?;
        written
    };

    // 6. Build sparse predicate metadata (`NONE_U32` sentinel for dense predicates > SPARSE_PRED_MAX_FACTS!).
    let mut sparse_meta: Vec<(u32, u64, u32)> = Vec::with_capacity(pred_counts.len());
    let mut sparse_data: Vec<u8> = Vec::new();
    let mut all_preds: Vec<u32> = pred_counts.keys().copied().collect();
    all_preds.sort_unstable();
    for psym in all_preds {
        let cnt = pred_counts.get(&psym).copied().unwrap_or(0) as usize;
        if cnt > SPARSE_PRED_MAX_FACTS {
            sparse_meta.push((psym, 0, NONE_U32));
        } else {
            let mut seqs = sparse_buckets.remove(&psym).unwrap_or_default();
            seqs.sort_unstable();
            let off = sparse_data.len() as u64;
            for &s in &seqs {
                sparse_data.extend_from_slice(&s.to_le_bytes());
            }
            sparse_meta.push((psym, off, seqs.len() as u32));
        }
    }

    // 7. Compute exact 8-byte aligned layout and stream `[S4]` straight to `out_path`.
    let extras_blob_len = fs::metadata(extras_blob_path).map(|m| m.len()).unwrap_or(0);
    let align8 = |x: u64| (x + 7) & !7;
    let pred_table_off = FACT_HDR_LEN as u64;
    let pred_sym_map_off = pred_table_off + (pred_table.len() as u64) * 4;
    let hub_sym_table_off = pred_sym_map_off + (pred_sym_map.len() as u64) * 8;
    let out_offsets_off = align8(hub_sym_table_off + (hub_syms.len() as u64) * 4);
    let out_data_off = out_offsets_off + (out_offsets.len() as u64) * 8;
    let in_offsets_off = align8(out_data_off + out_data_len);
    let in_data_off = in_offsets_off + (in_offsets.len() as u64) * 8;
    let seq_arg0_off = align8(in_data_off + in_data_len);
    let hub_seq_meta_off = align8(seq_arg0_off + seq_arg0_len);
    let hub_seq_data_off = align8(hub_seq_meta_off + (hub_seq_meta.len() as u64) * 20);
    let hub_topk_meta_off = align8(hub_seq_data_off + hub_seq_data_len);
    let hub_topk_data_off = hub_topk_meta_off + (hub_topk_meta.len() as u64) * 16;
    let extras_idx_off = align8(hub_topk_data_off + hub_topk_data_len);
    let extras_blob_off = extras_idx_off + (extras_idx.len() as u64) * 16;
    let sparse_meta_off = align8(extras_blob_off + extras_blob_len);
    let sparse_data_off = sparse_meta_off + (sparse_meta.len() as u64) * 16;

    let mut hdr = [0u8; FACT_HDR_LEN];
    hdr[0..4].copy_from_slice(&(sym_count as u32).to_le_bytes());
    hdr[4..8].copy_from_slice(&fact_count.to_le_bytes());
    hdr[8..12].copy_from_slice(&(pred_table.len() as u32).to_le_bytes());
    hdr[12..16].copy_from_slice(&(hub_syms.len() as u32).to_le_bytes());
    hdr[16..20].copy_from_slice(&(hub_topk_meta.len() as u32).to_le_bytes());
    hdr[20..24].copy_from_slice(&(hub_seq_meta.len() as u32).to_le_bytes());
    hdr[24..28].copy_from_slice(&(extras_idx.len() as u32).to_le_bytes());
    hdr[28..32].copy_from_slice(&(sparse_meta.len() as u32).to_le_bytes());
    hdr[32] = params.sym_bits as u8;
    hdr[33] = params.seq_bits as u8;
    hdr[34] = params.default_layer;
    hdr[35] = params.pred_bits as u8;
    hdr[36] = params.pred_bytes;
    hdr[37] = params.hub_bits as u8;
    hdr[38] = params.non_hub_bits as u8;
    let offs = [
        pred_table_off,
        pred_sym_map_off,
        hub_sym_table_off,
        out_offsets_off,
        out_data_off,
        in_offsets_off,
        in_data_off,
        seq_arg0_off,
        hub_seq_meta_off,
        hub_seq_data_off,
        hub_topk_meta_off,
        hub_topk_data_off,
        extras_idx_off,
        extras_blob_off,
        sparse_meta_off,
        sparse_data_off,
    ];
    for (i, &v) in offs.iter().enumerate() {
        hdr[40 + i * 8..48 + i * 8].copy_from_slice(&v.to_le_bytes());
    }

    let mut out = BufWriter::with_capacity(
        1024 * 1024,
        File::create(out_path).map_err(|e| e.to_string())?,
    );
    let mut written = 0u64;
    let pad_to = |w: &mut BufWriter<File>, cur: &mut u64, target: u64| -> Result<(), String> {
        while *cur < target {
            let chunk = ((target - *cur) as usize).min(16);
            w.write_all(&[0u8; 16][..chunk]).map_err(|e| e.to_string())?;
            *cur += chunk as u64;
        }
        Ok(())
    };
    out.write_all(&hdr).map_err(|e| e.to_string())?;
    written += FACT_HDR_LEN as u64;

    for &ps in &pred_table {
        out.write_all(&ps.to_le_bytes()).map_err(|e| e.to_string())?;
        written += 4;
    }
    for &(ps, pi) in &pred_sym_map {
        out.write_all(&ps.to_le_bytes()).map_err(|e| e.to_string())?;
        out.write_all(&pi.to_le_bytes()).map_err(|e| e.to_string())?;
        written += 8;
    }
    for &hs in &hub_syms {
        out.write_all(&hs.to_le_bytes()).map_err(|e| e.to_string())?;
        written += 4;
    }
    pad_to(&mut out, &mut written, out_offsets_off)?;
    for &o in &out_offsets {
        out.write_all(&o.to_le_bytes()).map_err(|e| e.to_string())?;
        written += 8;
    }
    written += copy_file_into(&out_data_path, &mut out)?;
    let _ = fs::remove_file(&out_data_path);

    pad_to(&mut out, &mut written, in_offsets_off)?;
    for &o in &in_offsets {
        out.write_all(&o.to_le_bytes()).map_err(|e| e.to_string())?;
        written += 8;
    }
    written += copy_file_into(&in_data_path, &mut out)?;
    let _ = fs::remove_file(&in_data_path);

    pad_to(&mut out, &mut written, seq_arg0_off)?;
    written += copy_file_into(&seq_arg0_packed_path, &mut out)?;
    let _ = fs::remove_file(&seq_arg0_packed_path);

    pad_to(&mut out, &mut written, hub_seq_meta_off)?;
    for e in &hub_seq_meta {
        out.write_all(&e.sym.to_le_bytes()).map_err(|er| er.to_string())?;
        out.write_all(&e.data_off.to_le_bytes()).map_err(|er| er.to_string())?;
        out.write_all(&e.len.to_le_bytes()).map_err(|er| er.to_string())?;
        out.write_all(&[e.chunk_bytes, 0, 0, 0]).map_err(|er| er.to_string())?;
        written += 20;
    }
    pad_to(&mut out, &mut written, hub_seq_data_off)?;
    written += copy_file_into(&hub_seq_data_path, &mut out)?;
    let _ = fs::remove_file(&hub_seq_data_path);

    pad_to(&mut out, &mut written, hub_topk_meta_off)?;
    for &(sym, off, len) in &hub_topk_meta {
        out.write_all(&sym.to_le_bytes()).map_err(|e| e.to_string())?;
        out.write_all(&off.to_le_bytes()).map_err(|e| e.to_string())?;
        out.write_all(&len.to_le_bytes()).map_err(|e| e.to_string())?;
        written += 16;
    }
    written += copy_file_into(&hub_topk_data_path, &mut out)?;
    let _ = fs::remove_file(&hub_topk_data_path);

    pad_to(&mut out, &mut written, extras_idx_off)?;
    for &(seq, off, len) in extras_idx {
        out.write_all(&seq.to_le_bytes()).map_err(|e| e.to_string())?;
        out.write_all(&off.to_le_bytes()).map_err(|e| e.to_string())?;
        out.write_all(&len.to_le_bytes()).map_err(|e| e.to_string())?;
        written += 16;
    }
    if extras_blob_len > 0 {
        written += copy_file_into(extras_blob_path, &mut out)?;
    }

    pad_to(&mut out, &mut written, sparse_meta_off)?;
    for &(ps, off, len) in &sparse_meta {
        out.write_all(&ps.to_le_bytes()).map_err(|e| e.to_string())?;
        out.write_all(&off.to_le_bytes()).map_err(|e| e.to_string())?;
        out.write_all(&len.to_le_bytes()).map_err(|e| e.to_string())?;
        written += 16;
    }
    out.write_all(&sparse_data).map_err(|e| e.to_string())?;
    out.flush().map_err(|e| e.to_string())?;
    Ok(lm_edges)
}

fn copy_file_into(src_path: &Path, dst: &mut BufWriter<File>) -> Result<u64, String> {
    let mut src = File::open(src_path).map_err(|e| e.to_string())?;
    let mut buf = vec![0u8; 512 * 1024];
    let mut total = 0u64;
    loop {
        let n = src.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            return Ok(total);
        }
        dst.write_all(&buf[..n]).map_err(|e| e.to_string())?;
        total += n as u64;
    }
}

/// Zero-copy mmap view over `[S4]` v2.
pub struct FactsView<'a> {
    bytes: &'a [u8],
    sym_count: u32,
    fact_count: u32,
    num_preds: usize,
    hub_topk_count: usize,
    hub_seq_count: usize,
    extras_count: usize,
    sparse_count: usize,
    params: FactEncodingParams,
    pred_table_off: usize,
    pred_sym_map_off: usize,
    hub_sym_table_off: usize,
    out_offsets_off: usize,
    out_data_off: usize,
    in_offsets_off: usize,
    in_data_off: usize,
    seq_arg0_off: usize,
    hub_seq_meta_off: usize,
    hub_seq_data_off: usize,
    hub_topk_meta_off: usize,
    hub_topk_data_off: usize,
    extras_idx_off: usize,
    extras_blob_off: usize,
    sparse_meta_off: usize,
    sparse_data_off: usize,
}

impl<'a> FactsView<'a> {
    pub fn open(bytes: &'a [u8]) -> Result<Self, String> {
        if bytes.len() < FACT_HDR_LEN {
            return Err("[S4] facts CSR v2 section too short".to_string());
        }
        let off = |i: usize| read_u64(bytes, 40 + i * 8) as usize;
        let sym_count = read_u32(bytes, 0);
        let fact_count = read_u32(bytes, 4);
        let num_preds = read_u32(bytes, 8) as usize;
        let num_hub_syms = read_u32(bytes, 12);
        let params = FactEncodingParams {
            default_layer: bytes[34],
            num_hub_syms,
            pred_bits: bytes[35] as u32,
            pred_bytes: bytes[36],
            hub_bits: bytes[37] as u32,
            non_hub_bits: bytes[38] as u32,
            seq_bits: bytes[33] as u32,
            sym_bits: bytes[32] as u32,
        };
        Ok(Self {
            bytes,
            sym_count,
            fact_count,
            num_preds,
            hub_topk_count: read_u32(bytes, 16) as usize,
            hub_seq_count: read_u32(bytes, 20) as usize,
            extras_count: read_u32(bytes, 24) as usize,
            sparse_count: read_u32(bytes, 28) as usize,
            params,
            pred_table_off: off(0),
            pred_sym_map_off: off(1),
            hub_sym_table_off: off(2),
            out_offsets_off: off(3),
            out_data_off: off(4),
            in_offsets_off: off(5),
            in_data_off: off(6),
            seq_arg0_off: off(7),
            hub_seq_meta_off: off(8),
            hub_seq_data_off: off(9),
            hub_topk_meta_off: off(10),
            hub_topk_data_off: off(11),
            extras_idx_off: off(12),
            extras_blob_off: off(13),
            sparse_meta_off: off(14),
            sparse_data_off: off(15),
        })
    }

    pub fn fact_count(&self) -> u32 {
        self.fact_count
    }

    pub fn sym_count(&self) -> u32 {
        self.sym_count
    }

    pub fn num_preds(&self) -> usize {
        self.num_preds
    }

    #[inline]
    pub fn pred_sym_at(&self, pred_idx: usize) -> u32 {
        self.pred_sym_of(pred_idx as u32)
    }

    #[inline]
    pub fn find_pred_idx_pub(&self, pred_sym: u32) -> Option<u32> {
        self.find_pred_idx(pred_sym)
    }

    #[inline]
    fn pred_sym_of(&self, pred_idx: u32) -> u32 {
        read_u32(self.bytes, self.pred_table_off + pred_idx as usize * 4)
    }

    #[inline]
    fn find_pred_idx(&self, pred_sym: u32) -> Option<u32> {
        let mut lo = 0usize;
        let mut hi = self.num_preds;
        while lo < hi {
            let mid = lo + (hi - lo) / 2;
            let s = read_u32(self.bytes, self.pred_sym_map_off + mid * 8);
            match s.cmp(&pred_sym) {
                Ordering::Less => lo = mid + 1,
                Ordering::Greater => hi = mid,
                Ordering::Equal => {
                    return Some(read_u32(self.bytes, self.pred_sym_map_off + mid * 8 + 4));
                }
            }
        }
        None
    }

    #[inline]
    fn encode_target(&self, sym_id: u32) -> u32 {
        if sym_id == NONE_U32 {
            return 0;
        }
        let n = self.params.num_hub_syms as usize;
        if n > 0 {
            let mut lo = 0usize;
            let mut hi = n;
            while lo < hi {
                let mid = lo + (hi - lo) / 2;
                let s = read_u32(self.bytes, self.hub_sym_table_off + mid * 4);
                match s.cmp(&sym_id) {
                    Ordering::Less => lo = mid + 1,
                    Ordering::Greater => hi = mid,
                    Ordering::Equal => return 1 + mid as u32,
                }
            }
        }
        1 + self.params.num_hub_syms + sym_id
    }

    #[inline]
    fn decode_target(&self, enc: u32) -> u32 {
        self.params
            .decode_target(enc, self.bytes, self.hub_sym_table_off)
    }

    #[inline]
    fn out_payload(&self, arg0: u32) -> &'a [u8] {
        BlockedOffsetView::new(self.bytes, self.sym_count, self.out_offsets_off, self.out_data_off)
            .get(arg0)
    }

    #[inline]
    fn in_payload(&self, arg1: u32) -> &'a [u8] {
        BlockedOffsetView::new(self.bytes, self.sym_count, self.in_offsets_off, self.in_data_off)
            .get(arg1)
    }

    #[inline]
    fn read_first_target(&self, br: &mut BitReader<'_>) -> u32 {
        if self.params.num_hub_syms > 0 {
            let is_hub = br.read(1);
            if is_hub != 0 {
                1 + br.read(self.params.hub_bits) as u32
            } else {
                let raw = br.read(self.params.non_hub_bits) as u32;
                if raw == 0 {
                    0
                } else {
                    raw + self.params.num_hub_syms
                }
            }
        } else {
            br.read(self.params.non_hub_bits) as u32
        }
    }

    #[inline]
    fn std_meta(&self, grade: u8) -> u8 {
        (self.params.default_layer & 0x03)
            | ((grade & 0x07) << 2)
            | ((TruthValue::True as u8) << 5)
    }

    /// Decodes a run stream of exactly `edge_count` edges, invoking `visit(pred_idx, enc_target, meta, seq)`.
    /// Stops early when `visit` returns `false`.
    fn decode_runs<F>(&self, slice: &[u8], edge_count: usize, include_seq: bool, mut visit: F)
    where
        F: FnMut(u32, u32, u8, u32) -> bool,
    {
        let mut br = BitReader::new(slice);
        self.decode_runs_reader(&mut br, edge_count, include_seq, &mut visit);
    }

    fn decode_runs_reader<F>(
        &self,
        br: &mut BitReader<'_>,
        edge_count: usize,
        include_seq: bool,
        visit: &mut F,
    ) where
        F: FnMut(u32, u32, u8, u32) -> bool,
    {
        let mut emitted = 0usize;
        while emitted < edge_count {
            let pred_idx = br.read(self.params.pred_bits) as u32;
            let rl_raw = br.read(3) as usize;
            let run_len = if rl_raw < 7 {
                rl_raw + 1
            } else {
                br.read_varint() as usize + 8
            };
            let all_std = br.read(1) != 0;
            let mut prev_t = self.read_first_target(br);
            let delta_bits = if run_len > 1 {
                br.read(6) as u32
            } else {
                0
            };
            for k in 0..run_len {
                let enc_t = if k == 0 {
                    prev_t
                } else {
                    let t = prev_t + br.read(delta_bits) as u32;
                    prev_t = t;
                    t
                };
                let meta = if all_std {
                    self.std_meta(br.read(3) as u8)
                } else {
                    br.read(8) as u8
                };
                let seq = if include_seq {
                    br.read(self.params.seq_bits) as u32
                } else {
                    NONE_U32
                };
                if !visit(pred_idx, enc_t, meta, seq) {
                    return;
                }
                emitted += 1;
            }
        }
    }

    fn parse_chunk_header(&self, payload: &'a [u8]) -> (usize, usize, usize) {
        let mut pos = 1usize;
        let _total = crate::format::read_varint(payload, &mut pos);
        let num_chunks = crate::format::read_varint(payload, &mut pos) as usize;
        let dir_off = pos;
        let entry_sz = self.params.pred_bytes as usize + 12;
        let chunks_data_off = dir_off + num_chunks * entry_sz;
        (num_chunks, dir_off, chunks_data_off)
    }

    #[inline]
    fn chunk_slice(&self, payload: &'a [u8], dir_off: usize, chunks_data_off: usize, num_chunks: usize, c: usize) -> &'a [u8] {
        let entry_sz = self.params.pred_bytes as usize + 12;
        let off = read_u64(payload, dir_off + c * entry_sz + self.params.pred_bytes as usize + 4) as usize;
        let end = if c + 1 < num_chunks {
            read_u64(payload, dir_off + (c + 1) * entry_sz + self.params.pred_bytes as usize + 4) as usize
        } else {
            payload.len() - chunks_data_off
        };
        &payload[chunks_data_off + off..chunks_data_off + end]
    }

    fn decode_symbol_payload<F>(
        &self,
        payload: &'a [u8],
        pred_filter: Option<u32>,
        include_seq: bool,
        mut visit: F,
    ) where
        F: FnMut(u32, u32, u8, u32) -> bool,
    {
        if payload.is_empty() {
            return;
        }
        if (payload[0] & 1) == 0 {
            let mut br = BitReader::new(payload);
            let _chunked = br.read(1);
            let is_single = br.read(1) != 0;
            if is_single {
                let pred_idx = br.read(self.params.pred_bits) as u32;
                let enc_t = self.read_first_target(&mut br);
                let is_std = br.read(1) != 0;
                let meta = if is_std {
                    self.std_meta(br.read(3) as u8)
                } else {
                    br.read(8) as u8
                };
                let seq = if include_seq {
                    br.read(self.params.seq_bits) as u32
                } else {
                    NONE_U32
                };
                if pred_filter.map_or(true, |pf| pf == pred_idx) {
                    let _ = visit(pred_idx, enc_t, meta, seq);
                }
                return;
            }
            let edge_count = br.read(6) as usize + 2;
            let mut stop = false;
            self.decode_runs_reader(&mut br, edge_count, include_seq, &mut |pi, et, m, s| {
                if let Some(pf) = pred_filter {
                    if pi < pf {
                        return true;
                    }
                    if pi > pf {
                        stop = true;
                        return false;
                    }
                }
                let keep = visit(pi, et, m, s);
                if !keep {
                    stop = true;
                }
                !stop
            });
            return;
        }

        // Chunked mega-hub
        let (num_chunks, dir_off, chunks_data_off) = self.parse_chunk_header(payload);
        let entry_sz = self.params.pred_bytes as usize + 12;
        let start_chunk = if let Some(pf) = pred_filter {
            let mut lo = 0usize;
            let mut hi = num_chunks;
            while lo < hi {
                let mid = lo + (hi - lo) / 2;
                let fp = read_width_u32(payload, dir_off + mid * entry_sz, self.params.pred_bytes);
                if fp < pf {
                    lo = mid + 1;
                } else {
                    hi = mid;
                }
            }
            lo.saturating_sub(1)
        } else {
            0
        };

        let mut keep_going = true;
        for c in start_chunk..num_chunks {
            if !keep_going {
                break;
            }
            if let Some(pf) = pred_filter {
                let fp = read_width_u32(payload, dir_off + c * entry_sz, self.params.pred_bytes);
                if c > start_chunk && fp > pf {
                    break;
                }
            }
            let ch = self.chunk_slice(payload, dir_off, chunks_data_off, num_chunks, c);
            let cnt = ch[0] as usize;
            self.decode_runs(&ch[1..], cnt, include_seq, |pi, et, m, s| {
                if let Some(pf) = pred_filter {
                    if pi < pf {
                        return true;
                    }
                    if pi > pf {
                        keep_going = false;
                        return false;
                    }
                }
                keep_going = visit(pi, et, m, s);
                keep_going
            });
        }
    }

    /// Resolves `seq` in `CSR-Out` for an edge discovered in `CSR-In` (`(arg0, pred_idx, enc_arg1, dup_ord)`).
    fn find_seq_in_out(&self, arg0: u32, pred_idx: u32, enc_arg1: u32, dup_ord: usize) -> u32 {
        let payload = self.out_payload(arg0);
        if payload.is_empty() {
            return NONE_U32;
        }
        let mut seen = 0usize;
        let mut found = NONE_U32;
        if (payload[0] & 1) == 0 {
            self.decode_symbol_payload(payload, Some(pred_idx), true, |_, et, _, s| {
                if et == enc_arg1 {
                    if seen == dup_ord {
                        found = s;
                        return false;
                    }
                    seen += 1;
                }
                et <= enc_arg1
            });
            return found;
        }

        // Chunked mega-hub: binary search `(first_pred_idx, first_enc_target)`!
        let (num_chunks, dir_off, chunks_data_off) = self.parse_chunk_header(payload);
        let entry_sz = self.params.pred_bytes as usize + 12;
        let key = |c: usize| -> (u32, u32) {
            let eoff = dir_off + c * entry_sz;
            let fp = read_width_u32(payload, eoff, self.params.pred_bytes);
            let ft = read_u32(payload, eoff + self.params.pred_bytes as usize);
            (fp, ft)
        };
        let target_key = (pred_idx, enc_arg1);
        let mut lo = 0usize;
        let mut hi = num_chunks;
        while lo < hi {
            let mid = lo + (hi - lo) / 2;
            if key(mid) <= target_key {
                lo = mid + 1;
            } else {
                hi = mid;
            }
        }
        let mut start = lo.saturating_sub(1);
        while start > 0 && key(start) == target_key {
            start -= 1;
        }
        let mut keep = true;
        for c in start..num_chunks {
            if !keep || (c > start && key(c) > target_key) {
                break;
            }
            let ch = self.chunk_slice(payload, dir_off, chunks_data_off, num_chunks, c);
            let cnt = ch[0] as usize;
            self.decode_runs(&ch[1..], cnt, true, |pi, et, _, s| {
                if (pi, et) < target_key {
                    return true;
                }
                if (pi, et) > target_key {
                    keep = false;
                    return false;
                }
                if seen == dup_ord {
                    found = s;
                    keep = false;
                    return false;
                }
                seen += 1;
                true
            });
        }
        found
    }

    fn find_hub_chunk_for_seq(&self, arg0: u32, seq: u32) -> Option<usize> {
        let mut lo = 0usize;
        let mut hi = self.hub_seq_count;
        while lo < hi {
            let mid = lo + (hi - lo) / 2;
            let moff = self.hub_seq_meta_off + mid * 20;
            let sym = read_u32(self.bytes, moff);
            match sym.cmp(&arg0) {
                Ordering::Less => lo = mid + 1,
                Ordering::Greater => hi = mid,
                Ordering::Equal => {
                    let data_off = read_u64(self.bytes, moff + 4) as usize;
                    let len = read_u32(self.bytes, moff + 12) as usize;
                    let cb = self.bytes[moff + 16];
                    let esz = 4 + cb as usize;
                    let base = self.hub_seq_data_off + data_off;
                    let mut sl = 0usize;
                    let mut sh = len;
                    while sl < sh {
                        let sm = sl + (sh - sl) / 2;
                        let s = read_u32(self.bytes, base + sm * esz);
                        match s.cmp(&seq) {
                            Ordering::Less => sl = sm + 1,
                            Ordering::Greater => sh = sm,
                            Ordering::Equal => {
                                return Some(read_width_u32(self.bytes, base + sm * esz + 4, cb) as usize);
                            }
                        }
                    }
                    return None;
                }
            }
        }
        None
    }

    /// O(1) lookup by typed `fact_seq` (uses packed `seq -> arg0` + `hub_seq_index` for mega-hubs!).
    pub fn get_by_seq(&self, seq: u32) -> Option<FactEdge> {
        if seq >= self.fact_count {
            return None;
        }
        let arg0 = read_packed_u32(self.bytes, self.seq_arg0_off, seq as usize, self.params.sym_bits);
        if arg0 >= self.sym_count {
            return None;
        }
        let payload = self.out_payload(arg0);
        if payload.is_empty() {
            return None;
        }
        let mut found: Option<FactEdge> = None;
        if (payload[0] & 1) != 0 {
            if let Some(cidx) = self.find_hub_chunk_for_seq(arg0, seq) {
                let (num_chunks, dir_off, chunks_data_off) = self.parse_chunk_header(payload);
                if cidx < num_chunks {
                    let ch = self.chunk_slice(payload, dir_off, chunks_data_off, num_chunks, cidx);
                    self.decode_runs(&ch[1..], ch[0] as usize, true, |pi, et, m, s| {
                        if s == seq {
                            let (layer, grade, truth, has_extra) = unpack_fact_meta(m);
                            found = Some(FactEdge {
                                seq,
                                arg0,
                                pred: self.pred_sym_of(pi),
                                arg1: self.decode_target(et),
                                layer,
                                grade,
                                truth,
                                has_extra,
                            });
                            return false;
                        }
                        true
                    });
                    return found;
                }
            }
        }
        self.decode_symbol_payload(payload, None, true, |pi, et, m, s| {
            if s == seq {
                let (layer, grade, truth, has_extra) = unpack_fact_meta(m);
                found = Some(FactEdge {
                    seq,
                    arg0,
                    pred: self.pred_sym_of(pi),
                    arg1: self.decode_target(et),
                    layer,
                    grade,
                    truth,
                    has_extra,
                });
                return false;
            }
            true
        });
        found
    }

    /// Fast `(pred, arg0)` outgoing lookup using compressed `CSR-Out` + mega-hub chunk skip directory.
    pub fn lookup_out(&self, arg0: u32, pred: Option<u32>, limit: usize) -> Vec<FactEdge> {
        if arg0 >= self.sym_count || limit == 0 {
            return Vec::new();
        }
        let pred_idx_filter = match pred {
            Some(ps) => match self.find_pred_idx(ps) {
                Some(pi) => Some(pi),
                None => return Vec::new(),
            },
            None => None,
        };
        let payload = self.out_payload(arg0);
        if payload.is_empty() {
            return Vec::new();
        }
        let mut out = Vec::with_capacity(limit.min(32));
        self.decode_symbol_payload(payload, pred_idx_filter, true, |pi, et, m, s| {
            let (layer, grade, truth, has_extra) = unpack_fact_meta(m);
            out.push(FactEdge {
                seq: s,
                arg0,
                pred: self.pred_sym_of(pi),
                arg1: self.decode_target(et),
                layer,
                grade,
                truth,
                has_extra,
            });
            out.len() < limit
        });
        out
    }

    /// Zero-allocation outgoing edge visitor by `(arg0, optional pred_sym)`.
    /// Returns `true` if truncated by `visit` returning `false`.
    #[inline]
    pub fn visit_out<F: FnMut(FactEdge) -> bool>(&self, arg0: u32, pred: Option<u32>, mut visit: F) -> bool {
        if arg0 >= self.sym_count {
            return false;
        }
        let pred_idx_filter = match pred {
            Some(ps) => match self.find_pred_idx(ps) {
                Some(pi) => Some(pi),
                None => return false,
            },
            None => None,
        };
        self.visit_out_by_pred_idx(arg0, pred_idx_filter, &mut visit)
    }

    /// Zero-allocation outgoing edge visitor using pre-resolved dense `pred_idx`.
    #[inline]
    pub fn visit_out_by_pred_idx<F: FnMut(FactEdge) -> bool>(
        &self,
        arg0: u32,
        pred_idx_filter: Option<u32>,
        mut visit: F,
    ) -> bool {
        if arg0 >= self.sym_count {
            return false;
        }
        let payload = self.out_payload(arg0);
        if payload.is_empty() {
            return false;
        }
        let mut stopped = false;
        self.decode_symbol_payload(payload, pred_idx_filter, true, |pi, et, m, s| {
            let (layer, grade, truth, has_extra) = unpack_fact_meta(m);
            let keep = visit(FactEdge {
                seq: s,
                arg0,
                pred: self.pred_sym_of(pi),
                arg1: self.decode_target(et),
                layer,
                grade,
                truth,
                has_extra,
            });
            if !keep {
                stopped = true;
            }
            keep
        });
        stopped
    }

    /// Fast incoming lookup skipping `find_seq_in_out` (`seq = NONE_U32` for non-hub edges).
    /// Eliminates 2x random DRAM misses on hot rule unification and relational closures.
    pub fn lookup_in_fast(&self, arg1: u32, pred: Option<u32>, limit: usize) -> Vec<FactEdge> {
        if arg1 >= self.sym_count || limit == 0 {
            return Vec::new();
        }
        let mut out = Vec::with_capacity(limit.min(32));
        self.visit_in_fast(arg1, pred, |e| {
            out.push(e);
            out.len() < limit
        });
        out
    }

    /// Zero-allocation fast incoming edge visitor skipping `find_seq_in_out`.
    /// Returns `true` if truncated by `visit` returning `false`.
    #[inline]
    pub fn visit_in_fast<F: FnMut(FactEdge) -> bool>(&self, arg1: u32, pred: Option<u32>, mut visit: F) -> bool {
        if arg1 >= self.sym_count {
            return false;
        }
        if pred.is_none() {
            if let Some((data_off, len)) = self.find_hub_topk(arg1) {
                for i in 0..len {
                    let eoff = self.hub_topk_data_off + data_off + i * HUB_TOPK_ENTRY_SIZE;
                    let ps = read_u32(self.bytes, eoff);
                    let a0 = read_u32(self.bytes, eoff + 4);
                    let seq = read_u32(self.bytes, eoff + 8);
                    let (layer, grade, truth, has_extra) = unpack_fact_meta(self.bytes[eoff + 12]);
                    if !visit(FactEdge {
                        seq,
                        arg0: a0,
                        pred: ps,
                        arg1,
                        layer,
                        grade,
                        truth,
                        has_extra,
                    }) {
                        return true;
                    }
                }
                return false;
            }
        }
        let pred_idx_filter = match pred {
            Some(ps) => match self.find_pred_idx(ps) {
                Some(pi) => Some(pi),
                None => return false,
            },
            None => None,
        };
        let payload = self.in_payload(arg1);
        if payload.is_empty() {
            return false;
        }
        let mut stopped = false;
        self.decode_symbol_payload(payload, pred_idx_filter, false, |pi, enc_a0, m, _| {
            let (layer, grade, truth, has_extra) = unpack_fact_meta(m);
            let keep = visit(FactEdge {
                seq: NONE_U32,
                arg0: self.decode_target(enc_a0),
                pred: self.pred_sym_of(pi),
                arg1,
                layer,
                grade,
                truth,
                has_extra,
            });
            if !keep {
                stopped = true;
            }
            keep
        });
        stopped
    }

    /// Zero-allocation sparse predicate visitor. Returns `None` if dense (fail-closed signal).
    pub fn visit_sparse_pred<F: FnMut(FactEdge) -> bool>(&self, pred: u32, mut visit: F) -> Option<bool> {
        let mut lo = 0usize;
        let mut hi = self.sparse_count;
        while lo < hi {
            let mid = lo + (hi - lo) / 2;
            let p = read_u32(self.bytes, self.sparse_meta_off + mid * 16);
            match p.cmp(&pred) {
                Ordering::Less => lo = mid + 1,
                Ordering::Greater => hi = mid,
                Ordering::Equal => {
                    let data_off = read_u64(self.bytes, self.sparse_meta_off + mid * 16 + 4) as usize;
                    let raw_len = read_u32(self.bytes, self.sparse_meta_off + mid * 16 + 12);
                    if raw_len == NONE_U32 {
                        return None;
                    }
                    for i in 0..(raw_len as usize) {
                        let seq = read_u32(self.bytes, self.sparse_data_off + data_off + i * 4);
                        if let Some(e) = self.get_by_seq(seq) {
                            if !visit(e) {
                                return Some(true);
                            }
                        }
                    }
                    return Some(false);
                }
            }
        }
        Some(false)
    }

    /// Fast incoming lookup; mega-hub `pred == None` serves pre-sorted top-64 heads directly.
    /// Non-hub edges resolve `seq` from `CSR-Out` with exact duplicate-triple ordinal matching!
    pub fn lookup_in(&self, arg1: u32, pred: Option<u32>, limit: usize) -> Vec<FactEdge> {
        if arg1 >= self.sym_count || limit == 0 {
            return Vec::new();
        }
        if pred.is_none() {
            if let Some((data_off, len)) = self.find_hub_topk(arg1) {
                let take = len.min(limit);
                let mut out = Vec::with_capacity(take);
                for i in 0..take {
                    let eoff = self.hub_topk_data_off + data_off + i * HUB_TOPK_ENTRY_SIZE;
                    let ps = read_u32(self.bytes, eoff);
                    let a0 = read_u32(self.bytes, eoff + 4);
                    let seq = read_u32(self.bytes, eoff + 8);
                    let (layer, grade, truth, has_extra) = unpack_fact_meta(self.bytes[eoff + 12]);
                    out.push(FactEdge {
                        seq,
                        arg0: a0,
                        pred: ps,
                        arg1,
                        layer,
                        grade,
                        truth,
                        has_extra,
                    });
                }
                return out;
            }
        }
        let pred_idx_filter = match pred {
            Some(ps) => match self.find_pred_idx(ps) {
                Some(pi) => Some(pi),
                None => return Vec::new(),
            },
            None => None,
        };
        let payload = self.in_payload(arg1);
        if payload.is_empty() {
            return Vec::new();
        }
        let enc_arg1 = self.encode_target(arg1);
        let mut out = Vec::with_capacity(limit.min(32));
        let mut last_pair: Option<(u32, u32)> = None;
        let mut dup_ord = 0usize;
        self.decode_symbol_payload(payload, pred_idx_filter, false, |pi, enc_a0, m, _| {
            let a0 = self.decode_target(enc_a0);
            if last_pair == Some((pi, a0)) {
                dup_ord += 1;
            } else {
                last_pair = Some((pi, a0));
                dup_ord = 0;
            }
            let seq = self.find_seq_in_out(a0, pi, enc_arg1, dup_ord);
            let (layer, grade, truth, has_extra) = unpack_fact_meta(m);
            out.push(FactEdge {
                seq,
                arg0: a0,
                pred: self.pred_sym_of(pi),
                arg1,
                layer,
                grade,
                truth,
                has_extra,
            });
            out.len() < limit
        });
        out
    }

    /// Returns `Some(count)` when `pred` has 0..=`SPARSE_PRED_MAX_FACTS` facts in `[S4]`,
    /// or `None` when `pred` is dense (`> SPARSE_PRED_MAX_FACTS`, marked by sentinel `NONE_U32`).
    pub fn sparse_pred_count(&self, pred: u32) -> Option<usize> {
        let mut lo = 0usize;
        let mut hi = self.sparse_count;
        while lo < hi {
            let mid = lo + (hi - lo) / 2;
            let p = read_u32(self.bytes, self.sparse_meta_off + mid * 16);
            match p.cmp(&pred) {
                Ordering::Less => lo = mid + 1,
                Ordering::Greater => hi = mid,
                Ordering::Equal => {
                    let len = read_u32(self.bytes, self.sparse_meta_off + mid * 16 + 12);
                    return if len == NONE_U32 {
                        None
                    } else {
                        Some(len as usize)
                    };
                }
            }
        }
        Some(0)
    }

    pub fn lookup_by_sparse_pred(&self, pred: u32, limit: usize) -> Vec<FactEdge> {
        let mut lo = 0usize;
        let mut hi = self.sparse_count;
        while lo < hi {
            let mid = lo + (hi - lo) / 2;
            let p = read_u32(self.bytes, self.sparse_meta_off + mid * 16);
            match p.cmp(&pred) {
                Ordering::Less => lo = mid + 1,
                Ordering::Greater => hi = mid,
                Ordering::Equal => {
                    let data_off = read_u64(self.bytes, self.sparse_meta_off + mid * 16 + 4) as usize;
                    let raw_len = read_u32(self.bytes, self.sparse_meta_off + mid * 16 + 12);
                    if raw_len == NONE_U32 {
                        return Vec::new();
                    }
                    let take = (raw_len as usize).min(limit);
                    let mut out = Vec::with_capacity(take);
                    for i in 0..take {
                        let seq = read_u32(self.bytes, self.sparse_data_off + data_off + i * 4);
                        if let Some(e) = self.get_by_seq(seq) {
                            out.push(e);
                        }
                    }
                    return out;
                }
            }
        }
        Vec::new()
    }

    pub fn get_extras(&self, seq: u32) -> Option<&'a [u8]> {
        let mut lo = 0usize;
        let mut hi = self.extras_count;
        while lo < hi {
            let mid = lo + (hi - lo) / 2;
            let s = read_u32(self.bytes, self.extras_idx_off + mid * 16);
            match s.cmp(&seq) {
                Ordering::Less => lo = mid + 1,
                Ordering::Greater => hi = mid,
                Ordering::Equal => {
                    let off = read_u64(self.bytes, self.extras_idx_off + mid * 16 + 4) as usize;
                    let len = read_u32(self.bytes, self.extras_idx_off + mid * 16 + 12) as usize;
                    return Some(
                        &self.bytes[self.extras_blob_off + off..self.extras_blob_off + off + len],
                    );
                }
            }
        }
        None
    }

    fn find_hub_topk(&self, sym: u32) -> Option<(usize, usize)> {
        let mut lo = 0usize;
        let mut hi = self.hub_topk_count;
        while lo < hi {
            let mid = lo + (hi - lo) / 2;
            let s = read_u32(self.bytes, self.hub_topk_meta_off + mid * 16);
            match s.cmp(&sym) {
                Ordering::Less => lo = mid + 1,
                Ordering::Greater => hi = mid,
                Ordering::Equal => {
                    let off = read_u64(self.bytes, self.hub_topk_meta_off + mid * 16 + 4) as usize;
                    let len = read_u32(self.bytes, self.hub_topk_meta_off + mid * 16 + 12) as usize;
                    return Some((off, len));
                }
            }
        }
        None
    }
}

/// Convenience helper wrapping `pack_fact_meta` for `builder.rs`.
#[inline]
pub fn make_spilled_meta(layer: KnowledgeLayer, grade: EvidenceGrade, truth: TruthValue, has_extra: bool) -> u8 {
    pack_fact_meta(layer, grade, truth, has_extra)
}
