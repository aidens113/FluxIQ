//! `[S1]` Front-coded sorted 32-key symbol dictionary + zero-copy prefix binary search
//! + deterministic parallel partitioned CHD MPHF for O(1) exact lookup.

use std::cmp::Ordering;

use rayon::prelude::*;

use crate::format::{
    cmp_symbol_order, hash128, mix64, put_varint, read_u16, read_u32, read_u64, read_varint,
    starts_with_ignore_ascii_case, DICT_BLOCK_SIZE, NONE_U32,
};

const CHD_TARGET_PART_KEYS: usize = 32_768;
const CHD_BUCKET_DIV: usize = 3;
const CHD_OVERFLOW_SENTINEL: u16 = u16::MAX;
const PART_META_SIZE: usize = 16;

/// Serializes `[S1]` from strictly unique, `cmp_symbol_order`-sorted strings.
///
/// Layout inside `[S1]`:
/// - Header (48 B):
///   - `sym_count: u32`
///   - `num_blocks: u32`
///   - `block_offsets_off: u64`
///   - `block_data_off: u64`
///   - `mphf_off: u64`
///   - `block_data_len: u64`
///   - `mphf_len: u64`
/// - `block_offsets`: `[u64; num_blocks + 1]` relative to `block_data_off`
/// - `block_data`: front-coded blocks of up to 32 keys
/// - `mphf` (aligned to 8 B):
///   - `num_parts: u32`, `total_buckets: u32`, `total_slots: u32`, `overflow_len: u32`
///   - `part_meta`: `[ (bucket_off: u32, num_buckets: u32, slot_off: u32, slot_cap: u32); num_parts ]`
///   - `pilots`: `[u16; total_buckets]` (padded to 4 B)
///   - `slot_to_sym`: `[u32; total_slots]` (`NONE_U32` if empty)
///   - `overflow`: `[ (h1: u64, h2: u64, sym_id: u32, pad: u32); overflow_len ]` sorted by `(h1, h2)`
pub fn build_dict_section(sorted_keys: &[String]) -> Vec<u8> {
    let n = sorted_keys.len();
    let num_blocks = if n == 0 {
        0
    } else {
        (n + DICT_BLOCK_SIZE - 1) / DICT_BLOCK_SIZE
    };

    let mut block_offsets = Vec::with_capacity(num_blocks + 1);
    let mut block_data = Vec::with_capacity(n * 10);

    for b in 0..num_blocks {
        block_offsets.push(block_data.len() as u64);
        let start = b * DICT_BLOCK_SIZE;
        let end = (start + DICT_BLOCK_SIZE).min(n);
        let mut prev = b"".as_slice();
        for (i, key) in sorted_keys[start..end].iter().enumerate() {
            let kb = key.as_bytes();
            if i == 0 {
                put_varint(&mut block_data, kb.len() as u64);
                block_data.extend_from_slice(kb);
            } else {
                let mut common = 0usize;
                let limit = prev.len().min(kb.len()).min(255);
                while common < limit && prev[common] == kb[common] {
                    common += 1;
                }
                block_data.push(common as u8);
                put_varint(&mut block_data, (kb.len() - common) as u64);
                block_data.extend_from_slice(&kb[common..]);
            }
            prev = kb;
        }
    }
    block_offsets.push(block_data.len() as u64);

    let mphf_bytes = build_partitioned_chd(sorted_keys);

    let header_len = 48usize;
    let block_offsets_off = header_len;
    let block_offsets_bytes = block_offsets.len() * 8;
    let block_data_off = block_offsets_off + block_offsets_bytes;
    let mphf_off_raw = block_data_off + block_data.len();
    let mphf_off = (mphf_off_raw + 7) & !7;
    let total_len = mphf_off + mphf_bytes.len();

    let mut out = Vec::with_capacity(total_len);
    out.extend_from_slice(&(n as u32).to_le_bytes());
    out.extend_from_slice(&(num_blocks as u32).to_le_bytes());
    out.extend_from_slice(&(block_offsets_off as u64).to_le_bytes());
    out.extend_from_slice(&(block_data_off as u64).to_le_bytes());
    out.extend_from_slice(&(mphf_off as u64).to_le_bytes());
    out.extend_from_slice(&(block_data.len() as u64).to_le_bytes());
    out.extend_from_slice(&(mphf_bytes.len() as u64).to_le_bytes());
    for off in &block_offsets {
        out.extend_from_slice(&off.to_le_bytes());
    }
    out.extend_from_slice(&block_data);
    while out.len() < mphf_off {
        out.push(0);
    }
    out.extend_from_slice(&mphf_bytes);
    out
}

/// Also provides an in-memory builder index using the exact same MPHF math for fast Pass 2 mapping.
struct PartBuildResult {
    num_buckets: u32,
    slot_cap: u32,
    pilots: Vec<u16>,
    slots: Vec<u32>,
    overflow: Vec<(u64, u64, u32)>,
}

fn build_partitioned_chd(sorted_keys: &[String]) -> Vec<u8> {
    let n = sorted_keys.len();
    if n == 0 {
        let mut out = Vec::with_capacity(16);
        out.extend_from_slice(&0u32.to_le_bytes());
        out.extend_from_slice(&0u32.to_le_bytes());
        out.extend_from_slice(&0u32.to_le_bytes());
        out.extend_from_slice(&0u32.to_le_bytes());
        return out;
    }

    let num_parts = (n / CHD_TARGET_PART_KEYS).max(1);
    let mut part_items: Vec<Vec<(u64, u64, u32)>> = vec![Vec::new(); num_parts];
    for (sym_id, key) in sorted_keys.iter().enumerate() {
        let (h1, h2) = hash128(key.as_bytes());
        let p = (h1 as usize) % num_parts;
        part_items[p].push((h1, h2, sym_id as u32));
    }

    let results: Vec<PartBuildResult> = part_items
        .into_par_iter()
        .map(build_single_chd_partition)
        .collect();

    let mut total_buckets = 0usize;
    let mut total_slots = 0usize;
    let mut overflow = Vec::new();
    let mut part_meta = Vec::with_capacity(num_parts);

    for r in &results {
        part_meta.push((
            total_buckets as u32,
            r.num_buckets,
            total_slots as u32,
            r.slot_cap,
        ));
        total_buckets += r.num_buckets as usize;
        total_slots += r.slot_cap as usize;
        overflow.extend_from_slice(&r.overflow);
    }
    overflow.sort_unstable_by_key(|&(h1, h2, _)| (h1, h2));

    let pilots_pad = if total_buckets % 2 == 1 { 2 } else { 0 };
    let mut out = Vec::with_capacity(
        16 + num_parts * PART_META_SIZE
            + total_buckets * 2
            + pilots_pad
            + total_slots * 4
            + overflow.len() * 24,
    );
    out.extend_from_slice(&(num_parts as u32).to_le_bytes());
    out.extend_from_slice(&(total_buckets as u32).to_le_bytes());
    out.extend_from_slice(&(total_slots as u32).to_le_bytes());
    out.extend_from_slice(&(overflow.len() as u32).to_le_bytes());
    for (bo, nb, so, sc) in part_meta {
        out.extend_from_slice(&bo.to_le_bytes());
        out.extend_from_slice(&nb.to_le_bytes());
        out.extend_from_slice(&so.to_le_bytes());
        out.extend_from_slice(&sc.to_le_bytes());
    }
    for r in &results {
        for &pilot in &r.pilots {
            out.extend_from_slice(&pilot.to_le_bytes());
        }
    }
    for _ in 0..pilots_pad {
        out.push(0);
    }
    for r in &results {
        for &s in &r.slots {
            out.extend_from_slice(&s.to_le_bytes());
        }
    }
    for &(h1, h2, sym_id) in &overflow {
        out.extend_from_slice(&h1.to_le_bytes());
        out.extend_from_slice(&h2.to_le_bytes());
        out.extend_from_slice(&sym_id.to_le_bytes());
        out.extend_from_slice(&0u32.to_le_bytes());
    }
    out
}

fn build_single_chd_partition(items: Vec<(u64, u64, u32)>) -> PartBuildResult {
    let m = items.len();
    if m == 0 {
        return PartBuildResult {
            num_buckets: 0,
            slot_cap: 0,
            pilots: Vec::new(),
            slots: Vec::new(),
            overflow: Vec::new(),
        };
    }

    let num_buckets = (m / CHD_BUCKET_DIV).max(1);
    let slot_cap = ((m * 5) / 4).max(m + 8);
    let mut buckets: Vec<Vec<(u64, u64, u32)>> = vec![Vec::new(); num_buckets];
    for item in items {
        let b = (mix64(item.0) as usize) % num_buckets;
        buckets[b].push(item);
    }

    let mut order: Vec<usize> = (0..num_buckets).collect();
    order.sort_unstable_by(|&a, &b| buckets[b].len().cmp(&buckets[a].len()).then_with(|| a.cmp(&b)));

    let mut pilots = vec![0u16; num_buckets];
    let mut slots = vec![NONE_U32; slot_cap];
    let mut overflow = Vec::new();
    let mut trial_slots: Vec<usize> = Vec::with_capacity(16);

    for b in order {
        let bucket = &buckets[b];
        if bucket.is_empty() {
            continue;
        }
        let mut placed = false;
        // Try pilots 0..65534
        for pilot in 0..CHD_OVERFLOW_SENTINEL {
            let p64 = pilot as u64;
            trial_slots.clear();
            let mut ok = true;
            for &(_, h2, _) in bucket {
                let sl = (mix64(h2.wrapping_add(p64.wrapping_mul(0x9e37_79b9_7f4a_7c15u64)))
                    as usize)
                    % slot_cap;
                if slots[sl] != NONE_U32 || trial_slots.contains(&sl) {
                    ok = false;
                    break;
                }
                trial_slots.push(sl);
            }
            if ok {
                for (&(_, _, sym_id), &sl) in bucket.iter().zip(trial_slots.iter()) {
                    slots[sl] = sym_id;
                }
                pilots[b] = pilot;
                placed = true;
                break;
            }
        }
        if !placed {
            pilots[b] = CHD_OVERFLOW_SENTINEL;
            overflow.extend_from_slice(bucket);
        }
    }

    PartBuildResult {
        num_buckets: num_buckets as u32,
        slot_cap: slot_cap as u32,
        pilots,
        slots,
        overflow,
    }
}

/// Zero-copy mmap view over `[S1]`.
pub struct DictView<'a> {
    bytes: &'a [u8],
    sym_count: u32,
    num_blocks: u32,
    block_offsets_off: usize,
    block_data_off: usize,
    block_data_len: usize,
    // MPHF offsets inside `bytes`
    num_parts: usize,
    part_meta_off: usize,
    pilots_off: usize,
    slots_off: usize,
    overflow_off: usize,
    overflow_len: usize,
}

impl<'a> DictView<'a> {
    pub fn open(bytes: &'a [u8]) -> Result<Self, String> {
        if bytes.len() < 48 {
            return Err("[S1] dictionary section too short".to_string());
        }
        let sym_count = read_u32(bytes, 0);
        let num_blocks = read_u32(bytes, 4);
        let block_offsets_off = read_u64(bytes, 8) as usize;
        let block_data_off = read_u64(bytes, 16) as usize;
        let mphf_off = read_u64(bytes, 24) as usize;
        let block_data_len = read_u64(bytes, 32) as usize;
        let mphf_len = read_u64(bytes, 40) as usize;

        if mphf_off + mphf_len > bytes.len() || mphf_len < 16 {
            return Err("[S1] dictionary section bounds invalid".to_string());
        }
        let num_parts = read_u32(bytes, mphf_off) as usize;
        let total_buckets = read_u32(bytes, mphf_off + 4) as usize;
        let total_slots = read_u32(bytes, mphf_off + 8) as usize;
        let overflow_len = read_u32(bytes, mphf_off + 12) as usize;
        let part_meta_off = mphf_off + 16;
        let pilots_off = part_meta_off + num_parts * PART_META_SIZE;
        let pilots_pad = if total_buckets % 2 == 1 { 2 } else { 0 };
        let slots_off = pilots_off + total_buckets * 2 + pilots_pad;
        let overflow_off = slots_off + total_slots * 4;
        if overflow_off + overflow_len * 24 > bytes.len() {
            return Err("[S1] dictionary MPHF bounds invalid".to_string());
        }

        Ok(Self {
            bytes,
            sym_count,
            num_blocks,
            block_offsets_off,
            block_data_off,
            block_data_len,
            num_parts,
            part_meta_off,
            pilots_off,
            slots_off,
            overflow_off,
            overflow_len,
        })
    }

    #[inline]
    pub fn len(&self) -> u32 {
        self.sym_count
    }

    #[inline]
    pub fn is_empty(&self) -> bool {
        self.sym_count == 0
    }

    #[inline]
    pub fn read_into<'b>(&self, sym_id: u32, buf: &'b mut Vec<u8>) -> Option<&'b str> {
        if sym_id >= self.sym_count {
            return None;
        }
        let block = (sym_id as usize) / DICT_BLOCK_SIZE;
        let target_slot = (sym_id as usize) % DICT_BLOCK_SIZE;
        let bo = read_u64(self.bytes, self.block_offsets_off + block * 8) as usize;
        let bend = read_u64(self.bytes, self.block_offsets_off + (block + 1) * 8) as usize;
        let slice = &self.bytes[self.block_data_off + bo..self.block_data_off + bend];
        let mut pos = 0usize;
        buf.clear();
        for slot in 0..=target_slot {
            if slot == 0 {
                let len = read_varint(slice, &mut pos) as usize;
                buf.extend_from_slice(&slice[pos..pos + len]);
                pos += len;
            } else {
                let shared = slice[pos] as usize;
                pos += 1;
                let suffix_len = read_varint(slice, &mut pos) as usize;
                buf.truncate(shared);
                buf.extend_from_slice(&slice[pos..pos + suffix_len]);
                pos += suffix_len;
            }
        }
        std::str::from_utf8(buf.as_slice()).ok()
    }

    #[inline]
    pub fn get(&self, sym_id: u32) -> Option<String> {
        let mut buf = Vec::with_capacity(32);
        self.read_into(sym_id, &mut buf).map(|s| s.to_owned())
    }

    #[inline]
    pub fn get_first_in_block<'b>(&self, block: usize, buf: &'b mut Vec<u8>) -> &'b str {
        let bo = read_u64(self.bytes, self.block_offsets_off + block * 8) as usize;
        let slice = &self.bytes[self.block_data_off + bo..self.block_data_off + self.block_data_len];
        let mut pos = 0usize;
        let len = read_varint(slice, &mut pos) as usize;
        buf.clear();
        buf.extend_from_slice(&slice[pos..pos + len]);
        unsafe { std::str::from_utf8_unchecked(buf.as_slice()) }
    }

    /// O(1) exact lookup via partitioned CHD MPHF + front-coded block verify.
    #[inline]
    pub fn lookup(&self, key: &str) -> Option<u32> {
        if self.num_parts == 0 || self.sym_count == 0 {
            return None;
        }
        let kb = key.as_bytes();
        let (h1, h2) = hash128(kb);
        let p = (h1 as usize) % self.num_parts;
        let meta = self.part_meta_off + p * PART_META_SIZE;
        let bucket_off = read_u32(self.bytes, meta) as usize;
        let num_buckets = read_u32(self.bytes, meta + 4) as usize;
        let slot_off = read_u32(self.bytes, meta + 8) as usize;
        let slot_cap = read_u32(self.bytes, meta + 12) as usize;
        if num_buckets == 0 || slot_cap == 0 {
            return None;
        }
        let b = (mix64(h1) as usize) % num_buckets;
        let pilot = read_u16(self.bytes, self.pilots_off + (bucket_off + b) * 2);

        let sym_id = if pilot == CHD_OVERFLOW_SENTINEL {
            self.lookup_overflow(h1, h2)?
        } else {
            let p64 = pilot as u64;
            let sl =
                (mix64(h2.wrapping_add(p64.wrapping_mul(0x9e37_79b9_7f4a_7c15u64))) as usize)
                    % slot_cap;
            let cand = read_u32(self.bytes, self.slots_off + (slot_off + sl) * 4);
            if cand == NONE_U32 {
                return None;
            }
            cand
        };

        let mut buf = Vec::with_capacity(kb.len() + 8);
        if self.read_into(sym_id, &mut buf)? == key {
            Some(sym_id)
        } else {
            None
        }
    }

    fn lookup_overflow(&self, h1: u64, h2: u64) -> Option<u32> {
        let mut lo = 0usize;
        let mut hi = self.overflow_len;
        while lo < hi {
            let mid = lo + (hi - lo) / 2;
            let off = self.overflow_off + mid * 24;
            let mh1 = read_u64(self.bytes, off);
            let mh2 = read_u64(self.bytes, off + 8);
            match (mh1, mh2).cmp(&(h1, h2)) {
                Ordering::Less => lo = mid + 1,
                Ordering::Greater => hi = mid,
                Ordering::Equal => return Some(read_u32(self.bytes, off + 16)),
            }
        }
        None
    }

    /// O(log(V/32)) case-insensitive prefix lookup returning `[lo, hi)` `sym_id` range.
    pub fn prefix_range(&self, prefix: &str) -> (u32, u32) {
        if self.num_blocks == 0 || prefix.is_empty() {
            return (0, 0);
        }
        let prefix_lower: Vec<u8> = prefix.bytes().map(|b| b.to_ascii_lowercase()).collect();
        let mut buf = Vec::with_capacity(64);

        // Find last block whose first key is strictly less than prefix_lower (case-folded).
        let mut lo = 0usize;
        let mut hi = self.num_blocks as usize;
        while lo < hi {
            let mid = lo + (hi - lo) / 2;
            let first = self.get_first_in_block(mid, &mut buf);
            if cmp_lower_to_prefix(first, &prefix_lower) == Ordering::Less {
                lo = mid + 1;
            } else {
                hi = mid;
            }
        }

        let start_block = lo.saturating_sub(1);
        let mut range_lo: Option<u32> = None;
        let mut range_hi: u32 = 0;

        'outer: for b in start_block..(self.num_blocks as usize) {
            let b_start = b * DICT_BLOCK_SIZE;
            let b_end = (b_start + DICT_BLOCK_SIZE).min(self.sym_count as usize);
            let bo = read_u64(self.bytes, self.block_offsets_off + b * 8) as usize;
            let bend = read_u64(self.bytes, self.block_offsets_off + (b + 1) * 8) as usize;
            let slice = &self.bytes[self.block_data_off + bo..self.block_data_off + bend];
            let mut pos = 0usize;
            buf.clear();
            for offset in 0..(b_end - b_start) {
                if offset == 0 {
                    let len = read_varint(slice, &mut pos) as usize;
                    buf.extend_from_slice(&slice[pos..pos + len]);
                    pos += len;
                } else {
                    let shared = slice[pos] as usize;
                    pos += 1;
                    let suffix_len = read_varint(slice, &mut pos) as usize;
                    buf.truncate(shared);
                    buf.extend_from_slice(&slice[pos..pos + suffix_len]);
                    pos += suffix_len;
                }
                let sym = unsafe { std::str::from_utf8_unchecked(buf.as_slice()) };
                let id = (b_start + offset) as u32;
                if starts_with_ignore_ascii_case(sym, &prefix_lower) {
                    if range_lo.is_none() {
                        range_lo = Some(id);
                    }
                    range_hi = id + 1;
                } else if range_lo.is_some() {
                    break 'outer;
                } else if cmp_lower_to_prefix(sym, &prefix_lower) == Ordering::Greater {
                    break 'outer;
                }
            }
        }

        match range_lo {
            Some(l) => (l, range_hi),
            None => (0, 0),
        }
    }

    /// Scans exact/case-insensitive match via prefix range.
    pub fn lookup_ignore_case(&self, text: &str) -> Vec<u32> {
        let (lo, hi) = self.prefix_range(text);
        let mut out = Vec::new();
        let mut buf = Vec::with_capacity(text.len() + 8);
        for id in lo..hi {
            if let Some(s) = self.read_into(id, &mut buf) {
                if s.len() == text.len() && s.eq_ignore_ascii_case(text) {
                    out.push(id);
                } else if s.len() > text.len() {
                    break;
                }
            }
        }
        out
    }

    /// Helper verifying sort contract in tests.
    pub fn is_sorted(&self) -> bool {
        let mut prev: Option<String> = None;
        let mut buf = Vec::with_capacity(64);
        for id in 0..self.sym_count {
            let cur = match self.read_into(id, &mut buf) {
                Some(s) => s.to_owned(),
                None => return false,
            };
            if let Some(ref p) = prev {
                if cmp_symbol_order(p, &cur) != Ordering::Less {
                    return false;
                }
            }
            prev = Some(cur);
        }
        true
    }
}

#[inline]
fn cmp_lower_to_prefix(cand: &str, prefix_lower: &[u8]) -> Ordering {
    let cb = cand.as_bytes();
    let min_len = cb.len().min(prefix_lower.len());
    for i in 0..min_len {
        let cl = cb[i].to_ascii_lowercase();
        let pl = prefix_lower[i];
        if cl != pl {
            return cl.cmp(&pl);
        }
    }
    cb.len().cmp(&prefix_lower.len())
}
