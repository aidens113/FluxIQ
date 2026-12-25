//! Zero-copy `FXKD` v1 binary wire encoder/decoder for `StepDeltaFrame` (in),
//! `StepDecisionFrame` (out), `EnvDef`, and `GoalSpec` — designed for single-call
//! `Uint8Array` FFI crossing with zero JSON/UTF-16 chatter.

use crate::format::{read_u16, read_u32, read_u64, EvidenceGrade, KnowledgeLayer, RuleKind, TruthValue, NONE_U32};

pub const FXKD_MAGIC: u32 = 0x444B_5846; // "FXKD" little-endian

// Input delta frame flags
pub const IN_FLAG_FULL_RESET: u16 = 1 << 0;
pub const IN_FLAG_ALLOW_LASTING: u16 = 1 << 1;
pub const IN_FLAG_BLOCK_LASTING: u16 = 1 << 2;
pub const IN_FLAG_NEED_FULL_RUNNERS: u16 = 1 << 3;
pub const IN_FLAG_HAS_DATA_RETURNED: u16 = 1 << 4;

// Output decision frame flags
pub const OUT_FLAG_REQUIRES_PERM: u8 = 1 << 0;
pub const OUT_FLAG_CYCLE_DETECTED: u8 = 1 << 1;
pub const OUT_FLAG_UNCHANGED_SHORTCUT: u8 = 1 << 2;
pub const OUT_FLAG_HAS_AUX: u8 = 1 << 6;

pub const FXKE_MAGIC: u32 = 0x454B_5846; // "FXKE" little-endian (EnvDef)
pub const FXKG_MAGIC: u32 = 0x474B_5846; // "FXKG" little-endian (GoalSpec)

#[repr(u8)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NodeOpKind {
    Add = 1,
    Update = 2,
    Remove = 3,
    Reparent = 4,
}

impl NodeOpKind {
    #[inline]
    pub fn from_u8(v: u8) -> Option<Self> {
        match v {
            1 => Some(Self::Add),
            2 => Some(Self::Update),
            3 => Some(Self::Remove),
            4 => Some(Self::Reparent),
            _ => None,
        }
    }
}

#[repr(u8)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AttrValKind {
    Del = 0,
    Str = 1,
    F64 = 2,
    Bool = 3,
    NodeRef = 4,
    StrArr = 5,
    Raw = 6,
}

impl AttrValKind {
    #[inline]
    pub fn from_u8(v: u8) -> Option<Self> {
        match v {
            0 => Some(Self::Del),
            1 => Some(Self::Str),
            2 => Some(Self::F64),
            3 => Some(Self::Bool),
            4 => Some(Self::NodeRef),
            5 => Some(Self::StrArr),
            6 => Some(Self::Raw),
            _ => None,
        }
    }
}

#[repr(u8)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DecisionStatus {
    Achieved = 0,
    Act = 1,
    KnowledgeGap = 2,
    Refuted = 3,
}

impl DecisionStatus {
    #[inline]
    pub fn from_u8(v: u8) -> Self {
        match v {
            0 => Self::Achieved,
            1 => Self::Act,
            2 => Self::KnowledgeGap,
            _ => Self::Refuted,
        }
    }
}

#[derive(Clone, Debug)]
pub struct NodeOpOwned {
    pub op: NodeOpKind,
    pub node_slot: u32,
    pub parent_slot: u32,
    pub action_mask: u64,
    pub node_id: String,
}

#[derive(Clone, Debug)]
pub struct AttrOpOwned {
    pub node_slot: u32,
    pub attr_id: u16,
    pub kind: AttrValKind,
    pub str_val: String,
    pub f64_val: f64,
    pub bool_val: bool,
    pub node_ref: u32,
}

#[derive(Clone, Debug)]
pub struct CtxOpOwned {
    pub key_id: u16,
    pub value: Option<String>,
}

#[derive(Clone, Debug, Default)]
pub struct StepDeltaOwned {
    pub flags: u16,
    pub env_handle: u16,
    pub goal_handle: u32,
    pub step_index: u32,
    pub observed_at_ms: i64,
    pub node_ops: Vec<NodeOpOwned>,
    pub attr_ops: Vec<AttrOpOwned>,
    pub ctx_ops: Vec<CtxOpOwned>,
}

/// Zero-copy view over an encoded `FXKD` v1 `StepDeltaFrame`.
pub struct StepDeltaView<'a> {
    pub flags: u16,
    pub env_handle: u16,
    pub goal_handle: u32,
    pub step_index: u32,
    pub observed_at_ms: i64,
    pub node_ops_count: usize,
    pub attr_ops_count: usize,
    pub ctx_ops_count: usize,
    node_ops_off: usize,
    attr_ops_off: usize,
    ctx_ops_off: usize,
    str_pool: &'a [u8],
    data_returned: Option<&'a str>,
    bytes: &'a [u8],
}

#[derive(Clone, Copy, Debug)]
pub struct NodeOpRef<'a> {
    pub op: NodeOpKind,
    pub node_slot: u32,
    pub parent_slot: u32,
    pub action_mask: u64,
    pub node_id: &'a str,
}

#[derive(Clone, Copy, Debug)]
pub struct AttrOpRef<'a> {
    pub node_slot: u32,
    pub attr_id: u16,
    pub kind: AttrValKind,
    pub payload: u64,
    pub str_val: &'a str,
}

#[derive(Clone, Copy, Debug)]
pub struct CtxOpRef<'a> {
    pub key_id: u16,
    pub value: Option<&'a str>,
}

const IN_HDR_LEN: usize = 36;
const NODE_OP_LEN: usize = 24; // op:u8, pad:u8, id_len:u16, node_slot:u32, parent_slot:u32, id_off:u32, action_mask:u64
const ATTR_OP_LEN: usize = 16; // node_slot:u32, attr_id:u16, kind:u8, pad:u8, payload:u64
const CTX_OP_LEN: usize = 8; // key_id:u16, len:u16, off:u32 (len==u16::MAX -> delete)

impl<'a> StepDeltaView<'a> {
    pub fn decode(bytes: &'a [u8]) -> Result<Self, String> {
        if bytes.len() < IN_HDR_LEN {
            return Err("FXKD delta frame shorter than 36-byte header".to_owned());
        }
        if read_u32(bytes, 0) != FXKD_MAGIC {
            return Err("Invalid FXKD delta magic".to_owned());
        }
        let flags = read_u16(bytes, 4);
        let env_handle = read_u16(bytes, 6);
        let goal_handle = read_u32(bytes, 8);
        let step_index = read_u32(bytes, 12);
        let observed_at_ms = read_u64(bytes, 16) as i64;
        let node_ops_count = read_u16(bytes, 24) as usize;
        let attr_ops_count = read_u16(bytes, 26) as usize;
        let ctx_ops_count = read_u16(bytes, 28) as usize;
        let str_pool_len = read_u32(bytes, 32) as usize;

        let node_ops_off = IN_HDR_LEN;
        let attr_ops_off = node_ops_off + node_ops_count * NODE_OP_LEN;
        let ctx_ops_off = attr_ops_off + attr_ops_count * ATTR_OP_LEN;
        let pool_off = ctx_ops_off + ctx_ops_count * CTX_OP_LEN;
        let pool_end = pool_off
            .checked_add(str_pool_len)
            .ok_or_else(|| "FXKD delta str_pool overflow".to_owned())?;
        if pool_end > bytes.len() {
            return Err("FXKD delta frame payload truncated".to_owned());
        }
        let data_returned = if (flags & IN_FLAG_HAS_DATA_RETURNED) != 0 && pool_end + 4 <= bytes.len() {
            let dr_len = read_u32(bytes, pool_end) as usize;
            let dr_start = pool_end + 4;
            let dr_end = dr_start
                .checked_add(dr_len)
                .ok_or_else(|| "FXKD data_returned overflow".to_owned())?;
            if dr_end > bytes.len() {
                return Err("FXKD data_returned truncated".to_owned());
            }
            Some(std::str::from_utf8(&bytes[dr_start..dr_end]).map_err(|e| e.to_string())?)
        } else {
            None
        };
        Ok(Self {
            flags,
            env_handle,
            goal_handle,
            step_index,
            observed_at_ms,
            node_ops_count,
            attr_ops_count,
            ctx_ops_count,
            node_ops_off,
            attr_ops_off,
            ctx_ops_off,
            str_pool: &bytes[pool_off..pool_end],
            data_returned,
            bytes,
        })
    }

    #[inline]
    pub fn data_returned_json(&self) -> Option<&'a str> {
        self.data_returned
    }

    #[inline]
    pub fn node_op(&self, i: usize) -> Result<NodeOpRef<'a>, String> {
        let o = self.node_ops_off + i * NODE_OP_LEN;
        let op = NodeOpKind::from_u8(self.bytes[o])
            .ok_or_else(|| format!("Invalid node op {}", self.bytes[o]))?;
        let id_len = read_u16(self.bytes, o + 2) as usize;
        let node_slot = read_u32(self.bytes, o + 4);
        let parent_slot = read_u32(self.bytes, o + 8);
        let id_off = read_u32(self.bytes, o + 12) as usize;
        let action_mask = read_u64(self.bytes, o + 16);
        let node_id = if id_len == 0 {
            ""
        } else {
            let slice = self
                .str_pool
                .get(id_off..id_off + id_len)
                .ok_or_else(|| "node_id str slice OOB".to_owned())?;
            std::str::from_utf8(slice).map_err(|e| e.to_string())?
        };
        Ok(NodeOpRef {
            op,
            node_slot,
            parent_slot,
            action_mask,
            node_id,
        })
    }

    #[inline]
    pub fn attr_op(&self, i: usize) -> Result<AttrOpRef<'a>, String> {
        let o = self.attr_ops_off + i * ATTR_OP_LEN;
        let node_slot = read_u32(self.bytes, o);
        let attr_id = read_u16(self.bytes, o + 4);
        let kind = AttrValKind::from_u8(self.bytes[o + 6])
            .ok_or_else(|| format!("Invalid attr val kind {}", self.bytes[o + 6]))?;
        let payload = read_u64(self.bytes, o + 8);
        let str_val = match kind {
            AttrValKind::Str | AttrValKind::StrArr | AttrValKind::Raw => {
                let s_off = (payload & 0xFFFF_FFFF) as usize;
                let s_len = (payload >> 32) as usize;
                let slice = self
                    .str_pool
                    .get(s_off..s_off + s_len)
                    .ok_or_else(|| "attr str slice OOB".to_owned())?;
                std::str::from_utf8(slice).map_err(|e| e.to_string())?
            }
            _ => "",
        };
        Ok(AttrOpRef {
            node_slot,
            attr_id,
            kind,
            payload,
            str_val,
        })
    }

    #[inline]
    pub fn ctx_op(&self, i: usize) -> Result<CtxOpRef<'a>, String> {
        let o = self.ctx_ops_off + i * CTX_OP_LEN;
        let key_id = read_u16(self.bytes, o);
        let len = read_u16(self.bytes, o + 2);
        let off = read_u32(self.bytes, o + 4) as usize;
        if len == u16::MAX {
            return Ok(CtxOpRef {
                key_id,
                value: None,
            });
        }
        let slice = self
            .str_pool
            .get(off..off + len as usize)
            .ok_or_else(|| "ctx str slice OOB".to_owned())?;
        let s = std::str::from_utf8(slice).map_err(|e| e.to_string())?;
        Ok(CtxOpRef {
            key_id,
            value: Some(s),
        })
    }
}

/// Encodes a `StepDeltaOwned` into `out` (reusing allocation across ticks).
pub fn encode_step_delta(frame: &StepDeltaOwned, out: &mut Vec<u8>) {
    out.clear();
    let hdr_size = IN_HDR_LEN
        + frame.node_ops.len() * NODE_OP_LEN
        + frame.attr_ops.len() * ATTR_OP_LEN
        + frame.ctx_ops.len() * CTX_OP_LEN;
    out.resize(hdr_size, 0);

    let mut str_pool = Vec::with_capacity(256);
    let intern = |pool: &mut Vec<u8>, s: &str| -> (u32, u32) {
        let off = pool.len() as u32;
        pool.extend_from_slice(s.as_bytes());
        (off, s.len() as u32)
    };

    let mut pos = IN_HDR_LEN;
    for op in &frame.node_ops {
        let (id_off, id_len) = if op.node_id.is_empty() {
            (0, 0)
        } else {
            intern(&mut str_pool, &op.node_id)
        };
        out[pos] = op.op as u8;
        out[pos + 2..pos + 4].copy_from_slice(&(id_len as u16).to_le_bytes());
        out[pos + 4..pos + 8].copy_from_slice(&op.node_slot.to_le_bytes());
        out[pos + 8..pos + 12].copy_from_slice(&op.parent_slot.to_le_bytes());
        out[pos + 12..pos + 16].copy_from_slice(&id_off.to_le_bytes());
        out[pos + 16..pos + 24].copy_from_slice(&op.action_mask.to_le_bytes());
        pos += NODE_OP_LEN;
    }

    for op in &frame.attr_ops {
        let payload = match op.kind {
            AttrValKind::Del => 0u64,
            AttrValKind::Str | AttrValKind::StrArr | AttrValKind::Raw => {
                let (off, len) = intern(&mut str_pool, &op.str_val);
                (off as u64) | ((len as u64) << 32)
            }
            AttrValKind::F64 => op.f64_val.to_bits(),
            AttrValKind::Bool => u64::from(op.bool_val),
            AttrValKind::NodeRef => op.node_ref as u64,
        };
        out[pos..pos + 4].copy_from_slice(&op.node_slot.to_le_bytes());
        out[pos + 4..pos + 6].copy_from_slice(&op.attr_id.to_le_bytes());
        out[pos + 6] = op.kind as u8;
        out[pos + 8..pos + 16].copy_from_slice(&payload.to_le_bytes());
        pos += ATTR_OP_LEN;
    }

    for op in &frame.ctx_ops {
        out[pos..pos + 2].copy_from_slice(&op.key_id.to_le_bytes());
        match &op.value {
            None => {
                out[pos + 2..pos + 4].copy_from_slice(&u16::MAX.to_le_bytes());
                out[pos + 4..pos + 8].copy_from_slice(&0u32.to_le_bytes());
            }
            Some(s) => {
                let (off, len) = intern(&mut str_pool, s);
                out[pos + 2..pos + 4].copy_from_slice(&(len as u16).to_le_bytes());
                out[pos + 4..pos + 8].copy_from_slice(&off.to_le_bytes());
            }
        }
        pos += CTX_OP_LEN;
    }

    out.extend_from_slice(&str_pool);
    out[0..4].copy_from_slice(&FXKD_MAGIC.to_le_bytes());
    out[4..6].copy_from_slice(&frame.flags.to_le_bytes());
    out[6..8].copy_from_slice(&frame.env_handle.to_le_bytes());
    out[8..12].copy_from_slice(&frame.goal_handle.to_le_bytes());
    out[12..16].copy_from_slice(&frame.step_index.to_le_bytes());
    out[16..24].copy_from_slice(&(frame.observed_at_ms as u64).to_le_bytes());
    out[24..26].copy_from_slice(&(frame.node_ops.len() as u16).to_le_bytes());
    out[26..28].copy_from_slice(&(frame.attr_ops.len() as u16).to_le_bytes());
    out[28..30].copy_from_slice(&(frame.ctx_ops.len() as u16).to_le_bytes());
    out[30..32].copy_from_slice(&1u16.to_le_bytes());
    out[32..36].copy_from_slice(&(str_pool.len() as u32).to_le_bytes());
}

/// Exact 8-dimension fixed-point (`×10_000`) score breakdown.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct ScoreBreakdown8 {
    pub layer: i64,
    pub evidence_grade: i64,
    pub support: i64,
    pub distinct_context: i64,
    pub specificity: i64,
    pub freshness: i64,
    pub linguistic_match: i64,
    pub logical_counterexample: i64,
}

impl ScoreBreakdown8 {
    #[inline]
    pub fn total(&self) -> i64 {
        self.layer
            + self.evidence_grade
            + self.support
            + self.distinct_context
            + self.specificity
            + self.freshness
            + self.linguistic_match
            + self.logical_counterexample
    }

    pub fn as_array(&self) -> [i64; 8] {
        [
            self.layer,
            self.evidence_grade,
            self.support,
            self.distinct_context,
            self.specificity,
            self.freshness,
            self.linguistic_match,
            self.logical_counterexample,
        ]
    }

    pub fn from_array(a: [i64; 8]) -> Self {
        Self {
            layer: a[0],
            evidence_grade: a[1],
            support: a[2],
            distinct_context: a[3],
            specificity: a[4],
            freshness: a[5],
            linguistic_match: a[6],
            logical_counterexample: a[7],
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ActionDecision {
    pub action_id: u16,
    pub target_slot: u32,
    pub safety: u8,
    pub rule_layer: KnowledgeLayer,
    pub rule_grade: EvidenceGrade,
    pub rule_kind: RuleKind,
    pub rule_idx: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DerivRef {
    pub kind: u8, // 0 = KB fact, 1 = derived fact, 2 = L3 obs, 3 = rule
    pub layer: u8,
    pub seq_or_slot: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RunnerUpRec {
    pub rule_idx: u32,
    pub score_fx10k: i64,
    pub reason: u8,
    pub failed_clause_idx: u16,
}

/// Optional UTF-8 string metadata appended when `OUT_FLAG_HAS_AUX` is set.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct DecisionAux {
    pub winner_rule_id: String,
    pub winner_params_json: String,
    pub winner_action_key: String,
    pub runner_up_ids: Vec<String>,
    pub runner_up_details: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StepDecisionFrame {
    pub status: DecisionStatus,
    pub goal_truth: TruthValue,
    pub flags: u8,
    pub decision_us: u32,
    pub proof_id_hash: u64,
    pub state_sig_u64: u64,
    pub total_score_fx10k: i64,
    pub action: Option<ActionDecision>,
    pub breakdown: ScoreBreakdown8,
    pub derivations: Vec<DerivRef>,
    pub runner_ups: Vec<RunnerUpRec>,
}

const OUT_HDR_LEN: usize = 40;
const OUT_ACTION_LEN: usize = 16;
const OUT_BREAKDOWN_LEN: usize = 64;
const OUT_DERIV_LEN: usize = 8;
const OUT_RUNNER_LEN: usize = 16;

/// Encodes `StepDecisionFrame` (and optional aux strings) into reusable `out: &mut Vec<u8>`.
pub fn encode_step_decision(frame: &StepDecisionFrame, out: &mut Vec<u8>) {
    encode_step_decision_with_aux(frame, None, out);
}

pub fn encode_step_decision_with_aux(
    frame: &StepDecisionFrame,
    aux: Option<&DecisionAux>,
    out: &mut Vec<u8>,
) {
    out.clear();
    let total_cap = OUT_HDR_LEN
        + OUT_ACTION_LEN
        + OUT_BREAKDOWN_LEN
        + frame.derivations.len() * OUT_DERIV_LEN
        + frame.runner_ups.len() * OUT_RUNNER_LEN
        + aux.map_or(0, |a| {
            16 + a.winner_rule_id.len() + a.winner_params_json.len() + a.winner_action_key.len()
                + a.runner_up_ids.iter().map(|s| 4 + s.len()).sum::<usize>()
                + a.runner_up_details.iter().map(|s| 4 + s.len()).sum::<usize>()
        });
    out.reserve(total_cap);

    let mut flags = frame.flags & !OUT_FLAG_HAS_AUX;
    if frame.action.is_some() {
        flags |= 0x80;
    }
    if aux.is_some() {
        flags |= OUT_FLAG_HAS_AUX;
    }
    out.extend_from_slice(&FXKD_MAGIC.to_le_bytes());
    out.push(frame.status as u8);
    out.push(frame.goal_truth as u8);
    out.push(flags);
    out.push(1u8); // protocol version
    out.extend_from_slice(&frame.decision_us.to_le_bytes());
    out.extend_from_slice(&frame.proof_id_hash.to_le_bytes());
    out.extend_from_slice(&frame.state_sig_u64.to_le_bytes());
    out.extend_from_slice(&frame.total_score_fx10k.to_le_bytes());
    let rc = frame.runner_ups.len().min(u16::MAX as usize);
    out.extend_from_slice(&(rc as u16).to_le_bytes());
    out.extend_from_slice(&(frame.derivations.len().min(u16::MAX as usize) as u16).to_le_bytes());

    if let Some(act) = frame.action {
        out.extend_from_slice(&act.action_id.to_le_bytes());
        out.push(act.safety);
        out.push(
            (act.rule_layer as u8 & 0x03)
                | ((act.rule_grade as u8 & 0x07) << 2)
                | ((act.rule_kind as u8 & 0x03) << 5),
        );
        out.extend_from_slice(&act.target_slot.to_le_bytes());
        out.extend_from_slice(&act.rule_idx.to_le_bytes());
        out.extend_from_slice(&0u32.to_le_bytes());
    } else {
        out.extend_from_slice(&[0u8; OUT_ACTION_LEN]);
    }

    for v in frame.breakdown.as_array() {
        out.extend_from_slice(&v.to_le_bytes());
    }
    for d in &frame.derivations {
        out.push(d.kind);
        out.push(d.layer);
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&d.seq_or_slot.to_le_bytes());
    }
    for r in frame.runner_ups.iter().take(rc) {
        out.extend_from_slice(&r.rule_idx.to_le_bytes());
        out.push(r.reason);
        out.push(0);
        out.extend_from_slice(&r.failed_clause_idx.to_le_bytes());
        out.extend_from_slice(&r.score_fx10k.to_le_bytes());
    }
    if let Some(a) = aux {
        let write_str = |buf: &mut Vec<u8>, s: &str| {
            buf.extend_from_slice(&(s.len() as u32).to_le_bytes());
            buf.extend_from_slice(s.as_bytes());
        };
        let aux_start = out.len();
        out.extend_from_slice(&0u32.to_le_bytes()); // placeholder aux_len
        write_str(out, &a.winner_rule_id);
        write_str(out, &a.winner_params_json);
        write_str(out, &a.winner_action_key);
        out.extend_from_slice(&(rc as u32).to_le_bytes());
        for i in 0..rc {
            write_str(out, a.runner_up_ids.get(i).map(String::as_str).unwrap_or(""));
            write_str(
                out,
                a.runner_up_details.get(i).map(String::as_str).unwrap_or(""),
            );
        }
        let aux_len = (out.len() - aux_start - 4) as u32;
        out[aux_start..aux_start + 4].copy_from_slice(&aux_len.to_le_bytes());
    }
}

/// Decodes a framed `FXKE` / `FXKG` registration envelope into its UTF-8 JSON slice.
pub fn decode_framed_json(bytes: &[u8], expected_magic: u32) -> Result<&str, String> {
    if bytes.len() < 12 {
        return Err("Framed registration buffer shorter than 12 bytes".to_owned());
    }
    if read_u32(bytes, 0) != expected_magic {
        return Err(format!("Invalid registration magic (expected 0x{expected_magic:08x})"));
    }
    let payload_len = read_u32(bytes, 8) as usize;
    let end = 12usize
        .checked_add(payload_len)
        .ok_or_else(|| "Registration payload overflow".to_owned())?;
    if end > bytes.len() {
        return Err("Registration payload truncated".to_owned());
    }
    std::str::from_utf8(&bytes[12..end]).map_err(|e| e.to_string())
}

/// Encodes a JSON payload into a framed `FXKE` / `FXKG` envelope.
pub fn encode_framed_json(magic: u32, json_payload: &str) -> Vec<u8> {
    let pb = json_payload.as_bytes();
    let mut out = Vec::with_capacity(12 + pb.len());
    out.extend_from_slice(&magic.to_le_bytes());
    out.extend_from_slice(&1u32.to_le_bytes());
    out.extend_from_slice(&(pb.len() as u32).to_le_bytes());
    out.extend_from_slice(pb);
    out
}

pub fn decode_step_decision(bytes: &[u8]) -> Result<StepDecisionFrame, String> {
    if bytes.len() < OUT_HDR_LEN + OUT_ACTION_LEN + OUT_BREAKDOWN_LEN {
        return Err("FXKD decision frame too short".to_owned());
    }
    if read_u32(bytes, 0) != FXKD_MAGIC {
        return Err("Invalid FXKD decision magic".to_owned());
    }
    let status = DecisionStatus::from_u8(bytes[4]);
    let goal_truth = TruthValue::from_u8(bytes[5]);
    let raw_flags = bytes[6];
    let has_action = (raw_flags & 0x80) != 0;
    let flags = raw_flags & 0x7F;
    let decision_us = read_u32(bytes, 8);
    let proof_id_hash = read_u64(bytes, 12);
    let state_sig_u64 = read_u64(bytes, 20);
    let total_score_fx10k = read_u64(bytes, 28) as i64;
    let runner_cnt = read_u16(bytes, 36) as usize;
    let deriv_cnt = read_u16(bytes, 38) as usize;

    let mut pos = OUT_HDR_LEN;
    let action = if has_action {
        let action_id = read_u16(bytes, pos);
        let safety = bytes[pos + 2];
        let packed = bytes[pos + 3];
        let target_slot = read_u32(bytes, pos + 4);
        let rule_idx = read_u32(bytes, pos + 8);
        Some(ActionDecision {
            action_id,
            target_slot,
            safety,
            rule_layer: KnowledgeLayer::from_u8(packed & 0x03),
            rule_grade: EvidenceGrade::from_u8((packed >> 2) & 0x07),
            rule_kind: RuleKind::from_u8((packed >> 5) & 0x03),
            rule_idx,
        })
    } else {
        None
    };
    pos += OUT_ACTION_LEN;

    let mut bd = [0i64; 8];
    for slot in &mut bd {
        *slot = read_u64(bytes, pos) as i64;
        pos += 8;
    }

    let mut derivations = Vec::with_capacity(deriv_cnt);
    for _ in 0..deriv_cnt {
        if pos + OUT_DERIV_LEN > bytes.len() {
            return Err("FXKD decision derivations truncated".to_owned());
        }
        derivations.push(DerivRef {
            kind: bytes[pos],
            layer: bytes[pos + 1],
            seq_or_slot: read_u32(bytes, pos + 4),
        });
        pos += OUT_DERIV_LEN;
    }

    let mut runner_ups = Vec::with_capacity(runner_cnt);
    for _ in 0..runner_cnt {
        if pos + OUT_RUNNER_LEN > bytes.len() {
            return Err("FXKD decision runner-ups truncated".to_owned());
        }
        runner_ups.push(RunnerUpRec {
            rule_idx: read_u32(bytes, pos),
            reason: bytes[pos + 4],
            failed_clause_idx: read_u16(bytes, pos + 6),
            score_fx10k: read_u64(bytes, pos + 8) as i64,
        });
        pos += OUT_RUNNER_LEN;
    }

    Ok(StepDecisionFrame {
        status,
        goal_truth,
        flags,
        decision_us,
        proof_id_hash,
        state_sig_u64,
        total_score_fx10k,
        action,
        breakdown: ScoreBreakdown8::from_array(bd),
        derivations,
        runner_ups,
    })
}

/// Environment definition registered once per session (action & attr ID tables).
#[derive(Clone, Debug, Default)]
pub struct EnvDef {
    pub env_id: String,
    pub attr_version: u32,
    pub action_names: Vec<String>,
    pub attr_names: Vec<String>,
}

/// Goal specification registered once per goal handle.
#[derive(Clone, Debug)]
pub struct GoalSpec {
    pub goal_id: String,
    pub target_pred: String,
    pub target_concept: Option<String>,
    pub min_truth: TruthValue,
    pub allow_lasting: bool,
    pub max_steps: u32,
}

impl Default for GoalSpec {
    fn default() -> Self {
        Self {
            goal_id: String::new(),
            target_pred: String::new(),
            target_concept: None,
            min_truth: TruthValue::True,
            allow_lasting: false,
            max_steps: 64,
        }
    }
}

#[allow(dead_code)]
const _UNUSED_NONE: u32 = NONE_U32;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wire_delta_and_decision_roundtrip() {
        let delta = StepDeltaOwned {
            flags: IN_FLAG_FULL_RESET | IN_FLAG_ALLOW_LASTING,
            env_handle: 1,
            goal_handle: 42,
            step_index: 7,
            observed_at_ms: 1_700_000_000_123,
            node_ops: vec![NodeOpOwned {
                op: NodeOpKind::Add,
                node_slot: 0,
                parent_slot: NONE_U32,
                action_mask: 0b101,
                node_id: "node_root".to_owned(),
            }],
            attr_ops: vec![AttrOpOwned {
                node_slot: 0,
                attr_id: 2,
                kind: AttrValKind::Str,
                str_val: "Total $49.99".to_owned(),
                f64_val: 0.0,
                bool_val: false,
                node_ref: NONE_U32,
            }],
            ctx_ops: vec![CtxOpOwned {
                key_id: 0,
                value: Some("active".to_owned()),
            }],
        };
        let mut buf = Vec::new();
        encode_step_delta(&delta, &mut buf);
        let view = StepDeltaView::decode(&buf).unwrap();
        assert_eq!(view.goal_handle, 42);
        assert_eq!(view.step_index, 7);
        assert_eq!(view.node_op(0).unwrap().node_id, "node_root");
        assert_eq!(view.attr_op(0).unwrap().str_val, "Total $49.99");
        assert_eq!(view.ctx_op(0).unwrap().value, Some("active"));

        let dec = StepDecisionFrame {
            status: DecisionStatus::Act,
            goal_truth: TruthValue::Unknown,
            flags: OUT_FLAG_REQUIRES_PERM,
            decision_us: 245,
            proof_id_hash: 0xdead_beef,
            state_sig_u64: 0x1234_5678,
            total_score_fx10k: 1_250_000,
            action: Some(ActionDecision {
                action_id: 3,
                target_slot: 0,
                safety: 1,
                rule_layer: KnowledgeLayer::L2Environment,
                rule_grade: EvidenceGrade::Validated,
                rule_kind: RuleKind::Transition,
                rule_idx: 19,
            }),
            breakdown: ScoreBreakdown8 {
                layer: 1_000_000,
                evidence_grade: 250_000,
                ..Default::default()
            },
            derivations: vec![DerivRef {
                kind: 3,
                layer: 1,
                seq_or_slot: 19,
            }],
            runner_ups: vec![RunnerUpRec {
                rule_idx: 4,
                score_fx10k: 900_000,
                reason: 2,
                failed_clause_idx: 1,
            }],
        };
        encode_step_decision(&dec, &mut buf);
        let dec2 = decode_step_decision(&buf).unwrap();
        assert_eq!(dec, dec2);
    }
}
