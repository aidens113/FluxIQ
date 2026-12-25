//! Compact `UnifiedSymHandle` (`16 B`) session symbol cache mapping
//! `(hash64(text), len_u16)` + byte-exact verification (SSO inline `<= 24 B`)
//! to `[l1_id, l2_id, l25_id, tax_scc_l1]` with epoch-scoped L2.5 invalidation.

use crate::format::{hash64, NONE_U32};

pub const DEFAULT_SYM_CACHE_SLOTS: usize = 65_536;
pub const SYM_FLAG_HAS_ISA: u8 = 1 << 0;
pub const SYM_FLAG_IS_HUB: u8 = 1 << 1;
pub const SYM_FLAG_IN_TOMBSTONE_SCC: u8 = 1 << 2;
pub const SYM_FLAG_IN_L1_PRED: u8 = 1 << 3;
pub const SYM_FLAG_HAS_L1_LEX: u8 = 1 << 4;

/// Strictly 16 bytes — 4 handles fit in a single 64-byte CPU cache line.
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct UnifiedSymHandle {
    pub l1_id: u32,
    pub l2_id: u32,
    pub l25_id: u32,
    pub tax_scc_l1: u32,
}

impl Default for UnifiedSymHandle {
    #[inline]
    fn default() -> Self {
        Self {
            l1_id: NONE_U32,
            l2_id: NONE_U32,
            l25_id: NONE_U32,
            tax_scc_l1: NONE_U32,
        }
    }
}

/// Parallel compact metadata (`4 B/slot`) kept outside `UnifiedSymHandle` to hold 16 B alignment.
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SymMeta {
    pub pred_dense: u16,
    pub flags: u8,
    pub gen_l25: u8,
}

impl Default for SymMeta {
    #[inline]
    fn default() -> Self {
        Self {
            pred_dense: u16::MAX,
            flags: 0,
            gen_l25: 0,
        }
    }
}

#[derive(Clone, Copy)]
struct SymKey {
    hash64: u64,
    len: u32,
    inline: [u8; 24],
    arena_off: u32, // used only when len > 24
}

impl SymKey {
    fn from_bytes(bytes: &[u8], hash: u64, arena: &mut Vec<u8>) -> Self {
        let mut inline = [0u8; 24];
        let arena_off = if bytes.len() <= 24 {
            inline[..bytes.len()].copy_from_slice(bytes);
            0
        } else {
            let off = arena.len() as u32;
            arena.extend_from_slice(bytes);
            off
        };
        Self {
            hash64: hash,
            len: bytes.len() as u32,
            inline,
            arena_off,
        }
    }

    #[inline]
    fn matches(&self, bytes: &[u8], hash: u64, arena: &[u8]) -> bool {
        if self.hash64 != hash || self.len as usize != bytes.len() {
            return false;
        }
        if bytes.len() <= 24 {
            &self.inline[..bytes.len()] == bytes
        } else {
            let s = self.arena_off as usize;
            &arena[s..s + bytes.len()] == bytes
        }
    }

    #[inline]
    fn as_bytes<'a>(&'a self, arena: &'a [u8]) -> &'a [u8] {
        let l = self.len as usize;
        if l <= 24 {
            &self.inline[..l]
        } else {
            let s = self.arena_off as usize;
            &arena[s..s + l]
        }
    }
}

/// Bounded open-addressing symbol handle cache with backward-shift eviction
/// and epoch-scoped L2.5 invalidation (L1/L2 IDs and `tax_scc_l1` stay pinned).
pub struct UnifiedSymTable {
    buckets: Vec<u32>, // 0 = empty, otherwise slot + 1
    bucket_mask: usize,
    handles: Vec<UnifiedSymHandle>,
    metas: Vec<SymMeta>,
    keys: Vec<SymKey>,
    arena: Vec<u8>,
    max_slots: usize,
    evict_cursor: usize,
    l25_epoch: u8,
    pub hits: u64,
    pub misses: u64,
}

impl UnifiedSymTable {
    pub fn with_capacity(max_slots: usize) -> Self {
        let cap = max_slots.max(64).next_power_of_two();
        let bucket_count = cap * 2;
        Self {
            buckets: vec![0u32; bucket_count],
            bucket_mask: bucket_count - 1,
            handles: Vec::with_capacity(cap.min(4096)),
            metas: Vec::with_capacity(cap.min(4096)),
            keys: Vec::with_capacity(cap.min(4096)),
            arena: Vec::with_capacity(4096),
            max_slots: cap,
            evict_cursor: 0,
            l25_epoch: 1,
            hits: 0,
            misses: 0,
        }
    }

    pub fn default_bounded() -> Self {
        Self::with_capacity(DEFAULT_SYM_CACHE_SLOTS)
    }

    #[inline]
    pub fn l25_epoch(&self) -> u8 {
        self.l25_epoch
    }

    /// Invalidates ONLY L2.5 IDs in O(1); L1/L2 IDs and `tax_scc_l1` remain pinned.
    /// Wraps safely every 255 increments by clearing `gen_l25` flags.
    pub fn bump_l25_epoch(&mut self) {
        if self.l25_epoch == u8::MAX {
            self.l25_epoch = 1;
            for m in &mut self.metas {
                m.gen_l25 = 0;
            }
        } else {
            self.l25_epoch += 1;
        }
    }

    #[inline]
    pub fn len(&self) -> usize {
        self.handles.len()
    }

    #[inline]
    pub fn is_empty(&self) -> bool {
        self.handles.is_empty()
    }

    pub fn clear(&mut self) {
        self.buckets.fill(0);
        self.handles.clear();
        self.metas.clear();
        self.keys.clear();
        self.arena.clear();
        self.evict_cursor = 0;
        self.l25_epoch = 1;
    }

    #[inline]
    pub fn get_by_slot(&self, slot: u32) -> (UnifiedSymHandle, SymMeta) {
        let i = slot as usize;
        (self.handles[i], self.metas[i])
    }

    #[inline]
    pub fn get_str_by_slot<'a>(&'a self, slot: u32) -> &'a str {
        let bytes = self.keys[slot as usize].as_bytes(&self.arena);
        unsafe { std::str::from_utf8_unchecked(bytes) }
    }

    #[inline]
    pub fn lookup_prehashed(&mut self, text: &str, h: u64) -> Option<(u32, UnifiedSymHandle, SymMeta)> {
        let tb = text.as_bytes();
        let mut idx = (h as usize) & self.bucket_mask;
        loop {
            let entry = self.buckets[idx];
            if entry == 0 {
                self.misses += 1;
                return None;
            }
            let slot = entry - 1;
            if self.keys[slot as usize].matches(tb, h, &self.arena) {
                self.hits += 1;
                return Some((slot, self.handles[slot as usize], self.metas[slot as usize]));
            }
            idx = (idx + 1) & self.bucket_mask;
        }
    }

    #[inline]
    pub fn lookup(&mut self, text: &str) -> Option<(u32, UnifiedSymHandle, SymMeta)> {
        let h = hash64(text.as_bytes());
        self.lookup_prehashed(text, h)
    }

    pub fn update_l25(&mut self, slot: u32, l25_id: u32) {
        let i = slot as usize;
        self.handles[i].l25_id = l25_id;
        self.metas[i].gen_l25 = self.l25_epoch;
    }

    pub fn insert(
        &mut self,
        text: &str,
        h: u64,
        handle: UnifiedSymHandle,
        mut meta: SymMeta,
    ) -> u32 {
        meta.gen_l25 = self.l25_epoch;
        let tb = text.as_bytes();
        let mut idx = (h as usize) & self.bucket_mask;
        loop {
            let entry = self.buckets[idx];
            if entry == 0 {
                break;
            }
            let slot = entry - 1;
            if self.keys[slot as usize].matches(tb, h, &self.arena) {
                self.handles[slot as usize] = handle;
                self.metas[slot as usize] = meta;
                return slot;
            }
            idx = (idx + 1) & self.bucket_mask;
        }

        // Clock replacement when bounded slot cap is reached.
        let slot = if self.handles.len() >= self.max_slots {
            let evict_slot = self.evict_cursor;
            self.evict_cursor = (self.evict_cursor + 1) % self.max_slots;
            let old_h = self.keys[evict_slot].hash64;
            self.remove_bucket_entry(old_h, evict_slot as u32);
            self.handles[evict_slot] = handle;
            self.metas[evict_slot] = meta;
            self.keys[evict_slot] = SymKey::from_bytes(tb, h, &mut self.arena);
            // Compact arena if long strings accumulated excessively.
            if self.arena.len() > 8 * 1024 * 1024 {
                self.compact_arena();
            }
            evict_slot as u32
        } else {
            let s = self.handles.len() as u32;
            self.handles.push(handle);
            self.metas.push(meta);
            self.keys.push(SymKey::from_bytes(tb, h, &mut self.arena));
            s
        };

        // Re-probe empty slot (backward-shift delete could have shifted indices).
        let mut ins_idx = (h as usize) & self.bucket_mask;
        while self.buckets[ins_idx] != 0 {
            ins_idx = (ins_idx + 1) & self.bucket_mask;
        }
        self.buckets[ins_idx] = slot + 1;
        slot
    }

    fn remove_bucket_entry(&mut self, hash: u64, target_slot: u32) {
        let mut idx = (hash as usize) & self.bucket_mask;
        let target_entry = target_slot + 1;
        while self.buckets[idx] != 0 && self.buckets[idx] != target_entry {
            idx = (idx + 1) & self.bucket_mask;
        }
        if self.buckets[idx] != target_entry {
            return;
        }
        // Backward-shift deletion avoids tombstones so probe lengths stay O(1) indefinitely.
        let mut hole = idx;
        let mut scan = (hole + 1) & self.bucket_mask;
        while self.buckets[scan] != 0 {
            let s = (self.buckets[scan] - 1) as usize;
            let ideal = (self.keys[s].hash64 as usize) & self.bucket_mask;
            let dist_scan = scan.wrapping_sub(ideal) & self.bucket_mask;
            let dist_hole = scan.wrapping_sub(hole) & self.bucket_mask;
            if dist_scan >= dist_hole {
                self.buckets[hole] = self.buckets[scan];
                hole = scan;
            }
            scan = (scan + 1) & self.bucket_mask;
        }
        self.buckets[hole] = 0;
    }

    fn compact_arena(&mut self) {
        let mut new_arena = Vec::with_capacity(self.arena.len() / 2);
        for k in &mut self.keys {
            if k.len > 24 {
                let s = k.arena_off as usize;
                let l = k.len as usize;
                let new_off = new_arena.len() as u32;
                new_arena.extend_from_slice(&self.arena[s..s + l]);
                k.arena_off = new_off;
            }
        }
        self.arena = new_arena;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unified_sym_handle_is_16_bytes_and_epoch_scoped() {
        assert_eq!(std::mem::size_of::<UnifiedSymHandle>(), 16);
        let mut tbl = UnifiedSymTable::with_capacity(64);
        let long_s = "a_very_long_concept_identifier_exceeding_sso_inline_cap";
        let h1 = hash64(b"entity");
        let h2 = hash64(long_s.as_bytes());
        let s1 = tbl.insert(
            "entity",
            h1,
            UnifiedSymHandle {
                l1_id: 7,
                l2_id: 1,
                l25_id: 99,
                tax_scc_l1: 3,
            },
            SymMeta::default(),
        );
        let _s2 = tbl.insert(
            long_s,
            h2,
            UnifiedSymHandle {
                l1_id: 42,
                l2_id: NONE_U32,
                l25_id: NONE_U32,
                tax_scc_l1: 11,
            },
            SymMeta::default(),
        );
        assert_eq!(tbl.lookup("entity").unwrap().1.l1_id, 7);
        assert_eq!(tbl.lookup(long_s).unwrap().1.l1_id, 42);
        let prev_epoch = tbl.l25_epoch();
        tbl.bump_l25_epoch();
        let (_, handle, meta) = tbl.lookup("entity").unwrap();
        assert_eq!(handle.l1_id, 7);
        assert_eq!(handle.tax_scc_l1, 3);
        assert_ne!(meta.gen_l25, tbl.l25_epoch());
        assert_eq!(meta.gen_l25, prev_epoch);
        tbl.update_l25(s1, 123);
        assert_eq!(tbl.lookup("entity").unwrap().1.l25_id, 123);
    }

    #[test]
    fn clock_eviction_preserves_remaining_entries() {
        let mut tbl = UnifiedSymTable::with_capacity(64);
        for i in 0..200u32 {
            let k = format!("sym_{i}");
            let h = hash64(k.as_bytes());
            tbl.insert(
                &k,
                h,
                UnifiedSymHandle {
                    l1_id: i,
                    ..Default::default()
                },
                SymMeta::default(),
            );
        }
        assert_eq!(tbl.len(), 64);
        for i in 136..200u32 {
            let k = format!("sym_{i}");
            let hit = tbl.lookup(&k).expect("recent entry must survive");
            assert_eq!(hit.1.l1_id, i);
        }
    }
}
