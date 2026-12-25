//! Typed compiled IR for `@fluxiq/contracts/connections` rules, `Environment`,
//! `GoalSpec`, and shared live `WalMirror` state (zero runtime JSON reparsing).

use std::collections::{BTreeMap, HashMap, HashSet};

use serde::Deserialize;
use serde_json::Value;

use crate::format::{
    cmp_utf16_code_units, hash64, semantic_fact_key, semantic_lexicon_key, semantic_rule_key,
    EvidenceGrade, KnowledgeLayer, PartOfSpeech, Polarity, RuleKind, TruthValue,
};
use crate::rules::RuleRecord;
use crate::wal::{L25WalOverlay, WalFact, WalLexicon, WalRule};

/// Safety rank constants matching `planner/action-spec.ts`.
pub const SAFETY_READ_ONLY: u8 = 0;
pub const SAFETY_REVERSIBLE: u8 = 1;
pub const SAFETY_LASTING: u8 = 2;

/// Runner-up reason codes (mapped identically to TS `ContrastiveRunnerUp["reason"]`).
pub const REASON_OUTRANKED: u8 = 1;
pub const REASON_PRECONDITION_UNKNOWN: u8 = 2;
pub const REASON_PRECONDITION_FALSE: u8 = 3;
pub const REASON_BLOCKED_BY_SAFETY: u8 = 4;
pub const REASON_CYCLE_DETECTED: u8 = 5;
pub const REASON_NEEDS_REFINEMENT: u8 = 6;

pub fn reason_name(code: u8) -> &'static str {
    match code {
        REASON_OUTRANKED => "outranked",
        REASON_PRECONDITION_UNKNOWN => "precondition_unknown",
        REASON_PRECONDITION_FALSE => "precondition_false",
        REASON_BLOCKED_BY_SAFETY => "blocked_by_safety",
        REASON_CYCLE_DETECTED => "cycle_detected",
        REASON_NEEDS_REFINEMENT => "needs_refinement",
        _ => "precondition_unknown",
    }
}

/// Concrete or variable term in compiled rule / goal IR.
#[derive(Clone, Debug)]
pub enum TermVal {
    NodeId(String),
    Str(String),
    Num(f64),
    Bool(bool),
    Null,
}

impl TermVal {
    #[inline]
    pub fn eq_exact(&self, other: &Self) -> bool {
        match (self, other) {
            (Self::NodeId(a), Self::NodeId(b)) => a == b,
            (Self::Str(a), Self::Str(b)) => a == b,
            (Self::Num(a), Self::Num(b)) => {
                if a.is_nan() || b.is_nan() {
                    false
                } else {
                    *a == *b
                }
            }
            (Self::Bool(a), Self::Bool(b)) => a == b,
            (Self::Null, Self::Null) => true,
            _ => false,
        }
    }

    pub fn from_json_literal(v: &Value) -> Option<Self> {
        match v {
            Value::String(s) => Some(Self::Str(s.clone())),
            Value::Number(n) => n.as_f64().map(Self::Num),
            Value::Bool(b) => Some(Self::Bool(*b)),
            Value::Null => Some(Self::Null),
            _ => None,
        }
    }

    pub fn serialize_canonical(&self) -> String {
        match self {
            Self::NodeId(s) => format!("node:{s}"),
            Self::Str(s) => format!("lit:{}", serde_json::to_string(s).unwrap_or_default()),
            Self::Num(n) => {
                if *n == 0.0 {
                    "lit:0".to_owned()
                } else if n.fract() == 0.0 && n.abs() < 9_007_199_254_740_991.0 {
                    format!("lit:{}", *n as i64)
                } else {
                    format!("lit:{n}")
                }
            }
            Self::Bool(b) => if *b { "lit:true".to_owned() } else { "lit:false".to_owned() },
            Self::Null => "lit:null".to_owned(),
        }
    }

    pub fn to_json_value(&self) -> Value {
        match self {
            Self::NodeId(s) | Self::Str(s) => Value::String(s.clone()),
            Self::Num(n) => {
                if n.is_finite() {
                    if n.fract() == 0.0 && n.abs() < 9_007_199_254_740_991.0 {
                        Value::Number((*n as i64).into())
                    } else {
                        serde_json::Number::from_f64(*n).map_or(Value::Null, Value::Number)
                    }
                } else {
                    Value::Number(0.into())
                }
            }
            Self::Bool(b) => Value::Bool(*b),
            Self::Null => Value::Null,
        }
    }

    pub fn as_str(&self) -> Option<&str> {
        match self {
            Self::Str(s) | Self::NodeId(s) => Some(s.as_str()),
            _ => None,
        }
    }

    pub fn as_f64(&self) -> Option<f64> {
        match self {
            Self::Num(n) => Some(*n),
            _ => None,
        }
    }
}

#[derive(Clone, Debug)]
pub enum TermIr {
    Ground(TermVal),
    Var { name: String, value_type: Option<String> },
}

#[derive(Clone, Debug)]
pub struct AtomIr {
    pub pred: String,
    pub pred_hash: u64,
    pub args: Vec<TermIr>,
}

#[derive(Clone, Debug)]
pub struct ClauseIr {
    pub atom: AtomIr,
    pub expected: TruthValue,
}

#[derive(Clone, Debug)]
pub struct ActionSpecIr {
    pub action: String,
    pub target: Option<TermIr>,
    pub params: Vec<(String, TermIr)>,
}

#[derive(Clone, Debug)]
pub enum MethodStepIr {
    Subgoal(AtomIr),
    Action(ActionSpecIr),
}

#[derive(Clone, Debug, Default)]
pub struct ProvenanceIr {
    pub support_count: u32,
    pub distinct_contexts: u32,
    pub counterexample_count: u32,
    pub specificity: u32,
    pub recency_ms: i64,
    pub linguistic_match: f64,
}

#[derive(Clone, Debug)]
pub struct RuleIr {
    pub idx: u32,
    pub rule_id: String,
    pub kind: RuleKind,
    pub layer: KnowledgeLayer,
    pub grade: EvidenceGrade,
    pub enabled: bool,
    pub stratum: u8,
    pub safety: u8,
    pub when: Vec<ClauseIr>,
    pub assert_atom: Option<AtomIr>,
    pub assert_truth: TruthValue,
    pub do_action: Option<ActionSpecIr>,
    pub goal_atom: Option<AtomIr>,
    pub method_steps: Vec<MethodStepIr>,
    pub provenance: ProvenanceIr,
}

fn parse_term_ir(v: &Value) -> Option<TermIr> {
    let obj = v.as_object()?;
    match obj.get("kind").and_then(Value::as_str)? {
        "literal" => TermVal::from_json_literal(obj.get("value")?).map(TermIr::Ground),
        "nodeId" => Some(TermIr::Ground(TermVal::NodeId(
            obj.get("nodeId")?.as_str()?.to_owned(),
        ))),
        "variable" => Some(TermIr::Var {
            name: obj.get("name")?.as_str()?.to_owned(),
            value_type: obj
                .get("valueType")
                .and_then(Value::as_str)
                .map(str::to_owned),
        }),
        _ => None,
    }
}

fn parse_atom_ir(v: &Value) -> Option<AtomIr> {
    let obj = v.as_object()?;
    let pred = obj.get("predicate")?.as_str()?.to_owned();
    let args_val = obj.get("args")?.as_array()?;
    let mut args = Vec::with_capacity(args_val.len());
    for a in args_val {
        args.push(parse_term_ir(a)?);
    }
    Some(AtomIr {
        pred_hash: hash64(pred.as_bytes()),
        pred,
        args,
    })
}

fn parse_clause_ir(v: &Value) -> Option<ClauseIr> {
    let obj = v.as_object()?;
    let atom = parse_atom_ir(obj.get("atom")?)?;
    let expected = match obj.get("expectedTruth").and_then(Value::as_str) {
        Some("false") => TruthValue::False,
        Some("unknown") => TruthValue::Unknown,
        _ => TruthValue::True,
    };
    Some(ClauseIr { atom, expected })
}

fn parse_action_spec_ir(v: &Value) -> Option<ActionSpecIr> {
    let obj = v.as_object()?;
    let action = obj.get("action")?.as_str()?.to_owned();
    let target = obj.get("target").and_then(parse_term_ir);
    let mut params = Vec::new();
    if let Some(pobj) = obj.get("params").and_then(Value::as_object) {
        for (k, pv) in pobj {
            if let Some(t) = parse_term_ir(pv) {
                params.push((k.clone(), t));
            }
        }
        params.sort_by(|a, b| cmp_utf16_code_units(&a.0, &b.0));
    }
    Some(ActionSpecIr {
        action,
        target,
        params,
    })
}

fn parse_safety(s: Option<&str>) -> u8 {
    match s {
        Some("read_only") => SAFETY_READ_ONLY,
        Some("lasting") => SAFETY_LASTING,
        _ => SAFETY_REVERSIBLE,
    }
}

fn parse_provenance(v: Option<&Value>, fallback_spec: usize) -> ProvenanceIr {
    let Some(obj) = v.and_then(Value::as_object) else {
        return ProvenanceIr {
            support_count: 1,
            distinct_contexts: 1,
            counterexample_count: 0,
            specificity: fallback_spec as u32,
            recency_ms: 0,
            linguistic_match: 1.0,
        };
    };
    ProvenanceIr {
        support_count: obj.get("supportCount").and_then(Value::as_u64).unwrap_or(1) as u32,
        distinct_contexts: obj
            .get("distinctContextCount")
            .and_then(Value::as_u64)
            .unwrap_or(1) as u32,
        counterexample_count: obj
            .get("logicalCounterexampleCount")
            .and_then(Value::as_u64)
            .unwrap_or(0) as u32,
        specificity: obj
            .get("specificity")
            .and_then(Value::as_u64)
            .unwrap_or(fallback_spec as u64) as u32,
        recency_ms: obj.get("recencyMs").and_then(Value::as_i64).unwrap_or(0),
        linguistic_match: obj
            .get("linguisticMatchStrength")
            .and_then(Value::as_f64)
            .unwrap_or(1.0),
    }
}

/// Parses an `.fxkm` `[S6]` `RuleRecord` (or WAL rule) into full typed `RuleIr`.
pub fn compile_rule_ir(
    idx: u32,
    rule_id: &str,
    kind: RuleKind,
    layer: KnowledgeLayer,
    grade: EvidenceGrade,
    enabled: bool,
    body_json: &[u8],
) -> Option<RuleIr> {
    let val: Value = serde_json::from_slice(body_json).ok()?;
    let obj = val.as_object()?;
    let when_arr = obj.get("when").and_then(Value::as_array);
    let mut when = Vec::with_capacity(when_arr.map_or(0, Vec::len));
    if let Some(arr) = when_arr {
        for c in arr {
            if let Some(ci) = parse_clause_ir(c) {
                when.push(ci);
            }
        }
    }
    let stratum = obj.get("stratum").and_then(Value::as_u64).unwrap_or(0).min(63) as u8;
    let safety = parse_safety(obj.get("safety").and_then(Value::as_str));
    let assert_atom = obj.get("assert").and_then(parse_atom_ir);
    let assert_truth = match obj.get("assertTruth").and_then(Value::as_str) {
        Some("false") => TruthValue::False,
        Some("unknown") => TruthValue::Unknown,
        _ => TruthValue::True,
    };
    let do_action = obj.get("do").and_then(parse_action_spec_ir);
    let goal_atom = obj.get("goal").and_then(parse_atom_ir);
    let mut method_steps = Vec::new();
    if let Some(steps) = obj.get("steps").and_then(Value::as_array) {
        for s in steps {
            let Some(so) = s.as_object() else { continue };
            match so.get("kind").and_then(Value::as_str) {
                Some("subgoal") => {
                    if let Some(g) = so.get("goal").and_then(parse_atom_ir) {
                        method_steps.push(MethodStepIr::Subgoal(g));
                    }
                }
                Some("action") => {
                    if let Some(a) = so.get("action").and_then(parse_action_spec_ir) {
                        method_steps.push(MethodStepIr::Action(a));
                    }
                }
                _ => {}
            }
        }
    }
    let provenance = parse_provenance(obj.get("provenance"), when.len());
    let actual_enabled = obj.get("enabled").and_then(Value::as_bool).unwrap_or(enabled);
    let actual_id = obj
        .get("id")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .unwrap_or(rule_id)
        .to_owned();

    Some(RuleIr {
        idx,
        rule_id: actual_id,
        kind,
        layer,
        grade,
        enabled: actual_enabled,
        stratum,
        safety,
        when,
        assert_atom,
        assert_truth,
        do_action,
        goal_atom,
        method_steps,
        provenance,
    })
}

pub fn compile_fxkm_rule_ir(idx: u32, rec: &RuleRecord) -> Option<RuleIr> {
    compile_rule_ir(idx, &rec.rule_id, rec.kind, rec.layer, rec.grade, rec.enabled, &rec.body_json)
}

pub fn compile_wal_rule_ir(idx: u32, rec: &WalRule) -> Option<RuleIr> {
    compile_rule_ir(idx, &rec.rule_id, rec.kind, rec.layer, rec.grade, rec.enabled, &rec.body_json)
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvActionDef {
    pub name: String,
    #[serde(default)]
    pub offered_on_shown: bool,
    #[serde(default)]
    pub lasting: bool,
    #[serde(default)]
    pub returns_data: bool,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvDefFull {
    pub env_id: String,
    #[serde(default = "default_attr_ver")]
    pub attr_version: u32,
    #[serde(default)]
    pub actions: Vec<EnvActionDef>,
    #[serde(default)]
    pub attr_names: Vec<String>,
    #[serde(default)]
    pub ctx_keys: Vec<String>,
}

fn default_attr_ver() -> u32 {
    1
}

impl EnvDefFull {
    pub fn action_id(&self, name: &str) -> Option<u16> {
        self.actions.iter().position(|a| a.name == name).map(|i| i as u16)
    }

    pub fn action_def(&self, name: &str) -> Option<&EnvActionDef> {
        self.actions.iter().find(|a| a.name == name)
    }
}

#[derive(Clone, Debug)]
pub struct GoalConstraintIr {
    pub field: String,
    pub operator: String,
    pub value: TermIr,
}

#[derive(Clone, Debug)]
pub struct GoalSelectIr {
    pub target_var: String,
    pub order_by: Option<String>,
    pub direction: String, // "asc" | "desc"
    pub limit: Option<usize>,
}

#[derive(Clone, Debug)]
pub enum GoalSpecIr {
    AchieveFacts {
        id: Option<String>,
        facts: Vec<ClauseIr>,
        verify: Vec<ClauseIr>,
        constraints: Vec<GoalConstraintIr>,
        select: Option<GoalSelectIr>,
        input_bindings: BTreeMap<String, Value>,
    },
    ExtractData {
        id: Option<String>,
        fields: Vec<String>,
        verify: Vec<ClauseIr>,
        constraints: Vec<GoalConstraintIr>,
        select: Option<GoalSelectIr>,
        input_bindings: BTreeMap<String, Value>,
    },
    Sequence {
        id: Option<String>,
        steps: Vec<GoalSpecIr>,
        verify: Vec<ClauseIr>,
        constraints: Vec<GoalConstraintIr>,
        select: Option<GoalSelectIr>,
        input_bindings: BTreeMap<String, Value>,
    },
    AnyOf {
        id: Option<String>,
        alternatives: Vec<GoalSpecIr>,
        verify: Vec<ClauseIr>,
        constraints: Vec<GoalConstraintIr>,
        select: Option<GoalSelectIr>,
        input_bindings: BTreeMap<String, Value>,
    },
}

impl GoalSpecIr {
    pub fn id_or_kind(&self) -> &str {
        match self {
            Self::AchieveFacts { id, .. } => id.as_deref().unwrap_or("achieve_facts"),
            Self::ExtractData { id, .. } => id.as_deref().unwrap_or("extract_data"),
            Self::Sequence { id, .. } => id.as_deref().unwrap_or("sequence"),
            Self::AnyOf { id, .. } => id.as_deref().unwrap_or("any_of"),
        }
    }

    pub fn kind_name(&self) -> &'static str {
        match self {
            Self::AchieveFacts { .. } => "achieve_facts",
            Self::ExtractData { .. } => "extract_data",
            Self::Sequence { .. } => "sequence",
            Self::AnyOf { .. } => "any_of",
        }
    }

    pub fn input_bindings(&self) -> &BTreeMap<String, Value> {
        match self {
            Self::AchieveFacts { input_bindings, .. }
            | Self::ExtractData { input_bindings, .. }
            | Self::Sequence { input_bindings, .. }
            | Self::AnyOf { input_bindings, .. } => input_bindings,
        }
    }

    pub fn constraints(&self) -> &[GoalConstraintIr] {
        match self {
            Self::AchieveFacts { constraints, .. }
            | Self::ExtractData { constraints, .. }
            | Self::Sequence { constraints, .. }
            | Self::AnyOf { constraints, .. } => constraints,
        }
    }

    pub fn select(&self) -> Option<&GoalSelectIr> {
        match self {
            Self::AchieveFacts { select, .. }
            | Self::ExtractData { select, .. }
            | Self::Sequence { select, .. }
            | Self::AnyOf { select, .. } => select.as_ref(),
        }
    }

    pub fn verify(&self) -> &[ClauseIr] {
        match self {
            Self::AchieveFacts { verify, .. }
            | Self::ExtractData { verify, .. }
            | Self::Sequence { verify, .. }
            | Self::AnyOf { verify, .. } => verify,
        }
    }
}

pub fn parse_goal_spec_json(json: &str) -> Result<GoalSpecIr, String> {
    let val: Value = serde_json::from_str(json).map_err(|e| format!("Invalid GoalSpec JSON: {e}"))?;
    parse_goal_value(&val)
}

fn parse_goal_value(val: &Value) -> Result<GoalSpecIr, String> {
    let obj = val.as_object().ok_or_else(|| "GoalSpec must be JSON object".to_owned())?;
    let id = obj.get("id").and_then(Value::as_str).map(str::to_owned);
    let kind = obj.get("kind").and_then(Value::as_str).unwrap_or("achieve_facts");
    let verify: Vec<ClauseIr> = obj
        .get("verify")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(parse_clause_ir).collect())
        .unwrap_or_default();
    let constraints: Vec<GoalConstraintIr> = obj
        .get("constraints")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|c| {
                    let co = c.as_object()?;
                    Some(GoalConstraintIr {
                        field: co.get("field")?.as_str()?.to_owned(),
                        operator: co.get("operator")?.as_str()?.to_owned(),
                        value: parse_term_ir(co.get("value")?)?,
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    let select = obj.get("select").and_then(Value::as_object).and_then(|so| {
        Some(GoalSelectIr {
            target_var: so.get("targetVar")?.as_str()?.to_owned(),
            order_by: so.get("orderBy").and_then(Value::as_str).map(str::to_owned),
            direction: so
                .get("direction")
                .and_then(Value::as_str)
                .unwrap_or("asc")
                .to_owned(),
            limit: so.get("limit").and_then(Value::as_u64).map(|n| n as usize),
        })
    });
    let mut input_bindings = BTreeMap::new();
    if let Some(ib) = obj.get("inputBindings").and_then(Value::as_object) {
        for (k, v) in ib {
            input_bindings.insert(k.clone(), v.clone());
        }
    }
    match kind {
        "achieve_facts" => {
            let facts = obj
                .get("facts")
                .and_then(Value::as_array)
                .map(|a| a.iter().filter_map(parse_clause_ir).collect())
                .unwrap_or_default();
            Ok(GoalSpecIr::AchieveFacts {
                id,
                facts,
                verify,
                constraints,
                select,
                input_bindings,
            })
        }
        "extract_data" => {
            let fields = obj
                .get("fields")
                .and_then(Value::as_array)
                .map(|a| a.iter().filter_map(Value::as_str).map(str::to_owned).collect())
                .unwrap_or_default();
            Ok(GoalSpecIr::ExtractData {
                id,
                fields,
                verify,
                constraints,
                select,
                input_bindings,
            })
        }
        "sequence" => {
            let mut steps = Vec::new();
            if let Some(arr) = obj.get("steps").and_then(Value::as_array) {
                for s in arr {
                    steps.push(parse_goal_value(s)?);
                }
            }
            Ok(GoalSpecIr::Sequence {
                id,
                steps,
                verify,
                constraints,
                select,
                input_bindings,
            })
        }
        "any_of" => {
            let mut alternatives = Vec::new();
            if let Some(arr) = obj.get("alternatives").and_then(Value::as_array) {
                for s in arr {
                    alternatives.push(parse_goal_value(s)?);
                }
            }
            Ok(GoalSpecIr::AnyOf {
                id,
                alternatives,
                verify,
                constraints,
                select,
                input_bindings,
            })
        }
        other => Err(format!("Unsupported GoalSpec kind: {other}")),
    }
}

/// Decodes `FactTerm[]` from a fact's `extras_json` (`{"args":[...]}`) when present.
pub fn decode_fact_args_from_extras(extras: Option<&[u8]>, arg0: &str, arg1: Option<&str>) -> Vec<TermVal> {
    if let Some(raw) = extras {
        if let Ok(v) = serde_json::from_slice::<Value>(raw) {
            if let Some(arr) = v.get("args").and_then(Value::as_array) {
                let mut out = Vec::with_capacity(arr.len());
                for a in arr {
                    if let Some(TermIr::Ground(tv)) = parse_term_ir(a) {
                        out.push(tv);
                    }
                }
                if !out.is_empty() {
                    return out;
                }
            }
        }
    }
    let mut out = Vec::with_capacity(2);
    out.push(TermVal::Str(arg0.to_owned()));
    if let Some(a1) = arg1 {
        out.push(TermVal::Str(a1.to_owned()));
    }
    out
}

/// Live in-process mirror of `FxkmStoreHandle`'s L2.5 WAL mutations + compaction epoch.
/// Keeps `FxkmRuntimeSession` synchronized in O(1) atomic read when no writes occurred.
#[derive(Clone, Debug, Default)]
pub struct WalMirror {
    pub epoch: u64,
    pub facts: HashMap<u64, WalFact>,
    pub fact_tombstones: HashSet<u64>,
    pub tombstone_triples: Vec<(String, String, Option<String>)>,
    pub lexicon: HashMap<u64, WalLexicon>,
    pub lex_tombstones: HashSet<u64>,
    pub rules: HashMap<u64, WalRule>,
    pub rule_tombstones: HashSet<u64>,
}

impl WalMirror {
    pub fn from_wal_overlay(wal: &L25WalOverlay) -> Self {
        let mut m = Self {
            epoch: wal.epoch,
            facts: wal.facts.values().map(|f| (f.sem_key, f.clone())).collect(),
            fact_tombstones: wal.fact_tombstones.iter().copied().collect(),
            tombstone_triples: Vec::new(),
            lexicon: wal.lexicon.values().map(|l| (l.sem_key, l.clone())).collect(),
            lex_tombstones: wal.lex_tombstones.iter().copied().collect(),
            rules: wal.rules.values().map(|r| (r.sem_key, r.clone())).collect(),
            rule_tombstones: wal.rule_tombstones.iter().copied().collect(),
        };
        if m.epoch == 0 && (!m.facts.is_empty() || !m.fact_tombstones.is_empty() || !m.rules.is_empty()) {
            m.epoch = 1;
        }
        m
    }

    pub fn record_upsert_fact(
        &mut self,
        predicate: String,
        arg0: String,
        arg1: Option<String>,
        grade: EvidenceGrade,
        truth: TruthValue,
        extras: Option<Vec<u8>>,
        sem_key: u64,
    ) {
        self.fact_tombstones.remove(&sem_key);
        self.facts.insert(
            sem_key,
            WalFact {
                seq: 0,
                sem_key,
                predicate,
                arg0,
                arg1,
                layer: KnowledgeLayer::L2_5Workspace,
                grade,
                truth,
                extras,
                source: String::new(),
                license: String::new(),
                metadata_json: String::new(),
            },
        );
        self.epoch = self.epoch.wrapping_add(1);
    }

    pub fn record_tombstone_fact(&mut self, predicate: &str, arg0: &str, arg1: Option<&str>, extras: Option<&[u8]>) {
        let sk = semantic_fact_key(predicate, arg0, arg1, extras.unwrap_or(&[]));
        self.facts.remove(&sk);
        self.fact_tombstones.insert(sk);
        self.tombstone_triples
            .push((predicate.to_owned(), arg0.to_owned(), arg1.map(str::to_owned)));
        self.epoch = self.epoch.wrapping_add(1);
    }

    pub fn record_upsert_lexicon(
        &mut self,
        concept: String,
        surface_forms: Vec<String>,
        polarity: Polarity,
        pos: Option<PartOfSpeech>,
        grade: EvidenceGrade,
        weight_f64: f64,
        negates: Vec<String>,
        synonyms: Vec<String>,
        sem_key: u64,
    ) {
        self.lex_tombstones.remove(&sem_key);
        self.lexicon.insert(
            sem_key,
            WalLexicon {
                seq: 0,
                sem_key,
                concept,
                surface_forms,
                polarity,
                pos,
                layer: KnowledgeLayer::L2_5Workspace,
                grade,
                weight_q8: (weight_f64.clamp(0.0, 1.0) * 255.0).round() as u8,
                negates,
                synonyms,
                source: String::new(),
                license: String::new(),
                metadata_json: String::new(),
            },
        );
        self.epoch = self.epoch.wrapping_add(1);
    }

    pub fn record_tombstone_lexicon(&mut self, concept: &str, primary_surface: &str, polarity: Polarity) {
        let sk = semantic_lexicon_key(concept, primary_surface, polarity);
        self.lexicon.remove(&sk);
        self.lex_tombstones.insert(sk);
        self.epoch = self.epoch.wrapping_add(1);
    }

    #[allow(clippy::too_many_arguments)]
    pub fn record_upsert_rule(
        &mut self,
        rule_id: String,
        name: String,
        kind: RuleKind,
        grade: EvidenceGrade,
        enabled: bool,
        goal_preds: Vec<String>,
        when_preds: Vec<String>,
        actions: Vec<String>,
        concepts: Vec<String>,
        body_json: Vec<u8>,
        sem_key: u64,
    ) {
        self.rule_tombstones.remove(&sem_key);
        self.rules.insert(
            sem_key,
            WalRule {
                seq: 0,
                sem_key,
                rule_id,
                name,
                kind,
                layer: KnowledgeLayer::L2_5Workspace,
                grade,
                enabled,
                goal_preds,
                when_preds,
                actions,
                concepts,
                body_json,
                source: String::new(),
                license: String::new(),
                metadata_json: String::new(),
            },
        );
        self.epoch = self.epoch.wrapping_add(1);
    }

    pub fn record_tombstone_rule(&mut self, rule_id: &str) {
        let sk = semantic_rule_key(rule_id);
        self.rules.remove(&sk);
        self.rule_tombstones.insert(sk);
        self.epoch = self.epoch.wrapping_add(1);
    }

    pub fn bump_compacted(&mut self) {
        self.facts.clear();
        self.lexicon.clear();
        self.rules.clear();
        self.epoch = self.epoch.wrapping_add(1);
    }
}

/// Deterministic canonical JSON string for parameter maps (matches `action-spec.ts`).
pub fn canonical_params_json(params: &[(String, TermVal)]) -> String {
    if params.is_empty() {
        return "{}".to_owned();
    }
    let mut sorted: Vec<&(String, TermVal)> = params.iter().collect();
    sorted.sort_by(|a, b| cmp_utf16_code_units(&a.0, &b.0));
    let mut out = String::from("{");
    for (i, (k, v)) in sorted.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str(&serde_json::to_string(k).unwrap_or_default());
        out.push(':');
        out.push_str(&serde_json::to_string(&v.to_json_value()).unwrap_or_default());
    }
    out.push('}');
    out
}
