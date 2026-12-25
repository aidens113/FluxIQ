//! `[S8]` Precomputed `concept_summary[symId]` (16 B/sym) + pre-materialized
//! `landmark_snapshot` for `<1 ms` initial Inspector graph load.

use crate::format::{read_u16, read_u32, read_u64, EvidenceGrade, KnowledgeLayer, TruthValue};

pub const CONCEPT_SUMMARY_SIZE: usize = 16;

#[derive(Debug, Clone, Copy, Default)]
pub struct ConceptSummary {
    pub deg_in: u32,
    pub deg_out: u32,
    pub lex_cnt: u32,
    pub best_layer: u8, // 0..=3 or 255
    pub best_grade: u8, // 0..=7 or 255
    pub importance_score: u16,
}

#[derive(Debug, Clone)]
pub struct LandmarkNode {
    pub sym_id: u32,
    pub summary: ConceptSummary,
}

#[derive(Debug, Clone)]
pub struct LandmarkEdge {
    pub seq: u32,
    pub arg0: u32,
    pub pred: u32,
    pub arg1: u32,
    pub layer: KnowledgeLayer,
    pub grade: EvidenceGrade,
    pub truth: TruthValue,
}

#[derive(Debug, Clone)]
pub struct LandmarkSnapshot {
    pub nodes: Vec<LandmarkNode>,
    pub edges: Vec<LandmarkEdge>,
}

/// Computes `importance_score: u16` logarithmically from degrees, lexicon count, layer, and grade.
#[inline]
pub fn compute_importance(deg_in: u32, deg_out: u32, lex_cnt: u32, best_layer: u8, best_grade: u8) -> u16 {
    let raw = (deg_in as f64) * 1.4 + (deg_out as f64) * 1.0 + (lex_cnt as f64) * 2.0;
    let deg_score = (raw.ln_1p() * 4800.0).min(56000.0);
    let grade_bonus = if best_grade <= 7 {
        (7u16.saturating_sub(best_grade as u16)) * 800
    } else {
        0
    };
    let layer_bonus = if best_layer <= 3 {
        (best_layer as u16) * 1000
    } else {
        0
    };
    (deg_score as u32 + grade_bonus as u32 + layer_bonus as u32).min(u16::MAX as u32) as u16
}

pub fn build_summary_section(summaries: &[ConceptSummary], landmarks: &LandmarkSnapshot) -> Vec<u8> {
    let sym_count = summaries.len();
    let hdr_len = 32usize;
    let sum_off = hdr_len;
    let lm_off = sum_off + sym_count * CONCEPT_SUMMARY_SIZE;

    let mut lm_bytes = Vec::with_capacity(
        8 + landmarks.nodes.len() * (4 + CONCEPT_SUMMARY_SIZE) + landmarks.edges.len() * 19,
    );
    lm_bytes.extend_from_slice(&(landmarks.nodes.len() as u32).to_le_bytes());
    lm_bytes.extend_from_slice(&(landmarks.edges.len() as u32).to_le_bytes());
    for n in &landmarks.nodes {
        lm_bytes.extend_from_slice(&n.sym_id.to_le_bytes());
        write_summary(&mut lm_bytes, &n.summary);
    }
    for e in &landmarks.edges {
        lm_bytes.extend_from_slice(&e.seq.to_le_bytes());
        lm_bytes.extend_from_slice(&e.arg0.to_le_bytes());
        lm_bytes.extend_from_slice(&e.pred.to_le_bytes());
        lm_bytes.extend_from_slice(&e.arg1.to_le_bytes());
        lm_bytes.push(e.layer as u8);
        lm_bytes.push(e.grade as u8);
        lm_bytes.push(e.truth as u8);
    }

    let mut out = Vec::with_capacity(lm_off + lm_bytes.len());
    out.extend_from_slice(&(sym_count as u32).to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(&(sum_off as u64).to_le_bytes());
    out.extend_from_slice(&(lm_off as u64).to_le_bytes());
    out.extend_from_slice(&(lm_bytes.len() as u64).to_le_bytes());
    for s in summaries {
        write_summary(&mut out, s);
    }
    out.extend_from_slice(&lm_bytes);
    out
}

#[inline]
fn write_summary(out: &mut Vec<u8>, s: &ConceptSummary) {
    out.extend_from_slice(&s.deg_in.to_le_bytes());
    out.extend_from_slice(&s.deg_out.to_le_bytes());
    out.extend_from_slice(&s.lex_cnt.to_le_bytes());
    out.push(s.best_layer);
    out.push(s.best_grade);
    out.extend_from_slice(&s.importance_score.to_le_bytes());
}

#[inline]
fn read_summary(bytes: &[u8], off: usize) -> ConceptSummary {
    ConceptSummary {
        deg_in: read_u32(bytes, off),
        deg_out: read_u32(bytes, off + 4),
        lex_cnt: read_u32(bytes, off + 8),
        best_layer: bytes[off + 12],
        best_grade: bytes[off + 13],
        importance_score: read_u16(bytes, off + 14),
    }
}

pub struct SummaryView<'a> {
    bytes: &'a [u8],
    sym_count: u32,
    sum_off: usize,
    lm_off: usize,
}

impl<'a> SummaryView<'a> {
    pub fn open(bytes: &'a [u8]) -> Result<Self, String> {
        if bytes.len() < 32 {
            return Err("[S8] summary section too short".to_string());
        }
        Ok(Self {
            bytes,
            sym_count: read_u32(bytes, 0),
            sum_off: read_u64(bytes, 8) as usize,
            lm_off: read_u64(bytes, 16) as usize,
        })
    }

    #[inline]
    pub fn get(&self, sym_id: u32) -> ConceptSummary {
        if sym_id >= self.sym_count {
            return ConceptSummary::default();
        }
        read_summary(self.bytes, self.sum_off + sym_id as usize * CONCEPT_SUMMARY_SIZE)
    }

    pub fn load_landmarks(&self, max_nodes: usize, max_edges: usize) -> LandmarkSnapshot {
        let node_cnt = read_u32(self.bytes, self.lm_off) as usize;
        let edge_cnt = read_u32(self.bytes, self.lm_off + 4) as usize;
        let mut pos = self.lm_off + 8;

        let take_nodes = node_cnt.min(max_nodes);
        let mut nodes = Vec::with_capacity(take_nodes);
        for i in 0..node_cnt {
            if i < take_nodes {
                let sym_id = read_u32(self.bytes, pos);
                let summary = read_summary(self.bytes, pos + 4);
                nodes.push(LandmarkNode { sym_id, summary });
            }
            pos += 4 + CONCEPT_SUMMARY_SIZE;
        }

        let take_edges = edge_cnt.min(max_edges);
        let mut edges = Vec::with_capacity(take_edges);
        for _ in 0..take_edges {
            let seq = read_u32(self.bytes, pos);
            let arg0 = read_u32(self.bytes, pos + 4);
            let pred = read_u32(self.bytes, pos + 8);
            let arg1 = read_u32(self.bytes, pos + 12);
            let layer = KnowledgeLayer::from_u8(self.bytes[pos + 16]);
            let grade = EvidenceGrade::from_u8(self.bytes[pos + 17]);
            let truth = TruthValue::from_u8(self.bytes[pos + 18]);
            edges.push(LandmarkEdge {
                seq,
                arg0,
                pred,
                arg1,
                layer,
                grade,
                truth,
            });
            pos += 19;
        }
        LandmarkSnapshot { nodes, edges }
    }
}
