//! `[S7]` Compact Exact `is_a` Reachability Oracle (`.fxkm` v2):
//! - Iterative Tarjan SCC condensation (zero recursion)
//! - Core/Leaf SCC split: leaf SCCs (`child_deg == 0`, ~80–85% of taxonomy) store NO `tin`, `tout`,
//!   `hub_slot`, `root_bits`, `l_in`, or `l_out` — only compact `core_bytes` parent ID(s)!
//! - Blocked-bitmap + width-packed `node_scc` (~6.5 MiB vs 15.8 MiB at 10M)
//! - Sorted `hub_sccs` table (<=256 entries, 1.5 KB vs 6.2 MiB!)
//! - Self-protecting palette interning for `root_bits` (`[u64; 4]`), `l_in` (`[u64; 2]`), and
//!   `l_out` (`[u64; 2]`) on Core SCCs only
//! - BFL-pruned iterative DFS fallback with `HashSet` visited tracking for non-quadratic diamonds.

use std::cmp::Ordering;
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs::File;
use std::io::{BufReader, Read};
use std::path::Path;

use crate::bitpack::{bytes_needed_u32, read_width_u32, write_width_u32};
use crate::format::{mix64, read_u16, read_u32, read_u64, NONE_U32};

const MAX_ROOT_HUBS: usize = 256;
const TAX_HDR_LEN: usize = 176;

#[derive(Debug, Clone, Default)]
pub struct TaxonomyDiagnostics {
    pub node_count: u32,
    pub edge_count: u32,
    pub scc_count: u32,
    pub nontrivial_sccs: u32,
    pub largest_scc_size: u32,
    pub cyclic_node_count: u32,
}

/// Loads `(child_sym, parent_sym)` pairs streamed into `isa_path` and builds `[S7]` v2.
pub fn build_taxonomy_section_from_file(
    sym_count: usize,
    isa_path: &Path,
) -> Result<(Vec<u8>, TaxonomyDiagnostics), String> {
    let mut edges = Vec::new();
    if isa_path.exists() {
        let f = File::open(isa_path).map_err(|e| e.to_string())?;
        let mut r = BufReader::with_capacity(512 * 1024, f);
        let mut b = [0u8; 8];
        loop {
            match r.read_exact(&mut b) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => break,
                Err(e) => return Err(e.to_string()),
            }
            let c = u32::from_le_bytes([b[0], b[1], b[2], b[3]]);
            let p = u32::from_le_bytes([b[4], b[5], b[6], b[7]]);
            edges.push((c, p));
        }
    }
    Ok(build_taxonomy_section(sym_count, &edges))
}

/// Builds `[S7]` v2 from `(child_sym, parent_sym)` `is_a` edges.
pub fn build_taxonomy_section(
    sym_count: usize,
    is_a_edges: &[(u32, u32)],
) -> (Vec<u8>, TaxonomyDiagnostics) {
    // 1. Compact active nodes so Tarjan memory scales with taxonomy size, not unrelated symbols.
    let mut active_map = vec![NONE_U32; sym_count];
    let mut active_syms: Vec<u32> = Vec::new();
    for &(c, p) in is_a_edges {
        if (c as usize) < sym_count && (p as usize) < sym_count {
            if active_map[c as usize] == NONE_U32 {
                active_map[c as usize] = active_syms.len() as u32;
                active_syms.push(c);
            }
            if active_map[p as usize] == NONE_U32 {
                active_map[p as usize] = active_syms.len() as u32;
                active_syms.push(p);
            }
        }
    }
    let n = active_syms.len();
    if n == 0 {
        return (
            empty_taxonomy(sym_count),
            TaxonomyDiagnostics::default(),
        );
    }

    // Build child -> parent adjacency CSR for active nodes.
    let mut p_counts = vec![0u32; n + 1];
    for &(c, p) in is_a_edges {
        if (c as usize) < sym_count && (p as usize) < sym_count {
            let uc = active_map[c as usize] as usize;
            p_counts[uc + 1] += 1;
        }
    }
    let mut p_indptr = vec![0u32; n + 1];
    for i in 0..n {
        p_indptr[i + 1] = p_indptr[i] + p_counts[i + 1];
    }
    let mut p_adj = vec![0u32; p_indptr[n] as usize];
    let mut cur = p_indptr[..n].to_vec();
    for &(c, p) in is_a_edges {
        if (c as usize) < sym_count && (p as usize) < sym_count {
            let uc = active_map[c as usize] as usize;
            let up = active_map[p as usize];
            p_adj[cur[uc] as usize] = up;
            cur[uc] += 1;
        }
    }
    drop(active_map);
    drop(p_counts);
    drop(cur);

    // 2. Iterative Tarjan SCC.
    let mut index = 0u32;
    let mut indices = vec![NONE_U32; n];
    let mut lowlink = vec![0u32; n];
    let mut on_stack = vec![false; n];
    let mut tarjan_stack: Vec<u32> = Vec::with_capacity(n.min(1024));
    let mut dfs_stack: Vec<(u32, usize)> = Vec::with_capacity(n.min(1024));
    let mut local_scc = vec![NONE_U32; n];
    let mut scc_sizes: Vec<u32> = Vec::new();

    for start in 0..n {
        if indices[start] != NONE_U32 {
            continue;
        }
        indices[start] = index;
        lowlink[start] = index;
        index += 1;
        tarjan_stack.push(start as u32);
        on_stack[start] = true;
        dfs_stack.push((start as u32, p_indptr[start] as usize));

        while !dfs_stack.is_empty() {
            let (v_val, next_w) = {
                let (v, edge_pos) = dfs_stack.last_mut().unwrap();
                let vu = *v as usize;
                let end = p_indptr[vu + 1] as usize;
                if *edge_pos < end {
                    let w = p_adj[*edge_pos];
                    *edge_pos += 1;
                    (*v, Some(w))
                } else {
                    (*v, None)
                }
            };
            let vu = v_val as usize;
            if let Some(w) = next_w {
                let wu = w as usize;
                if indices[wu] == NONE_U32 {
                    indices[wu] = index;
                    lowlink[wu] = index;
                    index += 1;
                    tarjan_stack.push(w);
                    on_stack[wu] = true;
                    dfs_stack.push((w, p_indptr[wu] as usize));
                } else if on_stack[wu] && indices[wu] < lowlink[vu] {
                    lowlink[vu] = indices[wu];
                }
            } else {
                dfs_stack.pop();
                if let Some(&(parent, _)) = dfs_stack.last() {
                    let pu = parent as usize;
                    if lowlink[vu] < lowlink[pu] {
                        lowlink[pu] = lowlink[vu];
                    }
                }
                if lowlink[vu] == indices[vu] {
                    let cid = scc_sizes.len() as u32;
                    let mut size = 0u32;
                    loop {
                        let w = tarjan_stack.pop().unwrap();
                        on_stack[w as usize] = false;
                        local_scc[w as usize] = cid;
                        size += 1;
                        if w == v_val {
                            break;
                        }
                    }
                    scc_sizes.push(size);
                }
            }
        }
    }
    drop(indices);
    drop(lowlink);
    drop(on_stack);
    drop(tarjan_stack);
    drop(dfs_stack);

    let scc_count = scc_sizes.len();
    let mut nontrivial_sccs = 0u32;
    let mut largest_scc_size = 0u32;
    let mut cyclic_node_count = 0u32;
    for &sz in &scc_sizes {
        if sz > 1 {
            nontrivial_sccs += 1;
            cyclic_node_count += sz;
        }
        if sz > largest_scc_size {
            largest_scc_size = sz;
        }
    }
    drop(scc_sizes);

    // 3. Build condensed DAG edges `(child_scc, parent_scc)`.
    let mut cond_edges: Vec<(u32, u32)> = Vec::with_capacity(p_adj.len());
    for u in 0..n {
        let su = local_scc[u];
        let lo = p_indptr[u] as usize;
        let hi = p_indptr[u + 1] as usize;
        for &w in &p_adj[lo..hi] {
            let sw = local_scc[w as usize];
            if su != sw {
                cond_edges.push((su, sw));
            }
        }
    }
    drop(p_indptr);
    drop(p_adj);
    cond_edges.sort_unstable();
    cond_edges.dedup();

    // 4. Core / Leaf classification:
    //    - Core SCC: has >= 1 child (`child_deg > 0`) -> needs Euler / root_bits / BFL / parents.
    //    - Single-parent Leaf SCC: `child_deg == 0 && parent_deg == 1` -> only stores 1 core parent!
    //    - Multi-parent Leaf SCC: `child_deg == 0 && parent_deg != 1` -> stores tiny CSR of core parents!
    let mut has_child = vec![false; scc_count];
    let mut raw_p_deg = vec![0u32; scc_count];
    for &(su, sv) in &cond_edges {
        has_child[sv as usize] = true;
        raw_p_deg[su as usize] += 1;
    }

    let mut remap = vec![NONE_U32; scc_count];
    let mut core_count = 0u32;
    let mut single_leaf_count = 0u32;
    let mut multi_leaf_count = 0u32;
    for s in 0..scc_count {
        if has_child[s] {
            remap[s] = core_count;
            core_count += 1;
        }
    }
    for s in 0..scc_count {
        if !has_child[s] && raw_p_deg[s] == 1 {
            remap[s] = core_count + single_leaf_count;
            single_leaf_count += 1;
        }
    }
    for s in 0..scc_count {
        if !has_child[s] && raw_p_deg[s] != 1 {
            remap[s] = core_count + single_leaf_count + multi_leaf_count;
            multi_leaf_count += 1;
        }
    }
    drop(has_child);
    drop(raw_p_deg);

    let core_n = core_count as usize;
    let mut core_edges: Vec<(u32, u32)> = Vec::new();
    let mut single_leaf_parent = vec![0u32; single_leaf_count as usize];
    let mut multi_leaf_lists: Vec<Vec<u32>> = vec![Vec::new(); multi_leaf_count as usize];

    for (su_raw, sv_raw) in cond_edges {
        let su = remap[su_raw as usize];
        let sv = remap[sv_raw as usize];
        debug_assert!(sv < core_count); // Every parent has at least 1 child -> always a Core SCC!
        if su < core_count {
            core_edges.push((su, sv));
        } else {
            let lidx = su - core_count;
            if lidx < single_leaf_count {
                single_leaf_parent[lidx as usize] = sv;
            } else {
                multi_leaf_lists[(lidx - single_leaf_count) as usize].push(sv);
            }
        }
    }
    for lst in &mut multi_leaf_lists {
        lst.sort_unstable();
    }

    // Build `sym_id -> remapped_scc_id` sparse list.
    let mut sym_scc_pairs: Vec<(u32, u32)> = Vec::with_capacity(n);
    for (local_id, &sym_id) in active_syms.iter().enumerate() {
        sym_scc_pairs.push((sym_id, remap[local_scc[local_id] as usize]));
    }
    drop(active_syms);
    drop(local_scc);
    drop(remap);
    sym_scc_pairs.sort_unstable_by_key(|&(sym, _)| sym);

    // 5. Build Core condensed DAG CSRs (only over `0..core_n`!).
    let mut cp_counts = vec![0u32; core_n + 1];
    let mut cc_counts = vec![0u32; core_n + 1];
    for &(su, sv) in &core_edges {
        cp_counts[su as usize + 1] += 1;
        cc_counts[sv as usize + 1] += 1;
    }
    let mut cp_indptr = vec![0u32; core_n + 1];
    let mut cc_indptr = vec![0u32; core_n + 1];
    for i in 0..core_n {
        cp_indptr[i + 1] = cp_indptr[i] + cp_counts[i + 1];
        cc_indptr[i + 1] = cc_indptr[i] + cc_counts[i + 1];
    }
    let mut cp_adj = vec![0u32; cp_indptr[core_n] as usize];
    let mut cc_adj = vec![0u32; cc_indptr[core_n] as usize];
    let mut cp_cur = cp_indptr[..core_n].to_vec();
    let mut cc_cur = cc_indptr[..core_n].to_vec();
    for &(su, sv) in &core_edges {
        cp_adj[cp_cur[su as usize] as usize] = sv;
        cp_cur[su as usize] += 1;
        cc_adj[cc_cur[sv as usize] as usize] = su;
        cc_cur[sv as usize] += 1;
    }
    drop(core_edges);
    drop(cp_counts);
    drop(cc_counts);
    drop(cp_cur);
    drop(cc_cur);

    // 6. Core spanning-forest Euler tour `(tin, tout)`.
    let mut tin = vec![NONE_U32; core_n];
    let mut tout = vec![0u32; core_n];
    let mut timer = 0u32;
    let mut euler_stack: Vec<(u32, usize)> = Vec::with_capacity(core_n.min(1024));
    for root in 0..core_n {
        if cp_indptr[root] != cp_indptr[root + 1] || tin[root] != NONE_U32 {
            continue;
        }
        tin[root] = timer;
        timer += 1;
        euler_stack.push((root as u32, cc_indptr[root] as usize));
        while !euler_stack.is_empty() {
            let (su, next_child) = {
                let (s, pos) = euler_stack.last_mut().unwrap();
                let su = *s as usize;
                let end = cc_indptr[su + 1] as usize;
                if *pos < end {
                    let ch = cc_adj[*pos];
                    *pos += 1;
                    (su, Some(ch))
                } else {
                    (su, None)
                }
            };
            if let Some(child) = next_child {
                if tin[child as usize] == NONE_U32 {
                    tin[child as usize] = timer;
                    timer += 1;
                    euler_stack.push((child, cc_indptr[child as usize] as usize));
                }
            } else {
                tout[su] = timer - 1;
                euler_stack.pop();
            }
        }
    }
    for s in 0..core_n {
        if tin[s] == NONE_U32 {
            tin[s] = timer;
            tout[s] = timer;
            timer += 1;
        }
    }
    drop(euler_stack);

    // 7. Topological order over Core SCCs.
    let mut remaining_parents: Vec<u32> = (0..core_n)
        .map(|s| cp_indptr[s + 1] - cp_indptr[s])
        .collect();
    let mut topo_down = Vec::with_capacity(core_n);
    let mut q = VecDeque::new();
    for (s, &deg) in remaining_parents.iter().enumerate() {
        if deg == 0 {
            q.push_back(s as u32);
        }
    }
    while let Some(s) = q.pop_front() {
        topo_down.push(s);
        let lo = cc_indptr[s as usize] as usize;
        let hi = cc_indptr[s as usize + 1] as usize;
        for &ch in &cc_adj[lo..hi] {
            let rem = &mut remaining_parents[ch as usize];
            *rem -= 1;
            if *rem == 0 {
                q.push_back(ch);
            }
        }
    }
    drop(remaining_parents);

    // 8. Top-256-root hub bitset over Core SCCs (`hub_sccs` sorted by `scc_id`!).
    let mut hub_candidates: Vec<(u32, u32)> = (0..core_n as u32)
        .map(|s| {
            let subtree = tout[s as usize].saturating_sub(tin[s as usize]) + 1;
            let direct_ch = cc_indptr[s as usize + 1] - cc_indptr[s as usize];
            (s, subtree.saturating_add(direct_ch))
        })
        .collect();
    hub_candidates.sort_unstable_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    let num_hubs = hub_candidates.len().min(MAX_ROOT_HUBS);
    let mut hub_sccs: Vec<(u32, u16)> = Vec::with_capacity(num_hubs);
    let mut root_bits = vec![[0u64; 4]; core_n];
    for (slot, &(scc_id, _)) in hub_candidates[..num_hubs].iter().enumerate() {
        hub_sccs.push((scc_id, slot as u16));
        root_bits[scc_id as usize][slot >> 6] |= 1u64 << (slot & 63);
    }
    hub_sccs.sort_unstable_by_key(|&(scc_id, _)| scc_id);
    for &s in &topo_down {
        let bits = root_bits[s as usize];
        if bits == [0u64; 4] {
            continue;
        }
        let lo = cc_indptr[s as usize] as usize;
        let hi = cc_indptr[s as usize + 1] as usize;
        for &ch in &cc_adj[lo..hi] {
            let cb = &mut root_bits[ch as usize];
            cb[0] |= bits[0];
            cb[1] |= bits[1];
            cb[2] |= bits[2];
            cb[3] |= bits[3];
        }
    }

    // 9. BFL-128 over Core SCCs (`l_out` = ancestors, `l_in` = core descendants).
    let mut l_out = vec![[0u64; 2]; core_n];
    let mut l_in = vec![[0u64; 2]; core_n];
    for s in 0..core_n {
        let h = mix64(s as u64 ^ 0xa5a5_5a5a_f0f0_0f0fu64);
        let bit = (h & 127) as usize;
        l_out[s][bit >> 6] |= 1u64 << (bit & 63);
        l_in[s][bit >> 6] |= 1u64 << (bit & 63);
    }
    for &s in &topo_down {
        let lo_val = l_out[s as usize];
        let lo = cc_indptr[s as usize] as usize;
        let hi = cc_indptr[s as usize + 1] as usize;
        for &ch in &cc_adj[lo..hi] {
            l_out[ch as usize][0] |= lo_val[0];
            l_out[ch as usize][1] |= lo_val[1];
        }
    }
    for &s in topo_down.iter().rev() {
        let li_val = l_in[s as usize];
        let lo = cp_indptr[s as usize] as usize;
        let hi = cp_indptr[s as usize + 1] as usize;
        for &par in &cp_adj[lo..hi] {
            l_in[par as usize][0] |= li_val[0];
            l_in[par as usize][1] |= li_val[1];
        }
    }
    drop(cc_indptr);
    drop(cc_adj);
    drop(topo_down);

    let bytes = serialize_taxonomy_v2(
        sym_count,
        scc_count as u32,
        core_count,
        single_leaf_count,
        &sym_scc_pairs,
        &tin,
        &tout,
        &hub_sccs,
        &root_bits,
        &l_in,
        &l_out,
        &cp_indptr,
        &cp_adj,
        &single_leaf_parent,
        &multi_leaf_lists,
    );

    let diag = TaxonomyDiagnostics {
        node_count: n as u32,
        edge_count: is_a_edges.len() as u32,
        scc_count: scc_count as u32,
        nontrivial_sccs,
        largest_scc_size,
        cyclic_node_count,
    };
    (bytes, diag)
}

fn empty_taxonomy(sym_count: usize) -> Vec<u8> {
    serialize_taxonomy_v2(
        sym_count, 0, 0, 0, &[], &[], &[], &[], &[], &[], &[], &[0], &[], &[], &[],
    )
}

/// Self-protecting palette encoder for fixed `[u64; W]` arrays.
/// Returns `(idx_bytes: 0=raw, 1/2/4=palette index width, palette_bytes, idx_data_bytes)`.
fn encode_palette<const W: usize>(values: &[[u64; W]]) -> (u8, Vec<u8>, Vec<u8>) {
    if values.is_empty() {
        return (0, Vec::new(), Vec::new());
    }
    let mut map: HashMap<[u64; W], u32> = HashMap::new();
    let mut palette: Vec<[u64; W]> = Vec::new();
    let mut indices: Vec<u32> = Vec::with_capacity(values.len());
    let raw_bytes = values.len() * W * 8;
    let mut abort_raw = false;
    for &v in values {
        let idx = if let Some(&existing) = map.get(&v) {
            existing
        } else {
            let id = palette.len() as u32;
            palette.push(v);
            map.insert(v, id);
            // Bail out early if palette alone already exceeds raw array.
            if palette.len() * W * 8 + values.len() >= raw_bytes {
                abort_raw = true;
                break;
            }
            id
        };
        indices.push(idx);
    }
    if !abort_raw {
        let idx_bytes = bytes_needed_u32(palette.len().saturating_sub(1) as u32);
        let pal_total = palette.len() * W * 8 + values.len() * idx_bytes as usize;
        if pal_total < raw_bytes {
            let mut pal_buf = Vec::with_capacity(palette.len() * W * 8);
            for item in &palette {
                for &word in item {
                    pal_buf.extend_from_slice(&word.to_le_bytes());
                }
            }
            let mut idx_buf = Vec::with_capacity(values.len() * idx_bytes as usize);
            for &id in &indices {
                write_width_u32(&mut idx_buf, id, idx_bytes);
            }
            return (idx_bytes, pal_buf, idx_buf);
        }
    }
    let mut raw_buf = Vec::with_capacity(raw_bytes);
    for item in values {
        for &word in item {
            raw_buf.extend_from_slice(&word.to_le_bytes());
        }
    }
    (0, raw_buf, Vec::new())
}

#[allow(clippy::too_many_arguments)]
fn serialize_taxonomy_v2(
    sym_count: usize,
    scc_count: u32,
    core_count: u32,
    single_leaf_count: u32,
    sym_scc_pairs: &[(u32, u32)],
    tin: &[u32],
    tout: &[u32],
    hub_sccs: &[(u32, u16)],
    root_bits: &[[u64; 4]],
    l_in: &[[u64; 2]],
    l_out: &[[u64; 2]],
    cp_indptr: &[u32],
    cp_adj: &[u32],
    single_leaf_parent: &[u32],
    multi_leaf_lists: &[Vec<u32>],
) -> Vec<u8> {
    let scc_bytes = bytes_needed_u32(scc_count.saturating_sub(1));
    let core_bytes = bytes_needed_u32(core_count.saturating_sub(1));

    // Blocked bitmap for `node_scc` (64 symbols per block).
    let num_blocks = (sym_count + 63) / 64;
    let mut node_block_base = vec![0u32; num_blocks + 1];
    let mut node_bitmaps = vec![0u64; num_blocks];
    let mut node_scc_dense = Vec::with_capacity(sym_scc_pairs.len() * scc_bytes as usize);
    for &(sym, scc) in sym_scc_pairs {
        let b = (sym as usize) >> 6;
        let slot = (sym as usize) & 63;
        node_bitmaps[b] |= 1u64 << slot;
        node_block_base[b + 1] += 1;
        write_width_u32(&mut node_scc_dense, scc, scc_bytes);
    }
    for b in 0..num_blocks {
        node_block_base[b + 1] += node_block_base[b];
    }

    let (rb_idx_bytes, rb_pal, rb_idx) = encode_palette(root_bits);
    let (li_idx_bytes, li_pal, li_idx) = encode_palette(l_in);
    let (lo_idx_bytes, lo_pal, lo_idx) = encode_palette(l_out);

    let mut sl_buf = Vec::with_capacity(single_leaf_parent.len() * core_bytes as usize);
    for &p in single_leaf_parent {
        write_width_u32(&mut sl_buf, p, core_bytes);
    }
    let mut ml_indptr = Vec::with_capacity(multi_leaf_lists.len() + 1);
    let mut ml_parents = Vec::new();
    let mut ml_cur = 0u32;
    for lst in multi_leaf_lists {
        ml_indptr.push(ml_cur);
        for &p in lst {
            write_width_u32(&mut ml_parents, p, core_bytes);
            ml_cur += 1;
        }
    }
    ml_indptr.push(ml_cur);

    let align8 = |x: usize| (x + 7) & !7;
    let node_base_off = TAX_HDR_LEN;
    let node_bitmaps_off = align8(node_base_off + node_block_base.len() * 4);
    let node_dense_off = node_bitmaps_off + node_bitmaps.len() * 8;
    let tin_off = align8(node_dense_off + node_scc_dense.len());
    let tout_off = tin_off + tin.len() * 4;
    let hub_sccs_off = tout_off + tout.len() * 4;
    let rb_pal_off = align8(hub_sccs_off + hub_sccs.len() * 6);
    let rb_idx_off = rb_pal_off + rb_pal.len();
    let li_pal_off = align8(rb_idx_off + rb_idx.len());
    let li_idx_off = li_pal_off + li_pal.len();
    let lo_pal_off = align8(li_idx_off + li_idx.len());
    let lo_idx_off = lo_pal_off + lo_pal.len();
    let cp_indptr_off = align8(lo_idx_off + lo_idx.len());
    let cp_adj_off = cp_indptr_off + cp_indptr.len() * 4;
    let sl_off = cp_adj_off + cp_adj.len() * 4;
    let ml_indptr_off = align8(sl_off + sl_buf.len());
    let ml_parents_off = ml_indptr_off + ml_indptr.len() * 4;
    let total_len = ml_parents_off + ml_parents.len();

    let mut hdr = [0u8; TAX_HDR_LEN];
    hdr[0..4].copy_from_slice(&(sym_count as u32).to_le_bytes());
    hdr[4..8].copy_from_slice(&scc_count.to_le_bytes());
    hdr[8..12].copy_from_slice(&core_count.to_le_bytes());
    hdr[12..16].copy_from_slice(&single_leaf_count.to_le_bytes());
    hdr[16..20].copy_from_slice(&(multi_leaf_lists.len() as u32).to_le_bytes());
    hdr[20..24].copy_from_slice(&(hub_sccs.len() as u32).to_le_bytes());
    hdr[24] = scc_bytes;
    hdr[25] = core_bytes;
    hdr[26] = rb_idx_bytes;
    hdr[27] = li_idx_bytes;
    hdr[28] = lo_idx_bytes;

    let offs = [
        node_base_off,
        node_bitmaps_off,
        node_dense_off,
        tin_off,
        tout_off,
        hub_sccs_off,
        rb_pal_off,
        rb_idx_off,
        li_pal_off,
        li_idx_off,
        lo_pal_off,
        lo_idx_off,
        cp_indptr_off,
        cp_adj_off,
        sl_off,
        ml_indptr_off,
        ml_parents_off,
    ];
    for (i, &v) in offs.iter().enumerate() {
        hdr[32 + i * 8..40 + i * 8].copy_from_slice(&(v as u64).to_le_bytes());
    }

    let mut out = Vec::with_capacity(total_len);
    out.extend_from_slice(&hdr);
    for &v in &node_block_base {
        out.extend_from_slice(&v.to_le_bytes());
    }
    while out.len() < node_bitmaps_off {
        out.push(0);
    }
    for &bm in &node_bitmaps {
        out.extend_from_slice(&bm.to_le_bytes());
    }
    out.extend_from_slice(&node_scc_dense);
    while out.len() < tin_off {
        out.push(0);
    }
    for &v in tin {
        out.extend_from_slice(&v.to_le_bytes());
    }
    for &v in tout {
        out.extend_from_slice(&v.to_le_bytes());
    }
    for &(scc_id, slot) in hub_sccs {
        out.extend_from_slice(&scc_id.to_le_bytes());
        out.extend_from_slice(&slot.to_le_bytes());
    }
    while out.len() < rb_pal_off {
        out.push(0);
    }
    out.extend_from_slice(&rb_pal);
    out.extend_from_slice(&rb_idx);
    while out.len() < li_pal_off {
        out.push(0);
    }
    out.extend_from_slice(&li_pal);
    out.extend_from_slice(&li_idx);
    while out.len() < lo_pal_off {
        out.push(0);
    }
    out.extend_from_slice(&lo_pal);
    out.extend_from_slice(&lo_idx);
    while out.len() < cp_indptr_off {
        out.push(0);
    }
    for &v in cp_indptr {
        out.extend_from_slice(&v.to_le_bytes());
    }
    for &v in cp_adj {
        out.extend_from_slice(&v.to_le_bytes());
    }
    out.extend_from_slice(&sl_buf);
    while out.len() < ml_indptr_off {
        out.push(0);
    }
    for &v in &ml_indptr {
        out.extend_from_slice(&v.to_le_bytes());
    }
    out.extend_from_slice(&ml_parents);
    out
}

/// Zero-copy mmap view over `[S7]` v2.
pub struct TaxonomyView<'a> {
    bytes: &'a [u8],
    sym_count: u32,
    scc_count: u32,
    core_count: u32,
    single_leaf_count: u32,
    multi_leaf_count: u32,
    hub_count: usize,
    scc_bytes: u8,
    core_bytes: u8,
    rb_idx_bytes: u8,
    li_idx_bytes: u8,
    lo_idx_bytes: u8,
    node_base_off: usize,
    node_bitmaps_off: usize,
    node_dense_off: usize,
    tin_off: usize,
    tout_off: usize,
    hub_sccs_off: usize,
    rb_pal_off: usize,
    rb_idx_off: usize,
    li_pal_off: usize,
    li_idx_off: usize,
    lo_pal_off: usize,
    lo_idx_off: usize,
    cp_indptr_off: usize,
    cp_adj_off: usize,
    sl_off: usize,
    ml_indptr_off: usize,
    ml_parents_off: usize,
}

impl<'a> TaxonomyView<'a> {
    pub fn open(bytes: &'a [u8]) -> Result<Self, String> {
        if bytes.len() < TAX_HDR_LEN {
            return Err("[S7] taxonomy oracle v2 section too short".to_string());
        }
        let o = |i: usize| read_u64(bytes, 32 + i * 8) as usize;
        Ok(Self {
            bytes,
            sym_count: read_u32(bytes, 0),
            scc_count: read_u32(bytes, 4),
            core_count: read_u32(bytes, 8),
            single_leaf_count: read_u32(bytes, 12),
            multi_leaf_count: read_u32(bytes, 16),
            hub_count: read_u32(bytes, 20) as usize,
            scc_bytes: bytes[24],
            core_bytes: bytes[25],
            rb_idx_bytes: bytes[26],
            li_idx_bytes: bytes[27],
            lo_idx_bytes: bytes[28],
            node_base_off: o(0),
            node_bitmaps_off: o(1),
            node_dense_off: o(2),
            tin_off: o(3),
            tout_off: o(4),
            hub_sccs_off: o(5),
            rb_pal_off: o(6),
            rb_idx_off: o(7),
            li_pal_off: o(8),
            li_idx_off: o(9),
            lo_pal_off: o(10),
            lo_idx_off: o(11),
            cp_indptr_off: o(12),
            cp_adj_off: o(13),
            sl_off: o(14),
            ml_indptr_off: o(15),
            ml_parents_off: o(16),
        })
    }

    pub fn scc_count(&self) -> u32 {
        self.scc_count
    }

    pub fn core_count(&self) -> u32 {
        self.core_count
    }

    /// Public SCC lookup for session handle caching (`UnifiedSymHandle.tax_scc_l1`).
    #[inline]
    pub fn scc_of_pub(&self, sym_id: u32) -> u32 {
        self.scc_of(sym_id)
    }

    /// Computes a 256-bit Bloom filter over `hub_sccs` once on open so non-hub
    /// ancestor checks skip binary search in 1 CPU cycle.
    pub fn compute_hub_bloom(&self) -> [u64; 4] {
        let mut bloom = [0u64; 4];
        for i in 0..self.hub_count {
            let scc = read_u32(self.bytes, self.hub_sccs_off + i * 6);
            let h = mix64(scc as u64 ^ 0x51a7_7ab1_3c6e_f372u64);
            let bit = (h & 255) as usize;
            bloom[bit >> 6] |= 1u64 << (bit & 63);
        }
        bloom
    }

    #[inline]
    fn hub_bloom_may_contain(bloom: [u64; 4], core_scc: u32) -> bool {
        let h = mix64(core_scc as u64 ^ 0x51a7_7ab1_3c6e_f372u64);
        let bit = (h & 255) as usize;
        ((bloom[bit >> 6] >> (bit & 63)) & 1) != 0
    }

    #[inline]
    fn scc_of(&self, sym_id: u32) -> u32 {
        if sym_id >= self.sym_count || self.scc_count == 0 {
            return NONE_U32;
        }
        let b = (sym_id as usize) >> 6;
        let slot = (sym_id as usize) & 63;
        let bm = read_u64(self.bytes, self.node_bitmaps_off + b * 8);
        if ((bm >> slot) & 1) == 0 {
            return NONE_U32;
        }
        let base = read_u32(self.bytes, self.node_base_off + b * 4) as usize;
        let rank = (bm & ((1u64 << slot) - 1)).count_ones() as usize;
        read_width_u32(
            self.bytes,
            self.node_dense_off + (base + rank) * self.scc_bytes as usize,
            self.scc_bytes,
        )
    }

    #[inline]
    fn euler_contains(&self, anc_scc: u32, child_scc: u32) -> bool {
        let ta = read_u32(self.bytes, self.tin_off + anc_scc as usize * 4);
        let oa = read_u32(self.bytes, self.tout_off + anc_scc as usize * 4);
        let tc = read_u32(self.bytes, self.tin_off + child_scc as usize * 4);
        let oc = read_u32(self.bytes, self.tout_off + child_scc as usize * 4);
        ta <= tc && oc <= oa
    }

    #[inline]
    fn find_hub_slot(&self, core_scc: u32) -> Option<usize> {
        let mut lo = 0usize;
        let mut hi = self.hub_count;
        while lo < hi {
            let mid = lo + (hi - lo) / 2;
            let off = self.hub_sccs_off + mid * 6;
            let s = read_u32(self.bytes, off);
            match s.cmp(&core_scc) {
                Ordering::Less => lo = mid + 1,
                Ordering::Greater => hi = mid,
                Ordering::Equal => return Some(read_u16(self.bytes, off + 4) as usize),
            }
        }
        None
    }

    #[inline]
    fn root_bits_word(&self, core_scc: u32, word_idx: usize) -> u64 {
        let pal_id = if self.rb_idx_bytes == 0 {
            core_scc as usize
        } else {
            read_width_u32(
                self.bytes,
                self.rb_idx_off + core_scc as usize * self.rb_idx_bytes as usize,
                self.rb_idx_bytes,
            ) as usize
        };
        read_u64(self.bytes, self.rb_pal_off + pal_id * 32 + word_idx * 8)
    }

    #[inline]
    fn bfl_pair(&self, pal_off: usize, idx_off: usize, idx_bytes: u8, core_scc: u32) -> (u64, u64) {
        let pal_id = if idx_bytes == 0 {
            core_scc as usize
        } else {
            read_width_u32(
                self.bytes,
                idx_off + core_scc as usize * idx_bytes as usize,
                idx_bytes,
            ) as usize
        };
        (
            read_u64(self.bytes, pal_off + pal_id * 16),
            read_u64(self.bytes, pal_off + pal_id * 16 + 8),
        )
    }

    #[inline]
    fn bfl_may_reach(&self, u: u32, v: u32) -> bool {
        let (li_u0, li_u1) = self.bfl_pair(self.li_pal_off, self.li_idx_off, self.li_idx_bytes, u);
        let (li_v0, li_v1) = self.bfl_pair(self.li_pal_off, self.li_idx_off, self.li_idx_bytes, v);
        if (li_u0 & li_v0) != li_u0 || (li_u1 & li_v1) != li_u1 {
            return false;
        }
        let (lo_u0, lo_u1) = self.bfl_pair(self.lo_pal_off, self.lo_idx_off, self.lo_idx_bytes, u);
        let (lo_v0, lo_v1) = self.bfl_pair(self.lo_pal_off, self.lo_idx_off, self.lo_idx_bytes, v);
        (lo_v0 & lo_u0) == lo_v0 && (lo_v1 & lo_u1) == lo_v1
    }

    #[inline]
    fn core_is_subtype_of(&self, su: u32, sv: u32, hub_bloom: Option<[u64; 4]>) -> bool {
        if su == sv {
            return true;
        }
        if self.euler_contains(sv, su) {
            return true;
        }
        let check_hub = match hub_bloom {
            Some(bloom) => Self::hub_bloom_may_contain(bloom, sv),
            None => true,
        };
        if check_hub {
            if let Some(slot) = self.find_hub_slot(sv) {
                let word = self.root_bits_word(su, slot >> 6);
                return ((word >> (slot & 63)) & 1) != 0;
            }
        }
        if !self.bfl_may_reach(su, sv) {
            return false;
        }
        // Stack-allocated DFS for zero heap allocation on typical diamond traversals.
        let mut stack = [0u32; 64];
        let mut stack_len = 1usize;
        stack[0] = su;
        let mut visited = [0u32; 64];
        let mut vis_len = 1usize;
        visited[0] = su;
        let mut big_stack: Option<Vec<u32>> = None;
        let mut big_visited: Option<HashSet<u32>> = None;

        loop {
            let cur = if let Some(ref mut bs) = big_stack {
                match bs.pop() {
                    Some(v) => v,
                    None => return false,
                }
            } else if stack_len > 0 {
                stack_len -= 1;
                stack[stack_len]
            } else {
                return false;
            };
            let lo = read_u32(self.bytes, self.cp_indptr_off + cur as usize * 4) as usize;
            let hi = read_u32(self.bytes, self.cp_indptr_off + (cur as usize + 1) * 4) as usize;
            for p_pos in lo..hi {
                let par = read_u32(self.bytes, self.cp_adj_off + p_pos * 4);
                if par == sv || self.euler_contains(sv, par) {
                    return true;
                }
                if self.bfl_may_reach(par, sv) {
                    let is_new = if let Some(ref mut set) = big_visited {
                        set.insert(par)
                    } else if visited[..vis_len].contains(&par) {
                        false
                    } else if vis_len < 64 {
                        visited[vis_len] = par;
                        vis_len += 1;
                        true
                    } else {
                        let mut set: HashSet<u32> = visited[..vis_len].iter().copied().collect();
                        set.insert(par);
                        big_visited = Some(set);
                        true
                    };
                    if is_new {
                        if let Some(ref mut bs) = big_stack {
                            bs.push(par);
                        } else if stack_len < 64 {
                            stack[stack_len] = par;
                            stack_len += 1;
                        } else {
                            let mut bs = Vec::with_capacity(128);
                            bs.extend_from_slice(&stack[..stack_len]);
                            bs.push(par);
                            big_stack = Some(bs);
                        }
                    }
                }
            }
        }
    }

    /// Exact `is_a` reachability using pre-cached SCC IDs and a pre-computed `hub_bloom`.
    #[inline]
    pub fn is_subtype_of_cached(
        &self,
        child_sym: u32,
        su: u32,
        ancestor_sym: u32,
        sv: u32,
        hub_bloom: [u64; 4],
    ) -> bool {
        if child_sym == ancestor_sym {
            return true;
        }
        if self.scc_count == 0 || su == NONE_U32 || sv == NONE_U32 {
            return false;
        }
        if su == sv {
            return true;
        }
        if sv >= self.core_count {
            return false;
        }
        if su < self.core_count {
            return self.core_is_subtype_of(su, sv, Some(hub_bloom));
        }
        self.leaf_is_subtype_of(su, sv, Some(hub_bloom))
    }

    /// Exact `is_a` reachability directly on SCC IDs (for scoped tombstone checks).
    #[inline]
    pub fn is_scc_subtype_of(&self, su: u32, sv: u32, hub_bloom: [u64; 4]) -> bool {
        if self.scc_count == 0 || su == NONE_U32 || sv == NONE_U32 {
            return false;
        }
        if su == sv {
            return true;
        }
        if sv >= self.core_count {
            return false;
        }
        if su < self.core_count {
            return self.core_is_subtype_of(su, sv, Some(hub_bloom));
        }
        self.leaf_is_subtype_of(su, sv, Some(hub_bloom))
    }

    #[inline]
    fn leaf_is_subtype_of(&self, su: u32, sv: u32, hub_bloom: Option<[u64; 4]>) -> bool {
        let leaf_idx = su - self.core_count;
        if leaf_idx < self.single_leaf_count {
            let p = read_width_u32(
                self.bytes,
                self.sl_off + leaf_idx as usize * self.core_bytes as usize,
                self.core_bytes,
            );
            return p == sv || self.core_is_subtype_of(p, sv, hub_bloom);
        }
        let mi = (leaf_idx - self.single_leaf_count) as usize;
        if mi >= self.multi_leaf_count as usize {
            return false;
        }
        let lo = read_u32(self.bytes, self.ml_indptr_off + mi * 4) as usize;
        let hi = read_u32(self.bytes, self.ml_indptr_off + (mi + 1) * 4) as usize;
        for pos in lo..hi {
            let p = read_width_u32(
                self.bytes,
                self.ml_parents_off + pos * self.core_bytes as usize,
                self.core_bytes,
            );
            if p == sv || self.core_is_subtype_of(p, sv, hub_bloom) {
                return true;
            }
        }
        false
    }

    /// Exact `is_a` reachability check (`child` is a subtype of `ancestor`).
    #[inline]
    pub fn is_subtype_of(&self, child_sym: u32, ancestor_sym: u32) -> bool {
        if child_sym == ancestor_sym {
            return true;
        }
        if self.scc_count == 0 {
            return false;
        }
        let su = self.scc_of(child_sym);
        let sv = self.scc_of(ancestor_sym);
        if su == NONE_U32 || sv == NONE_U32 {
            return false;
        }
        if su == sv {
            return true;
        }
        // A leaf SCC has zero descendants, so no distinct SCC can be its subtype.
        if sv >= self.core_count {
            return false;
        }
        if su < self.core_count {
            return self.core_is_subtype_of(su, sv, None);
        }
        self.leaf_is_subtype_of(su, sv, None)
    }
}
