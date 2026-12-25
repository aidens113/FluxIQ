//! `fxkm-bench-100m` — Full 4-layer (`L1 + L2 + L2.5 + L3`) 100,000,000-entry
//! benchmark harness for `FxkmUnifiedRuntime` (strictly uses `D:\fxkm_bench_100m`,
//! never `C:\`, and cleans up completely on exit unless `--keep` is passed).

use std::env;
use std::fs;
use std::path::PathBuf;
use std::time::Instant;

use fxkm::builder::{BuildOptions, RawRuleInput, StreamingBuilder};
use fxkm::format::{
    hash64, EvidenceGrade, KnowledgeLayer, RuleKind, SECTION_DICT, SECTION_FACTS_CSR,
    SECTION_FILTERS, SECTION_LEXICON_CSR, SECTION_PROVENANCE, SECTION_RULES, SECTION_SUMMARY,
    SECTION_TAXONOMY, SECTION_TRIGRAM_INDEX, SECTION_WORD_INDEX, NONE_U32,
};
use fxkm::reader::FxkmFile;
use fxkm::runtime::{
    bytecode::trigger_bit, encode_step_delta, AttrOpOwned, AttrValKind, EnvDef,
    FxkmRuntimeSession, GoalSpec, NodeOpKind, NodeOpOwned, StepDeltaOwned, IN_FLAG_FULL_RESET,
};
use fxkm::synth::generate_synthetic_corpus;

const DEFAULT_WORK_DIR: &str = r"D:\fxkm_bench_100m";

#[cfg(windows)]
fn peak_rss_mib() -> Option<f64> {
    #[repr(C)]
    struct ProcessMemoryCounters {
        cb: u32,
        page_fault_count: u32,
        peak_working_set_size: usize,
        working_set_size: usize,
        quota_peak_paged_pool_usage: usize,
        quota_paged_pool_usage: usize,
        quota_peak_non_paged_pool_usage: usize,
        quota_non_paged_pool_usage: usize,
        pagefile_usage: usize,
        peak_pagefile_usage: usize,
    }
    extern "system" {
        fn GetCurrentProcess() -> isize;
        fn K32GetProcessMemoryInfo(
            process: isize,
            ppsmem_counters: *mut ProcessMemoryCounters,
            cb: u32,
        ) -> i32;
    }
    let mut pmc = ProcessMemoryCounters {
        cb: std::mem::size_of::<ProcessMemoryCounters>() as u32,
        page_fault_count: 0,
        peak_working_set_size: 0,
        working_set_size: 0,
        quota_peak_paged_pool_usage: 0,
        quota_paged_pool_usage: 0,
        quota_peak_non_paged_pool_usage: 0,
        quota_non_paged_pool_usage: 0,
        pagefile_usage: 0,
        peak_pagefile_usage: 0,
    };
    let ok = unsafe {
        K32GetProcessMemoryInfo(
            GetCurrentProcess(),
            &mut pmc,
            std::mem::size_of::<ProcessMemoryCounters>() as u32,
        )
    };
    if ok != 0 {
        Some(pmc.peak_working_set_size as f64 / (1024.0 * 1024.0))
    } else {
        None
    }
}

#[cfg(not(windows))]
fn peak_rss_mib() -> Option<f64> {
    None
}

fn percentile(samples: &mut [f64], p: f64) -> f64 {
    if samples.is_empty() {
        return 0.0;
    }
    samples.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let idx = ((samples.len() - 1) as f64 * p).round() as usize;
    samples[idx]
}

fn section_name(kind: u32) -> &'static str {
    match kind {
        SECTION_DICT => "S1_dict",
        SECTION_WORD_INDEX => "S2_word",
        SECTION_TRIGRAM_INDEX => "S3_trigram",
        SECTION_FACTS_CSR => "S4_facts",
        SECTION_LEXICON_CSR => "S5_lexicon",
        SECTION_RULES => "S6_rules",
        SECTION_TAXONOMY => "S7_taxonomy",
        SECTION_SUMMARY => "S8_summary",
        SECTION_PROVENANCE => "S9_provenance",
        SECTION_FILTERS => "S10_filters",
        _ => "unknown",
    }
}

fn push_extra_rules(builder: &mut StreamingBuilder, start_idx: usize, target_total: usize) -> Result<(), String> {
    const PREDS: [&str; 9] = [
        "is_a",
        "used_for",
        "external_ref",
        "negates",
        "capable_of",
        "has_prerequisite",
        "action_frame",
        "causes",
        "part_of",
    ];
    const HUBS: [&str; 8] = [
        "software",
        "physical_object",
        "file_format",
        "region",
        "person",
        "concept",
        "action_item",
        "record",
    ];
    for i in start_idx..target_total {
        let pred = PREDS[i % PREDS.len()];
        let hub = HUBS[i % HUBS.len()];
        // Let ~1% of rules trigger unconditionally on `is_a` + offered action so steady-state
        // ticks genuinely execute Rete-K3 bytecode, 8-dim scoring, runner-up sorting, and proof encoding.
        let fire_always = i % 100 == 1;
        let concepts = if fire_always {
            vec![]
        } else {
            vec![hub.to_owned()]
        };
        builder.push_rule(&RawRuleInput {
            rule_id: format!("compiled_rule_{i}"),
            name: format!("Compiled rule {i}"),
            kind: match i % 3 {
                0 => RuleKind::Fact,
                1 => RuleKind::Transition,
                _ => RuleKind::Method,
            },
            layer: KnowledgeLayer::L1Global,
            grade: EvidenceGrade::Validated,
            enabled: true,
            goal_preds: vec![format!("goal_{}", i % 8)],
            when_preds: vec![if fire_always { "is_a" } else { pred }.to_owned()],
            actions: vec![format!("act_{}", i % 16)],
            concepts,
            body_json: format!(
                r#"{{"when":[{{"predicate":"{}","expectedTruth":"true"}}]}}"#,
                if fire_always { "is_a" } else { pred }
            )
            .into_bytes(),
            source: String::new(),
            license: String::new(),
            metadata_json: "{}".to_owned(),
        })?;
    }
    Ok(())
}

fn make_initial_50_view(env_h: u16, goal_h: u32, salt: usize) -> StepDeltaOwned {
    let mut node_ops = Vec::with_capacity(50);
    let mut attr_ops = Vec::with_capacity(50);
    let tokens = [
        "action", "agent", "check", "close", "count", "delta", "entry", "error", "frame", "group",
        "index", "input", "layer", "level", "match", "merge", "model", "order", "range", "state",
    ];
    for i in 0..50u32 {
        node_ops.push(NodeOpOwned {
            op: NodeOpKind::Add,
            node_slot: i,
            parent_slot: if i == 0 { NONE_U32 } else { 0 },
            action_mask: 1u64 << (i % 16),
            node_id: format!("node_{salt}_{i}"),
        });
        let tok_a = tokens[(i as usize + salt) % tokens.len()];
        let tok_b = tokens[(i as usize * 3 + salt) % tokens.len()];
        attr_ops.push(AttrOpOwned {
            node_slot: i,
            attr_id: 0,
            kind: AttrValKind::Str,
            str_val: format!("{tok_a} {tok_b} ${}.99", (i % 90) + 10),
            f64_val: 0.0,
            bool_val: false,
            node_ref: NONE_U32,
        });
    }
    StepDeltaOwned {
        flags: IN_FLAG_FULL_RESET,
        env_handle: env_h,
        goal_handle: goal_h,
        step_index: 0,
        observed_at_ms: 1_700_000_000_000,
        node_ops,
        attr_ops,
        ctx_ops: vec![],
    }
}

fn make_steady_delta(env_h: u16, goal_h: u32, tick: usize, changed_count: usize) -> StepDeltaOwned {
    let tokens = [
        "action", "agent", "check", "close", "count", "delta", "entry", "error", "frame", "group",
        "index", "input", "layer", "level", "match", "merge", "model", "order", "range", "state",
    ];
    let mut attr_ops = Vec::with_capacity(changed_count);
    for k in 0..changed_count {
        let slot = ((tick * 7 + k * 3) % 50) as u32;
        let t = tokens[(tick + k) % tokens.len()];
        attr_ops.push(AttrOpOwned {
            node_slot: slot,
            attr_id: 0,
            kind: AttrValKind::Str,
            str_val: format!("{t} {}%", (tick + k) % 100),
            f64_val: 0.0,
            bool_val: false,
            node_ref: NONE_U32,
        });
    }
    StepDeltaOwned {
        flags: 0,
        env_handle: env_h,
        goal_handle: goal_h,
        step_index: tick as u32 + 1,
        observed_at_ms: 1_700_000_000_000 + tick as i64 * 100,
        node_ops: vec![],
        attr_ops,
        ctx_ops: vec![],
    }
}

fn run_benchmark(
    work_dir: PathBuf,
    l1_entries: usize,
    l2_entries: usize,
    l25_entries: usize,
    l25_tombs: usize,
    target_rules: usize,
    keep: bool,
) -> Result<(), String> {
    let _ = fs::remove_dir_all(&work_dir);
    fs::create_dir_all(&work_dir).map_err(|e| e.to_string())?;
    let l1_path = work_dir.join("l1_global.fxkm");
    let l2_path = work_dir.join("l2_env.fxkm");
    let l25_path = work_dir.join("l25_base.fxkm");

    println!("\n=== FxkmUnifiedRuntime 4-Layer Benchmark ===");
    // Flush stdout right away so background run logs show build progress.
    println!(
        "Work dir:   {} (L1={l1_entries}, L2={l2_entries}, L2.5={l25_entries}, tombs={l25_tombs}, rules={target_rules})",
        work_dir.display()
    );
    let _ = std::io::Write::flush(&mut std::io::stdout());

    // 1. Build L1 (trigram=false, filters=true, provenance=false for fast lean 100M build).
    let t_l1 = Instant::now();
    let mut b1 = StreamingBuilder::new(BuildOptions {
        layer: KnowledgeLayer::L1Global,
        with_trigram: false,
        with_provenance: false,
        with_filters: true,
        mem_budget_bytes: 512 * 1024 * 1024,
        scratch_dir: Some(work_dir.join("scratch_l1")),
        ..BuildOptions::default()
    })?;
    let synth_l1 = generate_synthetic_corpus(&mut b1, l1_entries, 0x51a7_beef_cafe_1234, 0.75, true)?;
    if target_rules > synth_l1.rules_generated {
        push_extra_rules(&mut b1, synth_l1.rules_generated, target_rules)?;
    }
    let s1 = b1.finish(&l1_path)?;
    let l1_ms = t_l1.elapsed().as_secs_f64() * 1000.0;
    println!(
        "L1 built:   {l1_ms:.1} ms ({:.0} rec/s) | size={:.2} MiB ({:.2} B/entry) | syms={} facts={} lex={} rules={}",
        l1_entries as f64 / (l1_ms / 1000.0),
        s1.file_size as f64 / (1024.0 * 1024.0),
        s1.file_size as f64 / l1_entries as f64,
        s1.sym_count, s1.fact_count, s1.lex_count, s1.rule_count
    );
    print!("L1 sect:    ");
    for (k, sz) in &s1.section_sizes {
        print!("{}={:.2}MiB ", section_name(*k), *sz as f64 / (1024.0 * 1024.0));
    }
    println!();
    if let Some(rss) = peak_rss_mib() {
        println!("Peak RSS (after L1 build): {rss:.1} MiB");
    }
    let _ = std::io::Write::flush(&mut std::io::stdout());

    // 2. Build L2 environment pack.
    let t_l2 = Instant::now();
    let mut b2 = StreamingBuilder::new(BuildOptions {
        layer: KnowledgeLayer::L2Environment,
        with_trigram: false,
        with_provenance: false,
        with_filters: true,
        mem_budget_bytes: 256 * 1024 * 1024,
        scratch_dir: Some(work_dir.join("scratch_l2")),
        ..BuildOptions::default()
    })?;
    let _synth_l2 = generate_synthetic_corpus(&mut b2, l2_entries, 0x2222_3333_4444_5555, 0.75, false)?;
    let s2 = b2.finish(&l2_path)?;
    println!(
        "L2 built:   {:.1} ms | size={:.2} MiB | syms={} facts={} lex={} rules={}",
        t_l2.elapsed().as_secs_f64() * 1000.0,
        s2.file_size as f64 / (1024.0 * 1024.0),
        s2.sym_count, s2.fact_count, s2.lex_count, s2.rule_count
    );

    // 3. Build L2.5 workspace base pack.
    let t_l25 = Instant::now();
    let mut b25 = StreamingBuilder::new(BuildOptions {
        layer: KnowledgeLayer::L2_5Workspace,
        with_trigram: false,
        with_provenance: false,
        with_filters: true,
        mem_budget_bytes: 128 * 1024 * 1024,
        scratch_dir: Some(work_dir.join("scratch_l25")),
        ..BuildOptions::default()
    })?;
    let _synth_l25 = generate_synthetic_corpus(&mut b25, l25_entries, 0x9999_8888_7777_6666, 0.75, false)?;
    let s25 = b25.finish(&l25_path)?;
    println!(
        "L2.5 built: {:.1} ms | size={:.2} MiB | syms={} facts={} lex={} rules={}",
        t_l25.elapsed().as_secs_f64() * 1000.0,
        s25.file_size as f64 / (1024.0 * 1024.0),
        s25.sym_count, s25.fact_count, s25.lex_count, s25.rule_count
    );

    // 4. Cold open + PrefetchVirtualMemory warm.
    let t_open = Instant::now();
    let mut sess = FxkmRuntimeSession::open_paths(Some(&l1_path), &[l2_path.clone()], Some(&l25_path), true)?;
    let open_ms = t_open.elapsed().as_secs_f64() * 1000.0;
    println!("Cold open():    {open_ms:.3} ms (compiled_rules={}, has_s10={})", sess.stats().compiled_rules, sess.stats().has_s10_mmap);

    let warms = sess.warm_hot_set(false);
    let total_warm_bytes: u64 = warms.iter().map(|w| w.bytes_prefetched).sum();
    let total_warm_ms: f64 = warms.iter().map(|w| w.elapsed_ms).sum();
    println!(
        "Hot-set warm:   {total_warm_ms:.2} ms ({:.2} MiB via {}, ok={})",
        total_warm_bytes as f64 / (1024.0 * 1024.0),
        warms.first().map(|w| w.os_api_used).unwrap_or("none"),
        warms.iter().all(|w| w.ok)
    );

    // 5. Populate exact L2.5 tombstones (`min(500, l25_tombs/2)` is_a + remainder non-is_a = l25_tombs).
    {
        let raw_l1 = FxkmFile::open(&l1_path)?;
        let dict = raw_l1.dict();
        let fv = raw_l1.facts();
        let tax = raw_l1.taxonomy();
        let is_a_sym = dict.lookup("is_a").unwrap_or(NONE_U32);
        let target_isa = 500usize.min(l25_tombs / 2);
        let target_non_isa = l25_tombs.saturating_sub(target_isa);
        let mut isa_tombs = 0usize;
        let mut non_isa_tombs = 0usize;
        let stride_isa = ((s1.fact_count / 3) / target_isa.max(1) as u32).max(1);
        let mut seq = 0u32;
        while isa_tombs < target_isa && seq < s1.fact_count {
            if let Some(e) = fv.get_by_seq(seq) {
                if e.arg1 != NONE_U32 && e.pred == is_a_sym {
                    let cs = tax.scc_of_pub(e.arg0);
                    let ps = tax.scc_of_pub(e.arg1);
                    sess.isa_oracle.record_isa_tombstone(&mut sess.tombs, e.arg0, e.arg1, cs, ps);
                    isa_tombs += 1;
                }
            }
            seq = seq.saturating_add(stride_isa.min(17));
        }
        let stride_other = (s1.fact_count / (target_non_isa.max(1) as u32 * 2)).max(1);
        seq = 1;
        while non_isa_tombs < target_non_isa && seq < s1.fact_count {
            if let Some(e) = fv.get_by_seq(seq) {
                if e.arg1 != NONE_U32 && e.pred != is_a_sym {
                    let prev = sess.tombs.total_l1_tombstones();
                    sess.tombs.insert_l1_triple(e.pred, e.arg0, e.arg1);
                    if sess.tombs.total_l1_tombstones() > prev {
                        non_isa_tombs += 1;
                    }
                }
            }
            seq = seq.saturating_add(stride_other.min(1009));
        }
        // Fallback linear scan if sparse stride didn't reach target.
        seq = 0;
        while non_isa_tombs < target_non_isa && seq < s1.fact_count {
            if let Some(e) = fv.get_by_seq(seq) {
                if e.arg1 != NONE_U32 && e.pred != is_a_sym {
                    let prev = sess.tombs.total_l1_tombstones();
                    sess.tombs.insert_l1_triple(e.pred, e.arg0, e.arg1);
                    if sess.tombs.total_l1_tombstones() > prev {
                        non_isa_tombs += 1;
                    }
                }
            }
            seq += 1;
        }
        println!(
            "Tombstones set: total={} (non_is_a={non_isa_tombs}, is_a={isa_tombs})",
            sess.tombs.total_l1_tombstones()
        );
    }

    // 6. Measure `[S10]` empirical FPR on absent random keys.
    {
        let raw_l1 = FxkmFile::open(&l1_path)?;
        if let Some(fv) = raw_l1.filters() {
            let trials = 100_000usize;
            let mut fp = 0usize;
            let t0 = Instant::now();
            for i in 0..trials {
                let s = format!("absent_probe_key_{i}_zzz");
                if fv.may_contain_all_hash(hash64(s.as_bytes())) {
                    fp += 1;
                }
            }
            let ns_per_probe = t0.elapsed().as_nanos() as f64 / trials as f64;
            println!(
                "[S10] XOR8:     FPR={:.4}% ({fp}/{trials}) | probe={ns_per_probe:.1} ns | keys={}",
                fp as f64 * 100.0 / trials as f64,
                fv.all_key_count()
            );
        }
    }

    // 7. Register env & goal and run full 4-layer decision benchmarks.
    let env_h = sess.register_environment(EnvDef {
        env_id: "bench_env".to_owned(),
        attr_version: 1,
        action_names: (0..16).map(|i| format!("act_{i}")).collect(),
        attr_names: vec!["label".to_owned()],
    });
    let goal_h = sess.register_goal(GoalSpec {
        goal_id: "bench_goal".to_owned(),
        target_pred: "goal_1".to_owned(),
        ..Default::default()
    });

    // Seed `l25_fact_presence` and real rule evaluation check!
    let mut in_buf = Vec::with_capacity(4096);
    let mut out_buf = Vec::with_capacity(4096);

    // Seed initial 50-node screen.
    let init = make_initial_50_view(env_h, goal_h, 0);
    encode_step_delta(&init, &mut in_buf);
    let f_init = sess.decide_step_delta(&in_buf, &mut out_buf)?;
    println!("Initial screen: status={:?} score={} runners={} decision_us={}", f_init.status, f_init.total_score_fx10k, f_init.runner_ups.len(), f_init.decision_us);

    // (a) Steady-state 5-15 changed attrs (warmup 20, measure 200).
    for i in 0..20 {
        let d = make_steady_delta(env_h, goal_h, i, 5 + (i % 11));
        encode_step_delta(&d, &mut in_buf);
        let _ = sess.decide_step_delta(&in_buf, &mut out_buf)?;
    }
    let mut lat_steady = Vec::with_capacity(200);
    for i in 20..220 {
        let d = make_steady_delta(env_h, goal_h, i, 5 + (i % 11));
        encode_step_delta(&d, &mut in_buf);
        let t = Instant::now();
        let _ = sess.decide_step_delta(&in_buf, &mut out_buf)?;
        lat_steady.push(t.elapsed().as_secs_f64() * 1e6);
    }
    println!(
        "(a) Steady 5-15: p50={:.1} us ({:.3} ms) | p95={:.1} us ({:.3} ms) | p99={:.1} us ({:.3} ms)",
        percentile(&mut lat_steady, 0.50), percentile(&mut lat_steady, 0.50) / 1000.0,
        percentile(&mut lat_steady, 0.95), percentile(&mut lat_steady, 0.95) / 1000.0,
        percentile(&mut lat_steady, 0.99), percentile(&mut lat_steady, 0.99) / 1000.0,
    );

    // (b) Unchanged screen tick (200 iterations).
    let d_same = StepDeltaOwned {
        flags: 0,
        env_handle: env_h,
        goal_handle: goal_h,
        step_index: 999,
        observed_at_ms: 1_700_000_099_000,
        node_ops: vec![],
        attr_ops: vec![],
        ctx_ops: vec![],
    };
    encode_step_delta(&d_same, &mut in_buf);
    let mut lat_unch = Vec::with_capacity(200);
    for _ in 0..200 {
        let t = Instant::now();
        let _ = sess.decide_step_delta(&in_buf, &mut out_buf)?;
        lat_unch.push(t.elapsed().as_secs_f64() * 1e6);
    }
    println!(
        "(b) Unchanged:   p50={:.1} us ({:.3} ms) | p95={:.1} us ({:.3} ms) | p99={:.1} us ({:.3} ms)",
        percentile(&mut lat_unch, 0.50), percentile(&mut lat_unch, 0.50) / 1000.0,
        percentile(&mut lat_unch, 0.95), percentile(&mut lat_unch, 0.95) / 1000.0,
        percentile(&mut lat_unch, 0.99), percentile(&mut lat_unch, 0.99) / 1000.0,
    );

    // (c) Cold unseen 50-node screen (30 fresh resets).
    let mut lat_cold = Vec::with_capacity(30);
    for s in 1..=30 {
        let d_cold = make_initial_50_view(env_h, goal_h, s);
        encode_step_delta(&d_cold, &mut in_buf);
        let t = Instant::now();
        let _ = sess.decide_step_delta(&in_buf, &mut out_buf)?;
        lat_cold.push(t.elapsed().as_secs_f64() * 1e6);
    }
    println!(
        "(c) Cold 50-n:   p50={:.1} us ({:.3} ms) | p95={:.1} us ({:.3} ms) | p99={:.1} us ({:.3} ms)",
        percentile(&mut lat_cold, 0.50), percentile(&mut lat_cold, 0.50) / 1000.0,
        percentile(&mut lat_cold, 0.95), percentile(&mut lat_cold, 0.95) / 1000.0,
        percentile(&mut lat_cold, 0.99), percentile(&mut lat_cold, 0.99) / 1000.0,
    );

    // (d) Offline checkpoint/rollback speed (1,000 steps).
    let d_off = make_steady_delta(env_h, goal_h, 500, 5);
    encode_step_delta(&d_off, &mut in_buf);
    let t_off = Instant::now();
    for _ in 0..1_000 {
        let cp = sess.checkpoint();
        let _ = sess.decide_step_delta(&in_buf, &mut out_buf)?;
        sess.rollback(cp);
    }
    let off_ms = t_off.elapsed().as_secs_f64() * 1000.0;
    println!(
        "(d) Offline c/r: {:.2} ms for 1,000 steps ({:.0} steps/sec, {:.1} us/step)",
        off_ms,
        1_000.0 / (off_ms / 1000.0),
        off_ms
    );

    // (e) Unified `is_a` oracle latency with 5,000 tombstones present (500 of them `is_a`).
    let samples = &synth_l1.sample_concepts;
    for s in samples {
        let _ = sess.resolve_cached(s);
    }
    let mut lat_isa = Vec::with_capacity(1000);
    for i in 0..1000 {
        let c = &samples[i % samples.len()];
        let a = &samples[(i * 7 + 1) % samples.len().min(8)];
        let t = Instant::now();
        let _ = std::hint::black_box(sess.is_subtype_of_unified(c, a));
        lat_isa.push(t.elapsed().as_secs_f64() * 1e6);
    }
    println!(
        "(e) is_a w/5Kt:  p50={:.3} us | p95={:.3} us | p99={:.3} us",
        percentile(&mut lat_isa, 0.50),
        percentile(&mut lat_isa, 0.95),
        percentile(&mut lat_isa, 0.99),
    );

    // (f) 10K-rule 256-bit SoA trigger mask sweep standalone latency.
    let active_mask = [
        trigger_bit(hash64(b"is_a")),
        trigger_bit(hash64(b"act_1")),
        trigger_bit(hash64(b"software")),
        trigger_bit(hash64(b"goal_1")),
    ];
    let mut rule_out = Vec::with_capacity(64);
    let mut lat_trig = Vec::with_capacity(200);
    for _ in 0..200 {
        let t = Instant::now();
        sess.program.filter_by_trigger_masks(active_mask, &mut rule_out);
        lat_trig.push(t.elapsed().as_secs_f64() * 1e6);
    }
    println!(
        "(f) 10K trigger: p50={:.2} us | p95={:.2} us | matched={}",
        percentile(&mut lat_trig, 0.50),
        percentile(&mut lat_trig, 0.95),
        rule_out.len()
    );

    if let Some(rss) = peak_rss_mib() {
        println!("Peak RSS (end): {rss:.1} MiB");
    }
    let st = sess.stats();
    println!(
        "SymCache:       len={} hits={} misses={} (hit_rate={:.2}%)",
        st.sym_cache_len,
        st.sym_cache_hits,
        st.sym_cache_misses,
        st.sym_cache_hits as f64 * 100.0 / (st.sym_cache_hits + st.sym_cache_misses).max(1) as f64
    );

    drop(sess);
    if !keep {
        let _ = fs::remove_dir_all(&work_dir);
        println!("Cleaned up work dir: {}", work_dir.display());
    } else {
        println!("Kept work dir: {}", work_dir.display());
    }
    Ok(())
}

fn main() {
    let args: Vec<String> = env::args().collect();
    let mut work_dir = PathBuf::from(DEFAULT_WORK_DIR);
    let mut l1_entries = 100_000_000usize;
    let mut l2_entries = 500_000usize;
    let mut l25_entries = 50_000usize;
    let mut l25_tombs = 5_000usize;
    let mut rules = 10_000usize;
    let mut keep = false;

    let mut i = 1usize;
    while i < args.len() {
        match args[i].as_str() {
            "--dir" => {
                if let Some(v) = args.get(i + 1) {
                    work_dir = PathBuf::from(v);
                    i += 1;
                }
            }
            "--l1-entries" => {
                if let Some(v) = args.get(i + 1).and_then(|s| s.parse().ok()) {
                    l1_entries = v;
                    i += 1;
                }
            }
            "--l2-entries" => {
                if let Some(v) = args.get(i + 1).and_then(|s| s.parse().ok()) {
                    l2_entries = v;
                    i += 1;
                }
            }
            "--l25-entries" => {
                if let Some(v) = args.get(i + 1).and_then(|s| s.parse().ok()) {
                    l25_entries = v;
                    i += 1;
                }
            }
            "--l25-tombs" => {
                if let Some(v) = args.get(i + 1).and_then(|s| s.parse().ok()) {
                    l25_tombs = v;
                    i += 1;
                }
            }
            "--rules" => {
                if let Some(v) = args.get(i + 1).and_then(|s| s.parse().ok()) {
                    rules = v;
                    i += 1;
                }
            }
            "--keep" => keep = true,
            _ => {}
        }
        i += 1;
    }

    if let Err(e) = run_benchmark(work_dir, l1_entries, l2_entries, l25_entries, l25_tombs, rules, keep) {
        eprintln!("Benchmark failed: {e}");
        std::process::exit(1);
    }
}
