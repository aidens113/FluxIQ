//! L2.5 mutable WAL delta overlay:
//! - Append-only CRC32C-framed binary WAL (`l2_5.wal`)
//! - Semantic-key deduplication & explicit tombstones (retract L1/L2 facts, lexicon, rules)
//! - O(log |L2.5|) writes with O(1) incremental counters (zero `COUNT(*)` full scans!)
//! - Tracks `is_a` delta edges/tombstones for fast exact subsumption overlay.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::format::{
    semantic_fact_key, semantic_lexicon_key, semantic_rule_key, tokenize_lowercase, EvidenceGrade,
    KnowledgeLayer, PartOfSpeech, Polarity, RuleKind, TruthValue,
};

const OP_UPSERT_FACT: u8 = 1;
const OP_TOMBSTONE_FACT: u8 = 2;
const OP_UPSERT_LEX: u8 = 3;
const OP_TOMBSTONE_LEX: u8 = 4;
const OP_UPSERT_RULE: u8 = 5;
const OP_TOMBSTONE_RULE: u8 = 6;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WalFact {
    pub seq: u32,
    pub sem_key: u64,
    pub predicate: String,
    pub arg0: String,
    pub arg1: Option<String>,
    pub layer: KnowledgeLayer,
    pub grade: EvidenceGrade,
    pub truth: TruthValue,
    pub extras: Option<Vec<u8>>,
    pub source: String,
    pub license: String,
    pub metadata_json: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WalLexicon {
    pub seq: u32,
    pub sem_key: u64,
    pub concept: String,
    pub surface_forms: Vec<String>,
    pub polarity: Polarity,
    pub pos: Option<PartOfSpeech>,
    pub layer: KnowledgeLayer,
    pub grade: EvidenceGrade,
    pub weight_q8: u8,
    pub negates: Vec<String>,
    pub synonyms: Vec<String>,
    pub source: String,
    pub license: String,
    pub metadata_json: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WalRule {
    pub seq: u32,
    pub sem_key: u64,
    pub rule_id: String,
    pub name: String,
    pub kind: RuleKind,
    pub layer: KnowledgeLayer,
    pub grade: EvidenceGrade,
    pub enabled: bool,
    pub goal_preds: Vec<String>,
    pub when_preds: Vec<String>,
    pub actions: Vec<String>,
    pub concepts: Vec<String>,
    pub body_json: Vec<u8>,
    pub source: String,
    pub license: String,
    pub metadata_json: String,
}

#[derive(Debug, Default)]
pub struct L25WalOverlay {
    pub path: Option<PathBuf>,
    pub epoch: u64,
    pub next_fact_seq: u32,
    pub next_lex_seq: u32,
    pub next_rule_seq: u32,

    pub facts: BTreeMap<u64, WalFact>,
    pub facts_by_seq: BTreeMap<u32, u64>,
    pub fact_tombstones: BTreeSet<u64>,
    pub facts_by_arg0: HashMap<String, BTreeSet<u64>>,
    pub facts_by_arg1: HashMap<String, BTreeSet<u64>>,
    pub is_a_adds: HashMap<String, BTreeSet<String>>,

    pub lexicon: BTreeMap<u64, WalLexicon>,
    pub lex_by_seq: BTreeMap<u32, u64>,
    pub lex_tombstones: BTreeSet<u64>,
    pub lex_by_token: HashMap<String, BTreeSet<u64>>,
    pub lex_by_concept: HashMap<String, BTreeSet<u64>>,

    pub rules: BTreeMap<u64, WalRule>,
    pub rules_by_seq: BTreeMap<u32, u64>,
    pub rule_tombstones: BTreeSet<u64>,

    writer: Option<File>,
    wal_bytes: u64,
}

impl L25WalOverlay {
    pub fn in_memory() -> Self {
        Self::default()
    }

    pub fn open<P: AsRef<Path>>(path: P) -> Result<Self, String> {
        let p = path.as_ref().to_path_buf();
        if let Some(parent) = p.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut overlay = Self {
            path: Some(p.clone()),
            ..Self::default()
        };

        if p.exists() {
            let mut bytes = Vec::new();
            File::open(&p)
                .map_err(|e| e.to_string())?
                .read_to_end(&mut bytes)
                .map_err(|e| e.to_string())?;
            overlay.replay_bytes(&bytes);
            overlay.wal_bytes = bytes.len() as u64;
        }

        let writer = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&p)
            .map_err(|e| format!("Failed to open L2.5 WAL '{}': {e}", p.display()))?;
        overlay.writer = Some(writer);
        Ok(overlay)
    }

    fn replay_bytes(&mut self, bytes: &[u8]) {
        let mut pos = 0usize;
        while pos + 9 <= bytes.len() {
            let len = u32::from_le_bytes([
                bytes[pos],
                bytes[pos + 1],
                bytes[pos + 2],
                bytes[pos + 3],
            ]) as usize;
            let op = bytes[pos + 4];
            let frame_end = pos + 5 + len + 4;
            if frame_end > bytes.len() {
                break; // torn tail frame safely ignored
            }
            let payload = &bytes[pos + 5..pos + 5 + len];
            let expected_crc = u32::from_le_bytes([
                bytes[pos + 5 + len],
                bytes[pos + 5 + len + 1],
                bytes[pos + 5 + len + 2],
                bytes[pos + 5 + len + 3],
            ]);
            let actual_crc = crc32c::crc32c(&bytes[pos + 4..pos + 5 + len]);
            if expected_crc != actual_crc {
                break; // corrupt tail safely ignored
            }
            pos = frame_end;

            match op {
                OP_UPSERT_FACT => {
                    if let Ok(f) = serde_json::from_slice::<WalFact>(payload) {
                        self.apply_upsert_fact(f);
                    }
                }
                OP_TOMBSTONE_FACT => {
                    if payload.len() == 8 {
                        let k = u64::from_le_bytes(payload.try_into().unwrap());
                        self.apply_tombstone_fact(k);
                    }
                }
                OP_UPSERT_LEX => {
                    if let Ok(l) = serde_json::from_slice::<WalLexicon>(payload) {
                        self.apply_upsert_lexicon(l);
                    }
                }
                OP_TOMBSTONE_LEX => {
                    if payload.len() == 8 {
                        let k = u64::from_le_bytes(payload.try_into().unwrap());
                        self.apply_tombstone_lexicon(k);
                    }
                }
                OP_UPSERT_RULE => {
                    if let Ok(r) = serde_json::from_slice::<WalRule>(payload) {
                        self.apply_upsert_rule(r);
                    }
                }
                OP_TOMBSTONE_RULE => {
                    if payload.len() == 8 {
                        let k = u64::from_le_bytes(payload.try_into().unwrap());
                        self.apply_tombstone_rule(k);
                    }
                }
                _ => break,
            }
        }
    }

    fn append_frame(&mut self, op: u8, payload: &[u8], sync: bool) -> Result<(), String> {
        if let Some(ref mut w) = self.writer {
            let mut crc_buf = Vec::with_capacity(1 + payload.len());
            crc_buf.push(op);
            crc_buf.extend_from_slice(payload);
            let crc = crc32c::crc32c(&crc_buf);
            let mut frame = Vec::with_capacity(4 + crc_buf.len() + 4);
            frame.extend_from_slice(&(payload.len() as u32).to_le_bytes());
            frame.extend_from_slice(&crc_buf);
            frame.extend_from_slice(&crc.to_le_bytes());
            w.write_all(&frame).map_err(|e| e.to_string())?;
            if sync {
                w.sync_data().map_err(|e| e.to_string())?;
            }
            self.wal_bytes += frame.len() as u64;
        }
        Ok(())
    }

    #[inline]
    pub fn has_is_a_deltas(&self) -> bool {
        !self.is_a_adds.is_empty() || !self.fact_tombstones.is_empty()
    }

    pub fn wal_bytes(&self) -> u64 {
        self.wal_bytes
    }

    pub fn tombstone_count(&self) -> usize {
        self.fact_tombstones.len() + self.lex_tombstones.len() + self.rule_tombstones.len()
    }

    #[allow(clippy::too_many_arguments)]
    pub fn upsert_fact(
        &mut self,
        predicate: String,
        arg0: String,
        arg1: Option<String>,
        layer: KnowledgeLayer,
        grade: EvidenceGrade,
        truth: TruthValue,
        extras: Option<Vec<u8>>,
        source: String,
        license: String,
        metadata_json: String,
        sync: bool,
    ) -> Result<(u32, u64), String> {
        let sem_key = semantic_fact_key(
            &predicate,
            &arg0,
            arg1.as_deref(),
            extras.as_deref().unwrap_or(&[]),
        );
        let seq = self.next_fact_seq;
        let rec = WalFact {
            seq,
            sem_key,
            predicate,
            arg0,
            arg1,
            layer,
            grade,
            truth,
            extras,
            source,
            license,
            metadata_json,
        };
        let payload = serde_json::to_vec(&rec).map_err(|e| e.to_string())?;
        self.append_frame(OP_UPSERT_FACT, &payload, sync)?;
        self.apply_upsert_fact(rec);
        Ok((seq, sem_key))
    }

    fn apply_upsert_fact(&mut self, rec: WalFact) {
        self.epoch += 1;
        if rec.seq >= self.next_fact_seq {
            self.next_fact_seq = rec.seq + 1;
        }
        let k = rec.sem_key;
        self.fact_tombstones.remove(&k);
        if let Some(old) = self.facts.remove(&k) {
            self.facts_by_seq.remove(&old.seq);
            if let Some(s) = self.facts_by_arg0.get_mut(&old.arg0) {
                s.remove(&k);
            }
            if let Some(ref a1) = old.arg1 {
                if let Some(s) = self.facts_by_arg1.get_mut(a1) {
                    s.remove(&k);
                }
            }
            if old.predicate == "is_a" {
                if let (Some(ref a1), Some(set)) = (&old.arg1, self.is_a_adds.get_mut(&old.arg0)) {
                    set.remove(a1);
                    if set.is_empty() {
                        self.is_a_adds.remove(&old.arg0);
                    }
                }
            }
        }
        self.facts_by_arg0
            .entry(rec.arg0.clone())
            .or_default()
            .insert(k);
        if let Some(ref a1) = rec.arg1 {
            self.facts_by_arg1.entry(a1.clone()).or_default().insert(k);
            if rec.predicate == "is_a" && rec.truth == TruthValue::True {
                self.is_a_adds
                    .entry(rec.arg0.clone())
                    .or_default()
                    .insert(a1.clone());
            }
        }
        self.facts_by_seq.insert(rec.seq, k);
        self.facts.insert(k, rec);
    }

    pub fn tombstone_fact_key(&mut self, sem_key: u64, sync: bool) -> Result<(), String> {
        self.append_frame(OP_TOMBSTONE_FACT, &sem_key.to_le_bytes(), sync)?;
        self.apply_tombstone_fact(sem_key);
        Ok(())
    }

    fn apply_tombstone_fact(&mut self, sem_key: u64) {
        self.epoch += 1;
        if let Some(old) = self.facts.remove(&sem_key) {
            self.facts_by_seq.remove(&old.seq);
            if let Some(s) = self.facts_by_arg0.get_mut(&old.arg0) {
                s.remove(&sem_key);
            }
            if let Some(ref a1) = old.arg1 {
                if let Some(s) = self.facts_by_arg1.get_mut(a1) {
                    s.remove(&sem_key);
                }
            }
            if old.predicate == "is_a" {
                if let (Some(ref a1), Some(set)) = (&old.arg1, self.is_a_adds.get_mut(&old.arg0)) {
                    set.remove(a1);
                    if set.is_empty() {
                        self.is_a_adds.remove(&old.arg0);
                    }
                }
            }
        }
        self.fact_tombstones.insert(sem_key);
    }

    #[allow(clippy::too_many_arguments)]
    pub fn upsert_lexicon(
        &mut self,
        concept: String,
        surface_forms: Vec<String>,
        polarity: Polarity,
        pos: Option<PartOfSpeech>,
        layer: KnowledgeLayer,
        grade: EvidenceGrade,
        weight_q8: u8,
        negates: Vec<String>,
        synonyms: Vec<String>,
        source: String,
        license: String,
        metadata_json: String,
        sync: bool,
    ) -> Result<(u32, u64), String> {
        let primary = surface_forms
            .first()
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        let sem_key = semantic_lexicon_key(&concept, &primary, polarity);
        let seq = self.next_lex_seq;
        let rec = WalLexicon {
            seq,
            sem_key,
            concept,
            surface_forms,
            polarity,
            pos,
            layer,
            grade,
            weight_q8,
            negates,
            synonyms,
            source,
            license,
            metadata_json,
        };
        let payload = serde_json::to_vec(&rec).map_err(|e| e.to_string())?;
        self.append_frame(OP_UPSERT_LEX, &payload, sync)?;
        self.apply_upsert_lexicon(rec);
        Ok((seq, sem_key))
    }

    fn apply_upsert_lexicon(&mut self, rec: WalLexicon) {
        self.epoch += 1;
        if rec.seq >= self.next_lex_seq {
            self.next_lex_seq = rec.seq + 1;
        }
        let k = rec.sem_key;
        self.lex_tombstones.remove(&k);
        if let Some(old) = self.lexicon.remove(&k) {
            self.lex_by_seq.remove(&old.seq);
            if let Some(s) = self.lex_by_concept.get_mut(&old.concept) {
                s.remove(&k);
            }
            for sf in &old.surface_forms {
                for tok in tokenize_lowercase(sf) {
                    if let Some(s) = self.lex_by_token.get_mut(&tok) {
                        s.remove(&k);
                    }
                }
            }
        }
        self.lex_by_concept
            .entry(rec.concept.clone())
            .or_default()
            .insert(k);
        for sf in &rec.surface_forms {
            for tok in tokenize_lowercase(sf) {
                self.lex_by_token.entry(tok).or_default().insert(k);
            }
        }
        self.lex_by_seq.insert(rec.seq, k);
        self.lexicon.insert(k, rec);
    }

    pub fn tombstone_lexicon_key(&mut self, sem_key: u64, sync: bool) -> Result<(), String> {
        self.append_frame(OP_TOMBSTONE_LEX, &sem_key.to_le_bytes(), sync)?;
        self.apply_tombstone_lexicon(sem_key);
        Ok(())
    }

    fn apply_tombstone_lexicon(&mut self, sem_key: u64) {
        self.epoch += 1;
        if let Some(old) = self.lexicon.remove(&sem_key) {
            self.lex_by_seq.remove(&old.seq);
            if let Some(s) = self.lex_by_concept.get_mut(&old.concept) {
                s.remove(&sem_key);
            }
        }
        self.lex_tombstones.insert(sem_key);
    }

    #[allow(clippy::too_many_arguments)]
    pub fn upsert_rule(
        &mut self,
        rule_id: String,
        name: String,
        kind: RuleKind,
        layer: KnowledgeLayer,
        grade: EvidenceGrade,
        enabled: bool,
        goal_preds: Vec<String>,
        when_preds: Vec<String>,
        actions: Vec<String>,
        concepts: Vec<String>,
        body_json: Vec<u8>,
        source: String,
        license: String,
        metadata_json: String,
        sync: bool,
    ) -> Result<(u32, u64), String> {
        let sem_key = semantic_rule_key(&rule_id);
        let seq = self.next_rule_seq;
        let rec = WalRule {
            seq,
            sem_key,
            rule_id,
            name,
            kind,
            layer,
            grade,
            enabled,
            goal_preds,
            when_preds,
            actions,
            concepts,
            body_json,
            source,
            license,
            metadata_json,
        };
        let payload = serde_json::to_vec(&rec).map_err(|e| e.to_string())?;
        self.append_frame(OP_UPSERT_RULE, &payload, sync)?;
        self.apply_upsert_rule(rec);
        Ok((seq, sem_key))
    }

    fn apply_upsert_rule(&mut self, rec: WalRule) {
        self.epoch += 1;
        if rec.seq >= self.next_rule_seq {
            self.next_rule_seq = rec.seq + 1;
        }
        let k = rec.sem_key;
        self.rule_tombstones.remove(&k);
        if let Some(old) = self.rules.remove(&k) {
            self.rules_by_seq.remove(&old.seq);
        }
        self.rules_by_seq.insert(rec.seq, k);
        self.rules.insert(k, rec);
    }

    pub fn tombstone_rule_key(&mut self, sem_key: u64, sync: bool) -> Result<(), String> {
        self.append_frame(OP_TOMBSTONE_RULE, &sem_key.to_le_bytes(), sync)?;
        self.apply_tombstone_rule(sem_key);
        Ok(())
    }

    fn apply_tombstone_rule(&mut self, sem_key: u64) {
        self.epoch += 1;
        if let Some(old) = self.rules.remove(&sem_key) {
            self.rules_by_seq.remove(&old.seq);
        }
        self.rule_tombstones.insert(sem_key);
    }

    /// Truncates the WAL after successful compaction into an immutable `.fxkm` base file.
    /// Keeps explicit tombstones that suppress L1/L2 facts by re-writing only tombstone frames!
    pub fn reset_after_compaction(&mut self) -> Result<(), String> {
        let keep_fact_tombs: Vec<u64> = self.fact_tombstones.iter().copied().collect();
        let keep_lex_tombs: Vec<u64> = self.lex_tombstones.iter().copied().collect();
        let keep_rule_tombs: Vec<u64> = self.rule_tombstones.iter().copied().collect();

        self.facts.clear();
        self.facts_by_seq.clear();
        self.facts_by_arg0.clear();
        self.facts_by_arg1.clear();
        self.is_a_adds.clear();
        self.lexicon.clear();
        self.lex_by_seq.clear();
        self.lex_by_token.clear();
        self.lex_by_concept.clear();
        self.rules.clear();
        self.rules_by_seq.clear();
        self.next_fact_seq = 0;
        self.next_lex_seq = 0;
        self.next_rule_seq = 0;
        self.wal_bytes = 0;

        if let Some(ref p) = self.path {
            drop(self.writer.take());
            let mut w = OpenOptions::new()
                .create(true)
                .write(true)
                .truncate(true)
                .open(p)
                .map_err(|e| e.to_string())?;
            w.flush().map_err(|e| e.to_string())?;
            self.writer = Some(w);
            for k in &keep_fact_tombs {
                self.append_frame(OP_TOMBSTONE_FACT, &k.to_le_bytes(), false)?;
            }
            for k in &keep_lex_tombs {
                self.append_frame(OP_TOMBSTONE_LEX, &k.to_le_bytes(), false)?;
            }
            for k in &keep_rule_tombs {
                self.append_frame(OP_TOMBSTONE_RULE, &k.to_le_bytes(), false)?;
            }
            if let Some(ref mut wr) = self.writer {
                wr.sync_data().map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    }
}
