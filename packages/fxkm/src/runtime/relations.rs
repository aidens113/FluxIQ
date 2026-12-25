//! Unified 3-tier `is_a` oracle (Tier A O(1) `[S7]`, Tier B RAM cross-layer
//! bridge supergraph, Tier C scoped tombstone fallback), 16 relational closure
//! operators, and 5 pure deterministic compute built-ins.

use std::collections::{HashSet, VecDeque};

use crate::format::{KnowledgeLayer, TruthValue, NONE_U32};
use crate::reader::FxkmFile;
use crate::runtime::filters::FastTombstoneSet;

/// Cross-layer bridge edge connecting e.g. `l2:action_x is_a l1:entity`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct BridgeEdge {
    pub src_layer: KnowledgeLayer,
    pub src_sym: u32,
    pub dst_layer: KnowledgeLayer,
    pub dst_sym: u32,
}

/// Recorded tombstoned L1 `is_a(child, parent)` edge for exact Tier-C soundness.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TombstonedIsaEdge {
    pub child_sym: u32,
    pub parent_sym: u32,
    pub child_scc: u32,
    pub parent_scc: u32,
}

/// 3-tier unified `is_a` oracle keeping `[S7]` O(1) even with thousands of L2.5 tombstones.
pub struct UnifiedIsaOracle {
    pub bridges: Vec<BridgeEdge>,
    pub tombstoned_isa_edges: Vec<TombstonedIsaEdge>,
    pub is_a_sym_l1: u32,
}

impl Default for UnifiedIsaOracle {
    fn default() -> Self {
        Self::new(NONE_U32)
    }
}

impl UnifiedIsaOracle {
    pub fn new(is_a_sym_l1: u32) -> Self {
        Self {
            bridges: Vec::new(),
            tombstoned_isa_edges: Vec::new(),
            is_a_sym_l1,
        }
    }

    pub fn add_bridge(&mut self, edge: BridgeEdge) {
        if !self.bridges.contains(&edge) {
            self.bridges.push(edge);
        }
    }

    pub fn record_isa_tombstone(
        &mut self,
        tombs: &mut FastTombstoneSet,
        child_sym: u32,
        parent_sym: u32,
        child_scc: u32,
        parent_scc: u32,
    ) {
        tombs.insert_isa_tombstone(self.is_a_sym_l1, child_sym, parent_sym, child_scc, parent_scc);
        self.tombstoned_isa_edges.push(TombstonedIsaEdge {
            child_sym,
            parent_sym,
            child_scc,
            parent_scc,
        });
    }

    /// Exact L1 `is_subtype_of` with 3-tier defense:
    /// - Tier A (`~30–80 ns`): O(1) `[S7]` with cached `tax_scc_l1` + `hub_bloom`.
    /// - Tier B: RAM bridge supergraph when cross-layer edges exist.
    /// - Tier C: Scoped tombstone BFS only when a tombstoned `is_a` edge can actually
    ///   lie on a path from `child` to `ancestor`.
    #[inline]
    pub fn is_subtype_l1(
        &self,
        l1: &FxkmFile,
        child_sym: u32,
        child_scc: u32,
        anc_sym: u32,
        anc_scc: u32,
        tombs: &FastTombstoneSet,
    ) -> bool {
        if child_sym == anc_sym {
            return true;
        }
        let tax = l1.taxonomy();
        let bloom = l1.hub_bloom;
        let has_l1_bridges = !self.bridges.is_empty();

        // Fast negative exit: deleting `is_a` edges can NEVER turn false into true!
        let base_reachable = tax.is_subtype_of_cached(child_sym, child_scc, anc_sym, anc_scc, bloom);
        if !base_reachable {
            if !has_l1_bridges {
                return false;
            }
            return self.check_bridges_l1(l1, child_sym, child_scc, anc_sym, anc_scc, tombs);
        }

        // Fast positive exit: zero `is_a` tombstones -> Tier A result is 100% exact!
        if self.tombstoned_isa_edges.is_empty() {
            return true;
        }

        // Scoped Tier-A preservation: if no tombstoned edge lies between child and ancestor,
        // Tier A remains 100% exact without any BFS!
        if !tombs.may_affect_isa(child_scc, anc_scc) && !self.any_tomb_on_path(&tax, child_scc, anc_scc, bloom) {
            return true;
        }

        // Tier C: Tombstone-filtered BFS strictly over the impacted subgraph.
        self.tombstone_filtered_bfs_l1(l1, child_sym, anc_sym, tombs)
    }

    #[inline]
    fn any_tomb_on_path(
        &self,
        tax: &crate::taxonomy::TaxonomyView<'_>,
        child_scc: u32,
        anc_scc: u32,
        bloom: [u64; 4],
    ) -> bool {
        for e in &self.tombstoned_isa_edges {
            if tax.is_scc_subtype_of(child_scc, e.child_scc, bloom)
                && tax.is_scc_subtype_of(e.parent_scc, anc_scc, bloom)
            {
                return true;
            }
        }
        false
    }

    fn check_bridges_l1(
        &self,
        l1: &FxkmFile,
        child_sym: u32,
        child_scc: u32,
        anc_sym: u32,
        anc_scc: u32,
        tombs: &FastTombstoneSet,
    ) -> bool {
        let tax = l1.taxonomy();
        let bloom = l1.hub_bloom;
        for b in &self.bridges {
            if b.src_layer == KnowledgeLayer::L1Global && b.dst_layer == KnowledgeLayer::L1Global {
                let bs = tax.scc_of_pub(b.src_sym);
                let bd = tax.scc_of_pub(b.dst_sym);
                if tax.is_subtype_of_cached(child_sym, child_scc, b.src_sym, bs, bloom)
                    && tax.is_subtype_of_cached(b.dst_sym, bd, anc_sym, anc_scc, bloom)
                    && (self.tombstoned_isa_edges.is_empty()
                        || !tombs.is_l1_triple_tombstoned(self.is_a_sym_l1, child_sym, anc_sym))
                {
                    return true;
                }
            }
        }
        false
    }

    fn tombstone_filtered_bfs_l1(
        &self,
        l1: &FxkmFile,
        child_sym: u32,
        anc_sym: u32,
        tombs: &FastTombstoneSet,
    ) -> bool {
        if self.is_a_sym_l1 == NONE_U32 {
            return false;
        }
        let fv = l1.facts();
        let mut q = VecDeque::with_capacity(16);
        let mut vis = HashSet::with_capacity(32);
        q.push_back(child_sym);
        vis.insert(child_sym);
        let mut steps = 0usize;
        while let Some(cur) = q.pop_front() {
            steps += 1;
            if steps > 4096 {
                return false;
            }
            let mut found = false;
            fv.visit_out(cur, Some(self.is_a_sym_l1), |edge| {
                if edge.truth != TruthValue::True || edge.arg1 == NONE_U32 {
                    return true;
                }
                if tombs.is_l1_triple_tombstoned(self.is_a_sym_l1, cur, edge.arg1) {
                    return true;
                }
                if edge.arg1 == anc_sym {
                    found = true;
                    return false;
                }
                if vis.insert(edge.arg1) {
                    q.push_back(edge.arg1);
                }
                true
            });
            if found {
                return true;
            }
            for b in &self.bridges {
                if b.src_layer == KnowledgeLayer::L1Global
                    && b.dst_layer == KnowledgeLayer::L1Global
                    && b.src_sym == cur
                {
                    if b.dst_sym == anc_sym {
                        return true;
                    }
                    if vis.insert(b.dst_sym) {
                        q.push_back(b.dst_sym);
                    }
                }
            }
        }
        false
    }
}

/// The 16 supported relational closure predicates.
#[repr(u8)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RelPredicate {
    PartOf = 0,
    Contains = 1,
    Inside = 2,
    EquivalentTo = 3,
    DisjointWith = 4,
    OppositeOf = 5,
    AntonymOf = 6,
    Precedes = 7,
    Follows = 8,
    DependsOn = 9,
    Requires = 10,
    Causes = 11,
    Enables = 12,
    Prevents = 13,
    SubsetOf = 14,
    MemberOf = 15,
}

impl RelPredicate {
    pub fn from_name(name: &str) -> Option<Self> {
        match name {
            "part_of" => Some(Self::PartOf),
            "contains" => Some(Self::Contains),
            "inside" => Some(Self::Inside),
            "equivalent_to" => Some(Self::EquivalentTo),
            "disjoint_with" => Some(Self::DisjointWith),
            "opposite_of" => Some(Self::OppositeOf),
            "antonym_of" => Some(Self::AntonymOf),
            "precedes" => Some(Self::Precedes),
            "follows" => Some(Self::Follows),
            "depends_on" => Some(Self::DependsOn),
            "requires" => Some(Self::Requires),
            "causes" => Some(Self::Causes),
            "enables" => Some(Self::Enables),
            "prevents" => Some(Self::Prevents),
            "subset_of" => Some(Self::SubsetOf),
            "member_of" => Some(Self::MemberOf),
            _ => None,
        }
    }

    #[inline]
    pub fn is_symmetric(self) -> bool {
        matches!(
            self,
            Self::EquivalentTo | Self::DisjointWith | Self::OppositeOf | Self::AntonymOf
        )
    }

    #[inline]
    pub fn is_transitive(self) -> bool {
        matches!(
            self,
            Self::PartOf
                | Self::Contains
                | Self::Inside
                | Self::EquivalentTo
                | Self::Precedes
                | Self::Follows
                | Self::DependsOn
                | Self::Requires
                | Self::Causes
                | Self::Enables
                | Self::SubsetOf
        )
    }

    #[inline]
    pub fn inverse(self) -> Option<Self> {
        match self {
            Self::PartOf => Some(Self::Contains),
            Self::Contains => Some(Self::PartOf),
            Self::Precedes => Some(Self::Follows),
            Self::Follows => Some(Self::Precedes),
            _ => None,
        }
    }
}

/// Evaluates transitive/symmetric relational closure over `[S4]` using integer `u32` IDs.
pub fn check_rel_closure(
    l1: &FxkmFile,
    pred_sym: u32,
    rel: RelPredicate,
    src_sym: u32,
    dst_sym: u32,
    max_expansions: usize,
) -> (bool, bool) {
    if src_sym == dst_sym && rel == RelPredicate::EquivalentTo {
        return (true, false);
    }
    let fv = l1.facts();
    let mut q = VecDeque::with_capacity(16);
    let mut vis = HashSet::with_capacity(32);
    q.push_back(src_sym);
    vis.insert(src_sym);
    let mut expansions = 0usize;
    let mut truncated = false;

    while let Some(cur) = q.pop_front() {
        expansions += 1;
        if expansions > max_expansions {
            truncated = true;
            break;
        }
        let mut found = false;
        let stop = fv.visit_out(cur, Some(pred_sym), |e| {
            if e.truth != TruthValue::True || e.arg1 == NONE_U32 {
                return true;
            }
            if e.arg1 == dst_sym {
                found = true;
                return false;
            }
            if rel.is_transitive() && vis.insert(e.arg1) {
                q.push_back(e.arg1);
            }
            true
        });
        if found {
            return (true, false);
        }
        if stop {
            truncated = true;
        }
        if rel.is_symmetric() {
            let stop_in = fv.visit_in_fast(cur, Some(pred_sym), |e| {
                if e.truth != TruthValue::True || e.arg0 == NONE_U32 {
                    return true;
                }
                if e.arg0 == dst_sym {
                    found = true;
                    return false;
                }
                if rel.is_transitive() && vis.insert(e.arg0) {
                    q.push_back(e.arg0);
                }
                true
            });
            if found {
                return (true, false);
            }
            if stop_in {
                truncated = true;
            }
        }
        if !rel.is_transitive() {
            break;
        }
    }
    (false, truncated)
}

// ----- 5 Deterministic Compute Built-ins -----

/// 1. Pure arithmetic evaluation (`+`, `-`, `*`, `/`, `min`, `max`).
#[inline]
pub fn math_eval(op: &str, a: f64, b: f64) -> Option<f64> {
    if !a.is_finite() || !b.is_finite() {
        return None;
    }
    let v = match op {
        "add" | "+" => a + b,
        "sub" | "-" => a - b,
        "mul" | "*" => a * b,
        "div" | "/" => {
            if b == 0.0 {
                return None;
            }
            a / b
        }
        "min" => a.min(b),
        "max" => a.max(b),
        _ => return None,
    };
    if v.is_finite() {
        Some(v)
    } else {
        None
    }
}

/// 2. Deterministic unit conversion (`ms/s/min/h/d`, `b/kb/mb/gb`, `mm/cm/m/km`, `g/kg/lb`).
pub fn unit_convert(value: f64, from: &str, to: &str) -> Option<f64> {
    if !value.is_finite() {
        return None;
    }
    if from.eq_ignore_ascii_case(to) {
        return Some(value);
    }
    let scale = |u: &str| -> Option<(u8, f64)> {
        match u.to_ascii_lowercase().as_str() {
            "ms" => Some((1, 1.0)),
            "s" | "sec" => Some((1, 1000.0)),
            "min" => Some((1, 60_000.0)),
            "h" | "hr" => Some((1, 3_600_000.0)),
            "d" | "day" => Some((1, 86_400_000.0)),
            "b" => Some((2, 1.0)),
            "kb" => Some((2, 1024.0)),
            "mb" => Some((2, 1_048_576.0)),
            "gb" => Some((2, 1_073_741_824.0)),
            "mm" => Some((3, 0.001)),
            "cm" => Some((3, 0.01)),
            "m" => Some((3, 1.0)),
            "km" => Some((3, 1000.0)),
            "g" => Some((4, 1.0)),
            "kg" => Some((4, 1000.0)),
            "lb" => Some((4, 453.592_37)),
            _ => None,
        }
    };
    let (df, sf) = scale(from)?;
    let (dt, st) = scale(to)?;
    if df != dt {
        return None;
    }
    Some(value * sf / st)
}

/// 3. Allen interval / timestamp comparison over `i64` epoch milliseconds.
#[inline]
pub fn temporal_rel(op: &str, a_start: i64, a_end: i64, b_start: i64, b_end: i64) -> bool {
    match op {
        "before" => a_end < b_start,
        "after" => a_start > b_end,
        "overlaps" => a_start <= b_end && b_start <= a_end,
        "during" => a_start >= b_start && a_end <= b_end,
        "contains" => a_start <= b_start && a_end >= b_end,
        "meets" => a_end == b_start,
        _ => false,
    }
}

/// 4. Euclidean distance between two abstract coordinate pairs.
#[inline]
pub fn spatial_dist(x1: f64, y1: f64, x2: f64, y2: f64) -> f64 {
    let dx = x2 - x1;
    let dy = y2 - y1;
    (dx * dx + dy * dy).sqrt()
}

/// 5. Pure ASCII format validation (`digits`, `alpha`, `alnum`, `iso_date`, `uuid`, `hex`).
pub fn format_valid(kind: &str, value: &str) -> bool {
    match kind {
        "non_empty" => !value.trim().is_empty(),
        "digits" => !value.is_empty() && value.bytes().all(|b| b.is_ascii_digit()),
        "alpha" => !value.is_empty() && value.bytes().all(|b| b.is_ascii_alphabetic()),
        "alnum" => !value.is_empty() && value.bytes().all(|b| b.is_ascii_alphanumeric()),
        "hex" => !value.is_empty() && value.bytes().all(|b| b.is_ascii_hexdigit()),
        "iso_date" => {
            let b = value.as_bytes();
            b.len() == 10
                && b[4] == b'-'
                && b[7] == b'-'
                && b[..4].iter().all(|c| c.is_ascii_digit())
                && b[5..7].iter().all(|c| c.is_ascii_digit())
                && b[8..10].iter().all(|c| c.is_ascii_digit())
        }
        "uuid" => {
            let b = value.as_bytes();
            b.len() == 36
                && b[8] == b'-'
                && b[13] == b'-'
                && b[18] == b'-'
                && b[23] == b'-'
                && b.iter()
                    .enumerate()
                    .all(|(i, c)| matches!(i, 8 | 13 | 18 | 23) || c.is_ascii_hexdigit())
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compute_builtins_deterministic() {
        assert_eq!(math_eval("div", 10.0, 4.0), Some(2.5));
        assert_eq!(math_eval("div", 10.0, 0.0), None);
        assert!((unit_convert(2.0, "km", "m").unwrap() - 2000.0).abs() < 1e-9);
        assert!(temporal_rel("before", 1, 5, 10, 20));
        assert!(temporal_rel("overlaps", 1, 12, 10, 20));
        assert!((spatial_dist(0.0, 0.0, 3.0, 4.0) - 5.0).abs() < 1e-9);
        assert!(format_valid("iso_date", "2026-12-25"));
        assert!(!format_valid("iso_date", "25-12-2026"));
        assert!(format_valid("uuid", "123e4567-e89b-12d3-a456-426614174000"));
    }
}
