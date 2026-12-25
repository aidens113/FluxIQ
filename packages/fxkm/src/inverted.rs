//! `[S2]` Word-token inverted index & `[S3]` optional bounded curated trigram index.
//! Both use tiered postings: pre-sorted uncompressed top-K head (by importance DESC,
//! text_len ASC, sym_id ASC) + delta-varint sorted tail for fast AND/paging.

use std::cmp::{Ordering, Reverse};
use std::collections::{BinaryHeap, HashMap};
use std::fs::{self, File};
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::{Path, PathBuf};

use crate::dict::{build_dict_section, build_dict_section_streaming, DictView};
use crate::format::{
    cmp_symbol_order, encode_trigram_key, extract_trigrams_lower, put_varint, read_u16, read_u32,
    read_u64, read_varint, tokenize_lowercase, TOP_K_HEAD, TRIGRAM_HEAD_K, TRIGRAM_MAX_TAIL,
};

const MAX_MERGE_FANIN: usize = 64;

#[derive(Clone, Eq, PartialEq)]
struct WordRunItem {
    tok: String,
    imp: u16,
    len: u16,
    sym_id: u32,
}

impl Ord for WordRunItem {
    fn cmp(&self, other: &Self) -> Ordering {
        cmp_symbol_order(&self.tok, &other.tok)
            .then_with(|| other.imp.cmp(&self.imp))
            .then_with(|| self.len.cmp(&other.len))
            .then_with(|| self.sym_id.cmp(&other.sym_id))
    }
}

impl PartialOrd for WordRunItem {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

#[derive(Clone, Copy, Eq, PartialEq)]
struct TrigramRunItem {
    key: u64,
    imp: u16,
    len: u16,
    sym_id: u32,
}

impl Ord for TrigramRunItem {
    fn cmp(&self, other: &Self) -> Ordering {
        self.key
            .cmp(&other.key)
            .then_with(|| other.imp.cmp(&self.imp))
            .then_with(|| self.len.cmp(&other.len))
            .then_with(|| self.sym_id.cmp(&other.sym_id))
    }
}

impl PartialOrd for TrigramRunItem {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

fn write_word_run(path: &Path, items: &mut Vec<WordRunItem>) -> Result<(), String> {
    items.sort_unstable();
    let mut w = BufWriter::with_capacity(
        512 * 1024,
        File::create(path).map_err(|e| e.to_string())?,
    );
    for it in items.iter() {
        let b = it.tok.as_bytes();
        w.write_all(&(b.len() as u16).to_le_bytes()).map_err(|e| e.to_string())?;
        w.write_all(b).map_err(|e| e.to_string())?;
        w.write_all(&it.imp.to_le_bytes()).map_err(|e| e.to_string())?;
        w.write_all(&it.len.to_le_bytes()).map_err(|e| e.to_string())?;
        w.write_all(&it.sym_id.to_le_bytes()).map_err(|e| e.to_string())?;
    }
    w.flush().map_err(|e| e.to_string())?;
    items.clear();
    Ok(())
}

fn read_opt_word_item(r: &mut BufReader<File>) -> Result<Option<WordRunItem>, String> {
    let mut lb = [0u8; 2];
    match r.read_exact(&mut lb) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(e) => return Err(e.to_string()),
    }
    let tl = u16::from_le_bytes(lb) as usize;
    let mut tbuf = vec![0u8; tl];
    r.read_exact(&mut tbuf).map_err(|e| e.to_string())?;
    let mut meta = [0u8; 8];
    r.read_exact(&mut meta).map_err(|e| e.to_string())?;
    let tok = String::from_utf8(tbuf).map_err(|e| e.to_string())?;
    Ok(Some(WordRunItem {
        tok,
        imp: u16::from_le_bytes([meta[0], meta[1]]),
        len: u16::from_le_bytes([meta[2], meta[3]]),
        sym_id: u32::from_le_bytes([meta[4], meta[5], meta[6], meta[7]]),
    }))
}

fn reduce_word_runs(mut runs: Vec<PathBuf>, work_dir: &Path) -> Result<Vec<PathBuf>, String> {
    let mut pass = 0usize;
    while runs.len() > MAX_MERGE_FANIN {
        let mut next = Vec::new();
        for (ci, chunk) in runs.chunks(MAX_MERGE_FANIN).enumerate() {
            let out_p = work_dir.join(format!("s2_merge_{pass}_{ci}.bin"));
            let mut readers = Vec::with_capacity(chunk.len());
            let mut heap: BinaryHeap<Reverse<(WordRunItem, usize)>> = BinaryHeap::new();
            for (ri, p) in chunk.iter().enumerate() {
                let mut r = BufReader::with_capacity(128 * 1024, File::open(p).map_err(|e| e.to_string())?);
                if let Some(it) = read_opt_word_item(&mut r)? {
                    heap.push(Reverse((it, ri)));
                }
                readers.push(r);
            }
            let mut w = BufWriter::with_capacity(512 * 1024, File::create(&out_p).map_err(|e| e.to_string())?);
            while let Some(Reverse((it, ri))) = heap.pop() {
                let b = it.tok.as_bytes();
                w.write_all(&(b.len() as u16).to_le_bytes()).map_err(|e| e.to_string())?;
                w.write_all(b).map_err(|e| e.to_string())?;
                w.write_all(&it.imp.to_le_bytes()).map_err(|e| e.to_string())?;
                w.write_all(&it.len.to_le_bytes()).map_err(|e| e.to_string())?;
                w.write_all(&it.sym_id.to_le_bytes()).map_err(|e| e.to_string())?;
                if let Some(nxt) = read_opt_word_item(&mut readers[ri])? {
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

/// Bounded-RAM streaming builder for `[S2]` word-token inverted index over `[S1]` symbols.
pub fn build_word_index_streaming(
    dict: &DictView<'_>,
    importance: &[u16],
    work_dir: &Path,
    run_budget: usize,
    out_path: &Path,
) -> Result<(), String> {
    let mut buf: Vec<WordRunItem> = Vec::new();
    let mut buf_bytes = 0usize;
    let mut runs: Vec<PathBuf> = Vec::new();
    let mut sym_buf = Vec::with_capacity(64);
    let sym_count = dict.len();

    for sym_id in 0..sym_count {
        if let Some(sym) = dict.read_into(sym_id, &mut sym_buf) {
            let imp = importance.get(sym_id as usize).copied().unwrap_or(0);
            let len = sym.len().min(u16::MAX as usize) as u16;
            for tok in tokenize_lowercase(sym) {
                if tok.len() <= u16::MAX as usize {
                    buf_bytes += tok.len() + 36;
                    buf.push(WordRunItem {
                        tok,
                        imp,
                        len,
                        sym_id,
                    });
                }
            }
            if buf_bytes >= run_budget {
                let p = work_dir.join(format!("s2_run_{}.bin", runs.len()));
                write_word_run(&p, &mut buf)?;
                runs.push(p);
                buf_bytes = 0;
            }
        }
    }
    if !buf.is_empty() {
        let p = work_dir.join(format!("s2_run_{}.bin", runs.len()));
        write_word_run(&p, &mut buf)?;
        runs.push(p);
    }
    drop(buf);
    drop(sym_buf);

    let runs = reduce_word_runs(runs, work_dir)?;

    let toks_path = work_dir.join("s2_toks.bin");
    let data_path = work_dir.join("s2_data.bin");
    let mut toks_w = BufWriter::with_capacity(256 * 1024, File::create(&toks_path).map_err(|e| e.to_string())?);
    let mut data_w = BufWriter::with_capacity(512 * 1024, File::create(&data_path).map_err(|e| e.to_string())?);
    let mut list_offsets: Vec<u64> = Vec::new();
    let mut data_len = 0u64;

    let mut readers = Vec::with_capacity(runs.len());
    let mut heap: BinaryHeap<Reverse<(WordRunItem, usize)>> = BinaryHeap::new();
    for (ri, p) in runs.iter().enumerate() {
        let mut r = BufReader::with_capacity(128 * 1024, File::open(p).map_err(|e| e.to_string())?);
        if let Some(it) = read_opt_word_item(&mut r)? {
            heap.push(Reverse((it, ri)));
        }
        readers.push(r);
    }

    let mut cur_tok: Option<String> = None;
    let mut head: Vec<u32> = Vec::with_capacity(TOP_K_HEAD);
    let mut tail: Vec<u32> = Vec::new();
    let mut total = 0u32;
    let mut enc_buf = Vec::with_capacity(2048);

    let flush_tok = |tok: &str,
                     head: &mut Vec<u32>,
                     tail: &mut Vec<u32>,
                     total: u32,
                     toks_w: &mut BufWriter<File>,
                     data_w: &mut BufWriter<File>,
                     list_offsets: &mut Vec<u64>,
                     data_len: &mut u64,
                     enc_buf: &mut Vec<u8>|
     -> Result<(), String> {
        let tb = tok.as_bytes();
        toks_w.write_all(&(tb.len() as u32).to_le_bytes()).map_err(|e| e.to_string())?;
        toks_w.write_all(tb).map_err(|e| e.to_string())?;

        list_offsets.push(*data_len);
        tail.sort_unstable();
        enc_buf.clear();
        enc_buf.extend_from_slice(&total.to_le_bytes());
        enc_buf.extend_from_slice(&(head.len() as u16).to_le_bytes());
        enc_buf.extend_from_slice(&0u16.to_le_bytes());
        enc_buf.extend_from_slice(&(tail.len() as u32).to_le_bytes());
        let tail_len_pos = enc_buf.len();
        enc_buf.extend_from_slice(&0u32.to_le_bytes());
        for &id in head.iter() {
            enc_buf.extend_from_slice(&id.to_le_bytes());
        }
        let tail_start = enc_buf.len();
        let mut prev = 0u32;
        for &id in tail.iter() {
            put_varint(enc_buf, (id - prev) as u64);
            prev = id;
        }
        let tbl = (enc_buf.len() - tail_start) as u32;
        enc_buf[tail_len_pos..tail_len_pos + 4].copy_from_slice(&tbl.to_le_bytes());
        data_w.write_all(enc_buf).map_err(|e| e.to_string())?;
        *data_len += enc_buf.len() as u64;
        head.clear();
        tail.clear();
        Ok(())
    };

    while let Some(Reverse((it, ri))) = heap.pop() {
        if let Some(ref ct) = cur_tok {
            if ct != &it.tok {
                flush_tok(
                    ct,
                    &mut head,
                    &mut tail,
                    total,
                    &mut toks_w,
                    &mut data_w,
                    &mut list_offsets,
                    &mut data_len,
                    &mut enc_buf,
                )?;
                cur_tok = Some(it.tok);
                total = 0;
            }
        } else {
            cur_tok = Some(it.tok);
        }
        if head.len() < TOP_K_HEAD {
            head.push(it.sym_id);
        } else {
            tail.push(it.sym_id);
        }
        total += 1;
        if let Some(nxt) = read_opt_word_item(&mut readers[ri])? {
            heap.push(Reverse((nxt, ri)));
        }
    }
    if let Some(ref ct) = cur_tok {
        flush_tok(
            ct,
            &mut head,
            &mut tail,
            total,
            &mut toks_w,
            &mut data_w,
            &mut list_offsets,
            &mut data_len,
            &mut enc_buf,
        )?;
    }
    list_offsets.push(data_len);
    toks_w.flush().map_err(|e| e.to_string())?;
    data_w.flush().map_err(|e| e.to_string())?;
    drop(toks_w);
    drop(data_w);
    drop(readers);
    for p in runs {
        let _ = fs::remove_file(p);
    }

    let tok_dict_path = work_dir.join("s2_dict.bin");
    let mut tr = BufReader::with_capacity(256 * 1024, File::open(&toks_path).map_err(|e| e.to_string())?);
    let tok_count = build_dict_section_streaming(
        || {
            let mut lb = [0u8; 4];
            match tr.read_exact(&mut lb) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => return Ok(None),
                Err(e) => return Err(e.to_string()),
            }
            let l = u32::from_le_bytes(lb) as usize;
            let mut b = vec![0u8; l];
            tr.read_exact(&mut b).map_err(|e| e.to_string())?;
            String::from_utf8(b).map(Some).map_err(|e| e.to_string())
        },
        work_dir,
        &tok_dict_path,
        "s2_tok",
    )?;
    drop(tr);
    let _ = fs::remove_file(&toks_path);

    let tok_dict_len = fs::metadata(&tok_dict_path).map_err(|e| e.to_string())?.len();
    let dict_off = 40u64;
    let offsets_off = (dict_off + tok_dict_len + 7) & !7;
    let data_off = offsets_off + (list_offsets.len() as u64) * 8;

    let mut out = BufWriter::with_capacity(1024 * 1024, File::create(out_path).map_err(|e| e.to_string())?);
    out.write_all(&tok_count.to_le_bytes()).map_err(|e| e.to_string())?;
    out.write_all(&0u32.to_le_bytes()).map_err(|e| e.to_string())?;
    out.write_all(&dict_off.to_le_bytes()).map_err(|e| e.to_string())?;
    out.write_all(&tok_dict_len.to_le_bytes()).map_err(|e| e.to_string())?;
    out.write_all(&offsets_off.to_le_bytes()).map_err(|e| e.to_string())?;
    out.write_all(&data_off.to_le_bytes()).map_err(|e| e.to_string())?;
    copy_file_into(&tok_dict_path, &mut out)?;
    let _ = fs::remove_file(&tok_dict_path);
    for _ in (dict_off + tok_dict_len)..offsets_off {
        out.write_all(&[0]).map_err(|e| e.to_string())?;
    }
    for &off in &list_offsets {
        out.write_all(&off.to_le_bytes()).map_err(|e| e.to_string())?;
    }
    copy_file_into(&data_path, &mut out)?;
    let _ = fs::remove_file(&data_path);
    out.flush().map_err(|e| e.to_string())
}

fn write_trigram_run(path: &Path, items: &mut Vec<TrigramRunItem>) -> Result<(), String> {
    items.sort_unstable();
    let mut w = BufWriter::with_capacity(
        512 * 1024,
        File::create(path).map_err(|e| e.to_string())?,
    );
    for it in items.iter() {
        w.write_all(&it.key.to_le_bytes()).map_err(|e| e.to_string())?;
        w.write_all(&it.imp.to_le_bytes()).map_err(|e| e.to_string())?;
        w.write_all(&it.len.to_le_bytes()).map_err(|e| e.to_string())?;
        w.write_all(&it.sym_id.to_le_bytes()).map_err(|e| e.to_string())?;
    }
    w.flush().map_err(|e| e.to_string())?;
    items.clear();
    Ok(())
}

fn read_opt_trigram_item(r: &mut BufReader<File>) -> Result<Option<TrigramRunItem>, String> {
    let mut b = [0u8; 16];
    match r.read_exact(&mut b) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(e) => return Err(e.to_string()),
    }
    Ok(Some(TrigramRunItem {
        key: u64::from_le_bytes(b[0..8].try_into().unwrap()),
        imp: u16::from_le_bytes([b[8], b[9]]),
        len: u16::from_le_bytes([b[10], b[11]]),
        sym_id: u32::from_le_bytes([b[12], b[13], b[14], b[15]]),
    }))
}

fn reduce_trigram_runs(mut runs: Vec<PathBuf>, work_dir: &Path) -> Result<Vec<PathBuf>, String> {
    let mut pass = 0usize;
    while runs.len() > MAX_MERGE_FANIN {
        let mut next = Vec::new();
        for (ci, chunk) in runs.chunks(MAX_MERGE_FANIN).enumerate() {
            let out_p = work_dir.join(format!("s3_merge_{pass}_{ci}.bin"));
            let mut readers = Vec::with_capacity(chunk.len());
            let mut heap: BinaryHeap<Reverse<(TrigramRunItem, usize)>> = BinaryHeap::new();
            for (ri, p) in chunk.iter().enumerate() {
                let mut r = BufReader::with_capacity(128 * 1024, File::open(p).map_err(|e| e.to_string())?);
                if let Some(it) = read_opt_trigram_item(&mut r)? {
                    heap.push(Reverse((it, ri)));
                }
                readers.push(r);
            }
            let mut w = BufWriter::with_capacity(512 * 1024, File::create(&out_p).map_err(|e| e.to_string())?);
            while let Some(Reverse((it, ri))) = heap.pop() {
                w.write_all(&it.key.to_le_bytes()).map_err(|e| e.to_string())?;
                w.write_all(&it.imp.to_le_bytes()).map_err(|e| e.to_string())?;
                w.write_all(&it.len.to_le_bytes()).map_err(|e| e.to_string())?;
                w.write_all(&it.sym_id.to_le_bytes()).map_err(|e| e.to_string())?;
                if let Some(nxt) = read_opt_trigram_item(&mut readers[ri])? {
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

/// Bounded-RAM streaming builder for `[S3]` optional bounded trigram index over `[S1]` symbols.
pub fn build_trigram_index_streaming(
    dict: &DictView<'_>,
    importance: &[u16],
    max_tail_per_trigram: usize,
    work_dir: &Path,
    run_budget: usize,
    out_path: &Path,
) -> Result<(), String> {
    let cap_tail = max_tail_per_trigram.min(TRIGRAM_MAX_TAIL);
    let max_items = (run_budget / 16).max(1024);
    let mut buf: Vec<TrigramRunItem> = Vec::with_capacity(max_items.min(2_000_000));
    let mut runs: Vec<PathBuf> = Vec::new();
    let mut sym_buf = Vec::with_capacity(64);
    let sym_count = dict.len();

    for sym_id in 0..sym_count {
        if let Some(sym) = dict.read_into(sym_id, &mut sym_buf) {
            let imp = importance.get(sym_id as usize).copied().unwrap_or(0);
            let len = sym.len().min(u16::MAX as usize) as u16;
            for key in extract_trigrams_lower(sym) {
                buf.push(TrigramRunItem {
                    key,
                    imp,
                    len,
                    sym_id,
                });
                if buf.len() >= max_items {
                    let p = work_dir.join(format!("s3_run_{}.bin", runs.len()));
                    write_trigram_run(&p, &mut buf)?;
                    runs.push(p);
                }
            }
        }
    }
    if !buf.is_empty() {
        let p = work_dir.join(format!("s3_run_{}.bin", runs.len()));
        write_trigram_run(&p, &mut buf)?;
        runs.push(p);
    }
    drop(buf);
    drop(sym_buf);

    let runs = reduce_trigram_runs(runs, work_dir)?;

    let data_path = work_dir.join("s3_data.bin");
    let mut data_w = BufWriter::with_capacity(512 * 1024, File::create(&data_path).map_err(|e| e.to_string())?);
    let mut keys: Vec<u64> = Vec::new();
    let mut list_offsets: Vec<u64> = Vec::new();
    let mut data_len = 0u64;

    let mut readers = Vec::with_capacity(runs.len());
    let mut heap: BinaryHeap<Reverse<(TrigramRunItem, usize)>> = BinaryHeap::new();
    for (ri, p) in runs.iter().enumerate() {
        let mut r = BufReader::with_capacity(128 * 1024, File::open(p).map_err(|e| e.to_string())?);
        if let Some(it) = read_opt_trigram_item(&mut r)? {
            heap.push(Reverse((it, ri)));
        }
        readers.push(r);
    }

    let mut cur_key: Option<u64> = None;
    let mut head: Vec<u32> = Vec::with_capacity(TRIGRAM_HEAD_K);
    let mut tail: Vec<u32> = Vec::new();
    let mut total = 0u32;
    let mut truncated = false;
    let mut enc_buf = Vec::with_capacity(2048);

    let flush_key = |key: u64,
                     head: &mut Vec<u32>,
                     tail: &mut Vec<u32>,
                     total: u32,
                     truncated: bool,
                     keys: &mut Vec<u64>,
                     list_offsets: &mut Vec<u64>,
                     data_w: &mut BufWriter<File>,
                     data_len: &mut u64,
                     enc_buf: &mut Vec<u8>|
     -> Result<(), String> {
        keys.push(key);
        list_offsets.push(*data_len);
        tail.sort_unstable();
        let flags: u16 = if truncated { 1 } else { 0 };
        enc_buf.clear();
        enc_buf.extend_from_slice(&total.to_le_bytes());
        enc_buf.extend_from_slice(&(head.len() as u16).to_le_bytes());
        enc_buf.extend_from_slice(&flags.to_le_bytes());
        enc_buf.extend_from_slice(&(tail.len() as u32).to_le_bytes());
        let tail_len_pos = enc_buf.len();
        enc_buf.extend_from_slice(&0u32.to_le_bytes());
        for &id in head.iter() {
            enc_buf.extend_from_slice(&id.to_le_bytes());
        }
        let tail_start = enc_buf.len();
        let mut prev = 0u32;
        for &id in tail.iter() {
            put_varint(enc_buf, (id - prev) as u64);
            prev = id;
        }
        let tbl = (enc_buf.len() - tail_start) as u32;
        enc_buf[tail_len_pos..tail_len_pos + 4].copy_from_slice(&tbl.to_le_bytes());
        data_w.write_all(enc_buf).map_err(|e| e.to_string())?;
        *data_len += enc_buf.len() as u64;
        head.clear();
        tail.clear();
        Ok(())
    };

    while let Some(Reverse((it, ri))) = heap.pop() {
        if let Some(ck) = cur_key {
            if ck != it.key {
                flush_key(
                    ck,
                    &mut head,
                    &mut tail,
                    total,
                    truncated,
                    &mut keys,
                    &mut list_offsets,
                    &mut data_w,
                    &mut data_len,
                    &mut enc_buf,
                )?;
                cur_key = Some(it.key);
                total = 0;
                truncated = false;
            }
        } else {
            cur_key = Some(it.key);
        }
        if head.len() < TRIGRAM_HEAD_K {
            head.push(it.sym_id);
        } else if tail.len() < cap_tail {
            tail.push(it.sym_id);
        } else {
            truncated = true;
        }
        total += 1;
        if let Some(nxt) = read_opt_trigram_item(&mut readers[ri])? {
            heap.push(Reverse((nxt, ri)));
        }
    }
    if let Some(ck) = cur_key {
        flush_key(
            ck,
            &mut head,
            &mut tail,
            total,
            truncated,
            &mut keys,
            &mut list_offsets,
            &mut data_w,
            &mut data_len,
            &mut enc_buf,
        )?;
    }
    list_offsets.push(data_len);
    data_w.flush().map_err(|e| e.to_string())?;
    drop(data_w);
    drop(readers);
    for p in runs {
        let _ = fs::remove_file(p);
    }

    let keys_off = 32u64;
    let offsets_off = keys_off + (keys.len() as u64) * 8;
    let data_off = offsets_off + (list_offsets.len() as u64) * 8;
    let mut out = BufWriter::with_capacity(1024 * 1024, File::create(out_path).map_err(|e| e.to_string())?);
    out.write_all(&(keys.len() as u32).to_le_bytes()).map_err(|e| e.to_string())?;
    out.write_all(&0u32.to_le_bytes()).map_err(|e| e.to_string())?;
    out.write_all(&keys_off.to_le_bytes()).map_err(|e| e.to_string())?;
    out.write_all(&offsets_off.to_le_bytes()).map_err(|e| e.to_string())?;
    out.write_all(&data_off.to_le_bytes()).map_err(|e| e.to_string())?;
    for &k in &keys {
        out.write_all(&k.to_le_bytes()).map_err(|e| e.to_string())?;
    }
    for &off in &list_offsets {
        out.write_all(&off.to_le_bytes()).map_err(|e| e.to_string())?;
    }
    copy_file_into(&data_path, &mut out)?;
    let _ = fs::remove_file(&data_path);
    out.flush().map_err(|e| e.to_string())
}

fn copy_file_into(src_path: &Path, dst: &mut BufWriter<File>) -> Result<(), String> {
    let mut src = File::open(src_path).map_err(|e| e.to_string())?;
    let mut buf = vec![0u8; 512 * 1024];
    loop {
        let n = src.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            return Ok(());
        }
        dst.write_all(&buf[..n]).map_err(|e| e.to_string())?;
    }
}

/// Build `[S2]` word-token inverted index over `[S1]` indexed symbols ONLY.
pub fn build_word_index_section(
    sorted_syms: &[String],
    importance: &[u16],
) -> Vec<u8> {
    let mut postings_map: HashMap<String, Vec<u32>> = HashMap::new();
    for (sym_id, sym) in sorted_syms.iter().enumerate() {
        for tok in tokenize_lowercase(sym) {
            postings_map.entry(tok).or_default().push(sym_id as u32);
        }
    }

    let mut tokens: Vec<String> = postings_map.keys().cloned().collect();
    tokens.sort_unstable_by(|a, b| cmp_symbol_order(a, b));

    let dict_bytes = build_dict_section(&tokens);
    let tok_count = tokens.len();

    let mut list_offsets = Vec::with_capacity(tok_count + 1);
    let mut list_data = Vec::with_capacity(sorted_syms.len() * 6);

    for tok in &tokens {
        list_offsets.push(list_data.len() as u64);
        let mut syms = postings_map.remove(tok).unwrap_or_default();
        let total = syms.len() as u32;

        // Pre-rank top-K head by (importance DESC, text_len ASC, sym_id ASC).
        let head_len = syms.len().min(TOP_K_HEAD);
        if syms.len() > head_len {
            syms.select_nth_unstable_by(head_len, |&a, &b| {
                cmp_rank(a, b, importance, sorted_syms)
            });
            syms[..head_len].sort_unstable_by(|&a, &b| {
                cmp_rank(a, b, importance, sorted_syms)
            });
        } else {
            syms.sort_unstable_by(|&a, &b| cmp_rank(a, b, importance, sorted_syms));
        }

        let head = &syms[..head_len];
        let mut tail: Vec<u32> = syms[head_len..].to_vec();
        tail.sort_unstable();

        list_data.extend_from_slice(&total.to_le_bytes());
        list_data.extend_from_slice(&(head_len as u16).to_le_bytes());
        list_data.extend_from_slice(&0u16.to_le_bytes()); // flags
        list_data.extend_from_slice(&(tail.len() as u32).to_le_bytes());
        let tail_len_pos = list_data.len();
        list_data.extend_from_slice(&0u32.to_le_bytes());
        for &id in head {
            list_data.extend_from_slice(&id.to_le_bytes());
        }
        let tail_start = list_data.len();
        let mut prev = 0u32;
        for &id in &tail {
            put_varint(&mut list_data, (id - prev) as u64);
            prev = id;
        }
        let tail_bytes_len = (list_data.len() - tail_start) as u32;
        list_data[tail_len_pos..tail_len_pos + 4].copy_from_slice(&tail_bytes_len.to_le_bytes());
    }
    list_offsets.push(list_data.len() as u64);

    let header_len = 40usize;
    let dict_off = header_len;
    let offsets_off = (dict_off + dict_bytes.len() + 7) & !7;
    let data_off = offsets_off + list_offsets.len() * 8;
    let total_len = data_off + list_data.len();

    let mut out = Vec::with_capacity(total_len);
    out.extend_from_slice(&(tok_count as u32).to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(&(dict_off as u64).to_le_bytes());
    out.extend_from_slice(&(dict_bytes.len() as u64).to_le_bytes());
    out.extend_from_slice(&(offsets_off as u64).to_le_bytes());
    out.extend_from_slice(&(data_off as u64).to_le_bytes());
    out.extend_from_slice(&dict_bytes);
    while out.len() < offsets_off {
        out.push(0);
    }
    for off in &list_offsets {
        out.extend_from_slice(&off.to_le_bytes());
    }
    out.extend_from_slice(&list_data);
    out
}

/// Build `[S3]` optional bounded trigram index over curated indexed symbols ONLY.
/// Never indexes provenance strings, sources, licenses, or record IDs.
pub fn build_trigram_index_section(
    sorted_syms: &[String],
    importance: &[u16],
    max_tail_per_trigram: usize,
) -> Vec<u8> {
    let cap_tail = max_tail_per_trigram.min(TRIGRAM_MAX_TAIL);
    let mut gram_map: HashMap<u64, Vec<u32>> = HashMap::with_capacity(32_768);
    for (sym_id, sym) in sorted_syms.iter().enumerate() {
        for g in extract_trigrams_lower(sym) {
            gram_map.entry(g).or_default().push(sym_id as u32);
        }
    }

    let mut keys: Vec<u64> = gram_map.keys().copied().collect();
    keys.sort_unstable();

    let mut list_offsets = Vec::with_capacity(keys.len() + 1);
    let mut list_data = Vec::with_capacity(sorted_syms.len() * 8);

    for &k in &keys {
        list_offsets.push(list_data.len() as u64);
        let mut syms = gram_map.remove(&k).unwrap_or_default();
        let total = syms.len() as u32;

        // Top-K head ranked by (importance DESC, text_len ASC, sym_id ASC).
        let head_len = syms.len().min(TRIGRAM_HEAD_K);
        if syms.len() > head_len {
            syms.select_nth_unstable_by(head_len, |&a, &b| {
                cmp_rank(a, b, importance, sorted_syms)
            });
            syms[..head_len].sort_unstable_by(|&a, &b| {
                cmp_rank(a, b, importance, sorted_syms)
            });
        } else {
            syms.sort_unstable_by(|&a, &b| cmp_rank(a, b, importance, sorted_syms));
        }

        let head = &syms[..head_len];
        let rem = &syms[head_len..];
        let truncated = rem.len() > cap_tail;
        let tail_count = rem.len().min(cap_tail);
        let mut tail: Vec<u32> = rem[..tail_count].to_vec();
        tail.sort_unstable();

        let flags: u16 = if truncated { 1 } else { 0 };
        list_data.extend_from_slice(&total.to_le_bytes());
        list_data.extend_from_slice(&(head_len as u16).to_le_bytes());
        list_data.extend_from_slice(&flags.to_le_bytes());
        list_data.extend_from_slice(&(tail_count as u32).to_le_bytes());
        let tail_len_pos = list_data.len();
        list_data.extend_from_slice(&0u32.to_le_bytes());
        for &id in head {
            list_data.extend_from_slice(&id.to_le_bytes());
        }
        let tail_start = list_data.len();
        let mut prev = 0u32;
        for &id in &tail {
            put_varint(&mut list_data, (id - prev) as u64);
            prev = id;
        }
        let tail_bytes_len = (list_data.len() - tail_start) as u32;
        list_data[tail_len_pos..tail_len_pos + 4].copy_from_slice(&tail_bytes_len.to_le_bytes());
    }
    list_offsets.push(list_data.len() as u64);

    let header_len = 32usize;
    let keys_off = header_len;
    let offsets_off = keys_off + keys.len() * 8;
    let data_off = offsets_off + list_offsets.len() * 8;
    let mut out = Vec::with_capacity(data_off + list_data.len());
    out.extend_from_slice(&(keys.len() as u32).to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(&(keys_off as u64).to_le_bytes());
    out.extend_from_slice(&(offsets_off as u64).to_le_bytes());
    out.extend_from_slice(&(data_off as u64).to_le_bytes());
    for &k in &keys {
        out.extend_from_slice(&k.to_le_bytes());
    }
    for &off in &list_offsets {
        out.extend_from_slice(&off.to_le_bytes());
    }
    out.extend_from_slice(&list_data);
    out
}

#[inline]
fn cmp_rank(a: u32, b: u32, importance: &[u16], syms: &[String]) -> Ordering {
    let ia = importance.get(a as usize).copied().unwrap_or(0);
    let ib = importance.get(b as usize).copied().unwrap_or(0);
    ib.cmp(&ia)
        .then_with(|| syms[a as usize].len().cmp(&syms[b as usize].len()))
        .then_with(|| a.cmp(&b))
}

#[derive(Debug, Clone)]
pub struct PostingQueryResult {
    pub ids: Vec<u32>,
    pub total_count_estimate: u64,
    pub is_truncated: bool,
}

/// Zero-copy mmap view over `[S2]`.
pub struct WordIndexView<'a> {
    bytes: &'a [u8],
    tok_count: u32,
    dict: DictView<'a>,
    offsets_off: usize,
    data_off: usize,
}

impl<'a> WordIndexView<'a> {
    pub fn open(bytes: &'a [u8]) -> Result<Self, String> {
        if bytes.len() < 40 {
            return Err("[S2] word index section too short".to_string());
        }
        let tok_count = read_u32(bytes, 0);
        let dict_off = read_u64(bytes, 8) as usize;
        let dict_len = read_u64(bytes, 16) as usize;
        let offsets_off = read_u64(bytes, 24) as usize;
        let data_off = read_u64(bytes, 32) as usize;
        let dict = DictView::open(&bytes[dict_off..dict_off + dict_len])?;
        Ok(Self {
            bytes,
            tok_count,
            dict,
            offsets_off,
            data_off,
        })
    }

    pub fn token_count(&self) -> u32 {
        self.tok_count
    }

    fn read_posting_head_and_meta(&self, tok_id: u32) -> (&'a [u8], u32, usize, usize, u32, usize) {
        let lo = read_u64(self.bytes, self.offsets_off + tok_id as usize * 8) as usize;
        let hi = read_u64(self.bytes, self.offsets_off + (tok_id as usize + 1) * 8) as usize;
        let slice = &self.bytes[self.data_off + lo..self.data_off + hi];
        let total = read_u32(slice, 0);
        let head_len = read_u16(slice, 4) as usize;
        let flags = read_u16(slice, 6) as usize;
        let tail_count = read_u32(slice, 8);
        let tail_bytes_len = read_u32(slice, 12) as usize;
        (slice, total, head_len, flags, tail_count, tail_bytes_len)
    }

    fn read_head_ids(&self, slice: &[u8], head_len: usize, limit: usize, out: &mut Vec<u32>) {
        let take = head_len.min(limit);
        let base = 16usize;
        for i in 0..take {
            out.push(read_u32(slice, base + i * 4));
        }
    }

    fn read_all_ids(&self, slice: &[u8], head_len: usize, tail_count: u32, tail_bytes_len: usize, max_ids: usize) -> (Vec<u32>, bool) {
        let mut out = Vec::with_capacity((head_len + tail_count as usize).min(max_ids));
        let take_h = head_len.min(max_ids);
        let base = 16usize;
        for i in 0..take_h {
            out.push(read_u32(slice, base + i * 4));
        }
        let mut truncated = head_len > max_ids;
        if out.len() < max_ids && tail_count > 0 {
            let tail_slice = &slice[base + head_len * 4..base + head_len * 4 + tail_bytes_len];
            let mut pos = 0usize;
            let mut prev = 0u32;
            for _ in 0..tail_count {
                if out.len() >= max_ids {
                    truncated = true;
                    break;
                }
                let delta = read_varint(tail_slice, &mut pos) as u32;
                let id = prev + delta;
                out.push(id);
                prev = id;
            }
        }
        (out, truncated)
    }

    /// Queries one or more tokens (AND intersection for multi-token queries).
    /// Returns pre-ranked top-K head for single tokens in O(limit) without decoding tails!
    pub fn query_tokens(&self, tokens: &[String], limit: usize) -> PostingQueryResult {
        if tokens.is_empty() || limit == 0 {
            return PostingQueryResult {
                ids: Vec::new(),
                total_count_estimate: 0,
                is_truncated: false,
            };
        }
        let mut resolved = Vec::with_capacity(tokens.len());
        for t in tokens {
            let lower = t.to_ascii_lowercase();
            match self.dict.lookup(&lower) {
                Some(id) => {
                    let (_, total, _, _, _, _) = self.read_posting_head_and_meta(id);
                    resolved.push((id, total));
                }
                None => {
                    return PostingQueryResult {
                        ids: Vec::new(),
                        total_count_estimate: 0,
                        is_truncated: false,
                    };
                }
            }
        }

        // Single-token fast path: read straight from pre-sorted top-K head!
        if resolved.len() == 1 {
            let (tok_id, total) = resolved[0];
            let (slice, _, head_len, flags, tail_count, tail_bytes_len) =
                self.read_posting_head_and_meta(tok_id);
            let is_truncated = (flags & 1) != 0 || (total as usize > limit);
            if limit <= head_len {
                let mut ids = Vec::with_capacity(limit);
                self.read_head_ids(slice, head_len, limit, &mut ids);
                return PostingQueryResult {
                    ids,
                    total_count_estimate: total as u64,
                    is_truncated,
                };
            }
            let (ids, t_trunc) = self.read_all_ids(slice, head_len, tail_count, tail_bytes_len, limit);
            return PostingQueryResult {
                ids,
                total_count_estimate: total as u64,
                is_truncated: is_truncated || t_trunc,
            };
        }

        // Multi-token AND: start from rarest token, intersect bounded candidate set.
        resolved.sort_unstable_by_key(|&(_, total)| total);
        let max_scan = 20_000usize;
        let (first_id, first_total) = resolved[0];
        let (fs, _, fh, ff, ftc, ftbl) = self.read_posting_head_and_meta(first_id);
        let (mut cand, mut truncated) = self.read_all_ids(fs, fh, ftc, ftbl, max_scan);
        if (ff & 1) != 0 || (first_total as usize > max_scan) {
            truncated = true;
        }
        cand.sort_unstable();

        for &(tid, total) in &resolved[1..] {
            let (s, _, h, f, tc, tbl) = self.read_posting_head_and_meta(tid);
            let (other, o_trunc) = self.read_all_ids(s, h, tc, tbl, max_scan);
            if (f & 1) != 0 || (total as usize > max_scan) || o_trunc {
                truncated = true;
            }
            let mut other_sorted = other;
            other_sorted.sort_unstable();
            let mut next = Vec::with_capacity(cand.len().min(other_sorted.len()));
            let mut i = 0usize;
            let mut j = 0usize;
            while i < cand.len() && j < other_sorted.len() {
                match cand[i].cmp(&other_sorted[j]) {
                    Ordering::Less => i += 1,
                    Ordering::Greater => j += 1,
                    Ordering::Equal => {
                        next.push(cand[i]);
                        i += 1;
                        j += 1;
                    }
                }
            }
            cand = next;
            if cand.is_empty() {
                break;
            }
        }

        let est = if truncated {
            (cand.len() as u64).max(first_total as u64 / 4)
        } else {
            cand.len() as u64
        };
        if cand.len() > limit {
            cand.truncate(limit);
        }
        PostingQueryResult {
            ids: cand,
            total_count_estimate: est,
            is_truncated: truncated,
        }
    }
}

/// Zero-copy mmap view over `[S3]` optional bounded trigram accelerator.
pub struct TrigramIndexView<'a> {
    bytes: &'a [u8],
    gram_count: usize,
    keys_off: usize,
    offsets_off: usize,
    data_off: usize,
}

impl<'a> TrigramIndexView<'a> {
    pub fn open(bytes: &'a [u8]) -> Result<Self, String> {
        if bytes.len() < 32 {
            return Err("[S3] trigram index section too short".to_string());
        }
        let gram_count = read_u32(bytes, 0) as usize;
        let keys_off = read_u64(bytes, 8) as usize;
        let offsets_off = read_u64(bytes, 16) as usize;
        let data_off = read_u64(bytes, 24) as usize;
        Ok(Self {
            bytes,
            gram_count,
            keys_off,
            offsets_off,
            data_off,
        })
    }

    pub fn gram_count(&self) -> usize {
        self.gram_count
    }

    fn find_gram(&self, key: u64) -> Option<usize> {
        let mut lo = 0usize;
        let mut hi = self.gram_count;
        while lo < hi {
            let mid = lo + (hi - lo) / 2;
            let k = read_u64(self.bytes, self.keys_off + mid * 8);
            match k.cmp(&key) {
                Ordering::Less => lo = mid + 1,
                Ordering::Greater => hi = mid,
                Ordering::Equal => return Some(mid),
            }
        }
        None
    }

    /// Bounded substring lookup for queries of length >= 3.
    /// Reads pre-ranked top-K posting heads directly so even high-skew trigrams like `"ing"`
    /// (13.6% selectivity!) return in sub-millisecond time with explicit `totalCountEstimate`
    /// and `isTruncated`.
    pub fn query_substring(
        &self,
        needle: &str,
        dict: &DictView<'_>,
        limit: usize,
    ) -> PostingQueryResult {
        if limit == 0 {
            return PostingQueryResult {
                ids: Vec::new(),
                total_count_estimate: 0,
                is_truncated: false,
            };
        }
        let lower = needle.to_ascii_lowercase();
        let grams = extract_trigrams_lower(&lower);
        if grams.is_empty() {
            return PostingQueryResult {
                ids: Vec::new(),
                total_count_estimate: 0,
                is_truncated: false,
            };
        }

        // Resolve rarest trigram first.
        let mut rarest: Option<(usize, u32)> = None;
        for g in &grams {
            let Some(idx) = self.find_gram(*g) else {
                return PostingQueryResult {
                    ids: Vec::new(),
                    total_count_estimate: 0,
                    is_truncated: false,
                };
            };
            let off = read_u64(self.bytes, self.offsets_off + idx * 8) as usize;
            let total = read_u32(self.bytes, self.data_off + off);
            match rarest {
                None => rarest = Some((idx, total)),
                Some((_, best_total)) if total < best_total => rarest = Some((idx, total)),
                _ => {}
            }
        }

        let (idx, total) = rarest.unwrap();
        let lo = read_u64(self.bytes, self.offsets_off + idx * 8) as usize;
        let hi = read_u64(self.bytes, self.offsets_off + (idx + 1) * 8) as usize;
        let slice = &self.bytes[self.data_off + lo..self.data_off + hi];
        let head_len = read_u16(slice, 4) as usize;
        let flags = read_u16(slice, 6);
        let tail_count = read_u32(slice, 8);
        let tail_bytes_len = read_u32(slice, 12) as usize;

        // Verify top-K head entries against exact substring; scan bounded tail only if needed.
        let mut hits = Vec::with_capacity(limit);
        let mut buf = Vec::with_capacity(64);
        let mut seen_truncated = (flags & 1) != 0;
        let max_verify = (limit * 8).max(TRIGRAM_HEAD_K).min(2048);
        let mut verified = 0usize;

        for i in 0..head_len {
            let id = read_u32(slice, 16 + i * 4);
            if let Some(s) = dict.read_into(id, &mut buf) {
                if s.to_ascii_lowercase().contains(&lower) {
                    hits.push(id);
                    if hits.len() >= limit {
                        return PostingQueryResult {
                            ids: hits,
                            total_count_estimate: total as u64,
                            is_truncated: total as usize > limit || seen_truncated,
                        };
                    }
                }
            }
            verified += 1;
        }

        if hits.len() < limit && tail_count > 0 && verified < max_verify {
            let tail_slice = &slice[16 + head_len * 4..16 + head_len * 4 + tail_bytes_len];
            let mut pos = 0usize;
            let mut prev = 0u32;
            for _ in 0..tail_count {
                if verified >= max_verify {
                    seen_truncated = true;
                    break;
                }
                let delta = read_varint(tail_slice, &mut pos) as u32;
                let id = prev + delta;
                prev = id;
                verified += 1;
                if let Some(s) = dict.read_into(id, &mut buf) {
                    if s.to_ascii_lowercase().contains(&lower) {
                        hits.push(id);
                        if hits.len() >= limit {
                            return PostingQueryResult {
                                ids: hits,
                                total_count_estimate: total as u64,
                                is_truncated: true,
                            };
                        }
                    }
                }
            }
        }

        if verified >= max_verify && (total as usize > verified) {
            seen_truncated = true;
        }
        let est = if grams.len() == 1 && !seen_truncated {
            hits.len() as u64
        } else if seen_truncated {
            total as u64
        } else {
            hits.len() as u64
        };
        PostingQueryResult {
            ids: hits,
            total_count_estimate: est,
            is_truncated: seen_truncated,
        }
    }

    pub fn estimated_count_for_trigram(&self, gram: &str) -> u32 {
        let Some(k) = encode_trigram_key(gram) else {
            return 0;
        };
        let Some(idx) = self.find_gram(k) else {
            return 0;
        };
        let off = read_u64(self.bytes, self.offsets_off + idx * 8) as usize;
        read_u32(self.bytes, self.data_off + off)
    }
}
