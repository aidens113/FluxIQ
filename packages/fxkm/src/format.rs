//! Binary format constants, contract enums, header/directory/trailer structs,
//! deterministic hashing, and packed metadata helpers for `.fxkm` v2 files.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

pub const FXKM_MAGIC: [u8; 4] = *b"FXKM";
pub const FXKM_TRAILER_MAGIC: [u8; 4] = *b"MKXF";
pub const FXKM_FORMAT_VERSION: u16 = 2;
pub const FXKM_PAGE_ALIGN: usize = 4096;
pub const FXKM_HEADER_SIZE: usize = 64;
pub const FXKM_DIR_HEADER_SIZE: usize = 64;
pub const FXKM_DIR_ENTRY_SIZE: usize = 40;
pub const FXKM_TRAILER_SIZE: usize = 16;

pub const FLAG_HAS_TRIGRAM: u8 = 1 << 0;
pub const FLAG_HAS_PROVENANCE: u8 = 1 << 1;
pub const FLAG_CYCLES_QUARANTINED: u8 = 1 << 2;

pub const SECTION_DICT: u32 = 1; // [S1] Front-coded symbol dictionary + partitioned CHD MPHF
pub const SECTION_WORD_INDEX: u32 = 2; // [S2] Word-token inverted index (top-K head + varint tail)
pub const SECTION_TRIGRAM_INDEX: u32 = 3; // [S3] Optional bounded trigram index
pub const SECTION_FACTS_CSR: u32 = 4; // [S4] Bidirectional Fact CSR + extras + sparse pred index
pub const SECTION_LEXICON_CSR: u32 = 5; // [S5] Bidirectional Lexicon CSR + surface strings
pub const SECTION_RULES: u32 = 6; // [S6] Rules & role-split trigger index
pub const SECTION_TAXONOMY: u32 = 7; // [S7] Tarjan SCC + Euler tour + top-256 bitset + BFL-128
pub const SECTION_SUMMARY: u32 = 8; // [S8] concept_summary[symId] + landmark_snapshot
pub const SECTION_PROVENANCE: u32 = 9; // [S9] zstd 64 KB cold provenance frames (typed IDs only)
pub const SECTION_FILTERS: u32 = 10; // [S10] Optional skip filters (T0-Pred + T0-Hot + T1-All Fuse8)
pub const FXKM_MAX_SECTION_KIND: usize = 10;

pub const NONE_U32: u32 = u32::MAX;
pub const TOP_K_HEAD: usize = 256;
pub const TRIGRAM_HEAD_K: usize = 256;
pub const TRIGRAM_MAX_TAIL: usize = 200_000;
pub const DICT_BLOCK_SIZE: usize = 32;
pub const PROVENANCE_FRAME_TARGET_BYTES: usize = 64 * 1024;

/// Matches `KnowledgeLayer` in `@fluxiq/contracts/connections`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[repr(u8)]
pub enum KnowledgeLayer {
    L1Global = 0,
    L2Environment = 1,
    L2_5Workspace = 2,
    L3Task = 3,
}

impl KnowledgeLayer {
    pub fn from_u8(v: u8) -> Self {
        match v & 0x03 {
            0 => Self::L1Global,
            1 => Self::L2Environment,
            2 => Self::L2_5Workspace,
            _ => Self::L3Task,
        }
    }

    pub fn from_str_name(s: &str) -> Result<Self, String> {
        match s {
            "l1_global" => Ok(Self::L1Global),
            "l2_environment" => Ok(Self::L2Environment),
            "l2_5_workspace" => Ok(Self::L2_5Workspace),
            "l3_task" => Ok(Self::L3Task),
            other => Err(format!("Unknown knowledge layer: {other}")),
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::L1Global => "l1_global",
            Self::L2Environment => "l2_environment",
            Self::L2_5Workspace => "l2_5_workspace",
            Self::L3Task => "l3_task",
        }
    }

    pub fn id_prefix(self) -> &'static str {
        match self {
            Self::L1Global => "l1",
            Self::L2Environment => "l2",
            Self::L2_5Workspace => "l2_5",
            Self::L3Task => "l3",
        }
    }

    /// Higher precedence wins in `L3 > L2.5 > L2 > L1`.
    pub fn precedence(self) -> u8 {
        self as u8
    }
}

/// Matches `EvidenceGrade` in `@fluxiq/contracts/connections`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[repr(u8)]
pub enum EvidenceGrade {
    ObservedFact = 0,
    Promoted = 1,
    Validated = 2,
    Corroborated = 3,
    Hypothesis = 4,
    LinguisticHypothesis = 5,
    NeedsRefinement = 6,
    Refuted = 7,
}

impl EvidenceGrade {
    pub fn from_u8(v: u8) -> Self {
        match v & 0x07 {
            0 => Self::ObservedFact,
            1 => Self::Promoted,
            2 => Self::Validated,
            3 => Self::Corroborated,
            4 => Self::Hypothesis,
            5 => Self::LinguisticHypothesis,
            6 => Self::NeedsRefinement,
            _ => Self::Refuted,
        }
    }

    pub fn from_str_name(s: &str) -> Result<Self, String> {
        match s {
            "observed_fact" => Ok(Self::ObservedFact),
            "promoted" => Ok(Self::Promoted),
            "validated" => Ok(Self::Validated),
            "corroborated" => Ok(Self::Corroborated),
            "hypothesis" => Ok(Self::Hypothesis),
            "linguistic_hypothesis" => Ok(Self::LinguisticHypothesis),
            "needs_refinement" => Ok(Self::NeedsRefinement),
            "refuted" => Ok(Self::Refuted),
            other => Err(format!("Unknown evidence grade: {other}")),
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::ObservedFact => "observed_fact",
            Self::Promoted => "promoted",
            Self::Validated => "validated",
            Self::Corroborated => "corroborated",
            Self::Hypothesis => "hypothesis",
            Self::LinguisticHypothesis => "linguistic_hypothesis",
            Self::NeedsRefinement => "needs_refinement",
            Self::Refuted => "refuted",
        }
    }

    /// Higher bonus means stronger evidence (0..=7).
    pub fn strength_bonus(self) -> u16 {
        7u16.saturating_sub(self as u16)
    }
}

/// Matches `TruthValue` in `@fluxiq/contracts/connections`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[repr(u8)]
pub enum TruthValue {
    True = 0,
    False = 1,
    Unknown = 2,
}

impl TruthValue {
    pub fn from_u8(v: u8) -> Self {
        match v & 0x03 {
            0 => Self::True,
            1 => Self::False,
            _ => Self::Unknown,
        }
    }

    pub fn from_str_name(s: &str) -> Result<Self, String> {
        match s {
            "true" => Ok(Self::True),
            "false" => Ok(Self::False),
            "unknown" => Ok(Self::Unknown),
            other => Err(format!("Unknown truth value: {other}")),
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::True => "true",
            Self::False => "false",
            Self::Unknown => "unknown",
        }
    }
}

/// Matches `Polarity` in `@fluxiq/contracts/connections`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[repr(u8)]
pub enum Polarity {
    Positive = 0,
    Negative = 1,
    Neutral = 2,
}

impl Polarity {
    pub fn from_u8(v: u8) -> Self {
        match v & 0x03 {
            0 => Self::Positive,
            1 => Self::Negative,
            _ => Self::Neutral,
        }
    }

    pub fn from_str_name(s: &str) -> Result<Self, String> {
        match s {
            "positive" => Ok(Self::Positive),
            "negative" => Ok(Self::Negative),
            "neutral" => Ok(Self::Neutral),
            other => Err(format!("Unknown polarity: {other}")),
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Positive => "positive",
            Self::Negative => "negative",
            Self::Neutral => "neutral",
        }
    }
}

/// Matches `LexiconPartOfSpeech` in `@fluxiq/contracts/connections`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[repr(u8)]
pub enum PartOfSpeech {
    Verb = 0,
    Noun = 1,
    Adjective = 2,
    Adverb = 3,
    Phrase = 4,
    Symbol = 5,
}

impl PartOfSpeech {
    pub fn from_u8(v: u8) -> Option<Self> {
        match v {
            0 => Some(Self::Verb),
            1 => Some(Self::Noun),
            2 => Some(Self::Adjective),
            3 => Some(Self::Adverb),
            4 => Some(Self::Phrase),
            5 => Some(Self::Symbol),
            _ => None,
        }
    }

    pub fn from_str_name(s: &str) -> Result<Self, String> {
        match s {
            "verb" => Ok(Self::Verb),
            "noun" => Ok(Self::Noun),
            "adjective" => Ok(Self::Adjective),
            "adverb" => Ok(Self::Adverb),
            "phrase" => Ok(Self::Phrase),
            "symbol" => Ok(Self::Symbol),
            other => Err(format!("Unknown part of speech: {other}")),
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Verb => "verb",
            Self::Noun => "noun",
            Self::Adjective => "adjective",
            Self::Adverb => "adverb",
            Self::Phrase => "phrase",
            Self::Symbol => "symbol",
        }
    }
}

/// Matches `ConnectionRule["kind"]` in `@fluxiq/contracts/connections`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[repr(u8)]
pub enum RuleKind {
    Fact = 0,
    Transition = 1,
    Method = 2,
}

impl RuleKind {
    pub fn from_u8(v: u8) -> Self {
        match v {
            0 => Self::Fact,
            1 => Self::Transition,
            _ => Self::Method,
        }
    }

    pub fn from_str_name(s: &str) -> Result<Self, String> {
        match s {
            "fact" => Ok(Self::Fact),
            "transition" => Ok(Self::Transition),
            "method" => Ok(Self::Method),
            other => Err(format!("Unknown rule kind: {other}")),
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Fact => "fact",
            Self::Transition => "transition",
            Self::Method => "method",
        }
    }
}

/// Inline packed fact meta byte: `layer:2 | grade:3 | truth:2 | hasExtra:1`.
#[inline]
pub fn pack_fact_meta(
    layer: KnowledgeLayer,
    grade: EvidenceGrade,
    truth: TruthValue,
    has_extra: bool,
) -> u8 {
    (layer as u8 & 0x03)
        | ((grade as u8 & 0x07) << 2)
        | ((truth as u8 & 0x03) << 5)
        | if has_extra { 0x80 } else { 0 }
}

#[inline]
pub fn unpack_fact_meta(b: u8) -> (KnowledgeLayer, EvidenceGrade, TruthValue, bool) {
    (
        KnowledgeLayer::from_u8(b & 0x03),
        EvidenceGrade::from_u8((b >> 2) & 0x07),
        TruthValue::from_u8((b >> 5) & 0x03),
        (b & 0x80) != 0,
    )
}

/// Canonical typed ID formatting (no legacy string-ID reverse lookup table).
#[inline]
pub fn format_typed_id(layer: KnowledgeLayer, kind: RecordKind, seq: u32) -> String {
    let k = match kind {
        RecordKind::Fact => 'f',
        RecordKind::Lexicon => 'l',
        RecordKind::Rule => 'r',
    };
    format!("{}:{}:{}", layer.id_prefix(), k, seq)
}

#[inline]
pub fn format_concept_id(concept: &str) -> String {
    format!("concept:{concept}")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[repr(u8)]
pub enum RecordKind {
    Fact = 0,
    Lexicon = 1,
    Rule = 2,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ParsedTypedId {
    Concept(String),
    Record {
        layer: KnowledgeLayer,
        kind: RecordKind,
        seq: u32,
    },
}

pub fn parse_typed_id(raw: &str) -> Option<ParsedTypedId> {
    if let Some(c) = raw.strip_prefix("concept:") {
        if !c.is_empty() {
            return Some(ParsedTypedId::Concept(c.to_string()));
        }
        return None;
    }
    let mut parts = raw.split(':');
    let layer_s = parts.next()?;
    let kind_s = parts.next()?;
    let seq_s = parts.next()?;
    if parts.next().is_some() {
        return None;
    }
    let layer = match layer_s {
        "l1" | "l1_global" => KnowledgeLayer::L1Global,
        "l2" | "l2_environment" => KnowledgeLayer::L2Environment,
        "l2_5" | "l2_5_workspace" => KnowledgeLayer::L2_5Workspace,
        "l3" | "l3_task" => KnowledgeLayer::L3Task,
        _ => return None,
    };
    let kind = match kind_s {
        "f" => RecordKind::Fact,
        "l" => RecordKind::Lexicon,
        "r" => RecordKind::Rule,
        _ => return None,
    };
    let seq = seq_s.parse::<u32>().ok()?;
    Some(ParsedTypedId::Record { layer, kind, seq })
}

#[derive(Debug, Clone, Copy)]
pub struct FxkmHeader {
    pub format_version: u16,
    pub layer: KnowledgeLayer,
    pub flags: u8,
    pub digest_prefix: [u8; 16],
    pub sym_count: u32,
    pub fact_count: u32,
    pub lex_count: u32,
    pub rule_count: u32,
    pub section_dir_offset: u64,
    pub section_count: u32,
    pub sym_id_width: u8,
}

impl FxkmHeader {
    pub fn encode(&self) -> [u8; FXKM_HEADER_SIZE] {
        let mut buf = [0u8; FXKM_HEADER_SIZE];
        buf[0..4].copy_from_slice(&FXKM_MAGIC);
        buf[4..6].copy_from_slice(&self.format_version.to_le_bytes());
        buf[6] = self.layer as u8;
        buf[7] = self.flags;
        buf[8..16].copy_from_slice(&self.digest_prefix[0..8]);
        buf[16..20].copy_from_slice(&self.sym_count.to_le_bytes());
        buf[20..24].copy_from_slice(&self.fact_count.to_le_bytes());
        buf[24..28].copy_from_slice(&self.lex_count.to_le_bytes());
        buf[28..32].copy_from_slice(&self.rule_count.to_le_bytes());
        buf[32..40].copy_from_slice(&self.section_dir_offset.to_le_bytes());
        buf[40..44].copy_from_slice(&self.section_count.to_le_bytes());
        buf[44..52].copy_from_slice(&self.digest_prefix[8..16]);
        buf[52] = self.sym_id_width;
        let crc = crc32c::crc32c(&buf[0..60]);
        buf[60..64].copy_from_slice(&crc.to_le_bytes());
        buf
    }

    pub fn decode(bytes: &[u8]) -> Result<Self, String> {
        if bytes.len() < FXKM_HEADER_SIZE {
            return Err("FXKM file shorter than 64-byte header".to_string());
        }
        if bytes[0..4] != FXKM_MAGIC {
            return Err("Invalid FXKM header magic".to_string());
        }
        let expected_crc = read_u32(bytes, 60);
        let actual_crc = crc32c::crc32c(&bytes[0..60]);
        if expected_crc != actual_crc {
            return Err(format!(
                "FXKM header CRC32C mismatch: expected {expected_crc:#x}, got {actual_crc:#x}"
            ));
        }
        let format_version = read_u16(bytes, 4);
        if format_version != FXKM_FORMAT_VERSION {
            return Err(format!(
                "Unsupported FXKM format version {format_version}; expected {FXKM_FORMAT_VERSION}. Rebuild the .fxkm file."
            ));
        }
        let mut digest_prefix = [0u8; 16];
        digest_prefix[0..8].copy_from_slice(&bytes[8..16]);
        digest_prefix[8..16].copy_from_slice(&bytes[44..52]);
        Ok(Self {
            format_version,
            layer: KnowledgeLayer::from_u8(bytes[6]),
            flags: bytes[7],
            digest_prefix,
            sym_count: read_u32(bytes, 16),
            fact_count: read_u32(bytes, 20),
            lex_count: read_u32(bytes, 24),
            rule_count: read_u32(bytes, 28),
            section_dir_offset: read_u64(bytes, 32),
            section_count: read_u32(bytes, 40),
            sym_id_width: bytes[52],
        })
    }
}

#[derive(Debug, Clone, Copy)]
pub struct SectionDirEntry {
    pub kind: u32,
    pub flags: u32,
    pub offset: u64,
    pub len: u64,
    pub uncompressed_len: u64,
    pub crc32c: u32,
}

impl SectionDirEntry {
    pub fn encode(&self) -> [u8; FXKM_DIR_ENTRY_SIZE] {
        let mut buf = [0u8; FXKM_DIR_ENTRY_SIZE];
        buf[0..4].copy_from_slice(&self.kind.to_le_bytes());
        buf[4..8].copy_from_slice(&self.flags.to_le_bytes());
        buf[8..16].copy_from_slice(&self.offset.to_le_bytes());
        buf[16..24].copy_from_slice(&self.len.to_le_bytes());
        buf[24..32].copy_from_slice(&self.uncompressed_len.to_le_bytes());
        buf[32..36].copy_from_slice(&self.crc32c.to_le_bytes());
        buf
    }

    pub fn decode(bytes: &[u8]) -> Self {
        Self {
            kind: read_u32(bytes, 0),
            flags: read_u32(bytes, 4),
            offset: read_u64(bytes, 8),
            len: read_u64(bytes, 16),
            uncompressed_len: read_u64(bytes, 24),
            crc32c: read_u32(bytes, 32),
        }
    }
}

#[inline]
pub fn align_up(value: usize, align: usize) -> usize {
    (value + align - 1) & !(align - 1)
}

#[inline]
pub fn align_up_u64(value: u64, align: u64) -> u64 {
    (value + align - 1) & !(align - 1)
}

#[inline]
pub fn read_u16(buf: &[u8], off: usize) -> u16 {
    u16::from_le_bytes([buf[off], buf[off + 1]])
}

#[inline]
pub fn read_u32(buf: &[u8], off: usize) -> u32 {
    u32::from_le_bytes([buf[off], buf[off + 1], buf[off + 2], buf[off + 3]])
}

#[inline]
pub fn read_u64(buf: &[u8], off: usize) -> u64 {
    u64::from_le_bytes([
        buf[off],
        buf[off + 1],
        buf[off + 2],
        buf[off + 3],
        buf[off + 4],
        buf[off + 5],
        buf[off + 6],
        buf[off + 7],
    ])
}

#[inline]
pub fn put_varint(out: &mut Vec<u8>, mut val: u64) {
    while val >= 0x80 {
        out.push(((val as u8) & 0x7f) | 0x80);
        val >>= 7;
    }
    out.push(val as u8);
}

#[inline]
pub fn read_varint(buf: &[u8], pos: &mut usize) -> u64 {
    let mut result = 0u64;
    let mut shift = 0u32;
    loop {
        let b = buf[*pos];
        *pos += 1;
        result |= ((b & 0x7f) as u64) << shift;
        if (b & 0x80) == 0 {
            return result;
        }
        shift += 7;
    }
}

/// Deterministic fixed-seed 64-bit hash (wyhash/splitmix style) for MPHF & semantic keys.
#[inline]
pub fn hash64_seeded(bytes: &[u8], seed: u64) -> u64 {
    let mut h = seed ^ 0x9e37_79b9_7f4a_7c15u64.wrapping_add(bytes.len() as u64);
    let mut i = 0usize;
    while i + 8 <= bytes.len() {
        let w = u64::from_le_bytes([
            bytes[i],
            bytes[i + 1],
            bytes[i + 2],
            bytes[i + 3],
            bytes[i + 4],
            bytes[i + 5],
            bytes[i + 6],
            bytes[i + 7],
        ]);
        h = (h ^ w).wrapping_mul(0xbf58_476d_1ce4_e5b9u64);
        h ^= h >> 30;
        i += 8;
    }
    let mut tail = 0u64;
    let mut shift = 0;
    while i < bytes.len() {
        tail |= (bytes[i] as u64) << shift;
        shift += 8;
        i += 1;
    }
    h = (h ^ tail).wrapping_mul(0x94d0_49bb_1331_11ebu64);
    h ^= h >> 31;
    h = h.wrapping_mul(0xbf58_476d_1ce4_e5b9u64);
    h ^= h >> 27;
    h
}

#[inline]
pub fn hash64(bytes: &[u8]) -> u64 {
    hash64_seeded(bytes, 0x517c_c1b7_2722_0a95u64)
}

#[inline]
pub fn hash128(bytes: &[u8]) -> (u64, u64) {
    (
        hash64_seeded(bytes, 0x517c_c1b7_2722_0a95u64),
        hash64_seeded(bytes, 0xd6e8_feb8_6659_fd93u64),
    )
}

#[inline]
pub fn mix64(mut x: u64) -> u64 {
    x = (x ^ (x >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9u64);
    x = (x ^ (x >> 27)).wrapping_mul(0x94d0_49bb_1331_11ebu64);
    x ^ (x >> 31)
}

/// Semantic key hashes for deduplication and L2.5 tombstones.
pub fn semantic_fact_key(predicate: &str, arg0: &str, arg1: Option<&str>, extras_sig: &[u8]) -> u64 {
    let mut h = Sha256::new();
    h.update(b"fact\0");
    h.update(predicate.as_bytes());
    h.update([0]);
    h.update(arg0.as_bytes());
    h.update([0]);
    if let Some(a1) = arg1 {
        h.update([1]);
        h.update(a1.as_bytes());
    } else {
        h.update([0]);
    }
    h.update([0]);
    h.update(extras_sig);
    let digest = h.finalize();
    u64::from_le_bytes(digest[0..8].try_into().unwrap())
}

pub fn semantic_lexicon_key(concept: &str, primary_surface_lower: &str, polarity: Polarity) -> u64 {
    let mut h = Sha256::new();
    h.update(b"lex\0");
    h.update(concept.as_bytes());
    h.update([0]);
    h.update(primary_surface_lower.as_bytes());
    h.update([0, polarity as u8]);
    let digest = h.finalize();
    u64::from_le_bytes(digest[0..8].try_into().unwrap())
}

pub fn semantic_rule_key(rule_id: &str) -> u64 {
    let mut h = Sha256::new();
    h.update(b"rule\0");
    h.update(rule_id.as_bytes());
    let digest = h.finalize();
    u64::from_le_bytes(digest[0..8].try_into().unwrap())
}

/// Fast zero-SHA-256 128-bit semantic key for hot-path fact dedup & tombstones.
#[inline]
pub fn fast_fact_key128(predicate: &str, arg0: &str, arg1: Option<&str>, extras_sig: &[u8]) -> u128 {
    let mut h1 = 0x517c_c1b7_2722_0a95u64;
    let mut h2 = 0xd6e8_feb8_6659_fd93u64;
    let mix_part = |a: &mut u64, b: &mut u64, bytes: &[u8], tag: u64| {
        let (p1, p2) = hash128(bytes);
        *a = mix64(*a ^ p1 ^ tag);
        *b = mix64(*b ^ p2.rotate_left(17) ^ tag.wrapping_mul(0x9e37_79b9_7f4a_7c15));
    };
    mix_part(&mut h1, &mut h2, predicate.as_bytes(), 0x11);
    mix_part(&mut h1, &mut h2, arg0.as_bytes(), 0x22);
    if let Some(a1) = arg1 {
        mix_part(&mut h1, &mut h2, a1.as_bytes(), 0x33);
    } else {
        h1 = mix64(h1 ^ 0x44);
    }
    if !extras_sig.is_empty() {
        mix_part(&mut h1, &mut h2, extras_sig, 0x55);
    }
    (h1 as u128) | ((h2 as u128) << 64)
}

/// Fast zero-SHA-256 128-bit semantic key for lexicon dedup.
#[inline]
pub fn fast_lex_key128(concept: &str, primary_surface_lower: &str, polarity: Polarity) -> u128 {
    let (p1, p2) = hash128(concept.as_bytes());
    let (s1, s2) = hash128(primary_surface_lower.as_bytes());
    let tag = 0x7700u64 | (polarity as u64);
    let h1 = mix64(p1 ^ s1.rotate_left(13) ^ tag);
    let h2 = mix64(p2 ^ s2.rotate_left(29) ^ tag.wrapping_mul(0xbf58_476d_1ce4_e5b9));
    (h1 as u128) | ((h2 as u128) << 64)
}

/// Fast zero-SHA-256 64-bit semantic key for rules.
#[inline]
pub fn fast_rule_key64(rule_id: &str) -> u64 {
    hash64_seeded(rule_id.as_bytes(), 0x3c6e_f372_fe94_f82bu64)
}

/// Matches JS UTF-16 code-unit ordering (`compareCodeUnits`) identically,
/// including surrogate-pair ordering for code points `>= U+10000`.
#[inline]
pub fn cmp_utf16_code_units(a: &str, b: &str) -> std::cmp::Ordering {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    let min_len = ab.len().min(bb.len());
    // Fast ASCII prefix check.
    let mut i = 0usize;
    while i < min_len {
        let x = ab[i];
        let y = bb[i];
        if (x | y) >= 0x80 {
            let mut ai = a[i..].encode_utf16();
            let mut bi = b[i..].encode_utf16();
            loop {
                match (ai.next(), bi.next()) {
                    (Some(u), Some(v)) if u == v => continue,
                    (Some(u), Some(v)) => return u.cmp(&v),
                    (None, Some(_)) => return std::cmp::Ordering::Less,
                    (Some(_), None) => return std::cmp::Ordering::Greater,
                    (None, None) => return std::cmp::Ordering::Equal,
                }
            }
        }
        if x != y {
            return x.cmp(&y);
        }
        i += 1;
    }
    ab.len().cmp(&bb.len())
}

/// Canonical case-folded sort ordering for `[S1]`.
#[inline]
pub fn cmp_symbol_order(a: &str, b: &str) -> std::cmp::Ordering {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    let min_len = ab.len().min(bb.len());
    for i in 0..min_len {
        let al = ab[i].to_ascii_lowercase();
        let bl = bb[i].to_ascii_lowercase();
        if al != bl {
            return al.cmp(&bl);
        }
    }
    ab.len().cmp(&bb.len()).then_with(|| ab.cmp(bb))
}

#[inline]
pub fn starts_with_ignore_ascii_case(haystack: &str, prefix_lower: &[u8]) -> bool {
    let hb = haystack.as_bytes();
    if hb.len() < prefix_lower.len() {
        return false;
    }
    for i in 0..prefix_lower.len() {
        if hb[i].to_ascii_lowercase() != prefix_lower[i] {
            return false;
        }
    }
    true
}

/// Tokenizes a string into deduplicated lowercase alphanumeric tokens.
pub fn tokenize_lowercase(text: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut start = None;
    let bytes = text.as_bytes();
    for (i, &b) in bytes.iter().enumerate() {
        if b.is_ascii_alphanumeric() {
            if start.is_none() {
                start = Some(i);
            }
        } else if let Some(s) = start.take() {
            if i > s {
                let tok = text[s..i].to_ascii_lowercase();
                if !tokens.contains(&tok) {
                    tokens.push(tok);
                }
            }
        }
    }
    if let Some(s) = start {
        if bytes.len() > s {
            let tok = text[s..].to_ascii_lowercase();
            if !tokens.contains(&tok) {
                tokens.push(tok);
            }
        }
    }
    tokens
}

pub fn hex_prefix_12(digest: &[u8; 32]) -> String {
    let mut s = String::with_capacity(12);
    for b in &digest[0..6] {
        s.push_str(&format!("{b:02x}"));
    }
    s
}

/// Encodes a 3-char lowercase window into a sortable `u64` key.
/// ASCII 3-byte windows map bijectively with high bit 0; multi-byte UTF-8 uses high bit 1 + hash.
pub fn extract_trigrams_lower(text: &str) -> Vec<u64> {
    let lower = text.to_ascii_lowercase();
    let mut out = Vec::new();
    if lower.is_ascii() {
        let b = lower.as_bytes();
        if b.len() < 3 {
            return out;
        }
        for i in 0..=b.len() - 3 {
            let key = ((b[i] as u64) << 16) | ((b[i + 1] as u64) << 8) | (b[i + 2] as u64);
            out.push(key);
        }
    } else {
        let chars: Vec<char> = lower.chars().collect();
        if chars.len() < 3 {
            return out;
        }
        for i in 0..=chars.len() - 3 {
            let mut s = String::with_capacity(12);
            s.push(chars[i]);
            s.push(chars[i + 1]);
            s.push(chars[i + 2]);
            let key = if s.is_ascii() {
                let b = s.as_bytes();
                ((b[0] as u64) << 16) | ((b[1] as u64) << 8) | (b[2] as u64)
            } else {
                0x8000_0000_0000_0000u64 | (hash64(s.as_bytes()) & 0x7fff_ffff_ffff_ffffu64)
            };
            out.push(key);
        }
    }
    out.sort_unstable();
    out.dedup();
    out
}

pub fn encode_trigram_key(gram: &str) -> Option<u64> {
    let lower = gram.to_ascii_lowercase();
    let chars: Vec<char> = lower.chars().collect();
    if chars.len() != 3 {
        return None;
    }
    let mut s = String::with_capacity(12);
    s.push(chars[0]);
    s.push(chars[1]);
    s.push(chars[2]);
    if s.is_ascii() {
        let b = s.as_bytes();
        Some(((b[0] as u64) << 16) | ((b[1] as u64) << 8) | (b[2] as u64))
    } else {
        Some(0x8000_0000_0000_0000u64 | (hash64(s.as_bytes()) & 0x7fff_ffff_ffff_ffffu64))
    }
}
