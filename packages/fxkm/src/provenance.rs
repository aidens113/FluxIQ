//! `[S9]` zstd-compressed 64 KB cold provenance frames (`source`, `license`, `metadata`),
//! touched ONLY on detail lookup. Typed IDs only (`l1:f:<seq>`, `l1:l:<seq>`, `l1:r:<seq>`) —
//! legacy `external_id_mphf` is intentionally omitted per user decision (saves ~400 MB at 1B).

use std::collections::{HashMap, VecDeque};
use std::fs::File;
use std::io::{self, BufWriter, Read, Write};
use std::path::Path;
use std::sync::Mutex;

use crate::format::{read_u32, read_u64, RecordKind, PROVENANCE_FRAME_TARGET_BYTES};

#[derive(Debug, Clone, Default)]
pub struct ProvenanceRecord {
    pub source: String,
    pub license: String,
    pub metadata_json: String,
}

const FRAME_INDEX_ENTRY_SIZE: usize = 20; // [first_seq: u32][comp_off: u64][comp_len: u32][raw_len: u32]
const LRU_MAX_FRAMES: usize = 64; // ~4 MB decoded hot cache max

/// Streaming writer for one provenance record group (`facts`, `lexicon`, or `rules`).
/// Holds at most one 64 KB uncompressed frame in RAM at a time!
pub struct ProvenanceFrameStream {
    comp_writer: BufWriter<File>,
    comp_path: std::path::PathBuf,
    comp_len: u64,
    frames_meta: Vec<(u32, u64, u32, u32)>,
    frame_raw: Vec<u8>,
    frame_offsets: Vec<u32>,
    first_seq: u32,
    rec_count: u32,
}

impl ProvenanceFrameStream {
    pub fn new(comp_path: &Path) -> Result<Self, String> {
        let f = File::create(comp_path).map_err(|e| e.to_string())?;
        Ok(Self {
            comp_writer: BufWriter::with_capacity(256 * 1024, f),
            comp_path: comp_path.to_path_buf(),
            comp_len: 0,
            frames_meta: Vec::new(),
            frame_raw: Vec::with_capacity(PROVENANCE_FRAME_TARGET_BYTES + 4096),
            frame_offsets: Vec::new(),
            first_seq: 0,
            rec_count: 0,
        })
    }

    pub fn push(&mut self, source: &str, license: &str, metadata_json: &str) -> Result<(), String> {
        let seq = self.rec_count;
        self.rec_count += 1;
        if self.frame_raw.len() >= PROVENANCE_FRAME_TARGET_BYTES && !self.frame_offsets.is_empty() {
            self.flush_frame()?;
            self.first_seq = seq;
        }
        if self.frame_offsets.is_empty() {
            self.first_seq = seq;
        }
        self.frame_offsets.push(self.frame_raw.len() as u32);
        let sb = source.as_bytes();
        let lb = license.as_bytes();
        let mb = metadata_json.as_bytes();
        let s_len = sb.len().min(u16::MAX as usize);
        let l_len = lb.len().min(u16::MAX as usize);
        self.frame_raw.extend_from_slice(&(s_len as u16).to_le_bytes());
        self.frame_raw.extend_from_slice(&(l_len as u16).to_le_bytes());
        self.frame_raw.extend_from_slice(&(mb.len() as u32).to_le_bytes());
        self.frame_raw.extend_from_slice(&sb[..s_len]);
        self.frame_raw.extend_from_slice(&lb[..l_len]);
        self.frame_raw.extend_from_slice(mb);
        Ok(())
    }

    fn flush_frame(&mut self) -> Result<(), String> {
        if self.frame_offsets.is_empty() {
            return Ok(());
        }
        let count = self.frame_offsets.len() as u32;
        let hdr_size = 4 + (self.frame_offsets.len() + 1) * 4;
        let mut assembled = Vec::with_capacity(hdr_size + self.frame_raw.len());
        assembled.extend_from_slice(&count.to_le_bytes());
        for &off in &self.frame_offsets {
            assembled.extend_from_slice(&(off + hdr_size as u32).to_le_bytes());
        }
        assembled.extend_from_slice(&(self.frame_raw.len() as u32 + hdr_size as u32).to_le_bytes());
        assembled.extend_from_slice(&self.frame_raw);

        let compressed = zstd::bulk::compress(&assembled, 3).unwrap_or_else(|_| assembled.clone());
        let comp_off = self.comp_len;
        self.comp_writer
            .write_all(&compressed)
            .map_err(|e| e.to_string())?;
        self.comp_len += compressed.len() as u64;
        self.frames_meta.push((
            self.first_seq,
            comp_off,
            compressed.len() as u32,
            assembled.len() as u32,
        ));
        self.frame_raw.clear();
        self.frame_offsets.clear();
        Ok(())
    }

    pub fn finish(mut self) -> Result<ProvenanceGroupMeta, String> {
        self.flush_frame()?;
        self.comp_writer.flush().map_err(|e| e.to_string())?;
        let total_len = 24 + (self.frames_meta.len() as u64) * (FRAME_INDEX_ENTRY_SIZE as u64) + self.comp_len;
        Ok(ProvenanceGroupMeta {
            comp_path: self.comp_path,
            rec_count: self.rec_count,
            frames_meta: self.frames_meta,
            comp_len: self.comp_len,
            total_len,
        })
    }
}

pub struct ProvenanceGroupMeta {
    pub comp_path: std::path::PathBuf,
    pub rec_count: u32,
    pub frames_meta: Vec<(u32, u64, u32, u32)>,
    pub comp_len: u64,
    pub total_len: u64,
}

/// Assembles `[S9]` from three streamed compressed group files into `out_path` in bounded RAM.
pub fn assemble_provenance_section_streaming(
    facts: ProvenanceGroupMeta,
    lexicon: ProvenanceGroupMeta,
    rules: ProvenanceGroupMeta,
    out_path: &Path,
) -> Result<(), String> {
    let mut out = BufWriter::with_capacity(
        1024 * 1024,
        File::create(out_path).map_err(|e| e.to_string())?,
    );
    let f_off = 48u64;
    let l_off = f_off + facts.total_len;
    let r_off = l_off + lexicon.total_len;
    out.write_all(&f_off.to_le_bytes()).map_err(|e| e.to_string())?;
    out.write_all(&facts.total_len.to_le_bytes()).map_err(|e| e.to_string())?;
    out.write_all(&l_off.to_le_bytes()).map_err(|e| e.to_string())?;
    out.write_all(&lexicon.total_len.to_le_bytes()).map_err(|e| e.to_string())?;
    out.write_all(&r_off.to_le_bytes()).map_err(|e| e.to_string())?;
    out.write_all(&rules.total_len.to_le_bytes()).map_err(|e| e.to_string())?;

    let mut copy_buf = vec![0u8; 256 * 1024];
    for grp in [facts, lexicon, rules] {
        let data_off = 24u64 + (grp.frames_meta.len() as u64) * (FRAME_INDEX_ENTRY_SIZE as u64);
        out.write_all(&grp.rec_count.to_le_bytes()).map_err(|e| e.to_string())?;
        out.write_all(&(grp.frames_meta.len() as u32).to_le_bytes()).map_err(|e| e.to_string())?;
        out.write_all(&data_off.to_le_bytes()).map_err(|e| e.to_string())?;
        out.write_all(&grp.comp_len.to_le_bytes()).map_err(|e| e.to_string())?;
        for &(fseq, coff, clen, rlen) in &grp.frames_meta {
            out.write_all(&fseq.to_le_bytes()).map_err(|e| e.to_string())?;
            out.write_all(&coff.to_le_bytes()).map_err(|e| e.to_string())?;
            out.write_all(&clen.to_le_bytes()).map_err(|e| e.to_string())?;
            out.write_all(&rlen.to_le_bytes()).map_err(|e| e.to_string())?;
        }
        let mut src = File::open(&grp.comp_path).map_err(|e| e.to_string())?;
        copy_stream(&mut src, &mut out, &mut copy_buf).map_err(|e| e.to_string())?;
        drop(src);
        let _ = std::fs::remove_file(&grp.comp_path);
    }
    out.flush().map_err(|e| e.to_string())
}

fn copy_stream<R: Read, W: Write>(src: &mut R, dst: &mut W, buf: &mut [u8]) -> io::Result<()> {
    loop {
        let n = src.read(buf)?;
        if n == 0 {
            return Ok(());
        }
        dst.write_all(&buf[..n])?;
    }
}

fn build_group_frames(records: &[ProvenanceRecord]) -> Vec<u8> {
    let mut frames_meta: Vec<(u32, u64, u32, u32)> = Vec::new();
    let mut comp_data: Vec<u8> = Vec::new();

    let mut frame_raw: Vec<u8> = Vec::with_capacity(PROVENANCE_FRAME_TARGET_BYTES + 4096);
    let mut frame_offsets: Vec<u32> = Vec::new();
    let mut first_seq = 0u32;

    let flush = |first_seq: u32,
                 raw: &mut Vec<u8>,
                 offsets: &mut Vec<u32>,
                 meta: &mut Vec<(u32, u64, u32, u32)>,
                 comp: &mut Vec<u8>| {
        if offsets.is_empty() {
            return;
        }
        // Frame layout: [count: u32][offsets: u32 * (count + 1)][payload...]
        let count = offsets.len() as u32;
        let hdr_size = 4 + (offsets.len() + 1) * 4;
        let mut assembled = Vec::with_capacity(hdr_size + raw.len());
        assembled.extend_from_slice(&count.to_le_bytes());
        for &off in offsets.iter() {
            assembled.extend_from_slice(&(off + hdr_size as u32).to_le_bytes());
        }
        assembled.extend_from_slice(&(raw.len() as u32 + hdr_size as u32).to_le_bytes());
        assembled.extend_from_slice(raw);

        let compressed = zstd::bulk::compress(&assembled, 3).unwrap_or_else(|_| assembled.clone());
        let comp_off = comp.len() as u64;
        comp.extend_from_slice(&compressed);
        meta.push((
            first_seq,
            comp_off,
            compressed.len() as u32,
            assembled.len() as u32,
        ));
        raw.clear();
        offsets.clear();
    };

    for (seq, rec) in records.iter().enumerate() {
        if frame_raw.len() >= PROVENANCE_FRAME_TARGET_BYTES && !frame_offsets.is_empty() {
            flush(
                first_seq,
                &mut frame_raw,
                &mut frame_offsets,
                &mut frames_meta,
                &mut comp_data,
            );
            first_seq = seq as u32;
        }
        if frame_offsets.is_empty() {
            first_seq = seq as u32;
        }
        frame_offsets.push(frame_raw.len() as u32);
        let sb = rec.source.as_bytes();
        let lb = rec.license.as_bytes();
        let mb = rec.metadata_json.as_bytes();
        frame_raw.extend_from_slice(&(sb.len() as u16).to_le_bytes());
        frame_raw.extend_from_slice(&(lb.len() as u16).to_le_bytes());
        frame_raw.extend_from_slice(&(mb.len() as u32).to_le_bytes());
        frame_raw.extend_from_slice(sb);
        frame_raw.extend_from_slice(lb);
        frame_raw.extend_from_slice(mb);
    }
    flush(
        first_seq,
        &mut frame_raw,
        &mut frame_offsets,
        &mut frames_meta,
        &mut comp_data,
    );

    let mut out = Vec::with_capacity(24 + frames_meta.len() * FRAME_INDEX_ENTRY_SIZE + comp_data.len());
    let data_off = 24 + frames_meta.len() * FRAME_INDEX_ENTRY_SIZE;
    out.extend_from_slice(&(records.len() as u32).to_le_bytes());
    out.extend_from_slice(&(frames_meta.len() as u32).to_le_bytes());
    out.extend_from_slice(&(data_off as u64).to_le_bytes());
    out.extend_from_slice(&(comp_data.len() as u64).to_le_bytes());
    for &(fseq, coff, clen, rlen) in &frames_meta {
        out.extend_from_slice(&fseq.to_le_bytes());
        out.extend_from_slice(&coff.to_le_bytes());
        out.extend_from_slice(&clen.to_le_bytes());
        out.extend_from_slice(&rlen.to_le_bytes());
    }
    out.extend_from_slice(&comp_data);
    out
}

pub fn build_provenance_section(
    facts: &[ProvenanceRecord],
    lexicon: &[ProvenanceRecord],
    rules: &[ProvenanceRecord],
) -> Vec<u8> {
    let fg = build_group_frames(facts);
    let lg = build_group_frames(lexicon);
    let rg = build_group_frames(rules);
    let hdr_len = 48usize;
    let f_off = hdr_len;
    let l_off = f_off + fg.len();
    let r_off = l_off + lg.len();
    let mut out = Vec::with_capacity(r_off + rg.len());
    out.extend_from_slice(&(f_off as u64).to_le_bytes());
    out.extend_from_slice(&(fg.len() as u64).to_le_bytes());
    out.extend_from_slice(&(l_off as u64).to_le_bytes());
    out.extend_from_slice(&(lg.len() as u64).to_le_bytes());
    out.extend_from_slice(&(r_off as u64).to_le_bytes());
    out.extend_from_slice(&(rg.len() as u64).to_le_bytes());
    out.extend_from_slice(&fg);
    out.extend_from_slice(&lg);
    out.extend_from_slice(&rg);
    out
}

struct FrameLru {
    order: VecDeque<(u8, usize)>,
    frames: HashMap<(u8, usize), Vec<u8>>,
}

impl FrameLru {
    fn new() -> Self {
        Self {
            order: VecDeque::new(),
            frames: HashMap::new(),
        }
    }

    fn get(&mut self, key: (u8, usize)) -> Option<&[u8]> {
        if self.frames.contains_key(&key) {
            if let Some(pos) = self.order.iter().position(|&k| k == key) {
                self.order.remove(pos);
            }
            self.order.push_back(key);
            return self.frames.get(&key).map(|v| v.as_slice());
        }
        None
    }

    fn insert(&mut self, key: (u8, usize), data: Vec<u8>) {
        if self.frames.len() >= LRU_MAX_FRAMES {
            if let Some(oldest) = self.order.pop_front() {
                self.frames.remove(&oldest);
            }
        }
        self.order.push_back(key);
        self.frames.insert(key, data);
    }
}

pub struct ProvenanceView<'a> {
    bytes: &'a [u8],
    f_off: usize,
    f_len: usize,
    l_off: usize,
    l_len: usize,
    r_off: usize,
    r_len: usize,
    lru: Mutex<FrameLru>,
}

impl<'a> ProvenanceView<'a> {
    pub fn open(bytes: &'a [u8]) -> Result<Self, String> {
        if bytes.len() < 48 {
            return Err("[S9] provenance section too short".to_string());
        }
        Ok(Self {
            bytes,
            f_off: read_u64(bytes, 0) as usize,
            f_len: read_u64(bytes, 8) as usize,
            l_off: read_u64(bytes, 16) as usize,
            l_len: read_u64(bytes, 24) as usize,
            r_off: read_u64(bytes, 32) as usize,
            r_len: read_u64(bytes, 40) as usize,
            lru: Mutex::new(FrameLru::new()),
        })
    }

    pub fn get(&self, kind: RecordKind, seq: u32) -> Option<ProvenanceRecord> {
        let (off, len) = match kind {
            RecordKind::Fact => (self.f_off, self.f_len),
            RecordKind::Lexicon => (self.l_off, self.l_len),
            RecordKind::Rule => (self.r_off, self.r_len),
        };
        if len < 24 {
            return None;
        }
        let g = &self.bytes[off..off + len];
        let rec_count = read_u32(g, 0);
        if seq >= rec_count {
            return None;
        }
        let frame_count = read_u32(g, 4) as usize;
        let data_off = read_u64(g, 8) as usize;
        if frame_count == 0 {
            return None;
        }

        // Binary search last frame with first_seq <= seq.
        let mut lo = 0usize;
        let mut hi = frame_count;
        while lo < hi {
            let mid = lo + (hi - lo) / 2;
            let fseq = read_u32(g, 24 + mid * FRAME_INDEX_ENTRY_SIZE);
            if fseq <= seq {
                lo = mid + 1;
            } else {
                hi = mid;
            }
        }
        let frame_idx = lo.saturating_sub(1);
        let meta_off = 24 + frame_idx * FRAME_INDEX_ENTRY_SIZE;
        let first_seq = read_u32(g, meta_off);
        let comp_off = read_u64(g, meta_off + 4) as usize;
        let comp_len = read_u32(g, meta_off + 12) as usize;
        let raw_len = read_u32(g, meta_off + 16) as usize;

        let key = (kind as u8, frame_idx);
        let mut guard = self.lru.lock().ok()?;
        let frame_bytes = if let Some(cached) = guard.get(key) {
            cached.to_vec()
        } else {
            let comp_slice = &g[data_off + comp_off..data_off + comp_off + comp_len];
            let decoded = zstd::bulk::decompress(comp_slice, raw_len).ok()?;
            let out = decoded.clone();
            guard.insert(key, decoded);
            out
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
        Some(ProvenanceRecord {
            source,
            license,
            metadata_json,
        })
    }
}
