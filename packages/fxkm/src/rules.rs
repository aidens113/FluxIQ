//! `[S6]` Rules & role-split triggers (`goal_pred`, `when_pred`, `action`, `concept`,
//! `enabled`, `layer`, `grade`) cached compactly in RAM on `open()` for microsecond trigger lookup.

use std::collections::HashMap;

use crate::format::{read_u32, read_u64, EvidenceGrade, KnowledgeLayer, RuleKind};

#[derive(Debug, Clone)]
pub struct RuleRecord {
    pub seq: u32,
    pub rule_id: String, // custom or typed `l1:r:<seq>`
    pub name: String,
    pub kind: RuleKind,
    pub layer: KnowledgeLayer,
    pub grade: EvidenceGrade,
    pub enabled: bool,
    pub goal_preds: Vec<u32>,
    pub when_preds: Vec<u32>,
    pub actions: Vec<u32>,
    pub concepts: Vec<u32>,
    pub body_json: Vec<u8>,
}

/// Serializes `[S6]` rule headers, trigger lists, and compact body blobs.
pub fn build_rules_section(rules: &[RuleRecord]) -> Vec<u8> {
    let mut out = Vec::with_capacity(64 + rules.len() * 64);
    out.extend_from_slice(&(rules.len() as u32).to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());

    let dir_off = out.len();
    out.resize(dir_off + rules.len() * 8, 0);

    for (i, r) in rules.iter().enumerate() {
        let rec_off = out.len() as u64;
        out[dir_off + i * 8..dir_off + (i + 1) * 8].copy_from_slice(&rec_off.to_le_bytes());

        out.extend_from_slice(&r.seq.to_le_bytes());
        out.push(r.kind as u8);
        out.push(r.layer as u8);
        out.push(r.grade as u8);
        out.push(if r.enabled { 1 } else { 0 });

        let id_b = r.rule_id.as_bytes();
        let name_b = r.name.as_bytes();
        out.extend_from_slice(&(id_b.len() as u32).to_le_bytes());
        out.extend_from_slice(&(name_b.len() as u32).to_le_bytes());
        out.extend_from_slice(&(r.goal_preds.len() as u32).to_le_bytes());
        out.extend_from_slice(&(r.when_preds.len() as u32).to_le_bytes());
        out.extend_from_slice(&(r.actions.len() as u32).to_le_bytes());
        out.extend_from_slice(&(r.concepts.len() as u32).to_le_bytes());
        out.extend_from_slice(&(r.body_json.len() as u32).to_le_bytes());

        out.extend_from_slice(id_b);
        out.extend_from_slice(name_b);
        for &v in &r.goal_preds {
            out.extend_from_slice(&v.to_le_bytes());
        }
        for &v in &r.when_preds {
            out.extend_from_slice(&v.to_le_bytes());
        }
        for &v in &r.actions {
            out.extend_from_slice(&v.to_le_bytes());
        }
        for &v in &r.concepts {
            out.extend_from_slice(&v.to_le_bytes());
        }
        out.extend_from_slice(&r.body_json);
    }

    out
}

/// Compact RAM-resident rule table and role-split trigger indexes loaded once on `open()`.
pub struct RulesIndex {
    pub rules: Vec<RuleRecord>,
    pub by_goal_pred: HashMap<u32, Vec<u32>>,
    pub by_when_pred: HashMap<u32, Vec<u32>>,
    pub by_action: HashMap<u32, Vec<u32>>,
    pub by_concept: HashMap<u32, Vec<u32>>,
}

impl RulesIndex {
    pub fn load(bytes: &[u8]) -> Result<Self, String> {
        if bytes.len() < 8 {
            return Err("[S6] rules section too short".to_string());
        }
        let count = read_u32(bytes, 0) as usize;
        let dir_off = 8usize;
        if bytes.len() < dir_off + count * 8 {
            return Err("[S6] rules directory truncated".to_string());
        }

        let mut rules = Vec::with_capacity(count);
        let mut by_goal_pred: HashMap<u32, Vec<u32>> = HashMap::new();
        let mut by_when_pred: HashMap<u32, Vec<u32>> = HashMap::new();
        let mut by_action: HashMap<u32, Vec<u32>> = HashMap::new();
        let mut by_concept: HashMap<u32, Vec<u32>> = HashMap::new();

        for i in 0..count {
            let mut pos = read_u64(bytes, dir_off + i * 8) as usize;
            let seq = read_u32(bytes, pos);
            pos += 4;
            let kind = RuleKind::from_u8(bytes[pos]);
            let layer = KnowledgeLayer::from_u8(bytes[pos + 1]);
            let grade = EvidenceGrade::from_u8(bytes[pos + 2]);
            let enabled = bytes[pos + 3] != 0;
            pos += 4;

            let id_len = read_u32(bytes, pos) as usize;
            let name_len = read_u32(bytes, pos + 4) as usize;
            let gp_len = read_u32(bytes, pos + 8) as usize;
            let wp_len = read_u32(bytes, pos + 12) as usize;
            let act_len = read_u32(bytes, pos + 16) as usize;
            let con_len = read_u32(bytes, pos + 20) as usize;
            let body_len = read_u32(bytes, pos + 24) as usize;
            pos += 28;

            let rule_id = std::str::from_utf8(&bytes[pos..pos + id_len])
                .unwrap_or("")
                .to_owned();
            pos += id_len;
            let name = std::str::from_utf8(&bytes[pos..pos + name_len])
                .unwrap_or("")
                .to_owned();
            pos += name_len;

            let read_u32_vec = |p: &mut usize, n: usize| -> Vec<u32> {
                let mut v = Vec::with_capacity(n);
                for _ in 0..n {
                    v.push(read_u32(bytes, *p));
                    *p += 4;
                }
                v
            };
            let goal_preds = read_u32_vec(&mut pos, gp_len);
            let when_preds = read_u32_vec(&mut pos, wp_len);
            let actions = read_u32_vec(&mut pos, act_len);
            let concepts = read_u32_vec(&mut pos, con_len);
            let body_json = bytes[pos..pos + body_len].to_vec();

            let idx = rules.len() as u32;
            for &g in &goal_preds {
                by_goal_pred.entry(g).or_default().push(idx);
            }
            for &w in &when_preds {
                by_when_pred.entry(w).or_default().push(idx);
            }
            for &a in &actions {
                by_action.entry(a).or_default().push(idx);
            }
            for &c in &concepts {
                by_concept.entry(c).or_default().push(idx);
            }

            rules.push(RuleRecord {
                seq,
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
            });
        }

        Ok(Self {
            rules,
            by_goal_pred,
            by_when_pred,
            by_action,
            by_concept,
        })
    }

    pub fn lookup_by_triggers(
        &self,
        goal_preds: &[u32],
        when_preds: &[u32],
        actions: &[u32],
        concepts: &[u32],
        include_disabled: bool,
    ) -> Vec<&RuleRecord> {
        let mut seen = Vec::new();
        let mut add = |list: Option<&Vec<u32>>| {
            if let Some(items) = list {
                for &idx in items {
                    if !seen.contains(&idx) {
                        let r = &self.rules[idx as usize];
                        if include_disabled || r.enabled {
                            seen.push(idx);
                        }
                    }
                }
            }
        };
        for &g in goal_preds {
            add(self.by_goal_pred.get(&g));
        }
        for &w in when_preds {
            add(self.by_when_pred.get(&w));
        }
        for &a in actions {
            add(self.by_action.get(&a));
        }
        for &c in concepts {
            add(self.by_concept.get(&c));
        }
        seen.sort_unstable();
        seen.into_iter().map(|i| &self.rules[i as usize]).collect()
    }

    pub fn get_by_seq(&self, seq: u32) -> Option<&RuleRecord> {
        if (seq as usize) < self.rules.len() && self.rules[seq as usize].seq == seq {
            return Some(&self.rules[seq as usize]);
        }
        self.rules.iter().find(|r| r.seq == seq)
    }
}
