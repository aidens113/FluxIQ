//! `FxkmUnifiedRuntime` — fused zero-copy 4-layer (`L1 + L2 + L2.5 + L3`)
//! sub-1ms decision runtime inside `@fluxiq/fxkm`.

pub mod arena;
pub mod bytecode;
pub mod engine;
pub mod filters;
pub mod ground_match;
pub mod grounder;
pub mod prefetch;
pub mod relations;
pub mod rete_k3;
pub mod rule_ir;
pub mod scorer;
pub mod session;
pub mod sym_cache;
pub mod wire;

pub use arena::{ArenaAttr, ArenaNode, ArenaObs, DeltaIngestResult, L3Arena};
pub use bytecode::{BytecodeInstr, CompiledRule, Opcode, RuleConst, RuleProgram};
pub use filters::{
    DynamicBlockedBloom, ExactHashSet, FastTombstoneSet, FilterView, OwnedSkipFilters,
    PartitionedXor8, PartitionedXor8View,
};
pub use grounder::{
    ground_tokens_wsd, parse_typed_values, GroundedConcept, GroundedSense, ParsedValue,
};
pub use prefetch::{
    open_random_access, prefetch_ranges, warm_hot_sections, ParallelPreadPool, PreadReq, WarmReport,
};
pub use relations::{
    check_rel_closure, format_valid, math_eval, spatial_dist, temporal_rel, unit_convert,
    BridgeEdge, RelPredicate, TombstonedIsaEdge, UnifiedIsaOracle,
};
pub use rete_k3::{k3_and, k3_not, k3_or, CompletenessMask, DerivedFact, ReteK3Engine};
pub use scorer::{build_decision_frame, cmp_candidates, js_round_fx10k, score_rule, CandidateRecord};
pub use session::{FxkmRuntimeSession, SessionStats};
pub use sym_cache::{SymMeta, UnifiedSymHandle, UnifiedSymTable};
pub use wire::{
    decode_step_decision, encode_step_decision, encode_step_delta, ActionDecision, AttrOpOwned,
    AttrValKind, CtxOpOwned, DecisionStatus, DerivRef, EnvDef, GoalSpec, NodeOpKind, NodeOpOwned,
    RunnerUpRec, ScoreBreakdown8, StepDecisionFrame, StepDeltaOwned, StepDeltaView, FXKD_MAGIC,
    IN_FLAG_ALLOW_LASTING, IN_FLAG_BLOCK_LASTING, IN_FLAG_FULL_RESET, IN_FLAG_NEED_FULL_RUNNERS,
    OUT_FLAG_CYCLE_DETECTED, OUT_FLAG_REQUIRES_PERM, OUT_FLAG_UNCHANGED_SHORTCUT,
};
