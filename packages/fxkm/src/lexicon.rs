//! `[S5]` Bidirectional Lexicon CSR:
//! - `token -> entries` sorted by `(weight_q8 DESC, grade ASC, seq ASC)`
//! - `concept -> entries`
//! - compact entry records + packed UTF-8 surface forms.

use std::collections::HashMap;

use crate::dict::{build_dict_section, DictView};
use crate::format::{
    cmp_symbol_order, read_u32, read_u64, tokenize_lowercase, EvidenceGrade, KnowledgeLayer,
    PartOfSpeech, Polarity,
};

#[derive(Debug, Clone)]
pub struct LexiconBuildRecord {
    pub seq: u32,
    pub concept_id: u32,
    pub surface_forms: Vec<String>,
    pub polarity: Polarity,
    pub pos: Option<PartOfSpeech>,
    pub layer: KnowledgeLayer,
    pub grade: EvidenceGrade,
    pub weight_q8: u8, // 0..=255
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

/// Entry fixed metadata layout: 16 bytes
/// `[concept_id: u32][str_off: u32][str_len: u32][polarity: u8][pos: u8][layer_grade: u8][weight_q8: u8]`
/// Wait: `str_off` as `u64` supports >4 GB lexicon blobs at 1B scale! Use 20 bytes/entry:
/// `[concept_id: u32][str_off: u64][str_len: u32][polarity: u8][pos: u8][layer:2|grade:3: u8][weight_q8: u8]`
const ENTRY_SIZE: usize = 20;

pub fn build_lexicon_section(sym_count: usize, entries: &[LexiconBuildRecord]) -> Vec<u8> {
    let lex_count = entries.len();
    let mut entry_blobs = Vec::with_capacity(lex_count * 24);
    let mut entry_meta: Vec<(u32, u64, u32, u8, u8, u8, u8)> = Vec::with_capacity(lex_count);

    let mut tok_map: HashMap<String, Vec<u32>> = HashMap::new();
    let mut concept_counts = vec![0u32; sym_count + 1];

    for e in entries {
        let str_off = entry_blobs.len() as u64;
        // Pack surface_forms, negates, synonyms compactly:
        // [sf_count: u16][neg_count: u16][syn_count: u16] followed by [len: u16][utf8...] strings.
        entry_blobs.extend_from_slice(&(e.surface_forms.len().min(u16::MAX as usize) as u16).to_le_bytes());
        entry_blobs.extend_from_slice(&(e.negates.len().min(u16::MAX as usize) as u16).to_le_bytes());
        entry_blobs.extend_from_slice(&(e.synonyms.len().min(u16::MAX as usize) as u16).to_le_bytes());
        for list in [&e.surface_forms, &e.negates, &e.synonyms] {
            for s in list {
                let b = s.as_bytes();
                let l = b.len().min(u16::MAX as usize);
                entry_blobs.extend_from_slice(&(l as u16).to_le_bytes());
                entry_blobs.extend_from_slice(&b[..l]);
            }
        }
        let str_len = (entry_blobs.len() as u64 - str_off) as u32;
        let lg = (e.layer as u8 & 0x03) | ((e.grade as u8 & 0x07) << 2);
        let pos_b = e.pos.map(|p| p as u8).unwrap_or(255);
        entry_meta.push((
            e.concept_id,
            str_off,
            str_len,
            e.polarity as u8,
            pos_b,
            lg,
            e.weight_q8,
        ));

        if (e.concept_id as usize) < sym_count {
            concept_counts[e.concept_id as usize + 1] += 1;
        }
        let mut seen_toks = Vec::new();
        for sf in e.surface_forms.iter().chain(e.synonyms.iter()) {
            for tok in tokenize_lowercase(sf) {
                if !seen_toks.contains(&tok) {
                    seen_toks.push(tok);
                }
            }
        }
        for tok in seen_toks {
            tok_map.entry(tok).or_default().push(e.seq);
        }
    }

    // Concept -> entries CSR
    let mut concept_indptr = vec![0u32; sym_count + 1];
    for i in 0..sym_count {
        concept_indptr[i + 1] = concept_indptr[i] + concept_counts[i + 1];
    }
    let mut concept_entries = vec![0u32; concept_indptr[sym_count] as usize];
    let mut c_cursor = concept_indptr[..sym_count].to_vec();
    for e in entries {
        let cid = e.concept_id as usize;
        if cid < sym_count {
            concept_entries[c_cursor[cid] as usize] = e.seq;
            c_cursor[cid] += 1;
        }
    }

    // Token -> entries CSR sorted by (weight_q8 DESC, grade ASC, seq ASC)
    let mut tokens: Vec<String> = tok_map.keys().cloned().collect();
    tokens.sort_unstable_by(|a, b| cmp_symbol_order(a, b));
    let tok_dict = build_dict_section(&tokens);
    let mut tok_indptr = Vec::with_capacity(tokens.len() + 1);
    let mut tok_postings = Vec::with_capacity(lex_count * 2);
    for tok in &tokens {
        tok_indptr.push(tok_postings.len() as u32);
        let mut seqs = tok_map.remove(tok).unwrap_or_default();
        seqs.sort_unstable_by(|&a, &b| {
            let ea = &entries[a as usize];
            let eb = &entries[b as usize];
            eb.weight_q8
                .cmp(&ea.weight_q8)
                .then_with(|| (ea.grade as u8).cmp(&(eb.grade as u8)))
                .then_with(|| a.cmp(&b))
        });
        tok_postings.extend_from_slice(&seqs);
    }
    tok_indptr.push(tok_postings.len() as u32);

    // Header (88 bytes)
    let hdr_len = 88usize;
    let entry_meta_off = hdr_len;
    let entry_blobs_off = entry_meta_off + lex_count * ENTRY_SIZE;
    let concept_indptr_off = (entry_blobs_off + entry_blobs.len() + 3) & !3;
    let concept_entries_off = concept_indptr_off + concept_indptr.len() * 4;
    let tok_dict_off = (concept_entries_off + concept_entries.len() * 4 + 7) & !7;
    let tok_indptr_off = (tok_dict_off + tok_dict.len() + 3) & !3;
    let tok_postings_off = tok_indptr_off + tok_indptr.len() * 4;
    let total_len = tok_postings_off + tok_postings.len() * 4;

    let mut out = Vec::with_capacity(total_len);
    out.extend_from_slice(&(sym_count as u32).to_le_bytes());
    out.extend_from_slice(&(lex_count as u32).to_le_bytes());
    out.extend_from_slice(&(tokens.len() as u32).to_le_bytes());
    out.extend_from_slice(&(tok_dict.len() as u32).to_le_bytes());
    for &off in &[
        entry_meta_off,
        entry_blobs_off,
        concept_indptr_off,
        concept_entries_off,
        tok_dict_off,
        tok_indptr_off,
        tok_postings_off,
    ] {
        out.extend_from_slice(&(off as u64).to_le_bytes());
    }
    // 16 + 7*8 = 72 bytes; pad to 88 bytes
    while out.len() < hdr_len {
        out.push(0);
    }

    for &(cid, soff, slen, pol, pos, lg, w) in &entry_meta {
        out.extend_from_slice(&cid.to_le_bytes());
        out.extend_from_slice(&soff.to_le_bytes());
        out.extend_from_slice(&slen.to_le_bytes());
        out.push(pol);
        out.push(pos);
        out.push(lg);
        out.push(w);
    }
    out.extend_from_slice(&entry_blobs);
    while out.len() < concept_indptr_off {
        out.push(0);
    }
    for &v in &concept_indptr {
        out.extend_from_slice(&v.to_le_bytes());
    }
    for &v in &concept_entries {
        out.extend_from_slice(&v.to_le_bytes());
    }
    while out.len() < tok_dict_off {
        out.push(0);
    }
    out.extend_from_slice(&tok_dict);
    while out.len() < tok_indptr_off {
        out.push(0);
    }
    for &v in &tok_indptr {
        out.extend_from_slice(&v.to_le_bytes());
    }
    for &v in &tok_postings {
        out.extend_from_slice(&v.to_le_bytes());
    }
    out
}

pub struct LexiconView<'a> {
    bytes: &'a [u8],
    sym_count: u32,
    lex_count: u32,
    entry_meta_off: usize,
    entry_blobs_off: usize,
    concept_indptr_off: usize,
    concept_entries_off: usize,
    tok_dict: DictView<'a>,
    tok_indptr_off: usize,
    tok_postings_off: usize,
}

impl<'a> LexiconView<'a> {
    pub fn open(bytes: &'a [u8]) -> Result<Self, String> {
        if bytes.len() < 88 {
            return Err("[S5] lexicon section too short".to_string());
        }
        let sym_count = read_u32(bytes, 0);
        let lex_count = read_u32(bytes, 4);
        let tok_dict_len = read_u32(bytes, 12) as usize;
        let o = |i: usize| read_u64(bytes, 16 + i * 8) as usize;
        let tok_dict_off = o(4);
        let tok_dict = DictView::open(&bytes[tok_dict_off..tok_dict_off + tok_dict_len])?;
        Ok(Self {
            bytes,
            sym_count,
            lex_count,
            entry_meta_off: o(0),
            entry_blobs_off: o(1),
            concept_indptr_off: o(2),
            concept_entries_off: o(3),
            tok_dict,
            tok_indptr_off: o(5),
            tok_postings_off: o(6),
        })
    }

    pub fn lex_count(&self) -> u32 {
        self.lex_count
    }

    pub fn get_by_seq(&self, seq: u32) -> Option<LexiconHit> {
        if seq >= self.lex_count {
            return None;
        }
        let base = self.entry_meta_off + seq as usize * ENTRY_SIZE;
        let concept_id = read_u32(self.bytes, base);
        let str_off = read_u64(self.bytes, base + 4) as usize;
        let str_len = read_u32(self.bytes, base + 12) as usize;
        let polarity = Polarity::from_u8(self.bytes[base + 16]);
        let pos = PartOfSpeech::from_u8(self.bytes[base + 17]);
        let lg = self.bytes[base + 18];
        let layer = KnowledgeLayer::from_u8(lg & 0x03);
        let grade = EvidenceGrade::from_u8((lg >> 2) & 0x07);
        let weight_q8 = self.bytes[base + 19];

        let blob = &self.bytes[self.entry_blobs_off + str_off..self.entry_blobs_off + str_off + str_len];
        let sf_cnt = u16::from_le_bytes([blob[0], blob[1]]) as usize;
        let neg_cnt = u16::from_le_bytes([blob[2], blob[3]]) as usize;
        let syn_cnt = u16::from_le_bytes([blob[4], blob[5]]) as usize;
        let mut cursor = 6usize;
        let read_list = |c: &mut usize, count: usize| -> Vec<String> {
            let mut v = Vec::with_capacity(count);
            for _ in 0..count {
                let l = u16::from_le_bytes([blob[*c], blob[*c + 1]]) as usize;
                *c += 2;
                let s = std::str::from_utf8(&blob[*c..*c + l])
                    .unwrap_or("")
                    .to_owned();
                *c += l;
                v.push(s);
            }
            v
        };
        let surface_forms = read_list(&mut cursor, sf_cnt);
        let negates = read_list(&mut cursor, neg_cnt);
        let synonyms = read_list(&mut cursor, syn_cnt);
        Some(LexiconHit {
            seq,
            concept_id,
            polarity,
            pos,
            layer,
            grade,
            weight_q8,
            surface_forms,
            negates,
            synonyms,
        })
    }

    pub fn lookup_by_token(&self, token: &str, limit: usize) -> Vec<LexiconHit> {
        let lower = token.to_ascii_lowercase();
        let Some(tok_id) = self.tok_dict.lookup(&lower) else {
            return Vec::new();
        };
        let lo = read_u32(self.bytes, self.tok_indptr_off + tok_id as usize * 4) as usize;
        let hi = read_u32(self.bytes, self.tok_indptr_off + (tok_id as usize + 1) * 4) as usize;
        let take = (hi - lo).min(limit);
        let mut out = Vec::with_capacity(take);
        for i in lo..lo + take {
            let seq = read_u32(self.bytes, self.tok_postings_off + i * 4);
            if let Some(hit) = self.get_by_seq(seq) {
                out.push(hit);
            }
        }
        out
    }

    pub fn lookup_by_concept(&self, concept_id: u32, limit: usize) -> Vec<LexiconHit> {
        if concept_id >= self.sym_count || limit == 0 {
            return Vec::new();
        }
        let lo = read_u32(self.bytes, self.concept_indptr_off + concept_id as usize * 4) as usize;
        let hi = read_u32(self.bytes, self.concept_indptr_off + (concept_id as usize + 1) * 4) as usize;
        let take = (hi - lo).min(limit);
        let mut out = Vec::with_capacity(take);
        for i in lo..lo + take {
            let seq = read_u32(self.bytes, self.concept_entries_off + i * 4);
            if let Some(hit) = self.get_by_seq(seq) {
                out.push(hit);
            }
        }
        out
    }
}
