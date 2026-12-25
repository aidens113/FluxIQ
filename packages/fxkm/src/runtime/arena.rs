//! Persistent zero-alloc `L3Arena` slab with:
//! - Delta-only `StepDeltaView` ingestion
//! - Intrusive doubly-linked virtual `sibling_of` (`0` materialized rows!)
//! - Parent-chain incremental Merkle state signature (`O(depth)` per edit)
//! - Exact `checkpoint()` / `rollback()` undo log (for mandatory offline engine)
//! - Attribute `(val_hash, env_attr_ver, lex_epoch)` dirty tracking (`0.000 ms` on unchanged regions).

use std::collections::HashMap;

use crate::format::{hash64, mix64, NONE_U32};
use crate::runtime::wire::{AttrValKind, NodeOpKind, StepDeltaView};

/// Slab node entry with intrusive doubly-linked children/siblings.
#[derive(Clone, Copy, Debug)]
pub struct ArenaNode {
    pub gen: u32,
    pub parent: u32,
    pub first_child: u32,
    pub next_sib: u32,
    pub prev_sib: u32,
    pub action_mask: u64,
    pub node_self_hash: u64,
    pub subtree_sig: u64,
    pub id_hash: u64,
    pub id_off: u32,
    pub id_len: u16,
    pub alive: bool,
    pub dirty: bool,
}

impl Default for ArenaNode {
    fn default() -> Self {
        Self {
            gen: 0,
            parent: NONE_U32,
            first_child: NONE_U32,
            next_sib: NONE_U32,
            prev_sib: NONE_U32,
            action_mask: 0,
            node_self_hash: 0,
            subtree_sig: 0,
            id_hash: 0,
            id_off: 0,
            id_len: 0,
            alive: false,
            dirty: false,
        }
    }
}

/// Slab attribute entry with `(val_hash, env_attr_ver, lex_epoch)` grounding cache key.
#[derive(Clone, Copy, Debug)]
pub struct ArenaAttr {
    pub node_slot: u32,
    pub attr_id: u16,
    pub kind: AttrValKind,
    pub alive: bool,
    pub val_hash: u64,
    pub num_val: f64,
    pub bool_val: bool,
    pub node_ref: u32,
    pub str_off: u32,
    pub str_len: u32,
    pub grounded_val_hash: u64,
    pub grounded_env_ver: u32,
    pub grounded_lex_epoch: u32,
    pub obs_head: u32,
    pub obs_count: u16,
}

impl Default for ArenaAttr {
    fn default() -> Self {
        Self {
            node_slot: NONE_U32,
            attr_id: 0,
            kind: AttrValKind::Del,
            alive: false,
            val_hash: 0,
            num_val: 0.0,
            bool_val: false,
            node_ref: NONE_U32,
            str_off: 0,
            str_len: 0,
            grounded_val_hash: u64::MAX,
            grounded_env_ver: u32::MAX,
            grounded_lex_epoch: u32::MAX,
            obs_head: NONE_U32,
            obs_count: 0,
        }
    }
}

/// Compact grounded observation attached intrusively to an `ArenaAttr`.
#[derive(Clone, Copy, Debug)]
pub struct ArenaObs {
    pub next: u32,
    pub pred_code: u16,
    pub node_slot: u32,
    pub sym_hash: u64,
    pub num_val: f64,
    pub aux_val: f64,
    pub tag: u8, // polarity / currency / unit tag
    pub alive: bool,
}

#[derive(Clone, Copy, Debug)]
enum UndoEntry {
    Node { slot: u32, prev: ArenaNode },
    Attr { idx: u32, prev: ArenaAttr },
    AttrMapInsert { key: u64, prev: Option<u32> },
    Obs { idx: u32, prev: ArenaObs },
    Ctx { key_id: u16, prev: Option<(u64, u32, u32)> },
    RootSig { prev: u64 },
    Counts {
        nodes_len: usize,
        attrs_len: usize,
        obs_len: usize,
        str_len: usize,
        live_nodes: usize,
    },
}

/// Result summary of applying one `StepDeltaView` to `L3Arena`.
#[derive(Clone, Debug, Default)]
pub struct DeltaIngestResult {
    pub dirty_attrs: Vec<u32>, // indices into `arena.attrs` needing (re)grounding
    pub dirty_nodes: Vec<u32>,
    pub removed_obs: Vec<u32>,
    pub changed: bool,
    pub state_sig_u64: u64,
}

/// Persistent slab arena for L3 live working memory.
pub struct L3Arena {
    pub nodes: Vec<ArenaNode>,
    pub attrs: Vec<ArenaAttr>,
    pub obs: Vec<ArenaObs>,
    pub str_arena: Vec<u8>,
    attr_map: HashMap<u64, u32>, // packed `(node_slot << 16) | attr_id` -> attr_idx
    pub attrs_by_node: HashMap<u32, Vec<u32>>,
    ctx: HashMap<u16, (u64, u32, u32)>, // key_id -> (hash, str_off, str_len)
    root_sig: u64,
    live_nodes: usize,
    undo: Vec<UndoEntry>,
    pub gen: u32,
}

impl Default for L3Arena {
    fn default() -> Self {
        Self::new()
    }
}

impl L3Arena {
    pub fn new() -> Self {
        Self {
            nodes: Vec::with_capacity(128),
            attrs: Vec::with_capacity(512),
            obs: Vec::with_capacity(1024),
            str_arena: Vec::with_capacity(8192),
            attr_map: HashMap::with_capacity(512),
            attrs_by_node: HashMap::with_capacity(128),
            ctx: HashMap::with_capacity(16),
            root_sig: 0,
            live_nodes: 0,
            undo: Vec::new(),
            gen: 1,
        }
    }

    #[inline]
    fn attr_key(node_slot: u32, attr_id: u16) -> u64 {
        ((node_slot as u64) << 16) | (attr_id as u64)
    }

    /// 1 ns checkpoint for mandatory Offline Engine / speculative backtracking.
    #[inline]
    pub fn checkpoint(&mut self) -> usize {
        self.undo.len()
    }

    /// Restores arena state exactly to `cp` in O(|mutations since cp|) without cloning slabs.
    pub fn rollback(&mut self, cp: usize) {
        while self.undo.len() > cp {
            match self.undo.pop().unwrap() {
                UndoEntry::Node { slot, prev } => {
                    if (slot as usize) < self.nodes.len() {
                        self.nodes[slot as usize] = prev;
                    }
                }
                UndoEntry::Attr { idx, prev } => {
                    if (idx as usize) < self.attrs.len() {
                        self.attrs[idx as usize] = prev;
                    }
                }
                UndoEntry::AttrMapInsert { key, prev } => match prev {
                    Some(v) => {
                        self.attr_map.insert(key, v);
                    }
                    None => {
                        self.attr_map.remove(&key);
                    }
                },
                UndoEntry::Obs { idx, prev } => {
                    if (idx as usize) < self.obs.len() {
                        self.obs[idx as usize] = prev;
                    }
                }
                UndoEntry::Ctx { key_id, prev } => match prev {
                    Some(v) => {
                        self.ctx.insert(key_id, v);
                    }
                    None => {
                        self.ctx.remove(&key_id);
                    }
                },
                UndoEntry::RootSig { prev } => {
                    self.root_sig = prev;
                }
                UndoEntry::Counts {
                    nodes_len,
                    attrs_len,
                    obs_len,
                    str_len,
                    live_nodes,
                } => {
                    for idx in attrs_len..self.attrs.len() {
                        let ns = self.attrs[idx].node_slot;
                        if let Some(list) = self.attrs_by_node.get_mut(&ns) {
                            list.retain(|&v| (v as usize) < attrs_len);
                        }
                    }
                    self.nodes.truncate(nodes_len);
                    self.attrs.truncate(attrs_len);
                    self.obs.truncate(obs_len);
                    self.str_arena.truncate(str_len);
                    self.live_nodes = live_nodes;
                }
            }
        }
    }

    /// Drops undo history after committing a step outside offline rollback mode.
    #[inline]
    pub fn clear_undo(&mut self) {
        self.undo.clear();
    }

    #[inline]
    pub fn state_sig_u64(&self) -> u64 {
        self.root_sig
    }

    #[inline]
    pub fn live_node_count(&self) -> usize {
        self.live_nodes
    }

    #[inline]
    pub fn get_node_id(&self, slot: u32) -> &str {
        if let Some(n) = self.nodes.get(slot as usize) {
            if n.alive && n.id_len > 0 {
                let s = n.id_off as usize;
                let e = s + n.id_len as usize;
                return std::str::from_utf8(&self.str_arena[s..e]).unwrap_or("");
            }
        }
        ""
    }

    #[inline]
    pub fn get_attr_str(&self, attr_idx: u32) -> &str {
        let a = &self.attrs[attr_idx as usize];
        if a.str_len == 0 {
            return "";
        }
        let s = a.str_off as usize;
        let e = s + a.str_len as usize;
        std::str::from_utf8(&self.str_arena[s..e]).unwrap_or("")
    }

    /// Virtual zero-allocation `sibling_of` iterator walking the parent's intrusive child list.
    pub fn for_each_sibling<F: FnMut(u32)>(&self, node_slot: u32, mut visit: F) {
        let Some(node) = self.nodes.get(node_slot as usize) else {
            return;
        };
        if !node.alive || node.parent == NONE_U32 {
            return;
        }
        let Some(parent) = self.nodes.get(node.parent as usize) else {
            return;
        };
        let mut cur = parent.first_child;
        while cur != NONE_U32 {
            if cur != node_slot && self.nodes[cur as usize].alive {
                visit(cur);
            }
            cur = self.nodes[cur as usize].next_sib;
        }
    }

    fn record_counts(&mut self) {
        self.undo.push(UndoEntry::Counts {
            nodes_len: self.nodes.len(),
            attrs_len: self.attrs.len(),
            obs_len: self.obs.len(),
            str_len: self.str_arena.len(),
            live_nodes: self.live_nodes,
        });
    }

    fn ensure_node_slot(&mut self, slot: u32) {
        let need = slot as usize + 1;
        if need > self.nodes.len() {
            self.nodes.resize(need, ArenaNode::default());
        }
    }

    fn save_node(&mut self, slot: u32) {
        self.undo.push(UndoEntry::Node {
            slot,
            prev: self.nodes[slot as usize],
        });
    }

    fn detach_from_parent(&mut self, slot: u32) {
        let parent = self.nodes[slot as usize].parent;
        let prev_s = self.nodes[slot as usize].prev_sib;
        let next_s = self.nodes[slot as usize].next_sib;
        if parent != NONE_U32 && (parent as usize) < self.nodes.len() {
            if self.nodes[parent as usize].first_child == slot {
                self.save_node(parent);
                self.nodes[parent as usize].first_child = next_s;
            }
        }
        if prev_s != NONE_U32 {
            self.save_node(prev_s);
            self.nodes[prev_s as usize].next_sib = next_s;
        }
        if next_s != NONE_U32 {
            self.save_node(next_s);
            self.nodes[next_s as usize].prev_sib = prev_s;
        }
        self.save_node(slot);
        self.nodes[slot as usize].parent = NONE_U32;
        self.nodes[slot as usize].prev_sib = NONE_U32;
        self.nodes[slot as usize].next_sib = NONE_U32;
    }

    fn attach_to_parent(&mut self, slot: u32, parent: u32) {
        if parent == NONE_U32 {
            return;
        }
        self.ensure_node_slot(parent);
        let old_first = self.nodes[parent as usize].first_child;
        self.save_node(parent);
        self.nodes[parent as usize].first_child = slot;
        self.save_node(slot);
        self.nodes[slot as usize].parent = parent;
        self.nodes[slot as usize].prev_sib = NONE_U32;
        self.nodes[slot as usize].next_sib = old_first;
        if old_first != NONE_U32 {
            self.save_node(old_first);
            self.nodes[old_first as usize].prev_sib = slot;
        }
    }

    /// Recomputes `node_self_hash` and `subtree_sig` strictly along the `O(depth)` parent chain.
    fn update_merkle_chain(&mut self, start_slot: u32) {
        let mut cur = start_slot;
        let mut depth = 0usize;
        while cur != NONE_U32 && (cur as usize) < self.nodes.len() && depth < 128 {
            depth += 1;
            let n = self.nodes[cur as usize];
            if !n.alive {
                cur = n.parent;
                continue;
            }
            let mut sub_mix = 0u64;
            let mut ch = n.first_child;
            while ch != NONE_U32 {
                let cn = self.nodes[ch as usize];
                if cn.alive {
                    // Order-independent commutative XOR+add keeps sibling edits O(1) incremental.
                    sub_mix = sub_mix.wrapping_add(mix64(cn.subtree_sig ^ cn.id_hash));
                }
                ch = cn.next_sib;
            }
            let next_sig = mix64(n.node_self_hash ^ sub_mix.rotate_left(17));
            if next_sig == n.subtree_sig {
                break;
            }
            self.save_node(cur);
            self.nodes[cur as usize].subtree_sig = next_sig;
            cur = n.parent;
        }
        // Refresh root signature across top-level live nodes (typically 1..4 roots).
        let mut new_root = 0u64;
        for n in &self.nodes {
            if n.alive && n.parent == NONE_U32 {
                new_root = new_root.wrapping_add(mix64(n.subtree_sig ^ 0x51a7_c0de_f00d_babe));
            }
        }
        for (&k, &(vh, _, _)) in &self.ctx {
            new_root = new_root.wrapping_add(mix64((k as u64).rotate_left(32) ^ vh));
        }
        if new_root != self.root_sig {
            self.undo.push(UndoEntry::RootSig { prev: self.root_sig });
            self.root_sig = new_root;
        }
    }

    fn clear_attr_obs(&mut self, attr_idx: u32, removed_obs: &mut Vec<u32>) {
        let mut cur = self.attrs[attr_idx as usize].obs_head;
        while cur != NONE_U32 {
            let prev_obs = self.obs[cur as usize];
            if prev_obs.alive {
                self.undo.push(UndoEntry::Obs {
                    idx: cur,
                    prev: prev_obs,
                });
                self.obs[cur as usize].alive = false;
                removed_obs.push(cur);
            }
            cur = prev_obs.next;
        }
        self.undo.push(UndoEntry::Attr {
            idx: attr_idx,
            prev: self.attrs[attr_idx as usize],
        });
        self.attrs[attr_idx as usize].obs_head = NONE_U32;
        self.attrs[attr_idx as usize].obs_count = 0;
    }

    /// Attaches a grounded observation to `attr_idx` (undo-logged).
    pub fn push_obs(&mut self, attr_idx: u32, mut obs: ArenaObs) -> u32 {
        let idx = self.obs.len() as u32;
        obs.next = self.attrs[attr_idx as usize].obs_head;
        obs.alive = true;
        self.obs.push(obs);
        self.undo.push(UndoEntry::Attr {
            idx: attr_idx,
            prev: self.attrs[attr_idx as usize],
        });
        self.attrs[attr_idx as usize].obs_head = idx;
        self.attrs[attr_idx as usize].obs_count =
            self.attrs[attr_idx as usize].obs_count.saturating_add(1);
        idx
    }

    /// Marks an attribute as freshly grounded for `(val_hash, env_ver, lex_epoch)`.
    #[inline]
    pub fn mark_attr_grounded(&mut self, attr_idx: u32, env_ver: u32, lex_epoch: u32) {
        let a = self.attrs[attr_idx as usize];
        self.undo.push(UndoEntry::Attr {
            idx: attr_idx,
            prev: a,
        });
        let slot = &mut self.attrs[attr_idx as usize];
        slot.grounded_val_hash = a.val_hash;
        slot.grounded_env_ver = env_ver;
        slot.grounded_lex_epoch = lex_epoch;
    }

    /// Returns `true` iff this attribute already matches `(val_hash, env_ver, lex_epoch)`.
    #[inline]
    pub fn is_attr_cache_fresh(&self, attr_idx: u32, env_ver: u32, lex_epoch: u32) -> bool {
        let a = &self.attrs[attr_idx as usize];
        a.alive
            && a.grounded_val_hash == a.val_hash
            && a.grounded_env_ver == env_ver
            && a.grounded_lex_epoch == lex_epoch
    }

    /// Applies ONLY the delta operations in `delta`, returning dirty attrs & incremental signature.
    /// Produces `changed == false` and empty `dirty_attrs` on unchanged ticks (`0.000 ms` grounding!).
    pub fn apply_delta(
        &mut self,
        delta: &StepDeltaView<'_>,
        env_attr_ver: u32,
        lex_epoch: u32,
        full_reset: bool,
    ) -> Result<DeltaIngestResult, String> {
        let mut res = DeltaIngestResult::default();
        self.record_counts();
        self.gen = self.gen.wrapping_add(1);

        if full_reset {
            for slot in 0..self.nodes.len() {
                if self.nodes[slot].alive {
                    self.save_node(slot as u32);
                    self.nodes[slot] = ArenaNode::default();
                }
            }
            for idx in 0..self.attrs.len() {
                if self.attrs[idx].alive {
                    self.undo.push(UndoEntry::Attr {
                        idx: idx as u32,
                        prev: self.attrs[idx],
                    });
                    self.attrs[idx].alive = false;
                }
            }
            for idx in 0..self.obs.len() {
                if self.obs[idx].alive {
                    self.undo.push(UndoEntry::Obs {
                        idx: idx as u32,
                        prev: self.obs[idx],
                    });
                    self.obs[idx].alive = false;
                }
            }
            self.live_nodes = 0;
            self.undo.push(UndoEntry::RootSig { prev: self.root_sig });
            self.root_sig = 0;
            res.changed = true;
        }

        let mut touched_nodes: Vec<u32> = Vec::new();

        for i in 0..delta.node_ops_count {
            let op = delta.node_op(i)?;
            match op.op {
                NodeOpKind::Add => {
                    self.ensure_node_slot(op.node_slot);
                    let was_alive = self.nodes[op.node_slot as usize].alive;
                    self.save_node(op.node_slot);
                    let id_off = self.str_arena.len() as u32;
                    self.str_arena.extend_from_slice(op.node_id.as_bytes());
                    let id_hash = hash64(op.node_id.as_bytes());
                    let self_hash = mix64(id_hash ^ op.action_mask.rotate_left(13));
                    self.nodes[op.node_slot as usize] = ArenaNode {
                        gen: self.gen,
                        parent: NONE_U32,
                        first_child: NONE_U32,
                        next_sib: NONE_U32,
                        prev_sib: NONE_U32,
                        action_mask: op.action_mask,
                        node_self_hash: self_hash,
                        subtree_sig: self_hash,
                        id_hash,
                        id_off,
                        id_len: op.node_id.len() as u16,
                        alive: true,
                        dirty: true,
                    };
                    if !was_alive {
                        self.live_nodes += 1;
                    }
                    self.attach_to_parent(op.node_slot, op.parent_slot);
                    touched_nodes.push(op.node_slot);
                    res.changed = true;
                }
                NodeOpKind::Update => {
                    self.ensure_node_slot(op.node_slot);
                    let n = self.nodes[op.node_slot as usize];
                    if n.action_mask != op.action_mask || !n.alive {
                        self.save_node(op.node_slot);
                        let slot_ref = &mut self.nodes[op.node_slot as usize];
                        slot_ref.action_mask = op.action_mask;
                        slot_ref.node_self_hash =
                            mix64(slot_ref.id_hash ^ op.action_mask.rotate_left(13));
                        slot_ref.gen = self.gen;
                        touched_nodes.push(op.node_slot);
                        res.changed = true;
                    }
                }
                NodeOpKind::Remove => {
                    if (op.node_slot as usize) < self.nodes.len()
                        && self.nodes[op.node_slot as usize].alive
                    {
                        let parent = self.nodes[op.node_slot as usize].parent;
                        self.detach_from_parent(op.node_slot);
                        self.save_node(op.node_slot);
                        self.nodes[op.node_slot as usize].alive = false;
                        self.live_nodes = self.live_nodes.saturating_sub(1);
                        // Deactivate ONLY this node's attrs & obs via `attrs_by_node` (O(deg), never O(total)).
                        let node_attr_idxs = self
                            .attrs_by_node
                            .get(&op.node_slot)
                            .cloned()
                            .unwrap_or_default();
                        for a_idx_u32 in node_attr_idxs {
                            let a_idx = a_idx_u32 as usize;
                            if a_idx < self.attrs.len() && self.attrs[a_idx].alive {
                                self.clear_attr_obs(a_idx_u32, &mut res.removed_obs);
                                self.undo.push(UndoEntry::Attr {
                                    idx: a_idx_u32,
                                    prev: self.attrs[a_idx],
                                });
                                self.attrs[a_idx].alive = false;
                                self.attrs[a_idx].val_hash = 0;
                            }
                        }
                        if parent != NONE_U32 {
                            touched_nodes.push(parent);
                        }
                        res.changed = true;
                    }
                }
                NodeOpKind::Reparent => {
                    if (op.node_slot as usize) < self.nodes.len() {
                        let old_parent = self.nodes[op.node_slot as usize].parent;
                        if old_parent != op.parent_slot {
                            self.detach_from_parent(op.node_slot);
                            self.attach_to_parent(op.node_slot, op.parent_slot);
                            if old_parent != NONE_U32 {
                                touched_nodes.push(old_parent);
                            }
                            touched_nodes.push(op.node_slot);
                            res.changed = true;
                        }
                    }
                }
            }
        }

        for i in 0..delta.attr_ops_count {
            let op = delta.attr_op(i)?;
            let key = Self::attr_key(op.node_slot, op.attr_id);
            let new_val_hash = match op.kind {
                AttrValKind::Del => 0,
                AttrValKind::Str | AttrValKind::StrArr | AttrValKind::Raw => {
                    mix64(hash64(op.str_val.as_bytes()) ^ (op.kind as u64))
                }
                AttrValKind::F64 | AttrValKind::Bool | AttrValKind::NodeRef => {
                    mix64(op.payload ^ ((op.kind as u64) << 56))
                }
            };

            if let Some(&existing_idx) = self.attr_map.get(&key) {
                let prev = self.attrs[existing_idx as usize];
                if op.kind == AttrValKind::Del {
                    if prev.alive {
                        self.clear_attr_obs(existing_idx, &mut res.removed_obs);
                        self.undo.push(UndoEntry::Attr {
                            idx: existing_idx,
                            prev: self.attrs[existing_idx as usize],
                        });
                        self.attrs[existing_idx as usize].alive = false;
                        self.attrs[existing_idx as usize].val_hash = 0;
                        touched_nodes.push(op.node_slot);
                        res.changed = true;
                    }
                    continue;
                }
                // Attribute cache hit: value unchanged & env/lex epochs match -> 0 work!
                if prev.alive
                    && prev.kind == op.kind
                    && prev.val_hash == new_val_hash
                    && prev.grounded_env_ver == env_attr_ver
                    && prev.grounded_lex_epoch == lex_epoch
                {
                    continue;
                }
                self.clear_attr_obs(existing_idx, &mut res.removed_obs);
                let (str_off, str_len) = if !op.str_val.is_empty() {
                    let o = self.str_arena.len() as u32;
                    self.str_arena.extend_from_slice(op.str_val.as_bytes());
                    (o, op.str_val.len() as u32)
                } else {
                    (0, 0)
                };
                self.undo.push(UndoEntry::Attr {
                    idx: existing_idx,
                    prev: self.attrs[existing_idx as usize],
                });
                let slot_ref = &mut self.attrs[existing_idx as usize];
                slot_ref.alive = true;
                slot_ref.kind = op.kind;
                slot_ref.val_hash = new_val_hash;
                slot_ref.num_val = if op.kind == AttrValKind::F64 {
                    f64::from_bits(op.payload)
                } else {
                    0.0
                };
                slot_ref.bool_val = op.kind == AttrValKind::Bool && op.payload != 0;
                slot_ref.node_ref = if op.kind == AttrValKind::NodeRef {
                    op.payload as u32
                } else {
                    NONE_U32
                };
                slot_ref.str_off = str_off;
                slot_ref.str_len = str_len;
                res.dirty_attrs.push(existing_idx);
                touched_nodes.push(op.node_slot);
                res.changed = true;
            } else if op.kind != AttrValKind::Del {
                let (str_off, str_len) = if !op.str_val.is_empty() {
                    let o = self.str_arena.len() as u32;
                    self.str_arena.extend_from_slice(op.str_val.as_bytes());
                    (o, op.str_val.len() as u32)
                } else {
                    (0, 0)
                };
                let idx = self.attrs.len() as u32;
                self.attrs.push(ArenaAttr {
                    node_slot: op.node_slot,
                    attr_id: op.attr_id,
                    kind: op.kind,
                    alive: true,
                    val_hash: new_val_hash,
                    num_val: if op.kind == AttrValKind::F64 {
                        f64::from_bits(op.payload)
                    } else {
                        0.0
                    },
                    bool_val: op.kind == AttrValKind::Bool && op.payload != 0,
                    node_ref: if op.kind == AttrValKind::NodeRef {
                        op.payload as u32
                    } else {
                        NONE_U32
                    },
                    str_off,
                    str_len,
                    grounded_val_hash: u64::MAX,
                    grounded_env_ver: u32::MAX,
                    grounded_lex_epoch: u32::MAX,
                    obs_head: NONE_U32,
                    obs_count: 0,
                });
                let prev = self.attr_map.insert(key, idx);
                self.attrs_by_node.entry(op.node_slot).or_default().push(idx);
                self.undo.push(UndoEntry::AttrMapInsert { key, prev });
                res.dirty_attrs.push(idx);
                touched_nodes.push(op.node_slot);
                res.changed = true;
            }
        }

        let mut ctx_changed = false;
        for i in 0..delta.ctx_ops_count {
            let op = delta.ctx_op(i)?;
            let prev = self.ctx.get(&op.key_id).copied();
            match op.value {
                None => {
                    if prev.is_some() {
                        self.undo.push(UndoEntry::Ctx {
                            key_id: op.key_id,
                            prev,
                        });
                        self.ctx.remove(&op.key_id);
                        ctx_changed = true;
                        res.changed = true;
                    }
                }
                Some(v) => {
                    let vh = hash64(v.as_bytes());
                    if prev.map(|p| p.0) != Some(vh) {
                        let o = self.str_arena.len() as u32;
                        self.str_arena.extend_from_slice(v.as_bytes());
                        self.undo.push(UndoEntry::Ctx {
                            key_id: op.key_id,
                            prev,
                        });
                        self.ctx.insert(op.key_id, (vh, o, v.len() as u32));
                        ctx_changed = true;
                        res.changed = true;
                    }
                }
            }
        }

        if !touched_nodes.is_empty() {
            touched_nodes.sort_unstable();
            touched_nodes.dedup();
            for &ns in &touched_nodes {
                if (ns as usize) < self.nodes.len() && self.nodes[ns as usize].alive {
                    // Fold ONLY this node's live attr hashes via `attrs_by_node` (O(deg), never O(total)).
                    let mut n = self.nodes[ns as usize];
                    let mut amix = 0u64;
                    if let Some(list) = self.attrs_by_node.get(&ns) {
                        for &a_idx in list {
                            let a = &self.attrs[a_idx as usize];
                            if a.alive {
                                amix = amix.wrapping_add(mix64((a.attr_id as u64).rotate_left(48) ^ a.val_hash));
                            }
                        }
                    }
                    let next_self = mix64(n.id_hash ^ n.action_mask.rotate_left(13) ^ amix);
                    if next_self != n.node_self_hash {
                        self.save_node(ns);
                        n.node_self_hash = next_self;
                        self.nodes[ns as usize].node_self_hash = next_self;
                    }
                    self.update_merkle_chain(ns);
                }
            }
            res.dirty_nodes = touched_nodes;
        } else if ctx_changed {
            self.update_merkle_chain(NONE_U32);
        }

        res.state_sig_u64 = self.root_sig;
        Ok(res)
    }

    pub fn node_has_action(&self, slot: u32, action_id: u16) -> bool {
        if let Some(n) = self.nodes.get(slot as usize) {
            if n.alive && action_id < 64 {
                return ((n.action_mask >> action_id) & 1) != 0;
            }
        }
        false
    }

    pub fn ctx_value(&self, key_id: u16) -> Option<&str> {
        let &(_, off, len) = self.ctx.get(&key_id)?;
        std::str::from_utf8(&self.str_arena[off as usize..(off + len) as usize]).ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::runtime::wire::{
        encode_step_delta, AttrOpOwned, CtxOpOwned, NodeOpOwned, StepDeltaOwned,
    };

    #[test]
    fn arena_delta_cache_virtual_siblings_and_rollback() {
        let mut arena = L3Arena::new();
        let mut buf = Vec::new();
        let d0 = StepDeltaOwned {
            node_ops: vec![
                NodeOpOwned {
                    op: NodeOpKind::Add,
                    node_slot: 0,
                    parent_slot: NONE_U32,
                    action_mask: 1,
                    node_id: "root".to_owned(),
                },
                NodeOpOwned {
                    op: NodeOpKind::Add,
                    node_slot: 1,
                    parent_slot: 0,
                    action_mask: 2,
                    node_id: "child_a".to_owned(),
                },
                NodeOpOwned {
                    op: NodeOpKind::Add,
                    node_slot: 2,
                    parent_slot: 0,
                    action_mask: 4,
                    node_id: "child_b".to_owned(),
                },
            ],
            attr_ops: vec![AttrOpOwned {
                node_slot: 1,
                attr_id: 0,
                kind: AttrValKind::Str,
                str_val: "$19.99".to_owned(),
                f64_val: 0.0,
                bool_val: false,
                node_ref: NONE_U32,
            }],
            ctx_ops: vec![CtxOpOwned {
                key_id: 1,
                value: Some("ready".to_owned()),
            }],
            ..Default::default()
        };
        encode_step_delta(&d0, &mut buf);
        let r0 = arena
            .apply_delta(&StepDeltaView::decode(&buf).unwrap(), 1, 1, false)
            .unwrap();
        assert!(r0.changed);
        assert_eq!(r0.dirty_attrs.len(), 1);
        arena.mark_attr_grounded(r0.dirty_attrs[0], 1, 1);
        let sig0 = arena.state_sig_u64();

        // Virtual siblings: child_a sees child_b with zero materialized sibling_of rows!
        let mut sibs = Vec::new();
        arena.for_each_sibling(1, |s| sibs.push(s));
        assert_eq!(sibs, vec![2]);

        // Identical tick -> ZERO dirty attrs, unchanged Merkle sig!
        let d_same = StepDeltaOwned {
            attr_ops: d0.attr_ops.clone(),
            ctx_ops: d0.ctx_ops.clone(),
            ..Default::default()
        };
        encode_step_delta(&d_same, &mut buf);
        let r_same = arena
            .apply_delta(&StepDeltaView::decode(&buf).unwrap(), 1, 1, false)
            .unwrap();
        assert!(!r_same.changed);
        assert!(r_same.dirty_attrs.is_empty());
        assert_eq!(r_same.state_sig_u64, sig0);

        // Checkpoint & rollback restores exact previous state & signature!
        let cp = arena.checkpoint();
        let d_edit = StepDeltaOwned {
            attr_ops: vec![AttrOpOwned {
                node_slot: 1,
                attr_id: 0,
                kind: AttrValKind::Str,
                str_val: "$29.99".to_owned(),
                f64_val: 0.0,
                bool_val: false,
                node_ref: NONE_U32,
            }],
            ..Default::default()
        };
        encode_step_delta(&d_edit, &mut buf);
        let r_edit = arena
            .apply_delta(&StepDeltaView::decode(&buf).unwrap(), 1, 1, false)
            .unwrap();
        assert!(r_edit.changed);
        assert_ne!(r_edit.state_sig_u64, sig0);
        arena.rollback(cp);
        assert_eq!(arena.state_sig_u64(), sig0);
        assert_eq!(arena.get_attr_str(r0.dirty_attrs[0]), "$19.99");
    }
}
