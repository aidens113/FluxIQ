//! Zero-copy `Arc<Mmap>` immutable single-layer `.fxkm` reader.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use memmap2::Mmap;

use crate::dict::DictView;
use crate::facts::FactsView;
use crate::format::{
    read_u32, read_u64, FxkmHeader, SectionDirEntry, FXKM_DIR_ENTRY_SIZE, FXKM_DIR_HEADER_SIZE,
    FXKM_MAX_SECTION_KIND, FXKM_TRAILER_MAGIC, FXKM_TRAILER_SIZE, SECTION_DICT, SECTION_FACTS_CSR,
    SECTION_FILTERS, SECTION_LEXICON_CSR, SECTION_PROVENANCE, SECTION_RULES, SECTION_SUMMARY,
    SECTION_TAXONOMY, SECTION_TRIGRAM_INDEX, SECTION_WORD_INDEX,
};
use crate::inverted::{TrigramIndexView, WordIndexView};
use crate::lexicon::LexiconView;
use crate::provenance::ProvenanceView;
use crate::rules::RulesIndex;
use crate::runtime::filters::FilterView;
use crate::runtime::prefetch::open_random_access;
use crate::summary::SummaryView;
use crate::taxonomy::TaxonomyView;

const SECTION_SLOTS: usize = FXKM_MAX_SECTION_KIND + 1;

/// Immutable memory-mapped `.fxkm` file handle.
/// Safe to share across threads (`Arc<FxkmFile>`). Releases Windows file lock only when dropped.
pub struct FxkmFile {
    pub path: PathBuf,
    pub mmap: Mmap,
    pub header: FxkmHeader,
    pub build_digest: [u8; 32],
    pub sections: [Option<SectionDirEntry>; SECTION_SLOTS],
    pub rules: RulesIndex,
    pub hub_bloom: [u64; 4],
    provenance_lru_holder: Option<ProvenanceHolder>,
}

/// Keeps an LRU decoded-frame cache for `[S9]` without holding a self-referential borrow on `Mmap`.
struct ProvenanceHolder {
    offset: usize,
    len: usize,
    lru: std::sync::Mutex<std::collections::VecDeque<(u8, usize, Vec<u8>)>>,
}

impl FxkmFile {
    /// Opens an `.fxkm` file with zero eager prefaulting (`<1–2 ms` regardless of size).
    /// Verifies 64 B header magic/version/CRC32C, section directory CRC32C, and `MKXF` trailer.
    /// Older `.fxkm` v2 files without optional `[S10]` open cleanly with `filters() == None`.
    pub fn open<P: AsRef<Path>>(path: P) -> Result<Arc<Self>, String> {
        let path_buf = path.as_ref().to_path_buf();
        let file = open_random_access(&path_buf)
            .map_err(|e| format!("Failed to open .fxkm '{}': {e}", path_buf.display()))?;
        let mmap = unsafe { Mmap::map(&file) }
            .map_err(|e| format!("Failed to mmap .fxkm '{}': {e}", path_buf.display()))?;
        let bytes = &mmap[..];

        let header = FxkmHeader::decode(bytes)?;
        if bytes.len() < FXKM_TRAILER_SIZE + 64 {
            return Err("FXKM file truncated (smaller than header + trailer)".to_string());
        }

        // Verify trailer magic & file length.
        let t_off = bytes.len() - FXKM_TRAILER_SIZE;
        if bytes[t_off + 12..t_off + 16] != FXKM_TRAILER_MAGIC {
            return Err("Invalid FXKM trailer magic (file may be truncated)".to_string());
        }
        let expected_len = read_u64(bytes, t_off) as usize;
        if expected_len != bytes.len() {
            return Err(format!(
                "FXKM file length mismatch: trailer says {expected_len}, actual {}",
                bytes.len()
            ));
        }
        let trailer_dir_crc = read_u32(bytes, t_off + 8);

        // Parse 4 KB-aligned section directory into a fixed O(1) slot array.
        let dir_off = header.section_dir_offset as usize;
        let dir_bytes_len = FXKM_DIR_HEADER_SIZE + header.section_count as usize * FXKM_DIR_ENTRY_SIZE;
        if dir_off + dir_bytes_len > t_off {
            return Err("FXKM section directory out of bounds".to_string());
        }
        let dir_slice = &bytes[dir_off..dir_off + dir_bytes_len];
        let mut build_digest = [0u8; 32];
        build_digest.copy_from_slice(&dir_slice[0..32]);
        let dir_crc = read_u32(dir_slice, 36);
        let computed_entries_crc = crc32c::crc32c(&dir_slice[FXKM_DIR_HEADER_SIZE..]);
        if dir_crc != computed_entries_crc || trailer_dir_crc != computed_entries_crc {
            return Err("FXKM section directory CRC32C mismatch".to_string());
        }

        let mut sections: [Option<SectionDirEntry>; SECTION_SLOTS] = [None; SECTION_SLOTS];
        for i in 0..header.section_count as usize {
            let e_off = FXKM_DIR_HEADER_SIZE + i * FXKM_DIR_ENTRY_SIZE;
            let entry = SectionDirEntry::decode(&dir_slice[e_off..e_off + FXKM_DIR_ENTRY_SIZE]);
            if (entry.offset + entry.len) as usize > bytes.len() {
                return Err(format!("FXKM section {} exceeds file bounds", entry.kind));
            }
            if (entry.kind as usize) < SECTION_SLOTS {
                sections[entry.kind as usize] = Some(entry);
            }
        }

        // Load tiny `[S6]` rules & role-split triggers into RAM once.
        let rules_slice = section_slice(bytes, &sections, SECTION_RULES)
            .ok_or_else(|| "FXKM missing [S6] rules section".to_string())?;
        let rules = RulesIndex::load(rules_slice)?;

        // Pre-compute 256-bit `[S7]` hub Bloom once on open so non-hub checks skip binary search.
        let hub_bloom = section_slice(bytes, &sections, SECTION_TAXONOMY)
            .and_then(|s| TaxonomyView::open(s).ok())
            .map(|t| t.compute_hub_bloom())
            .unwrap_or([0u64; 4]);

        let provenance_lru_holder = section_entry(&sections, SECTION_PROVENANCE).map(|e| {
            ProvenanceHolder {
                offset: e.offset as usize,
                len: e.len as usize,
                lru: std::sync::Mutex::new(std::collections::VecDeque::with_capacity(64)),
            }
        });

        Ok(Arc::new(Self {
            path: path_buf,
            mmap,
            header,
            build_digest,
            sections,
            rules,
            hub_bloom,
            provenance_lru_holder,
        }))
    }

    pub fn file_size(&self) -> u64 {
        self.mmap.len() as u64
    }

    pub fn digest_hex(&self) -> String {
        let mut hex = String::with_capacity(64);
        for b in &self.build_digest {
            hex.push_str(&format!("{b:02x}"));
        }
        hex
    }

    #[inline]
    pub fn section_entry(&self, kind: u32) -> Option<SectionDirEntry> {
        section_entry(&self.sections, kind)
    }

    #[inline]
    pub fn section_entries(&self) -> impl Iterator<Item = SectionDirEntry> + '_ {
        self.sections.iter().copied().flatten()
    }

    #[inline]
    pub fn section_range(&self, kind: u32) -> Option<(usize, usize)> {
        self.section_entry(kind)
            .map(|e| (e.offset as usize, e.len as usize))
    }

    pub fn section_size(&self, kind: u32) -> u64 {
        self.section_entry(kind).map(|e| e.len).unwrap_or(0)
    }

    #[inline]
    pub fn dict(&self) -> DictView<'_> {
        let s = section_slice(&self.mmap, &self.sections, SECTION_DICT).expect("missing [S1]");
        DictView::open(s).expect("corrupt [S1]")
    }

    #[inline]
    pub fn word_index(&self) -> WordIndexView<'_> {
        let s = section_slice(&self.mmap, &self.sections, SECTION_WORD_INDEX).expect("missing [S2]");
        WordIndexView::open(s).expect("corrupt [S2]")
    }

    #[inline]
    pub fn trigram_index(&self) -> Option<TrigramIndexView<'_>> {
        let s = section_slice(&self.mmap, &self.sections, SECTION_TRIGRAM_INDEX)?;
        TrigramIndexView::open(s).ok()
    }

    #[inline]
    pub fn facts(&self) -> FactsView<'_> {
        let s = section_slice(&self.mmap, &self.sections, SECTION_FACTS_CSR).expect("missing [S4]");
        FactsView::open(s).expect("corrupt [S4]")
    }

    #[inline]
    pub fn lexicon(&self) -> LexiconView<'_> {
        let s = section_slice(&self.mmap, &self.sections, SECTION_LEXICON_CSR).expect("missing [S5]");
        LexiconView::open(s).expect("corrupt [S5]")
    }

    #[inline]
    pub fn taxonomy(&self) -> TaxonomyView<'_> {
        let s = section_slice(&self.mmap, &self.sections, SECTION_TAXONOMY).expect("missing [S7]");
        TaxonomyView::open(s).expect("corrupt [S7]")
    }

    #[inline]
    pub fn summary(&self) -> SummaryView<'_> {
        let s = section_slice(&self.mmap, &self.sections, SECTION_SUMMARY).expect("missing [S8]");
        SummaryView::open(s).expect("corrupt [S8]")
    }

    /// Optional `[S10]` skip filters (present when built with `with_filters: true`).
    #[inline]
    pub fn filters(&self) -> Option<FilterView<'_>> {
        let s = section_slice(&self.mmap, &self.sections, SECTION_FILTERS)?;
        FilterView::open(s).ok()
    }

    /// Reads cold zstd provenance for a typed record ID (only called on item detail view).
    pub fn get_provenance(
        &self,
        kind: crate::format::RecordKind,
        seq: u32,
    ) -> Option<crate::provenance::ProvenanceRecord> {
        let holder = self.provenance_lru_holder.as_ref()?;
        let slice = &self.mmap[holder.offset..holder.offset + holder.len];
        // Fast inline frame lookup reusing persistent LRU across calls.
        let view = ProvenanceView::open(slice).ok()?;
        let _ = view;
        read_provenance_cached(slice, &holder.lru, kind, seq)
    }

    /// Full CRC32C verification across every section (used by tests / integrity tools, not hot open).
    pub fn verify_all_checksums(&self) -> Result<(), String> {
        for entry in self.section_entries() {
            let s = &self.mmap[entry.offset as usize..(entry.offset + entry.len) as usize];
            let actual = crc32c::crc32c(s);
            if actual != entry.crc32c {
                return Err(format!(
                    "FXKM section {} CRC32C mismatch: expected {:#x}, got {actual:#x}",
                    entry.kind, entry.crc32c
                ));
            }
        }
        Ok(())
    }
}

#[inline]
fn section_entry(
    sections: &[Option<SectionDirEntry>; SECTION_SLOTS],
    kind: u32,
) -> Option<SectionDirEntry> {
    let idx = kind as usize;
    if idx < SECTION_SLOTS {
        sections[idx]
    } else {
        None
    }
}

#[inline]
fn section_slice<'a>(
    bytes: &'a [u8],
    sections: &[Option<SectionDirEntry>; SECTION_SLOTS],
    kind: u32,
) -> Option<&'a [u8]> {
    let e = section_entry(sections, kind)?;
    Some(&bytes[e.offset as usize..(e.offset + e.len) as usize])
}

fn read_provenance_cached(
    bytes: &[u8],
    lru: &std::sync::Mutex<std::collections::VecDeque<(u8, usize, Vec<u8>)>>,
    kind: crate::format::RecordKind,
    seq: u32,
) -> Option<crate::provenance::ProvenanceRecord> {
    if bytes.len() < 48 {
        return None;
    }
    let idx_slot = match kind {
        crate::format::RecordKind::Fact => 0,
        crate::format::RecordKind::Lexicon => 16,
        crate::format::RecordKind::Rule => 32,
    };
    let off = read_u64(bytes, idx_slot) as usize;
    let len = read_u64(bytes, idx_slot + 8) as usize;
    if len < 24 {
        return None;
    }
    let g = &bytes[off..off + len];
    let rec_count = read_u32(g, 0);
    if seq >= rec_count {
        return None;
    }
    let frame_count = read_u32(g, 4) as usize;
    let data_off = read_u64(g, 8) as usize;
    if frame_count == 0 {
        return None;
    }
    let mut lo = 0usize;
    let mut hi = frame_count;
    while lo < hi {
        let mid = lo + (hi - lo) / 2;
        let fseq = read_u32(g, 24 + mid * 20);
        if fseq <= seq {
            lo = mid + 1;
        } else {
            hi = mid;
        }
    }
    let frame_idx = lo.saturating_sub(1);
    let meta_off = 24 + frame_idx * 20;
    let first_seq = read_u32(g, meta_off);
    let comp_off = read_u64(g, meta_off + 4) as usize;
    let comp_len = read_u32(g, meta_off + 12) as usize;
    let raw_len = read_u32(g, meta_off + 16) as usize;

    let mut guard = lru.lock().ok()?;
    let frame_bytes = if let Some(pos) = guard.iter().position(|(k, fi, _)| *k == kind as u8 && *fi == frame_idx) {
        let item = guard.remove(pos).unwrap();
        let data = item.2.clone();
        guard.push_back(item);
        data
    } else {
        let comp_slice = &g[data_off + comp_off..data_off + comp_off + comp_len];
        let decoded = zstd::bulk::decompress(comp_slice, raw_len).ok()?;
        let data = decoded.clone();
        if guard.len() >= 64 {
            guard.pop_front();
        }
        guard.push_back((kind as u8, frame_idx, decoded));
        data
    };
    drop(guard);

    let local_idx = (seq - first_seq) as usize;
    let count = read_u32(&frame_bytes, 0) as usize;
    if local_idx >= count {
        return None;
    }
    let start = read_u32(&frame_bytes, 4 + local_idx * 4) as usize;
    let end = read_u32(&frame_bytes, 4 + (local_idx + 1) * 4) as usize;
    let rec = &frame_bytes[start..end];
    let s_len = u16::from_le_bytes([rec[0], rec[1]]) as usize;
    let l_len = u16::from_le_bytes([rec[2], rec[3]]) as usize;
    let m_len = read_u32(rec, 4) as usize;
    let mut p = 8usize;
    let source = std::str::from_utf8(&rec[p..p + s_len]).unwrap_or("").to_owned();
    p += s_len;
    let license = std::str::from_utf8(&rec[p..p + l_len]).unwrap_or("").to_owned();
    p += l_len;
    let metadata_json = std::str::from_utf8(&rec[p..p + m_len]).unwrap_or("").to_owned();
    Some(crate::provenance::ProvenanceRecord {
        source,
        license,
        metadata_json,
    })
}
