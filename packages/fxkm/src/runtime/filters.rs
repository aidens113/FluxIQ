//! `[S10]` Optional skip filters (`T0-Pred` exact hash table, `T0-L1-Hot` cache-sized
//! partitioned XOR8, `T1-L1-All` partitioned XOR8), dynamic `T0-L2.5` Blocked-Bloom
//! (64-byte cache-line blocks), and zero-SHA-256 `FastTombstoneSet` with scoped
//! `is_a` SCC retraction tracking.

use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::Path;

use rayon::prelude::*;

use crate::dict::DictView;
use crate::format::{hash64, mix64, read_u32, read_u64, NONE_U32};

const S10_MAGIC: [u8; 4] = *b"FXF1";
const S10_HDR_LEN: usize = 64;
const PART_META_BYTES: usize = 20; // [offset: u64][seg_len: u32][seed: u64]
const XOR_MAX_RETRIES: u64 = 16;
const TARGET_PART_KEYS: usize = 524_288;
const MAX_HOT_KEYS: usize = 2_000_000;
const HOT_BUILD_BATCH: usize = 16;

/// Exact sorted 64-bit hash table (`0%` FPR) for predicate sets (`T0-Pred`).
#[derive(Debug, Clone, Default)]
pub struct ExactHashSet {
    hashes: Vec<u64>,
}

impl ExactHashSet {
    pub fn from_hashes(mut hashes: Vec<u64>) -> Self {
        hashes.sort_unstable();
        hashes.dedup();
        Self { hashes }
    }

    pub fn from_bytes(bytes: &[u8]) -> Self {
        let n = bytes.len() / 8;
        let mut hashes = Vec::with_capacity(n);
        for i in 0..n {
            hashes.push(read_u64(bytes, i * 8));
        }
        Self { hashes }
    }

    pub fn encode(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(self.hashes.len() * 8);
        for &h in &self.hashes {
            out.extend_from_slice(&h.to_le_bytes());
        }
        out
    }

    #[inline]
    pub fn contains_hash(&self, h: u64) -> bool {
        self.hashes.binary_search(&h).is_ok()
    }

    #[inline]
    pub fn contains_str(&self, s: &str) -> bool {
        self.contains_hash(hash64(s.as_bytes()))
    }

    #[inline]
    pub fn len(&self) -> usize {
        self.hashes.len()
    }

    #[inline]
    pub fn is_empty(&self) -> bool {
        self.hashes.is_empty()
    }
}

/// Partitioned 3-wise XOR8 filter (`~1.23 B/key`, `FPR = 1/256 = 0.39%`).
/// Supports zero-copy mmap reading via `PartitionedXor8View`.
#[derive(Debug, Clone)]
pub struct PartitionedXor8 {
    num_parts: usize,
    key_count: u64,
    meta: Vec<(u64, u32, u64)>, // (offset in data, seg_len, seed)
    data: Vec<u8>,
}

impl PartitionedXor8 {
    pub fn empty() -> Self {
        Self {
            num_parts: 0,
            key_count: 0,
            meta: Vec::new(),
            data: Vec::new(),
        }
    }

    pub fn build_from_hashes(hashes: &[u64]) -> Result<Self, String> {
        if hashes.is_empty() {
            return Ok(Self::empty());
        }
        let num_parts = choose_num_parts(hashes.len());
        let mask = num_parts - 1;
        let mut buckets: Vec<Vec<u64>> = vec![Vec::new(); num_parts];
        for &h in hashes {
            let p = ((h >> 40) as usize) & mask;
            buckets[p].push(h);
        }
        let solved: Vec<Result<(u32, u64, Vec<u8>), String>> = buckets
            .into_par_iter()
            .map(|mut b| solve_xor8_partition(&mut b))
            .collect();
        let mut meta = Vec::with_capacity(num_parts);
        let mut data = Vec::new();
        for res in solved {
            let (seg_len, seed, buf) = res?;
            meta.push((data.len() as u64, seg_len, seed));
            data.extend_from_slice(&buf);
        }
        Ok(Self {
            num_parts,
            key_count: hashes.len() as u64,
            meta,
            data,
        })
    }

    pub fn encode(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(16 + self.meta.len() * PART_META_BYTES + self.data.len());
        out.extend_from_slice(&(self.num_parts as u32).to_le_bytes());
        out.extend_from_slice(&0u32.to_le_bytes());
        out.extend_from_slice(&self.key_count.to_le_bytes());
        for &(off, seg_len, seed) in &self.meta {
            out.extend_from_slice(&off.to_le_bytes());
            out.extend_from_slice(&seg_len.to_le_bytes());
            out.extend_from_slice(&seed.to_le_bytes());
        }
        out.extend_from_slice(&self.data);
        out
    }

    #[inline]
    pub fn may_contain_hash(&self, h: u64) -> bool {
        if self.num_parts == 0 {
            return false;
        }
        let p = ((h >> 40) as usize) & (self.num_parts - 1);
        let (off, seg_len, seed) = self.meta[p];
        if seg_len == 0 {
            return false;
        }
        let off = off as usize;
        xor8_probe(&self.data[off..off + seg_len as usize * 3], seg_len as usize, seed, h)
    }

    #[inline]
    pub fn may_contain_str(&self, s: &str) -> bool {
        self.may_contain_hash(hash64(s.as_bytes()))
    }

    #[inline]
    pub fn key_count(&self) -> u64 {
        self.key_count
    }

    #[inline]
    pub fn is_empty(&self) -> bool {
        self.key_count == 0
    }
}

/// Zero-copy mmap view over a serialized `PartitionedXor8`.
#[derive(Clone, Copy)]
pub struct PartitionedXor8View<'a> {
    bytes: &'a [u8],
    num_parts: usize,
    key_count: u64,
    meta_off: usize,
    data_off: usize,
}

impl<'a> PartitionedXor8View<'a> {
    pub fn open(bytes: &'a [u8]) -> Result<Self, String> {
        if bytes.len() < 16 {
            return Err("XOR8 filter buffer too short".to_owned());
        }
        let num_parts = read_u32(bytes, 0) as usize;
        let key_count = read_u64(bytes, 8);
        let meta_off = 16usize;
        let data_off = meta_off + num_parts * PART_META_BYTES;
        if data_off > bytes.len() {
            return Err("XOR8 filter metadata out of bounds".to_owned());
        }
        Ok(Self {
            bytes,
            num_parts,
            key_count,
            meta_off,
            data_off,
        })
    }

    #[inline]
    pub fn may_contain_hash(&self, h: u64) -> bool {
        if self.num_parts == 0 {
            return false;
        }
        let p = ((h >> 40) as usize) & (self.num_parts - 1);
        let m = self.meta_off + p * PART_META_BYTES;
        let off = read_u64(self.bytes, m) as usize;
        let seg_len = read_u32(self.bytes, m + 8) as usize;
        let seed = read_u64(self.bytes, m + 12);
        if seg_len == 0 {
            return false;
        }
        let start = self.data_off + off;
        xor8_probe(&self.bytes[start..start + seg_len * 3], seg_len, seed, h)
    }

    #[inline]
    pub fn key_count(&self) -> u64 {
        self.key_count
    }

    #[inline]
    pub fn is_empty(&self) -> bool {
        self.num_parts == 0 || self.key_count == 0
    }
}

/// Zero-copy mmap view over optional `[S10]` skip-filters section.
#[derive(Clone, Copy)]
pub struct FilterView<'a> {
    pred_bytes: &'a [u8],
    hot: PartitionedXor8View<'a>,
    all: PartitionedXor8View<'a>,
}

impl<'a> FilterView<'a> {
    pub fn open(bytes: &'a [u8]) -> Result<Self, String> {
        if bytes.len() < S10_HDR_LEN || bytes[0..4] != S10_MAGIC {
            return Err("[S10] skip-filter header invalid".to_owned());
        }
        let pred_off = read_u64(bytes, 8) as usize;
        let pred_len = read_u64(bytes, 16) as usize;
        let hot_off = read_u64(bytes, 24) as usize;
        let hot_len = read_u64(bytes, 32) as usize;
        let all_off = read_u64(bytes, 40) as usize;
        let all_len = read_u64(bytes, 48) as usize;
        if pred_off + pred_len > bytes.len()
            || hot_off + hot_len > bytes.len()
            || all_off + all_len > bytes.len()
        {
            return Err("[S10] skip-filter slice out of bounds".to_owned());
        }
        let hot = PartitionedXor8View::open(&bytes[hot_off..hot_off + hot_len])?;
        let all = PartitionedXor8View::open(&bytes[all_off..all_off + all_len])?;
        Ok(Self {
            pred_bytes: &bytes[pred_off..pred_off + pred_len],
            hot,
            all,
        })
    }

    /// Exact predicate check (`0%` false positives).
    #[inline]
    pub fn contains_pred_hash(&self, h: u64) -> bool {
        let count = self.pred_bytes.len() / 8;
        let mut lo = 0usize;
        let mut hi = count;
        while lo < hi {
            let mid = lo + (hi - lo) / 2;
            let v = read_u64(self.pred_bytes, mid * 8);
            match v.cmp(&h) {
                std::cmp::Ordering::Less => lo = mid + 1,
                std::cmp::Ordering::Greater => hi = mid,
                std::cmp::Ordering::Equal => return true,
            }
        }
        false
    }

    #[inline]
    pub fn may_contain_hot_hash(&self, h: u64) -> bool {
        if self.hot.is_empty() {
            return true;
        }
        self.hot.may_contain_hash(h)
    }

    #[inline]
    pub fn may_contain_all_hash(&self, h: u64) -> bool {
        if self.all.is_empty() {
            return true;
        }
        self.all.may_contain_hash(h)
    }

    #[inline]
    pub fn hot_key_count(&self) -> u64 {
        self.hot.key_count()
    }

    #[inline]
    pub fn all_key_count(&self) -> u64 {
        self.all.key_count()
    }
}

/// Owned fallback skip filters for older `.fxkm` v2 files lacking `[S10]`.
#[derive(Debug, Clone)]
pub struct OwnedSkipFilters {
    pub pred_exact: ExactHashSet,
    pub hot_xor: PartitionedXor8,
    pub all_xor: PartitionedXor8,
}

/// Builds `[S10]` in bounded RAM by partitioning streamed symbol hashes to disk when large.
pub fn build_filters_section_streaming(
    dict: &DictView<'_>,
    pred_hashes: Vec<u64>,
    hot_flags: &[bool],
    work_dir: &Path,
    out_path: &Path,
) -> Result<u64, String> {
    let sym_count = dict.len() as usize;
    let pred_set = ExactHashSet::from_hashes(pred_hashes);
    let pred_bytes = pred_set.encode();

    // Small corpus fast path (<= 2M symbols): build entirely in RAM without temp files.
    if sym_count <= 2_000_000 {
        let mut all_hashes = Vec::with_capacity(sym_count);
        let mut hot_hashes = Vec::new();
        let hot_total = hot_flags.iter().filter(|&&f| f).count();
        let build_hot = hot_total > 0 && hot_total <= MAX_HOT_KEYS;
        if build_hot {
            hot_hashes.reserve(hot_total);
        }
        dict.for_each_symbol(|sym_id, bytes| {
            let h = hash64(bytes);
            all_hashes.push(h);
            if build_hot && hot_flags.get(sym_id as usize).copied().unwrap_or(false) {
                hot_hashes.push(h);
            }
        });
        let hot_bytes = PartitionedXor8::build_from_hashes(&hot_hashes)?.encode();
        let all_bytes = PartitionedXor8::build_from_hashes(&all_hashes)?.encode();
        return write_s10_file(out_path, &pred_bytes, &hot_bytes, &all_bytes);
    }

    // Large corpus (10M - 1B): partition all `u64` hashes across bounded-RAM spill files.
    let num_parts = choose_num_parts(sym_count);
    let mask = num_parts - 1;
    let part_dir = work_dir.join("s10_parts");
    fs::create_dir_all(&part_dir).map_err(|e| e.to_string())?;
    let part_paths: Vec<_> = (0..num_parts)
        .map(|p| part_dir.join(format!("p_{p}.bin")))
        .collect();
    let mut writers: Vec<BufWriter<File>> = Vec::with_capacity(num_parts);
    for pp in &part_paths {
        writers.push(BufWriter::with_capacity(
            64 * 1024,
            File::create(pp).map_err(|e| e.to_string())?,
        ));
    }

    // Only emit T0-L1-Hot if 100% of flagged hot symbols fit (zero false negatives!).
    let hot_total = hot_flags.iter().filter(|&&f| f).count();
    let build_hot = hot_total > 0 && hot_total <= MAX_HOT_KEYS;
    let mut hot_hashes = Vec::with_capacity(if build_hot { hot_total } else { 0 });
    dict.for_each_symbol(|sym_id, bytes| {
        let h = hash64(bytes);
        let p = ((h >> 40) as usize) & mask;
        let _ = writers[p].write_all(&h.to_le_bytes());
        if build_hot && hot_flags.get(sym_id as usize).copied().unwrap_or(false) {
            hot_hashes.push(h);
        }
    });
    for mut w in writers {
        w.flush().map_err(|e| e.to_string())?;
    }

    let hot_bytes = PartitionedXor8::build_from_hashes(&hot_hashes)?.encode();
    drop(hot_hashes);

    // Solve `all` partitions in bounded parallel batches (`<= 16` partitions in RAM at once).
    let all_data_path = part_dir.join("all_data.bin");
    let mut all_data_w = BufWriter::with_capacity(
        1024 * 1024,
        File::create(&all_data_path).map_err(|e| e.to_string())?,
    );
    let mut meta: Vec<(u64, u32, u64)> = Vec::with_capacity(num_parts);
    let mut cursor = 0u64;
    for chunk in part_paths.chunks(HOT_BUILD_BATCH) {
        let solved: Vec<Result<(u32, u64, Vec<u8>), String>> = chunk
            .par_iter()
            .map(|p| {
                let mut hashes = read_u64_file(p)?;
                let res = solve_xor8_partition(&mut hashes);
                let _ = fs::remove_file(p);
                res
            })
            .collect();
        for res in solved {
            let (seg_len, seed, buf) = res?;
            meta.push((cursor, seg_len, seed));
            all_data_w.write_all(&buf).map_err(|e| e.to_string())?;
            cursor += buf.len() as u64;
        }
    }
    all_data_w.flush().map_err(|e| e.to_string())?;
    drop(all_data_w);

    let all_len = 16u64 + (num_parts as u64) * (PART_META_BYTES as u64) + cursor;
    let total_len = write_s10_file_streamed(
        out_path,
        &pred_bytes,
        &hot_bytes,
        num_parts,
        sym_count as u64,
        &meta,
        &all_data_path,
        all_len,
    )?;
    let _ = fs::remove_dir_all(&part_dir);
    Ok(total_len)
}

fn read_u64_file(path: &Path) -> Result<Vec<u64>, String> {
    let f = File::open(path).map_err(|e| e.to_string())?;
    let fsize = f.metadata().map_err(|e| e.to_string())?.len() as usize;
    let mut out = Vec::with_capacity(fsize / 8);
    let mut r = BufReader::with_capacity(256 * 1024, f);
    let mut buf = [0u8; 8];
    loop {
        match r.read_exact(&mut buf) {
            Ok(()) => out.push(u64::from_le_bytes(buf)),
            Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => break,
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(out)
}

fn write_s10_file(
    out_path: &Path,
    pred_bytes: &[u8],
    hot_bytes: &[u8],
    all_bytes: &[u8],
) -> Result<u64, String> {
    let align8 = |x: u64| (x + 7) & !7;
    let pred_off = S10_HDR_LEN as u64;
    let hot_off = align8(pred_off + pred_bytes.len() as u64);
    let all_off = align8(hot_off + hot_bytes.len() as u64);
    let total = all_off + all_bytes.len() as u64;

    let mut hdr = [0u8; S10_HDR_LEN];
    hdr[0..4].copy_from_slice(&S10_MAGIC);
    hdr[4..8].copy_from_slice(&1u32.to_le_bytes());
    hdr[8..16].copy_from_slice(&pred_off.to_le_bytes());
    hdr[16..24].copy_from_slice(&(pred_bytes.len() as u64).to_le_bytes());
    hdr[24..32].copy_from_slice(&hot_off.to_le_bytes());
    hdr[32..40].copy_from_slice(&(hot_bytes.len() as u64).to_le_bytes());
    hdr[40..48].copy_from_slice(&all_off.to_le_bytes());
    hdr[48..56].copy_from_slice(&(all_bytes.len() as u64).to_le_bytes());

    let mut w = BufWriter::with_capacity(
        512 * 1024,
        File::create(out_path).map_err(|e| e.to_string())?,
    );
    w.write_all(&hdr).map_err(|e| e.to_string())?;
    let mut cur = S10_HDR_LEN as u64;
    w.write_all(pred_bytes).map_err(|e| e.to_string())?;
    cur += pred_bytes.len() as u64;
    pad_zeros(&mut w, &mut cur, hot_off)?;
    w.write_all(hot_bytes).map_err(|e| e.to_string())?;
    cur += hot_bytes.len() as u64;
    pad_zeros(&mut w, &mut cur, all_off)?;
    w.write_all(all_bytes).map_err(|e| e.to_string())?;
    w.flush().map_err(|e| e.to_string())?;
    Ok(total)
}

#[allow(clippy::too_many_arguments)]
fn write_s10_file_streamed(
    out_path: &Path,
    pred_bytes: &[u8],
    hot_bytes: &[u8],
    all_num_parts: usize,
    all_key_count: u64,
    all_meta: &[(u64, u32, u64)],
    all_data_path: &Path,
    all_len: u64,
) -> Result<u64, String> {
    let align8 = |x: u64| (x + 7) & !7;
    let pred_off = S10_HDR_LEN as u64;
    let hot_off = align8(pred_off + pred_bytes.len() as u64);
    let all_off = align8(hot_off + hot_bytes.len() as u64);
    let total = all_off + all_len;

    let mut hdr = [0u8; S10_HDR_LEN];
    hdr[0..4].copy_from_slice(&S10_MAGIC);
    hdr[4..8].copy_from_slice(&1u32.to_le_bytes());
    hdr[8..16].copy_from_slice(&pred_off.to_le_bytes());
    hdr[16..24].copy_from_slice(&(pred_bytes.len() as u64).to_le_bytes());
    hdr[24..32].copy_from_slice(&hot_off.to_le_bytes());
    hdr[32..40].copy_from_slice(&(hot_bytes.len() as u64).to_le_bytes());
    hdr[40..48].copy_from_slice(&all_off.to_le_bytes());
    hdr[48..56].copy_from_slice(&all_len.to_le_bytes());

    let mut w = BufWriter::with_capacity(
        1024 * 1024,
        File::create(out_path).map_err(|e| e.to_string())?,
    );
    w.write_all(&hdr).map_err(|e| e.to_string())?;
    let mut cur = S10_HDR_LEN as u64;
    w.write_all(pred_bytes).map_err(|e| e.to_string())?;
    cur += pred_bytes.len() as u64;
    pad_zeros(&mut w, &mut cur, hot_off)?;
    w.write_all(hot_bytes).map_err(|e| e.to_string())?;
    cur += hot_bytes.len() as u64;
    pad_zeros(&mut w, &mut cur, all_off)?;

    w.write_all(&(all_num_parts as u32).to_le_bytes())
        .map_err(|e| e.to_string())?;
    w.write_all(&0u32.to_le_bytes()).map_err(|e| e.to_string())?;
    w.write_all(&all_key_count.to_le_bytes())
        .map_err(|e| e.to_string())?;
    for &(off, seg_len, seed) in all_meta {
        w.write_all(&off.to_le_bytes()).map_err(|e| e.to_string())?;
        w.write_all(&seg_len.to_le_bytes())
            .map_err(|e| e.to_string())?;
        w.write_all(&seed.to_le_bytes()).map_err(|e| e.to_string())?;
    }
    let mut src = File::open(all_data_path).map_err(|e| e.to_string())?;
    let mut buf = vec![0u8; 512 * 1024];
    loop {
        let n = src.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        w.write_all(&buf[..n]).map_err(|e| e.to_string())?;
    }
    w.flush().map_err(|e| e.to_string())?;
    Ok(total)
}

fn pad_zeros(w: &mut BufWriter<File>, cur: &mut u64, target: u64) -> Result<(), String> {
    if target > *cur {
        let n = (target - *cur) as usize;
        w.write_all(&vec![0u8; n]).map_err(|e| e.to_string())?;
        *cur = target;
    }
    Ok(())
}

#[inline]
fn choose_num_parts(n: usize) -> usize {
    if n <= TARGET_PART_KEYS {
        return 1;
    }
    let raw = (n + TARGET_PART_KEYS - 1) / TARGET_PART_KEYS;
    raw.next_power_of_two()
}

#[inline]
fn xor8_hashes(key: u64, seed: u64, seg_len: usize) -> (usize, usize, usize, u8) {
    let r = mix64(key.wrapping_add(seed));
    let fp = (r as u8) ^ ((r >> 8) as u8);
    let h0 = (mix64(r ^ 0x517c_c1b7_2722_0a95) as usize) % seg_len;
    let h1 = seg_len + (mix64(r ^ 0xd6e8_feb8_6659_fd93) as usize) % seg_len;
    let h2 = seg_len * 2 + (mix64(r ^ 0x9e37_79b9_7f4a_7c15) as usize) % seg_len;
    (h0, h1, h2, fp)
}

#[inline]
fn xor8_probe(table: &[u8], seg_len: usize, seed: u64, key: u64) -> bool {
    let (h0, h1, h2, fp) = xor8_hashes(key, seed, seg_len);
    (table[h0] ^ table[h1] ^ table[h2]) == fp
}

fn solve_xor8_partition(keys: &mut Vec<u64>) -> Result<(u32, u64, Vec<u8>), String> {
    if keys.is_empty() {
        return Ok((0, 0, Vec::new()));
    }
    keys.sort_unstable();
    keys.dedup();
    let n = keys.len();
    let mut factor = 1.24f64;

    for attempt in 0..XOR_MAX_RETRIES {
        if attempt == 4 {
            factor = 1.32;
        } else if attempt == 8 {
            factor = 1.45;
        }
        let seed = mix64(attempt.wrapping_add(0x243f_6a88_85a3_08d3));
        let cap = ((n as f64) * factor).ceil() as usize + 33;
        let seg_len = ((cap + 2) / 3).max(11);
        let total_slots = seg_len * 3;

        let mut xor_sum = vec![0u64; total_slots];
        let mut count = vec![0u32; total_slots];
        for &k in keys.iter() {
            let (h0, h1, h2, _) = xor8_hashes(k, seed, seg_len);
            xor_sum[h0] ^= k;
            count[h0] += 1;
            xor_sum[h1] ^= k;
            count[h1] += 1;
            xor_sum[h2] ^= k;
            count[h2] += 1;
        }

        let mut queue = Vec::with_capacity(n);
        for i in 0..total_slots {
            if count[i] == 1 {
                queue.push(i);
            }
        }
        let mut stack: Vec<(u64, usize)> = Vec::with_capacity(n);
        let mut q_pos = 0usize;
        while q_pos < queue.len() {
            let idx = queue[q_pos];
            q_pos += 1;
            if count[idx] != 1 {
                continue;
            }
            let k = xor_sum[idx];
            stack.push((k, idx));
            let (h0, h1, h2, _) = xor8_hashes(k, seed, seg_len);
            for slot in [h0, h1, h2] {
                xor_sum[slot] ^= k;
                count[slot] -= 1;
                if count[slot] == 1 {
                    queue.push(slot);
                }
            }
        }
        if stack.len() == n {
            let mut table = vec![0u8; total_slots];
            for &(k, idx) in stack.iter().rev() {
                let (h0, h1, h2, fp) = xor8_hashes(k, seed, seg_len);
                table[idx] = fp ^ table[h0] ^ table[h1] ^ table[h2];
            }
            return Ok((seg_len as u32, seed, table));
        }
    }
    Err(format!(
        "XOR8 peel failed after {XOR_MAX_RETRIES} retries for {n} keys"
    ))
}

/// Dynamic 512-bit (64-byte cache-line) Blocked-Bloom filter for mutable `T0-L2.5`.
/// Each insert and lookup touches exactly one 64-byte block.
#[derive(Debug, Clone)]
pub struct DynamicBlockedBloom {
    blocks: Vec<[u64; 8]>,
    mask: usize,
    inserted: usize,
}

impl DynamicBlockedBloom {
    pub fn with_capacity(expected_keys: usize) -> Self {
        // ~10 bits per key -> 512 bits serves ~51 keys at ~0.9% FPR.
        let min_blocks = ((expected_keys.max(1) * 10) + 511) / 512;
        let num_blocks = min_blocks.max(1).next_power_of_two();
        Self {
            blocks: vec![[0u64; 8]; num_blocks],
            mask: num_blocks - 1,
            inserted: 0,
        }
    }

    pub fn clear(&mut self) {
        for b in &mut self.blocks {
            *b = [0u64; 8];
        }
        self.inserted = 0;
    }

    #[inline]
    pub fn insert_hash(&mut self, h: u64) {
        let b_idx = (h as usize) & self.mask;
        let b = &mut self.blocks[b_idx];
        let h2 = mix64(h ^ 0x9e37_79b9_7f4a_7c15);
        for shift in [0u32, 9, 18, 27] {
            let bit = ((h2 >> shift) & 511) as usize;
            b[bit >> 6] |= 1u64 << (bit & 63);
        }
        self.inserted += 1;
    }

    #[inline]
    pub fn may_contain_hash(&self, h: u64) -> bool {
        if self.inserted == 0 {
            return false;
        }
        let b_idx = (h as usize) & self.mask;
        let b = &self.blocks[b_idx];
        let h2 = mix64(h ^ 0x9e37_79b9_7f4a_7c15);
        for shift in [0u32, 9, 18, 27] {
            let bit = ((h2 >> shift) & 511) as usize;
            if ((b[bit >> 6] >> (bit & 63)) & 1) == 0 {
                return false;
            }
        }
        true
    }

    #[inline]
    pub fn insert_u32(&mut self, id: u32) {
        self.insert_hash(mix64(id as u64 ^ 0x3c6e_f372_fe94_f82b));
    }

    #[inline]
    pub fn may_contain_u32(&self, id: u32) -> bool {
        self.may_contain_hash(mix64(id as u64 ^ 0x3c6e_f372_fe94_f82b))
    }

    #[inline]
    pub fn is_empty(&self) -> bool {
        self.inserted == 0
    }

    #[inline]
    pub fn len(&self) -> usize {
        self.inserted
    }

    #[inline]
    pub fn byte_len(&self) -> usize {
        self.blocks.len() * 64
    }
}

/// Zero-SHA-256 tombstone set with pre-resolved L1 `(pred, arg0, arg1)` triple lookup
/// and scoped `is_a` SCC tracking so Tier A `[S7]` stays O(1) even with 5,000+ tombstones.
#[derive(Debug, Clone)]
pub struct FastTombstoneSet {
    bloom_triples: DynamicBlockedBloom,
    tombstone_keys128: HashSet<u128>,
    tombstone_l1_triples: HashSet<u128>,
    tombstoned_isa_anc_sccs: HashSet<u32>,
    tombstoned_isa_desc_sccs: HashSet<u32>,
    tombstoned_isa_desc_bloom: DynamicBlockedBloom,
    isa_tombstone_count: usize,
}

impl Default for FastTombstoneSet {
    fn default() -> Self {
        Self::with_capacity(4096)
    }
}

impl FastTombstoneSet {
    pub fn with_capacity(expected_tombs: usize) -> Self {
        let cap = expected_tombs.max(256);
        Self {
            bloom_triples: DynamicBlockedBloom::with_capacity(cap),
            tombstone_keys128: HashSet::new(),
            tombstone_l1_triples: HashSet::new(),
            tombstoned_isa_anc_sccs: HashSet::new(),
            tombstoned_isa_desc_sccs: HashSet::new(),
            tombstoned_isa_desc_bloom: DynamicBlockedBloom::with_capacity(cap),
            isa_tombstone_count: 0,
        }
    }

    #[inline]
    pub fn pack_l1_triple(pred_id: u32, arg0_id: u32, arg1_id: u32) -> u128 {
        (pred_id as u128) | ((arg0_id as u128) << 32) | ((arg1_id as u128) << 64)
    }

    #[inline]
    fn triple_bloom_hash(pred_id: u32, arg0_id: u32, arg1_id: u32) -> u64 {
        let a = (pred_id as u64) | ((arg0_id as u64) << 32);
        mix64(a ^ mix64((arg1_id as u64).wrapping_add(0x9e37_79b9_7f4a_7c15)))
    }

    pub fn insert_key128(&mut self, key: u128) {
        self.tombstone_keys128.insert(key);
    }

    #[inline]
    pub fn contains_key128(&self, key: u128) -> bool {
        !self.tombstone_keys128.is_empty() && self.tombstone_keys128.contains(&key)
    }

    pub fn insert_l1_triple(&mut self, pred_id: u32, arg0_id: u32, arg1_id: u32) {
        let packed = Self::pack_l1_triple(pred_id, arg0_id, arg1_id);
        if self.tombstone_l1_triples.insert(packed) {
            self.bloom_triples
                .insert_hash(Self::triple_bloom_hash(pred_id, arg0_id, arg1_id));
        }
    }

    /// Checks whether an L1 `(pred, arg0, arg1)` triple is tombstoned (~3–5 ns, zero SHA-256).
    #[inline]
    pub fn is_l1_triple_tombstoned(&self, pred_id: u32, arg0_id: u32, arg1_id: u32) -> bool {
        if self.bloom_triples.is_empty() {
            return false;
        }
        let h = Self::triple_bloom_hash(pred_id, arg0_id, arg1_id);
        if !self.bloom_triples.may_contain_hash(h) {
            return false;
        }
        self.tombstone_l1_triples
            .contains(&Self::pack_l1_triple(pred_id, arg0_id, arg1_id))
    }

    /// Records a retracted L1 `is_a(child, parent)` edge scoped by its SCCs.
    pub fn insert_isa_tombstone(
        &mut self,
        is_a_pred_id: u32,
        child_id: u32,
        parent_id: u32,
        child_scc: u32,
        parent_scc: u32,
    ) {
        self.insert_l1_triple(is_a_pred_id, child_id, parent_id);
        self.isa_tombstone_count += 1;
        if child_scc != NONE_U32 {
            self.tombstoned_isa_desc_sccs.insert(child_scc);
            self.tombstoned_isa_desc_bloom.insert_u32(child_scc);
        }
        if parent_scc != NONE_U32 {
            self.tombstoned_isa_anc_sccs.insert(parent_scc);
        }
    }

    /// Fast Tier-A gate: returns `false` immediately when `child_scc` has zero retracted
    /// outgoing `is_a` edges and `anc_scc` is not in the retracted ancestor SCC set.
    #[inline]
    pub fn may_affect_isa(&self, child_scc: u32, anc_scc: u32) -> bool {
        if self.isa_tombstone_count == 0 {
            return false;
        }
        // Only fall back when the queried pair touches a tombstoned SCC!
        self.tombstoned_isa_desc_bloom.may_contain_u32(child_scc)
            || self.tombstoned_isa_anc_sccs.contains(&anc_scc)
    }

    #[inline]
    pub fn tombstoned_isa_anc_sccs(&self) -> &HashSet<u32> {
        &self.tombstoned_isa_anc_sccs
    }

    #[inline]
    pub fn tombstoned_isa_desc_sccs(&self) -> &HashSet<u32> {
        &self.tombstoned_isa_desc_sccs
    }

    #[inline]
    pub fn isa_tombstone_count(&self) -> usize {
        self.isa_tombstone_count
    }

    #[inline]
    pub fn total_l1_tombstones(&self) -> usize {
        self.tombstone_l1_triples.len()
    }

    #[inline]
    pub fn is_empty(&self) -> bool {
        self.tombstone_l1_triples.is_empty() && self.tombstone_keys128.is_empty()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn xor8_and_blocked_bloom_zero_false_negatives_and_low_fpr() {
        let keys: Vec<u64> = (0..50_000u64).map(|i| mix64(i + 1)).collect();
        let f = PartitionedXor8::build_from_hashes(&keys).unwrap();
        let bytes = f.encode();
        let view = PartitionedXor8View::open(&bytes).unwrap();
        for &k in &keys {
            assert!(f.may_contain_hash(k));
            assert!(view.may_contain_hash(k));
        }
        let mut fp = 0usize;
        for i in 100_000..150_000u64 {
            if view.may_contain_hash(mix64(i)) {
                fp += 1;
            }
        }
        let fpr = fp as f64 / 50_000.0;
        assert!(fpr < 0.008, "XOR8 FPR too high: {fpr}");

        let mut bb = DynamicBlockedBloom::with_capacity(5000);
        for i in 0..5000u64 {
            bb.insert_hash(mix64(i + 999));
        }
        for i in 0..5000u64 {
            assert!(bb.may_contain_hash(mix64(i + 999)));
        }
    }

    #[test]
    fn fast_tombstone_set_scopes_isa_retraction() {
        let mut ts = FastTombstoneSet::with_capacity(64);
        ts.insert_isa_tombstone(1, 10, 20, 100, 200);
        assert!(ts.is_l1_triple_tombstoned(1, 10, 20));
        assert!(!ts.is_l1_triple_tombstoned(1, 10, 21));
        assert!(ts.may_affect_isa(100, 999));
        assert!(ts.may_affect_isa(999, 200));
        assert!(!ts.may_affect_isa(500, 600));
    }
}
