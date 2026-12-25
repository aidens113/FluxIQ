//! `[S4]` Bidirectional Fact CSR (`CSR-Out` by `(arg0, pred, arg1)`, `CSR-In` by `(arg1, pred, arg0)`
//! with pre-sorted top-K mega-hub heads, inline packed meta byte `layer:2 | grade:3 | truth:2 | hasExtra:1`,
//! rare extra-args binary sidecar, and sparse predicate index).

use std::cmp::Ordering;
use std::collections::HashMap;

use crate::format::{
    pack_fact_meta, read_u32, read_u64, unpack_fact_meta, EvidenceGrade, KnowledgeLayer,
    TruthValue, NONE_U32,
};

pub const MEGA_HUB_DEGREE_THRESHOLD: usize = 256;
pub const MEGA_HUB_TOPK_LEN: usize = 64;
pub const SPARSE_PRED_MAX_FACTS: usize = 4096;

#[derive(Debug, Clone)]
pub struct FactBuildRecord {
    pub seq: u32,
    pub arg0: u32,
    pub pred: u32,
    pub arg1: u32, // NONE_U32 if arity 1 or non-symbol arg1
    pub layer: KnowledgeLayer,
    pub grade: EvidenceGrade,
    pub truth: TruthValue,
    pub extras: Option<Vec<u8>>, // compact binary/JSON args for arity != 2 or non-symbol terms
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

/// Builds `[S4]` from `FactBuildRecord`s and returns the serialized section bytes.
pub fn build_facts_section(
    sym_count: usize,
    facts: &[FactBuildRecord],
    importance: &[u16],
) -> Vec<u8> {
    let fact_count = facts.len();

    // 1. Build CSR-Out sorted by (arg0 ASC, pred ASC, arg1 ASC, seq ASC).
    let mut out_counts = vec![0u32; sym_count + 1];
    for f in facts {
        if (f.arg0 as usize) < sym_count {
            out_counts[f.arg0 as usize + 1] += 1;
        }
    }
    let mut out_indptr = vec![0u32; sym_count + 1];
    for i in 0..sym_count {
        out_indptr[i + 1] = out_indptr[i] + out_counts[i + 1];
    }
    let out_total = out_indptr[sym_count] as usize;
    let mut out_order = vec![0u32; out_total];
    let mut cursor = out_indptr[..sym_count].to_vec();
    for (idx, f) in facts.iter().enumerate() {
        let a0 = f.arg0 as usize;
        if a0 < sym_count {
            let pos = cursor[a0] as usize;
            out_order[pos] = idx as u32;
            cursor[a0] += 1;
        }
    }
    for s in 0..sym_count {
        let lo = out_indptr[s] as usize;
        let hi = out_indptr[s + 1] as usize;
        if hi - lo > 1 {
            out_order[lo..hi].sort_unstable_by(|&a, &b| {
                let fa = &facts[a as usize];
                let fb = &facts[b as usize];
                fa.pred
                    .cmp(&fb.pred)
                    .then_with(|| fa.arg1.cmp(&fb.arg1))
                    .then_with(|| fa.seq.cmp(&fb.seq))
            });
        }
    }

    // 2. Build CSR-In sorted by (arg1 ASC, pred ASC, arg0 ASC, seq ASC).
    let mut in_counts = vec![0u32; sym_count + 1];
    for f in facts {
        if f.arg1 != NONE_U32 && (f.arg1 as usize) < sym_count {
            in_counts[f.arg1 as usize + 1] += 1;
        }
    }
    let mut in_indptr = vec![0u32; sym_count + 1];
    for i in 0..sym_count {
        in_indptr[i + 1] = in_indptr[i] + in_counts[i + 1];
    }
    let in_total = in_indptr[sym_count] as usize;
    let mut in_order = vec![0u32; in_total];
    let mut in_cursor = in_indptr[..sym_count].to_vec();
    for (idx, f) in facts.iter().enumerate() {
        if f.arg1 != NONE_U32 {
            let a1 = f.arg1 as usize;
            if a1 < sym_count {
                let pos = in_cursor[a1] as usize;
                in_order[pos] = idx as u32;
                in_cursor[a1] += 1;
            }
        }
    }
    let mut hub_entries: Vec<(u32, Vec<u32>)> = Vec::new();
    for s in 0..sym_count {
        let lo = in_indptr[s] as usize;
        let hi = in_indptr[s + 1] as usize;
        let deg = hi - lo;
        if deg > 1 {
            in_order[lo..hi].sort_unstable_by(|&a, &b| {
                let fa = &facts[a as usize];
                let fb = &facts[b as usize];
                fa.pred
                    .cmp(&fb.pred)
                    .then_with(|| fa.arg0.cmp(&fb.arg0))
                    .then_with(|| fa.seq.cmp(&fb.seq))
            });
        }
        if deg > MEGA_HUB_DEGREE_THRESHOLD {
            let mut topk: Vec<u32> = (lo..hi).map(|p| p as u32).collect();
            let k = topk.len().min(MEGA_HUB_TOPK_LEN);
            topk.select_nth_unstable_by(k, |&pa, &pb| {
                let fa = &facts[in_order[pa as usize] as usize];
                let fb = &facts[in_order[pb as usize] as usize];
                let ia = importance.get(fa.arg0 as usize).copied().unwrap_or(0);
                let ib = importance.get(fb.arg0 as usize).copied().unwrap_or(0);
                ib.cmp(&ia)
                    .then_with(|| (fa.grade as u8).cmp(&(fb.grade as u8)))
                    .then_with(|| fa.seq.cmp(&fb.seq))
            });
            topk.truncate(k);
            topk.sort_unstable_by(|&pa, &pb| {
                let fa = &facts[in_order[pa as usize] as usize];
                let fb = &facts[in_order[pb as usize] as usize];
                let ia = importance.get(fa.arg0 as usize).copied().unwrap_or(0);
                let ib = importance.get(fb.arg0 as usize).copied().unwrap_or(0);
                ib.cmp(&ia)
                    .then_with(|| (fa.grade as u8).cmp(&(fb.grade as u8)))
                    .then_with(|| fa.seq.cmp(&fb.seq))
            });
            hub_entries.push((s as u32, topk));
        }
    }

    // 3. Build seq -> (arg0, pred, arg1, meta) lookup array for O(1) typed ID (`l1:f:<seq>`) detail!
    let mut seq_arg0 = vec![NONE_U32; fact_count];
    let mut seq_pred = vec![NONE_U32; fact_count];
    let mut seq_arg1 = vec![NONE_U32; fact_count];
    let mut seq_meta = vec![0u8; fact_count];
    for f in facts {
        let s = f.seq as usize;
        if s < fact_count {
            seq_arg0[s] = f.arg0;
            seq_pred[s] = f.pred;
            seq_arg1[s] = f.arg1;
            seq_meta[s] = pack_fact_meta(f.layer, f.grade, f.truth, f.extras.is_some());
        }
    }

    // 4. Sparse extras sidecar (sorted by seq).
    let mut extras_list: Vec<(u32, &[u8])> = facts
        .iter()
        .filter_map(|f| f.extras.as_deref().map(|b| (f.seq, b)))
        .collect();
    extras_list.sort_unstable_by_key(|&(seq, _)| seq);
    let mut extras_blob = Vec::new();
    let mut extras_index = Vec::with_capacity(extras_list.len());
    for (seq, b) in &extras_list {
        extras_index.push((*seq, extras_blob.len() as u32, b.len() as u32));
        extras_blob.extend_from_slice(b);
    }

    // 5. Sparse predicate index (for rare predicates <= SPARSE_PRED_MAX_FACTS).
    // Dense predicates (> SPARSE_PRED_MAX_FACTS) record sentinel len = u32::MAX so readers
    // distinguish 0-fact predicates (complete!) from dense predicates (must fail closed!).
    let mut pred_counts: HashMap<u32, Vec<u32>> = HashMap::new();
    for f in facts {
        let entry = pred_counts.entry(f.pred).or_default();
        if entry.len() <= SPARSE_PRED_MAX_FACTS {
            entry.push(f.seq);
        }
    }
    let mut sparse_preds: Vec<(u32, Vec<u32>)> = pred_counts.into_iter().collect();
    sparse_preds.sort_unstable_by_key(|&(p, _)| p);
    let mut sparse_pred_data = Vec::new();
    let mut sparse_pred_meta = Vec::with_capacity(sparse_preds.len());
    for (pred, seqs) in sparse_preds {
        if seqs.len() > SPARSE_PRED_MAX_FACTS {
            sparse_pred_meta.push((pred, 0u32, NONE_U32));
        } else {
            let off = sparse_pred_data.len() as u32;
            for s in &seqs {
                sparse_pred_data.extend_from_slice(&s.to_le_bytes());
            }
            sparse_pred_meta.push((pred, off, seqs.len() as u32));
        }
    }

    // 6. Hub top-K table serialization.
    let mut hub_data = Vec::new();
    let mut hub_meta = Vec::with_capacity(hub_entries.len());
    for (sym, positions) in hub_entries {
        let off = hub_data.len() as u32;
        for p in &positions {
            hub_data.extend_from_slice(&p.to_le_bytes());
        }
        hub_meta.push((sym, off, positions.len() as u32));
    }

    // Clean 192-byte header holding ALL offsets explicitly!
    let hdr_len = 192usize;
    let out_indptr_off = hdr_len;
    let out_pred_off = out_indptr_off + out_indptr.len() * 4;
    let out_arg1_off = out_pred_off + out_total * 4;
    let out_seq_off = out_arg1_off + out_total * 4;
    let out_meta_off = out_seq_off + out_total * 4;
    let in_indptr_off = (out_meta_off + out_total + 3) & !3;
    let in_pred_off = in_indptr_off + in_indptr.len() * 4;
    let in_arg0_off = in_pred_off + in_total * 4;
    let in_seq_off = in_arg0_off + in_total * 4;
    let in_meta_off = in_seq_off + in_total * 4;
    let seq_arg0_off = (in_meta_off + in_total + 3) & !3;
    let seq_pred_off = seq_arg0_off + fact_count * 4;
    let seq_arg1_off = seq_pred_off + fact_count * 4;
    let seq_meta_off = seq_arg1_off + fact_count * 4;
    let hub_meta_off = (seq_meta_off + fact_count + 3) & !3;
    let hub_data_off = hub_meta_off + hub_meta.len() * 12;
    let extras_idx_off = (hub_data_off + hub_data.len() + 3) & !3;
    let extras_blob_off = extras_idx_off + extras_index.len() * 12;
    let sparse_meta_off = (extras_blob_off + extras_blob.len() + 3) & !3;
    let sparse_data_off = sparse_meta_off + sparse_pred_meta.len() * 12;
    let total_len = sparse_data_off + sparse_pred_data.len();

    let mut out = Vec::with_capacity(total_len);
    let mut header = [0u8; 192];
    header[0..4].copy_from_slice(&(sym_count as u32).to_le_bytes());
    header[4..8].copy_from_slice(&(fact_count as u32).to_le_bytes());
    header[8..12].copy_from_slice(&(out_total as u32).to_le_bytes());
    header[12..16].copy_from_slice(&(in_total as u32).to_le_bytes());
    header[16..20].copy_from_slice(&(hub_meta.len() as u32).to_le_bytes());
    header[20..24].copy_from_slice(&(extras_index.len() as u32).to_le_bytes());
    header[24..28].copy_from_slice(&(sparse_pred_meta.len() as u32).to_le_bytes());
    let all_offsets = [
        out_indptr_off,
        out_pred_off,
        out_arg1_off,
        out_seq_off,
        out_meta_off,
        in_indptr_off,
        in_pred_off,
        in_arg0_off,
        in_seq_off,
        in_meta_off,
        seq_arg0_off,
        seq_pred_off,
        seq_arg1_off,
        seq_meta_off,
        hub_meta_off,
        hub_data_off,
        extras_idx_off,
        extras_blob_off,
        sparse_meta_off,
        sparse_data_off,
    ];
    for (i, &v) in all_offsets.iter().enumerate() {
        header[32 + i * 8..40 + i * 8].copy_from_slice(&(v as u64).to_le_bytes());
    }
    out.extend_from_slice(&header);

    for &v in &out_indptr {
        out.extend_from_slice(&v.to_le_bytes());
    }
    for &idx in &out_order {
        out.extend_from_slice(&facts[idx as usize].pred.to_le_bytes());
    }
    for &idx in &out_order {
        out.extend_from_slice(&facts[idx as usize].arg1.to_le_bytes());
    }
    for &idx in &out_order {
        out.extend_from_slice(&facts[idx as usize].seq.to_le_bytes());
    }
    for &idx in &out_order {
        let f = &facts[idx as usize];
        out.push(pack_fact_meta(f.layer, f.grade, f.truth, f.extras.is_some()));
    }
    while out.len() < in_indptr_off {
        out.push(0);
    }

    for &v in &in_indptr {
        out.extend_from_slice(&v.to_le_bytes());
    }
    for &idx in &in_order {
        out.extend_from_slice(&facts[idx as usize].pred.to_le_bytes());
    }
    for &idx in &in_order {
        out.extend_from_slice(&facts[idx as usize].arg0.to_le_bytes());
    }
    for &idx in &in_order {
        out.extend_from_slice(&facts[idx as usize].seq.to_le_bytes());
    }
    for &idx in &in_order {
        let f = &facts[idx as usize];
        out.push(pack_fact_meta(f.layer, f.grade, f.truth, f.extras.is_some()));
    }
    while out.len() < seq_arg0_off {
        out.push(0);
    }

    for &v in &seq_arg0 {
        out.extend_from_slice(&v.to_le_bytes());
    }
    for &v in &seq_pred {
        out.extend_from_slice(&v.to_le_bytes());
    }
    for &v in &seq_arg1 {
        out.extend_from_slice(&v.to_le_bytes());
    }
    out.extend_from_slice(&seq_meta);
    while out.len() < hub_meta_off {
        out.push(0);
    }

    for &(sym, off, len) in &hub_meta {
        out.extend_from_slice(&sym.to_le_bytes());
        out.extend_from_slice(&off.to_le_bytes());
        out.extend_from_slice(&len.to_le_bytes());
    }
    out.extend_from_slice(&hub_data);
    while out.len() < extras_idx_off {
        out.push(0);
    }

    for &(seq, off, len) in &extras_index {
        out.extend_from_slice(&seq.to_le_bytes());
        out.extend_from_slice(&off.to_le_bytes());
        out.extend_from_slice(&len.to_le_bytes());
    }
    out.extend_from_slice(&extras_blob);
    while out.len() < sparse_meta_off {
        out.push(0);
    }

    for &(pred, off, len) in &sparse_pred_meta {
        out.extend_from_slice(&pred.to_le_bytes());
        out.extend_from_slice(&off.to_le_bytes());
        out.extend_from_slice(&len.to_le_bytes());
    }
    out.extend_from_slice(&sparse_pred_data);

    out
}

/// Zero-copy mmap view over `[S4]`.
pub struct FactsView<'a> {
    bytes: &'a [u8],
    sym_count: u32,
    fact_count: u32,
    hub_count: usize,
    extras_count: usize,
    sparse_count: usize,
    out_indptr_off: usize,
    out_pred_off: usize,
    out_arg1_off: usize,
    out_seq_off: usize,
    out_meta_off: usize,
    in_indptr_off: usize,
    in_pred_off: usize,
    in_arg0_off: usize,
    in_seq_off: usize,
    in_meta_off: usize,
    seq_arg0_off: usize,
    seq_pred_off: usize,
    seq_arg1_off: usize,
    seq_meta_off: usize,
    hub_meta_off: usize,
    hub_data_off: usize,
    extras_idx_off: usize,
    extras_blob_off: usize,
    sparse_meta_off: usize,
    sparse_data_off: usize,
}

impl<'a> FactsView<'a> {
    pub fn open(bytes: &'a [u8]) -> Result<Self, String> {
        if bytes.len() < 192 {
            return Err("[S4] facts CSR section too short".to_string());
        }
        let off = |i: usize| read_u64(bytes, 32 + i * 8) as usize;
        Ok(Self {
            bytes,
            sym_count: read_u32(bytes, 0),
            fact_count: read_u32(bytes, 4),
            hub_count: read_u32(bytes, 16) as usize,
            extras_count: read_u32(bytes, 20) as usize,
            sparse_count: read_u32(bytes, 24) as usize,
            out_indptr_off: off(0),
            out_pred_off: off(1),
            out_arg1_off: off(2),
            out_seq_off: off(3),
            out_meta_off: off(4),
            in_indptr_off: off(5),
            in_pred_off: off(6),
            in_arg0_off: off(7),
            in_seq_off: off(8),
            in_meta_off: off(9),
            seq_arg0_off: off(10),
            seq_pred_off: off(11),
            seq_arg1_off: off(12),
            seq_meta_off: off(13),
            hub_meta_off: off(14),
            hub_data_off: off(15),
            extras_idx_off: off(16),
            extras_blob_off: off(17),
            sparse_meta_off: off(18),
            sparse_data_off: off(19),
        })
    }

    pub fn fact_count(&self) -> u32 {
        self.fact_count
    }

    #[inline]
    pub fn out_range(&self, arg0: u32) -> (usize, usize) {
        if arg0 >= self.sym_count {
            return (0, 0);
        }
        let lo = read_u32(self.bytes, self.out_indptr_off + arg0 as usize * 4) as usize;
        let hi = read_u32(self.bytes, self.out_indptr_off + (arg0 as usize + 1) * 4) as usize;
        (lo, hi)
    }

    #[inline]
    pub fn in_range(&self, arg1: u32) -> (usize, usize) {
        if arg1 >= self.sym_count {
            return (0, 0);
        }
        let lo = read_u32(self.bytes, self.in_indptr_off + arg1 as usize * 4) as usize;
        let hi = read_u32(self.bytes, self.in_indptr_off + (arg1 as usize + 1) * 4) as usize;
        (lo, hi)
    }

    #[inline]
    fn read_out_edge(&self, pos: usize, arg0: u32) -> FactEdge {
        let meta = self.bytes[self.out_meta_off + pos];
        let (layer, grade, truth, has_extra) = unpack_fact_meta(meta);
        FactEdge {
            seq: read_u32(self.bytes, self.out_seq_off + pos * 4),
            arg0,
            pred: read_u32(self.bytes, self.out_pred_off + pos * 4),
            arg1: read_u32(self.bytes, self.out_arg1_off + pos * 4),
            layer,
            grade,
            truth,
            has_extra,
        }
    }

    #[inline]
    fn read_in_edge(&self, pos: usize, arg1: u32) -> FactEdge {
        let meta = self.bytes[self.in_meta_off + pos];
        let (layer, grade, truth, has_extra) = unpack_fact_meta(meta);
        FactEdge {
            seq: read_u32(self.bytes, self.in_seq_off + pos * 4),
            arg0: read_u32(self.bytes, self.in_arg0_off + pos * 4),
            pred: read_u32(self.bytes, self.in_pred_off + pos * 4),
            arg1,
            layer,
            grade,
            truth,
            has_extra,
        }
    }

    /// O(1) lookup by typed `fact_seq`.
    pub fn get_by_seq(&self, seq: u32) -> Option<FactEdge> {
        if seq >= self.fact_count {
            return None;
        }
        let meta = self.bytes[self.seq_meta_off + seq as usize];
        let (layer, grade, truth, has_extra) = unpack_fact_meta(meta);
        Some(FactEdge {
            seq,
            arg0: read_u32(self.bytes, self.seq_arg0_off + seq as usize * 4),
            pred: read_u32(self.bytes, self.seq_pred_off + seq as usize * 4),
            arg1: read_u32(self.bytes, self.seq_arg1_off + seq as usize * 4),
            layer,
            grade,
            truth,
            has_extra,
        })
    }

    /// Fast `(pred, arg0)` outgoing lookup using binary search inside `arg0`'s sorted pred slice.
    pub fn lookup_out(&self, arg0: u32, pred: Option<u32>, limit: usize) -> Vec<FactEdge> {
        let (lo, hi) = self.out_range(arg0);
        if lo >= hi || limit == 0 {
            return Vec::new();
        }
        let (start, end) = match pred {
            Some(p) => self.binary_search_pred_slice(self.out_pred_off, lo, hi, p),
            None => (lo, hi),
        };
        let take = (end - start).min(limit);
        let mut out = Vec::with_capacity(take);
        for pos in start..start + take {
            out.push(self.read_out_edge(pos, arg0));
        }
        out
    }

    /// Fast incoming lookup; uses pre-sorted mega-hub top-K heads when `pred` is `None`.
    pub fn lookup_in(&self, arg1: u32, pred: Option<u32>, limit: usize) -> Vec<FactEdge> {
        let (lo, hi) = self.in_range(arg1);
        if lo >= hi || limit == 0 {
            return Vec::new();
        }
        if pred.is_none() && (hi - lo) > MEGA_HUB_DEGREE_THRESHOLD {
            if let Some((data_off, len)) = self.find_hub_topk(arg1) {
                let take = len.min(limit);
                let mut out = Vec::with_capacity(take);
                for i in 0..take {
                    let pos = read_u32(self.bytes, self.hub_data_off + data_off + i * 4) as usize;
                    out.push(self.read_in_edge(pos, arg1));
                }
                return out;
            }
        }
        let (start, end) = match pred {
            Some(p) => self.binary_search_pred_slice(self.in_pred_off, lo, hi, p),
            None => (lo, hi),
        };
        let take = (end - start).min(limit);
        let mut out = Vec::with_capacity(take);
        for pos in start..start + take {
            out.push(self.read_in_edge(pos, arg1));
        }
        out
    }

    /// Returns `Some(count)` when `pred` has 0..=`SPARSE_PRED_MAX_FACTS` facts in `[S4]`,
    /// or `None` when `pred` is dense (`> SPARSE_PRED_MAX_FACTS`, marked by sentinel `NONE_U32`).
    pub fn sparse_pred_count(&self, pred: u32) -> Option<usize> {
        let mut lo = 0usize;
        let mut hi = self.sparse_count;
        while lo < hi {
            let mid = lo + (hi - lo) / 2;
            let p = read_u32(self.bytes, self.sparse_meta_off + mid * 12);
            match p.cmp(&pred) {
                Ordering::Less => lo = mid + 1,
                Ordering::Greater => hi = mid,
                Ordering::Equal => {
                    let len = read_u32(self.bytes, self.sparse_meta_off + mid * 12 + 8);
                    return if len == NONE_U32 { None } else { Some(len as usize) };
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
            let p = read_u32(self.bytes, self.sparse_meta_off + mid * 12);
            match p.cmp(&pred) {
                Ordering::Less => lo = mid + 1,
                Ordering::Greater => hi = mid,
                Ordering::Equal => {
                    let data_off = read_u32(self.bytes, self.sparse_meta_off + mid * 12 + 4) as usize;
                    let raw_len = read_u32(self.bytes, self.sparse_meta_off + mid * 12 + 8);
                    if raw_len == NONE_U32 {
                        return Vec::new();
                    }
                    let len = raw_len as usize;
                    let take = len.min(limit);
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
            let s = read_u32(self.bytes, self.extras_idx_off + mid * 12);
            match s.cmp(&seq) {
                Ordering::Less => lo = mid + 1,
                Ordering::Greater => hi = mid,
                Ordering::Equal => {
                    let off = read_u32(self.bytes, self.extras_idx_off + mid * 12 + 4) as usize;
                    let len = read_u32(self.bytes, self.extras_idx_off + mid * 12 + 8) as usize;
                    return Some(&self.bytes[self.extras_blob_off + off..self.extras_blob_off + off + len]);
                }
            }
        }
        None
    }

    fn find_hub_topk(&self, sym: u32) -> Option<(usize, usize)> {
        let mut lo = 0usize;
        let mut hi = self.hub_count;
        while lo < hi {
            let mid = lo + (hi - lo) / 2;
            let s = read_u32(self.bytes, self.hub_meta_off + mid * 12);
            match s.cmp(&sym) {
                Ordering::Less => lo = mid + 1,
                Ordering::Greater => hi = mid,
                Ordering::Equal => {
                    let off = read_u32(self.bytes, self.hub_meta_off + mid * 12 + 4) as usize;
                    let len = read_u32(self.bytes, self.hub_meta_off + mid * 12 + 8) as usize;
                    return Some((off, len));
                }
            }
        }
        None
    }

    #[inline]
    fn binary_search_pred_slice(&self, pred_arr_off: usize, lo: usize, hi: usize, pred: u32) -> (usize, usize) {
        let mut l = lo;
        let mut r = hi;
        while l < r {
            let mid = l + (r - l) / 2;
            let p = read_u32(self.bytes, pred_arr_off + mid * 4);
            if p < pred {
                l = mid + 1;
            } else {
                r = mid;
            }
        }
        let start = l;
        r = hi;
        while l < r {
            let mid = l + (r - l) / 2;
            let p = read_u32(self.bytes, pred_arr_off + mid * 4);
            if p <= pred {
                l = mid + 1;
            } else {
                r = mid;
            }
        }
        (start, l)
    }
}
