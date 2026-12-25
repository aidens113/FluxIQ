//! `[S5]` Compressed Bidirectional Lexicon CSR (`.fxkm` v2):
//! - Top-16,384 word codebook for lossless token-coded surface forms (~2–4 B vs ~12–16 B)
//! - 32-entry packed entry blocks with `u64` `block_offsets` (eliminates 48 MiB `str_off`/`str_len`)
//! - 64-symbol blocked bitmap `concept -> entries` CSR with bit-packed delta `seq`s
//! - Tiered `token -> entries` postings: pre-sorted top-64 head + delta-varint sorted tail
//! - Bounded-RAM streaming k-way merge builder (`build_lexicon_section_streaming`).

use std::cmp::{Ordering, Reverse};
use std::collections::{BinaryHeap, HashMap};
use std::fs::{self, File};
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::{Path, PathBuf};

use crate::bitpack::{
    bits_needed, bytes_needed_u32, read_width_u32, write_width_u32, BitReader, BitWriter,
    BlockedOffsetView, BlockedOffsetWriter,
};
use crate::dict::{build_dict_section_streaming, DictView};
use crate::format::{
    cmp_symbol_order, put_varint, read_u16, read_u32, read_u64, read_varint, tokenize_lowercase,
    EvidenceGrade, KnowledgeLayer, PartOfSpeech, Polarity, NONE_U32,
};

pub const LEX_BLOCK_SIZE: usize = 8;
pub const LEX_TOKEN_HEAD_K: usize = 64;
const MAX_CODEBOOK_WORDS: usize = 16_384;
const MAX_MERGE_FANIN: usize = 64;
const LEX_HDR_LEN: usize = 112;

#[derive(Debug, Clone)]
pub struct LexiconBuildRecord {
    pub seq: u32,
    pub concept_id: u32,
    pub surface_forms: Vec<String>,
    pub polarity: Polarity,
    pub pos: Option<PartOfSpeech>,
    pub layer: KnowledgeLayer,
    pub grade: EvidenceGrade,
    pub weight_q8: u8,
    pub negates: Vec<String>,
    pub synonyms: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct LexiconHit {
    pub seq: u32,
    pub concept_id: u32,
    pub polarity: Polarity,
    pub pos: Option<PartOfSpeech>,
    pub layer: KnowledgeLayer,
    pub grade: EvidenceGrade,
    pub weight_q8: u8,
    pub surface_forms: Vec<String>,
    pub negates: Vec<String>,
    pub synonyms: Vec<String>,
}

fn encode_str_cb(out: &mut Vec<u8>, s: &str, cb_map: &HashMap<String, u32>) {
    if !s.is_empty() && s.is_ascii() && !cb_map.is_empty() {
        let mut ids: Vec<u32> = Vec::new();
        let mut ok = true;
        for part in s.split(' ') {
            if part.is_empty() || ids.len() >= 63 {
                ok = false;
                break;
            }
            if let Some(&wid) = cb_map.get(part) {
                ids.push(wid);
            } else {
                ok = false;
                break;
            }
        }
        if ok && !ids.is_empty() {
            out.push(0x80 | (ids.len() as u8));
            for id in ids {
                put_varint(out, id as u64);
            }
            return;
        }
    }
    let b = s.as_bytes();
    if b.len() < 0x7F {
        out.push(b.len() as u8);
    } else {
        out.push(0x7F);
        put_varint(out, b.len() as u64);
    }
    out.extend_from_slice(b);
}

#[inline]
fn skip_str_cb(blk: &[u8], pos: &mut usize) {
    let tag = blk[*pos];
    *pos += 1;
    if (tag & 0x80) != 0 {
        let cnt = (tag & 0x7F) as usize;
        for _ in 0..cnt {
            let _ = read_varint(blk, pos);
        }
    } else if tag < 0x7F {
        *pos += tag as usize;
    } else {
        let l = read_varint(blk, pos) as usize;
        *pos += l;
    }
}

fn decode_str_cb(
    blk: &[u8],
    pos: &mut usize,
    cb_bytes: &[u8],
    cb_count: usize,
    cb_offsets_off: usize,
    cb_data_off: usize,
) -> String {
    let tag = blk[*pos];
    *pos += 1;
    if (tag & 0x80) != 0 {
        let cnt = (tag & 0x7F) as usize;
        let mut s = String::with_capacity(cnt * 8);
        for i in 0..cnt {
            let wid = read_varint(blk, pos) as usize;
            if i > 0 {
                s.push(' ');
            }
            if wid < cb_count {
                let off = read_u32(cb_bytes, cb_offsets_off + wid * 4) as usize;
                let end = read_u32(cb_bytes, cb_offsets_off + (wid + 1) * 4) as usize;
                if let Ok(w) = std::str::from_utf8(&cb_bytes[cb_data_off + off..cb_data_off + end]) {
                    s.push_str(w);
                }
            }
        }
        s
    } else {
        let l = if tag < 0x7F {
            tag as usize
        } else {
            read_varint(blk, pos) as usize
        };
        let s = std::str::from_utf8(&blk[*pos..*pos + l])
            .unwrap_or("")
            .to_owned();
        *pos += l;
        s
    }
}

/// Stripped resolved lexicon entry written to `lex_slim.bin` in Pass 2 (no provenance strings).
pub fn write_slim_lex_record<W: Write>(w: &mut W, r: &LexiconBuildRecord) -> Result<(), String> {
    w.write_all(&r.seq.to_le_bytes()).map_err(|e| e.to_string())?;
    w.write_all(&r.concept_id.to_le_bytes()).map_err(|e| e.to_string())?;
    w.write_all(&[
        r.polarity as u8,
        r.pos.map(|p| p as u8).unwrap_or(255),
        r.layer as u8,
        r.grade as u8,
        r.weight_q8,
    ])
    .map_err(|e| e.to_string())?;
    write_str_list(w, &r.surface_forms)?;
    write_str_list(w, &r.negates)?;
    write_str_list(w, &r.synonyms)?;
    Ok(())
}

fn read_slim_lex_record(r: &mut BufReader<File>) -> Result<LexiconBuildRecord, String> {
    let mut hdr = [0u8; 13];
    r.read_exact(&mut hdr).map_err(|e| e.to_string())?;
    let seq = u32::from_le_bytes([hdr[0], hdr[1], hdr[2], hdr[3]]);
    let concept_id = u32::from_le_bytes([hdr[4], hdr[5], hdr[6], hdr[7]]);
    let polarity = Polarity::from_u8(hdr[8]);
    let pos = PartOfSpeech::from_u8(hdr[9]);
    let layer = KnowledgeLayer::from_u8(hdr[10]);
    let grade = EvidenceGrade::from_u8(hdr[11]);
    let weight_q8 = hdr[12];
    let surface_forms = read_str_list(r)?;
    let negates = read_str_list(r)?;
    let synonyms = read_str_list(r)?;
    Ok(LexiconBuildRecord {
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
    })
}

fn write_str_list<W: Write>(w: &mut W, xs: &[String]) -> Result<(), String> {
    w.write_all(&(xs.len() as u16).to_le_bytes())
        .map_err(|e| e.to_string())?;
    for s in xs {
        let b = s.as_bytes();
        let l = b.len().min(u16::MAX as usize);
        w.write_all(&(l as u16).to_le_bytes())
            .map_err(|e| e.to_string())?;
        w.write_all(&b[..l]).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn read_str_list(r: &mut BufReader<File>) -> Result<Vec<String>, String> {
    let mut cb = [0u8; 2];
    r.read_exact(&mut cb).map_err(|e| e.to_string())?;
    let cnt = u16::from_le_bytes(cb) as usize;
    let mut out = Vec::with_capacity(cnt);
    for _ in 0..cnt {
        let mut lb = [0u8; 2];
        r.read_exact(&mut lb).map_err(|e| e.to_string())?;
        let l = u16::from_le_bytes(lb) as usize;
        let mut b = vec![0u8; l];
        r.read_exact(&mut b).map_err(|e| e.to_string())?;
        out.push(String::from_utf8(b).map_err(|e| e.to_string())?);
    }
    Ok(out)
}

#[derive(Clone, Copy, Eq, PartialEq)]
struct ConceptRunItem {
    concept_id: u32,
    seq: u32,
}

impl Ord for ConceptRunItem {
    fn cmp(&self, other: &Self) -> Ordering {
        self.concept_id
            .cmp(&other.concept_id)
            .then_with(|| self.seq.cmp(&other.seq))
    }
}
impl PartialOrd for ConceptRunItem {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

#[derive(Clone, Copy, Eq, PartialEq)]
struct TokPostingItem {
    tok_id: u32,
    weight_q8: u8,
    grade: u8,
    seq: u32,
}

impl Ord for TokPostingItem {
    fn cmp(&self, other: &Self) -> Ordering {
        self.tok_id
            .cmp(&other.tok_id)
            .then_with(|| other.weight_q8.cmp(&self.weight_q8))
            .then_with(|| self.grade.cmp(&other.grade))
            .then_with(|| self.seq.cmp(&other.seq))
    }
}
impl PartialOrd for TokPostingItem {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

fn write_con_run(path: &Path, items: &mut Vec<ConceptRunItem>) -> Result<(), String> {
    items.sort_unstable();
    let mut w = BufWriter::with_capacity(
        512 * 1024,
        File::create(path).map_err(|e| e.to_string())?,
    );
    for it in items.iter() {
        w.write_all(&it.concept_id.to_le_bytes()).map_err(|e| e.to_string())?;
        w.write_all(&it.seq.to_le_bytes()).map_err(|e| e.to_string())?;
    }
    w.flush().map_err(|e| e.to_string())?;
    items.clear();
    Ok(())
}

fn read_opt_con(r: &mut BufReader<File>) -> Result<Option<ConceptRunItem>, String> {
    let mut b = [0u8; 8];
    match r.read_exact(&mut b) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(e) => return Err(e.to_string()),
    }
    Ok(Some(ConceptRunItem {
        concept_id: u32::from_le_bytes([b[0], b[1], b[2], b[3]]),
        seq: u32::from_le_bytes([b[4], b[5], b[6], b[7]]),
    }))
}

fn reduce_con_runs(mut runs: Vec<PathBuf>, work_dir: &Path) -> Result<Vec<PathBuf>, String> {
    let mut pass = 0usize;
    while runs.len() > MAX_MERGE_FANIN {
        let mut next = Vec::new();
        for (ci, chunk) in runs.chunks(MAX_MERGE_FANIN).enumerate() {
            let out_p = work_dir.join(format!("s5_cm_{pass}_{ci}.bin"));
            let mut readers = Vec::with_capacity(chunk.len());
            let mut heap: BinaryHeap<Reverse<(ConceptRunItem, usize)>> = BinaryHeap::new();
            for (ri, p) in chunk.iter().enumerate() {
                let mut r = BufReader::with_capacity(128 * 1024, File::open(p).map_err(|e| e.to_string())?);
                if let Some(it) = read_opt_con(&mut r)? {
                    heap.push(Reverse((it, ri)));
                }
                readers.push(r);
            }
            let mut w = BufWriter::with_capacity(512 * 1024, File::create(&out_p).map_err(|e| e.to_string())?);
            while let Some(Reverse((it, ri))) = heap.pop() {
                w.write_all(&it.concept_id.to_le_bytes()).map_err(|e| e.to_string())?;
                w.write_all(&it.seq.to_le_bytes()).map_err(|e| e.to_string())?;
                if let Some(nxt) = read_opt_con(&mut readers[ri])? {
                    heap.push(Reverse((nxt, ri)));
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

fn write_tok_run(path: &Path, items: &mut Vec<TokPostingItem>) -> Result<(), String> {
    items.sort_unstable();
    let mut w = BufWriter::with_capacity(
        512 * 1024,
        File::create(path).map_err(|e| e.to_string())?,
    );
    for it in items.iter() {
        let mut b = [0u8; 10];
        b[0..4].copy_from_slice(&it.tok_id.to_le_bytes());
        b[4] = it.weight_q8;
        b[5] = it.grade;
        b[6..10].copy_from_slice(&it.seq.to_le_bytes());
        w.write_all(&b).map_err(|e| e.to_string())?;
    }
    w.flush().map_err(|e| e.to_string())?;
    items.clear();
    Ok(())
}

fn read_opt_tok(r: &mut BufReader<File>) -> Result<Option<TokPostingItem>, String> {
    let mut b = [0u8; 10];
    match r.read_exact(&mut b) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(e) => return Err(e.to_string()),
    }
    Ok(Some(TokPostingItem {
        tok_id: u32::from_le_bytes([b[0], b[1], b[2], b[3]]),
        weight_q8: b[4],
        grade: b[5],
        seq: u32::from_le_bytes([b[6], b[7], b[8], b[9]]),
    }))
}

fn reduce_tok_runs(mut runs: Vec<PathBuf>, work_dir: &Path) -> Result<Vec<PathBuf>, String> {
    let mut pass = 0usize;
    while runs.len() > MAX_MERGE_FANIN {
        let mut next = Vec::new();
        for (ci, chunk) in runs.chunks(MAX_MERGE_FANIN).enumerate() {
            let out_p = work_dir.join(format!("s5_tm_{pass}_{ci}.bin"));
            let mut readers = Vec::with_capacity(chunk.len());
            let mut heap: BinaryHeap<Reverse<(TokPostingItem, usize)>> = BinaryHeap::new();
            for (ri, p) in chunk.iter().enumerate() {
                let mut r = BufReader::with_capacity(128 * 1024, File::open(p).map_err(|e| e.to_string())?);
                if let Some(it) = read_opt_tok(&mut r)? {
                    heap.push(Reverse((it, ri)));
                }
                readers.push(r);
            }
            let mut w = BufWriter::with_capacity(512 * 1024, File::create(&out_p).map_err(|e| e.to_string())?);
            while let Some(Reverse((it, ri))) = heap.pop() {
                let mut b = [0u8; 10];
                b[0..4].copy_from_slice(&it.tok_id.to_le_bytes());
                b[4] = it.weight_q8;
                b[5] = it.grade;
                b[6..10].copy_from_slice(&it.seq.to_le_bytes());
                w.write_all(&b).map_err(|e| e.to_string())?;
                if let Some(nxt) = read_opt_tok(&mut readers[ri])? {
                    heap.push(Reverse((nxt, ri)));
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

#[allow(clippy::too_many_arguments)]
/// Bounded-RAM streaming builder for `[S5]` v2 from `lex_slim.bin` + token frequency counts.
pub fn build_lexicon_section_streaming(
    sym_count: usize,
    lex_count: u32,
    default_layer: KnowledgeLayer,
    tok_counts: HashMap<String, u32>,
    lex_slim_path: &Path,
    work_dir: &Path,
    run_budget: usize,
    out_path: &Path,
) -> Result<(), String> {
    let cid_bytes = bytes_needed_u32(sym_count as u32);
    let seq_bits = bits_needed(lex_count.saturating_sub(1) as u64).max(1);

    // 1. Build top-16,384 word codebook (ordered by frequency DESC so hottest 128 fit in 1-byte varint!).
    let mut cb_freq: Vec<(String, u32)> = tok_counts
        .iter()
        .map(|(k, &v)| (k.clone(), v))
        .collect();
    cb_freq.sort_unstable_by(|a, b| b.1.cmp(&a.1).then_with(|| cmp_symbol_order(&a.0, &b.0)));
    cb_freq.truncate(MAX_CODEBOOK_WORDS);
    let mut cb_map: HashMap<String, u32> = HashMap::with_capacity(cb_freq.len());
    let mut cb_offsets: Vec<u32> = Vec::with_capacity(cb_freq.len() + 1);
    let mut cb_data: Vec<u8> = Vec::with_capacity(cb_freq.len() * 8);
    for (i, (w, _)) in cb_freq.iter().enumerate() {
        cb_map.insert(w.clone(), i as u32);
        cb_offsets.push(cb_data.len() as u32);
        cb_data.extend_from_slice(w.as_bytes());
    }
    cb_offsets.push(cb_data.len() as u32);
    drop(cb_freq);

    // 2. Build sorted token dictionary + `tok_str -> tok_id` lookup.
    let mut tokens: Vec<String> = tok_counts.into_keys().collect();
    tokens.sort_unstable_by(|a, b| cmp_symbol_order(a, b));
    let mut tok_to_id: HashMap<String, u32> = HashMap::with_capacity(tokens.len());
    for (i, t) in tokens.iter().enumerate() {
        tok_to_id.insert(t.clone(), i as u32);
    }
    let tok_dict_path = work_dir.join("s5_tok_dict.bin");
    let mut t_idx = 0usize;
    let tok_count = build_dict_section_streaming(
        || {
            if t_idx < tokens.len() {
                let s = std::mem::take(&mut tokens[t_idx]);
                t_idx += 1;
                Ok(Some(s))
            } else {
                Ok(None)
            }
        },
        work_dir,
        &tok_dict_path,
        "s5_tok",
    )?;
    drop(tokens);

    // 3. Stream `lex_slim.bin` -> 32-entry blocks + spilled concept/token runs.
    let blocks_path = work_dir.join("s5_blocks.bin");
    let mut blocks_w = BufWriter::with_capacity(
        1024 * 1024,
        File::create(&blocks_path).map_err(|e| e.to_string())?,
    );
    let mut block_offsets: Vec<u64> = Vec::with_capacity(
        ((lex_count as usize) + LEX_BLOCK_SIZE - 1) / LEX_BLOCK_SIZE + 1,
    );
    let mut blocks_data_len = 0u64;
    let mut cur_block: Vec<u8> = Vec::with_capacity(1024);

    let max_con = (run_budget / 2 / 8).max(1024);
    let max_tok = (run_budget / 10).max(1024);
    let mut con_buf: Vec<ConceptRunItem> = Vec::with_capacity(max_con.min(1_000_000));
    let mut con_runs: Vec<PathBuf> = Vec::new();
    let mut tok_buf: Vec<TokPostingItem> = Vec::with_capacity(max_tok.min(1_500_000));
    let mut tok_runs: Vec<PathBuf> = Vec::new();

    {
        let mut r = BufReader::with_capacity(
            1024 * 1024,
            File::open(lex_slim_path).map_err(|e| e.to_string())?,
        );
        let mut seen_toks: Vec<u32> = Vec::with_capacity(8);
        for seq in 0..lex_count {
            if (seq as usize) % LEX_BLOCK_SIZE == 0 {
                if !cur_block.is_empty() {
                    blocks_w.write_all(&cur_block).map_err(|e| e.to_string())?;
                    blocks_data_len += cur_block.len() as u64;
                    cur_block.clear();
                }
                block_offsets.push(blocks_data_len);
            }
            let rec = read_slim_lex_record(&mut r)?;
            let cid_enc = if rec.concept_id == NONE_U32 {
                sym_count as u32
            } else {
                rec.concept_id
            };
            write_width_u32(&mut cur_block, cid_enc, cid_bytes);
            let pos_bits = rec.pos.map(|p| p as u8).unwrap_or(7) & 0x07;
            let ppg = (rec.polarity as u8 & 0x03) | (pos_bits << 2) | ((rec.grade as u8 & 0x07) << 5);
            cur_block.push(ppg);
            cur_block.push(rec.weight_q8);

            let sf_cnt = rec.surface_forms.len();
            let sf_tag = if sf_cnt <= 6 { sf_cnt as u8 } else { 7u8 };
            let custom_layer = rec.layer != default_layer;
            let flags = sf_tag
                | if !rec.negates.is_empty() { 0x08 } else { 0 }
                | if !rec.synonyms.is_empty() { 0x10 } else { 0 }
                | if custom_layer { 0x20 } else { 0 };
            cur_block.push(flags);
            if custom_layer {
                cur_block.push(rec.layer as u8);
            }
            if sf_cnt > 6 {
                put_varint(&mut cur_block, sf_cnt as u64);
            }
            for s in &rec.surface_forms {
                encode_str_cb(&mut cur_block, s, &cb_map);
            }
            if !rec.negates.is_empty() {
                put_varint(&mut cur_block, rec.negates.len() as u64);
                for s in &rec.negates {
                    encode_str_cb(&mut cur_block, s, &cb_map);
                }
            }
            if !rec.synonyms.is_empty() {
                put_varint(&mut cur_block, rec.synonyms.len() as u64);
                for s in &rec.synonyms {
                    encode_str_cb(&mut cur_block, s, &cb_map);
                }
            }

            if (rec.concept_id as usize) < sym_count {
                con_buf.push(ConceptRunItem {
                    concept_id: rec.concept_id,
                    seq: rec.seq,
                });
                if con_buf.len() >= max_con {
                    let p = work_dir.join(format!("s5_cr_{}.bin", con_runs.len()));
                    write_con_run(&p, &mut con_buf)?;
                    con_runs.push(p);
                }
            }

            seen_toks.clear();
            for sf in rec.surface_forms.iter().chain(rec.synonyms.iter()) {
                for tok in tokenize_lowercase(sf) {
                    if let Some(&tid) = tok_to_id.get(&tok) {
                        if !seen_toks.contains(&tid) {
                            seen_toks.push(tid);
                            tok_buf.push(TokPostingItem {
                                tok_id: tid,
                                weight_q8: rec.weight_q8,
                                grade: rec.grade as u8,
                                seq: rec.seq,
                            });
                            if tok_buf.len() >= max_tok {
                                let p = work_dir.join(format!("s5_tr_{}.bin", tok_runs.len()));
                                write_tok_run(&p, &mut tok_buf)?;
                                tok_runs.push(p);
                            }
                        }
                    }
                }
            }
        }
    }
    if !cur_block.is_empty() {
        blocks_w.write_all(&cur_block).map_err(|e| e.to_string())?;
        blocks_data_len += cur_block.len() as u64;
        cur_block.clear();
    }
    block_offsets.push(blocks_data_len);
    blocks_w.flush().map_err(|e| e.to_string())?;
    drop(blocks_w);
    drop(cb_map);
    drop(tok_to_id);
    drop(cur_block);

    if !con_buf.is_empty() {
        let p = work_dir.join(format!("s5_cr_{}.bin", con_runs.len()));
        write_con_run(&p, &mut con_buf)?;
        con_runs.push(p);
    }
    drop(con_buf);
    if !tok_buf.is_empty() {
        let p = work_dir.join(format!("s5_tr_{}.bin", tok_runs.len()));
        write_tok_run(&p, &mut tok_buf)?;
        tok_runs.push(p);
    }
    drop(tok_buf);

    // 4. K-way merge concept -> entries into BlockedOffsetWriter with delta bit-packed seqs!
    let con_runs = reduce_con_runs(con_runs, work_dir)?;
    let con_data_path = work_dir.join("s5_con_data.bin");
    let mut con_bw = BlockedOffsetWriter::new(
        BufWriter::with_capacity(512 * 1024, File::create(&con_data_path).map_err(|e| e.to_string())?),
        sym_count,
    );
    {
        let mut readers = Vec::with_capacity(con_runs.len());
        let mut heap: BinaryHeap<Reverse<(ConceptRunItem, usize)>> = BinaryHeap::new();
        for (ri, p) in con_runs.iter().enumerate() {
            let mut r = BufReader::with_capacity(128 * 1024, File::open(p).map_err(|e| e.to_string())?);
            if let Some(it) = read_opt_con(&mut r)? {
                heap.push(Reverse((it, ri)));
            }
            readers.push(r);
        }
        let mut next_sym = 0usize;
        let mut seqs: Vec<u32> = Vec::new();
        let flush_con = |seqs: &[u32], bw: &mut BlockedOffsetWriter<BufWriter<File>>| -> Result<(), String> {
            let mut bits = BitWriter::with_capacity(seqs.len() * 3 + 4);
            if seqs.len() == 1 {
                bits.write(1, 1);
                bits.write(seqs[0] as u64, seq_bits);
            } else {
                bits.write(0, 1);
                bits.write_varint(seqs.len() as u64);
                bits.write(seqs[0] as u64, seq_bits);
                let mut max_d = 0u64;
                for i in 1..seqs.len() {
                    let d = (seqs[i] - seqs[i - 1]) as u64;
                    if d > max_d {
                        max_d = d;
                    }
                }
                let db = bits_needed(max_d);
                bits.write(db as u64, 6);
                for i in 1..seqs.len() {
                    bits.write((seqs[i] - seqs[i - 1]) as u64, db);
                }
            }
            bits.finish();
            bw.push_item(&bits.buf)
        };
        while let Some(Reverse((first, ri))) = heap.pop() {
            let cid = first.concept_id as usize;
            while next_sym < cid {
                con_bw.push_item(&[])?;
                next_sym += 1;
            }
            seqs.clear();
            seqs.push(first.seq);
            if let Some(nxt) = read_opt_con(&mut readers[ri])? {
                heap.push(Reverse((nxt, ri)));
            }
            while let Some(&Reverse((peek, _))) = heap.peek() {
                if peek.concept_id as usize != cid {
                    break;
                }
                let Reverse((it, rj)) = heap.pop().unwrap();
                seqs.push(it.seq);
                if let Some(nxt) = read_opt_con(&mut readers[rj])? {
                    heap.push(Reverse((nxt, rj)));
                }
            }
            flush_con(&seqs, &mut con_bw)?;
            next_sym += 1;
        }
        while next_sym < sym_count {
            con_bw.push_item(&[])?;
            next_sym += 1;
        }
    }
    for p in con_runs {
        let _ = fs::remove_file(p);
    }
    let (_, con_offsets, con_data_len, _) = con_bw.finish()?;

    // 5. K-way merge token -> entries (top-64 pre-sorted head + delta-varint sorted tail!).
    let tok_runs = reduce_tok_runs(tok_runs, work_dir)?;
    let tok_data_path = work_dir.join("s5_tok_data.bin");
    let mut tok_data_w = BufWriter::with_capacity(
        1024 * 1024,
        File::create(&tok_data_path).map_err(|e| e.to_string())?,
    );
    let mut tok_offsets: Vec<u64> = vec![0u64; tok_count as usize + 1];
    let mut tok_data_len = 0u64;
    {
        let mut readers = Vec::with_capacity(tok_runs.len());
        let mut heap: BinaryHeap<Reverse<(TokPostingItem, usize)>> = BinaryHeap::new();
        for (ri, p) in tok_runs.iter().enumerate() {
            let mut r = BufReader::with_capacity(128 * 1024, File::open(p).map_err(|e| e.to_string())?);
            if let Some(it) = read_opt_tok(&mut r)? {
                heap.push(Reverse((it, ri)));
            }
            readers.push(r);
        }
        let mut next_tid = 0usize;
        let mut head: Vec<u32> = Vec::with_capacity(LEX_TOKEN_HEAD_K);
        let mut tail: Vec<u32> = Vec::new();
        let mut enc_buf: Vec<u8> = Vec::with_capacity(2048);

        let flush_tok = |head: &mut Vec<u32>,
                         tail: &mut Vec<u32>,
                         w: &mut BufWriter<File>,
                         cur_len: &mut u64,
                         enc: &mut Vec<u8>|
         -> Result<(), String> {
            tail.sort_unstable();
            let total = (head.len() + tail.len()) as u32;
            enc.clear();
            enc.extend_from_slice(&total.to_le_bytes());
            enc.extend_from_slice(&(head.len() as u16).to_le_bytes());
            enc.extend_from_slice(&0u16.to_le_bytes());
            enc.extend_from_slice(&(tail.len() as u32).to_le_bytes());
            let tbl_pos = enc.len();
            enc.extend_from_slice(&0u32.to_le_bytes());
            for &s in head.iter() {
                enc.extend_from_slice(&s.to_le_bytes());
            }
            let ts = enc.len();
            let mut prev = 0u32;
            for &s in tail.iter() {
                put_varint(enc, (s - prev) as u64);
                prev = s;
            }
            let tbl = (enc.len() - ts) as u32;
            enc[tbl_pos..tbl_pos + 4].copy_from_slice(&tbl.to_le_bytes());
            w.write_all(enc).map_err(|e| e.to_string())?;
            *cur_len += enc.len() as u64;
            head.clear();
            tail.clear();
            Ok(())
        };

        while let Some(Reverse((first, ri))) = heap.pop() {
            let tid = first.tok_id as usize;
            while next_tid < tid {
                tok_offsets[next_tid] = tok_data_len;
                next_tid += 1;
            }
            tok_offsets[tid] = tok_data_len;
            head.push(first.seq);
            if let Some(nxt) = read_opt_tok(&mut readers[ri])? {
                heap.push(Reverse((nxt, ri)));
            }
            while let Some(&Reverse((peek, _))) = heap.peek() {
                if peek.tok_id as usize != tid {
                    break;
                }
                let Reverse((it, rj)) = heap.pop().unwrap();
                if head.len() < LEX_TOKEN_HEAD_K {
                    head.push(it.seq);
                } else {
                    tail.push(it.seq);
                }
                if let Some(nxt) = read_opt_tok(&mut readers[rj])? {
                    heap.push(Reverse((nxt, rj)));
                }
            }
            flush_tok(&mut head, &mut tail, &mut tok_data_w, &mut tok_data_len, &mut enc_buf)?;
            next_tid += 1;
        }
        while next_tid <= tok_count as usize {
            tok_offsets[next_tid] = tok_data_len;
            next_tid += 1;
        }
    }
    for p in tok_runs {
        let _ = fs::remove_file(p);
    }
    tok_data_w.flush().map_err(|e| e.to_string())?;
    drop(tok_data_w);

    // 6. Stream assemble `[S5]` v2 file.
    let tok_dict_len = fs::metadata(&tok_dict_path).map_err(|e| e.to_string())?.len();
    let cb_count = cb_offsets.len().saturating_sub(1);
    let align8 = |x: u64| (x + 7) & !7;
    let cb_offsets_off = LEX_HDR_LEN as u64;
    let cb_data_off = cb_offsets_off + (cb_offsets.len() as u64) * 4;
    let block_offsets_off = align8(cb_data_off + cb_data.len() as u64);
    let blocks_data_off = block_offsets_off + (block_offsets.len() as u64) * 8;
    let con_offsets_off = align8(blocks_data_off + blocks_data_len);
    let con_data_off = con_offsets_off + (con_offsets.len() as u64) * 8;
    let tok_dict_off = align8(con_data_off + con_data_len);
    let tok_offsets_off = align8(tok_dict_off + tok_dict_len);
    let tok_data_off = tok_offsets_off + (tok_offsets.len() as u64) * 8;

    let mut hdr = [0u8; LEX_HDR_LEN];
    hdr[0..4].copy_from_slice(&(sym_count as u32).to_le_bytes());
    hdr[4..8].copy_from_slice(&lex_count.to_le_bytes());
    hdr[8..12].copy_from_slice(&tok_count.to_le_bytes());
    hdr[12..16].copy_from_slice(&(cb_count as u32).to_le_bytes());
    hdr[16..20].copy_from_slice(&(tok_dict_len as u32).to_le_bytes());
    hdr[20] = cid_bytes;
    hdr[21] = seq_bits as u8;
    hdr[22] = default_layer as u8;
    let offs = [
        cb_offsets_off,
        cb_data_off,
        block_offsets_off,
        blocks_data_off,
        con_offsets_off,
        con_data_off,
        tok_dict_off,
        tok_offsets_off,
        tok_data_off,
    ];
    for (i, &v) in offs.iter().enumerate() {
        hdr[24 + i * 8..32 + i * 8].copy_from_slice(&v.to_le_bytes());
    }

    let mut out = BufWriter::with_capacity(
        1024 * 1024,
        File::create(out_path).map_err(|e| e.to_string())?,
    );
    let mut written = 0u64;
    let pad_to = |w: &mut BufWriter<File>, cur: &mut u64, target: u64| -> Result<(), String> {
        while *cur < target {
            let ch = ((target - *cur) as usize).min(16);
            w.write_all(&[0u8; 16][..ch]).map_err(|e| e.to_string())?;
            *cur += ch as u64;
        }
        Ok(())
    };
    out.write_all(&hdr).map_err(|e| e.to_string())?;
    written += LEX_HDR_LEN as u64;
    for &o in &cb_offsets {
        out.write_all(&o.to_le_bytes()).map_err(|e| e.to_string())?;
        written += 4;
    }
    out.write_all(&cb_data).map_err(|e| e.to_string())?;
    written += cb_data.len() as u64;

    pad_to(&mut out, &mut written, block_offsets_off)?;
    for &o in &block_offsets {
        out.write_all(&o.to_le_bytes()).map_err(|e| e.to_string())?;
        written += 8;
    }
    written += copy_file_into(&blocks_path, &mut out)?;
    let _ = fs::remove_file(&blocks_path);

    pad_to(&mut out, &mut written, con_offsets_off)?;
    for &o in &con_offsets {
        out.write_all(&o.to_le_bytes()).map_err(|e| e.to_string())?;
        written += 8;
    }
    written += copy_file_into(&con_data_path, &mut out)?;
    let _ = fs::remove_file(&con_data_path);

    pad_to(&mut out, &mut written, tok_dict_off)?;
    written += copy_file_into(&tok_dict_path, &mut out)?;
    let _ = fs::remove_file(&tok_dict_path);

    pad_to(&mut out, &mut written, tok_offsets_off)?;
    for &o in &tok_offsets {
        out.write_all(&o.to_le_bytes()).map_err(|e| e.to_string())?;
        written += 8;
    }
    let _ = copy_file_into(&tok_data_path, &mut out)?;
    let _ = fs::remove_file(&tok_data_path);
    out.flush().map_err(|e| e.to_string())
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

/// Zero-copy mmap view over `[S5]` v2.
pub struct LexiconView<'a> {
    bytes: &'a [u8],
    sym_count: u32,
    lex_count: u32,
    cb_count: usize,
    cid_bytes: u8,
    seq_bits: u32,
    default_layer: KnowledgeLayer,
    cb_offsets_off: usize,
    cb_data_off: usize,
    block_offsets_off: usize,
    blocks_data_off: usize,
    con_offsets_off: usize,
    con_data_off: usize,
    tok_dict: DictView<'a>,
    tok_offsets_off: usize,
    tok_data_off: usize,
}

impl<'a> LexiconView<'a> {
    pub fn open(bytes: &'a [u8]) -> Result<Self, String> {
        if bytes.len() < LEX_HDR_LEN {
            return Err("[S5] lexicon v2 section too short".to_string());
        }
        let sym_count = read_u32(bytes, 0);
        let lex_count = read_u32(bytes, 4);
        let cb_count = read_u32(bytes, 12) as usize;
        let tok_dict_len = read_u32(bytes, 16) as usize;
        let cid_bytes = bytes[20];
        let seq_bits = bytes[21] as u32;
        let default_layer = KnowledgeLayer::from_u8(bytes[22]);
        let o = |i: usize| read_u64(bytes, 24 + i * 8) as usize;
        let tok_dict_off = o(6);
        let tok_dict = DictView::open(&bytes[tok_dict_off..tok_dict_off + tok_dict_len])?;
        Ok(Self {
            bytes,
            sym_count,
            lex_count,
            cb_count,
            cid_bytes,
            seq_bits,
            default_layer,
            cb_offsets_off: o(0),
            cb_data_off: o(1),
            block_offsets_off: o(2),
            blocks_data_off: o(3),
            con_offsets_off: o(4),
            con_data_off: o(5),
            tok_dict,
            tok_offsets_off: o(7),
            tok_data_off: o(8),
        })
    }

    pub fn lex_count(&self) -> u32 {
        self.lex_count
    }

    pub fn get_by_seq(&self, seq: u32) -> Option<LexiconHit> {
        if seq >= self.lex_count {
            return None;
        }
        let blk_idx = (seq as usize) / LEX_BLOCK_SIZE;
        let target_slot = (seq as usize) % LEX_BLOCK_SIZE;
        let bo = read_u64(self.bytes, self.block_offsets_off + blk_idx * 8) as usize;
        let bend = read_u64(self.bytes, self.block_offsets_off + (blk_idx + 1) * 8) as usize;
        let blk = &self.bytes[self.blocks_data_off + bo..self.blocks_data_off + bend];
        let mut pos = 0usize;

        for slot in 0..target_slot {
            pos += self.cid_bytes as usize + 2; // concept_id + ppg + weight
            let flags = blk[pos];
            pos += 1;
            if (flags & 0x20) != 0 {
                pos += 1;
            }
            let sf_raw = flags & 0x07;
            let sf_cnt = if sf_raw < 7 {
                sf_raw as usize
            } else {
                read_varint(blk, &mut pos) as usize
            };
            for _ in 0..sf_cnt {
                skip_str_cb(blk, &mut pos);
            }
            if (flags & 0x08) != 0 {
                let n = read_varint(blk, &mut pos) as usize;
                for _ in 0..n {
                    skip_str_cb(blk, &mut pos);
                }
            }
            if (flags & 0x10) != 0 {
                let n = read_varint(blk, &mut pos) as usize;
                for _ in 0..n {
                    skip_str_cb(blk, &mut pos);
                }
            }
            let _ = slot;
        }

        let cid_raw = read_width_u32(blk, pos, self.cid_bytes);
        let concept_id = if cid_raw == self.sym_count {
            NONE_U32
        } else {
            cid_raw
        };
        pos += self.cid_bytes as usize;
        let ppg = blk[pos];
        let weight_q8 = blk[pos + 1];
        let flags = blk[pos + 2];
        pos += 3;
        let layer = if (flags & 0x20) != 0 {
            let l = KnowledgeLayer::from_u8(blk[pos]);
            pos += 1;
            l
        } else {
            self.default_layer
        };
        let polarity = Polarity::from_u8(ppg & 0x03);
        let pos_raw = (ppg >> 2) & 0x07;
        let part_of_speech = if pos_raw == 7 {
            None
        } else {
            PartOfSpeech::from_u8(pos_raw)
        };
        let grade = EvidenceGrade::from_u8((ppg >> 5) & 0x07);

        let sf_raw = flags & 0x07;
        let sf_cnt = if sf_raw < 7 {
            sf_raw as usize
        } else {
            read_varint(blk, &mut pos) as usize
        };
        let mut surface_forms = Vec::with_capacity(sf_cnt);
        for _ in 0..sf_cnt {
            surface_forms.push(decode_str_cb(
                blk,
                &mut pos,
                self.bytes,
                self.cb_count,
                self.cb_offsets_off,
                self.cb_data_off,
            ));
        }
        let negates = if (flags & 0x08) != 0 {
            let n = read_varint(blk, &mut pos) as usize;
            let mut v = Vec::with_capacity(n);
            for _ in 0..n {
                v.push(decode_str_cb(
                    blk,
                    &mut pos,
                    self.bytes,
                    self.cb_count,
                    self.cb_offsets_off,
                    self.cb_data_off,
                ));
            }
            v
        } else {
            Vec::new()
        };
        let synonyms = if (flags & 0x10) != 0 {
            let n = read_varint(blk, &mut pos) as usize;
            let mut v = Vec::with_capacity(n);
            for _ in 0..n {
                v.push(decode_str_cb(
                    blk,
                    &mut pos,
                    self.bytes,
                    self.cb_count,
                    self.cb_offsets_off,
                    self.cb_data_off,
                ));
            }
            v
        } else {
            Vec::new()
        };
        Some(LexiconHit {
            seq,
            concept_id,
            polarity,
            pos: part_of_speech,
            layer,
            grade,
            weight_q8,
            surface_forms,
            negates,
            synonyms,
        })
    }

    pub fn lookup_by_token(&self, token: &str, limit: usize) -> Vec<LexiconHit> {
        if limit == 0 {
            return Vec::new();
        }
        let lower = token.to_ascii_lowercase();
        let Some(tok_id) = self.tok_dict.lookup(&lower) else {
            return Vec::new();
        };
        let lo = read_u64(self.bytes, self.tok_offsets_off + tok_id as usize * 8) as usize;
        let hi = read_u64(self.bytes, self.tok_offsets_off + (tok_id as usize + 1) * 8) as usize;
        if lo >= hi {
            return Vec::new();
        }
        let slice = &self.bytes[self.tok_data_off + lo..self.tok_data_off + hi];
        let _total = read_u32(slice, 0);
        let head_len = read_u16(slice, 4) as usize;
        let tail_count = read_u32(slice, 8) as usize;
        let tail_bytes_len = read_u32(slice, 12) as usize;

        let mut out = Vec::with_capacity((head_len + tail_count).min(limit));
        let take_h = head_len.min(limit);
        for i in 0..take_h {
            let seq = read_u32(slice, 16 + i * 4);
            if let Some(hit) = self.get_by_seq(seq) {
                out.push(hit);
            }
        }
        if out.len() < limit && tail_count > 0 {
            let tail_base = 16 + head_len * 4;
            let tail_slice = &slice[tail_base..tail_base + tail_bytes_len];
            let mut pos = 0usize;
            let mut prev = 0u32;
            for _ in 0..tail_count {
                if out.len() >= limit {
                    break;
                }
                let delta = read_varint(tail_slice, &mut pos) as u32;
                let seq = prev + delta;
                prev = seq;
                if let Some(hit) = self.get_by_seq(seq) {
                    out.push(hit);
                }
            }
        }
        out
    }

    pub fn lookup_by_concept(&self, concept_id: u32, limit: usize) -> Vec<LexiconHit> {
        if concept_id >= self.sym_count || limit == 0 {
            return Vec::new();
        }
        let payload = BlockedOffsetView::new(
            self.bytes,
            self.sym_count,
            self.con_offsets_off,
            self.con_data_off,
        )
        .get(concept_id);
        if payload.is_empty() {
            return Vec::new();
        }
        let mut br = BitReader::new(payload);
        let is_single = br.read(1) != 0;
        if is_single {
            let seq = br.read(self.seq_bits) as u32;
            return self.get_by_seq(seq).into_iter().collect();
        }
        let count = br.read_varint() as usize;
        let take = count.min(limit);
        let mut prev = br.read(self.seq_bits) as u32;
        let db = br.read(6) as u32;
        let mut out = Vec::with_capacity(take);
        for i in 0..take {
            let seq = if i == 0 {
                prev
            } else {
                let s = prev + br.read(db) as u32;
                prev = s;
                s
            };
            if let Some(hit) = self.get_by_seq(seq) {
                out.push(hit);
            }
        }
        out
    }
}
