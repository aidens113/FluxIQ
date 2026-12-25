//! `fxkm-bench` — Streaming synthetic build & scale latency benchmark CLI.
//! Builds `.fxkm` files in OS temp dir, measures cold open, planner hot paths,
//! Inspector searches (exact/prefix/token/`*ing*` trigram), landmarks, L2.5 upsert,
//! and removes temporary `.fxkm` files on exit unless `--keep` is passed.

use std::env;
use std::fs;
use std::path::PathBuf;
use std::time::Instant;

use fxkm::builder::{BuildOptions, StreamingBuilder};
use fxkm::format::{
    EvidenceGrade, KnowledgeLayer, TruthValue, SECTION_DICT, SECTION_FACTS_CSR,
    SECTION_LEXICON_CSR, SECTION_PROVENANCE, SECTION_RULES, SECTION_SUMMARY, SECTION_TAXONOMY,
    SECTION_TRIGRAM_INDEX, SECTION_WORD_INDEX,
};
use fxkm::layered::FxkmLayeredStore;
use fxkm::reader::FxkmFile;
use fxkm::synth::generate_synthetic_corpus;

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

fn percentile_us(samples: &mut [f64], p: f64) -> f64 {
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
        _ => "unknown",
    }
}

fn run_scale(entries: usize, with_trigram: bool, keep: bool, mem_budget_mb: usize) -> Result<(), String> {
    let dir = env::temp_dir().join(format!("fxkm-bench-{entries}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let fxkm_path = dir.join("global-synth.fxkm");
    let ws_dir = dir.join("ws");

    println!("\n=== FXKM Benchmark: {entries} entries (trigram={with_trigram}) ===");
    let t_build = Instant::now();
    let mut builder = StreamingBuilder::new(BuildOptions {
        layer: KnowledgeLayer::L1Global,
        with_trigram,
        with_provenance: true,
        mem_budget_bytes: mem_budget_mb * 1024 * 1024,
        scratch_dir: Some(dir.clone()),
        ..BuildOptions::default()
    })?;
    let synth = generate_synthetic_corpus(&mut builder, entries, 0x51a7_beef_cafe_1234, 0.75, false)?;
    let summary = builder.finish(&fxkm_path)?;
    let build_ms = t_build.elapsed().as_secs_f64() * 1000.0;

    println!(
        "Build time:      {build_ms:.1} ms ({:.0} rec/s)",
        entries as f64 / (build_ms / 1000.0)
    );
    if let Some(rss) = peak_rss_mib() {
        println!("Peak RSS (post): {rss:.1} MiB");
    }
    println!(
        "File size:       {} B ({:.2} MiB, {:.2} B/entry)",
        summary.file_size,
        summary.file_size as f64 / (1024.0 * 1024.0),
        summary.file_size as f64 / entries as f64
    );
    println!(
        "Counts:          syms={}, facts={}, lex={}, rules={}",
        summary.sym_count, summary.fact_count, summary.lex_count, summary.rule_count
    );
    println!(
        "Taxonomy [S7]:   nodes={}, edges={}, sccs={}, nontrivial_sccs={}",
        summary.taxonomy.node_count,
        summary.taxonomy.edge_count,
        summary.taxonomy.scc_count,
        summary.taxonomy.nontrivial_sccs
    );
    print!("Section sizes:   ");
    for (k, sz) in &summary.section_sizes {
        print!("{}={:.2}MiB ", section_name(*k), *sz as f64 / (1024.0 * 1024.0));
    }
    println!();

    // Check `"ing"` trigram skew on clean indexed symbols
    {
        let raw = FxkmFile::open(&fxkm_path)?;
        if let Some(tg) = raw.trigram_index() {
            let ing_cnt = tg.estimated_count_for_trigram("ing");
            let ion_cnt = tg.estimated_count_for_trigram("ion");
            println!(
                "Trigram skew:    \"ing\"={} ({:.2}%), \"ion\"={} ({:.2}%)",
                ing_cnt,
                ing_cnt as f64 * 100.0 / summary.sym_count.max(1) as f64,
                ion_cnt,
                ion_cnt as f64 * 100.0 / summary.sym_count.max(1) as f64
            );
        }
    }

    // Cold open measurement
    let t_open = Instant::now();
    let store = FxkmLayeredStore::open_paths(Some(&fxkm_path), &[], Some(&ws_dir))?;
    let open_ms = t_open.elapsed().as_secs_f64() * 1000.0;
    println!("Cold open():     {open_ms:.3} ms");

    let samples = &synth.sample_concepts;
    let iters = 200usize;

    // Raw `[S7]` oracle `is_subtype_of(sym_id, sym_id)` (pre-resolved integer handles, planner fast-path)
    {
        let raw = FxkmFile::open(&fxkm_path)?;
        let dict = raw.dict();
        let tax = raw.taxonomy();
        let word_idx = raw.word_index();
        let sample_ids: Vec<u32> = samples.iter().filter_map(|s| dict.lookup(s)).collect();
        let mut lat = Vec::with_capacity(iters * 5);
        for i in 0..iters * 5 {
            let c = sample_ids[i % sample_ids.len()];
            let a = sample_ids[(i * 7 + 1) % sample_ids.len().min(8)];
            let t = Instant::now();
            let _ = std::hint::black_box(tax.is_subtype_of(c, a));
            lat.push(t.elapsed().as_secs_f64() * 1e6);
        }
        println!(
            "isSubtype [u32]: p50={:.3} us, p99={:.3} us",
            percentile_us(&mut lat, 0.50),
            percentile_us(&mut lat, 0.99)
        );
        // Direct `[S2]` single-token head lookup (no prefix short-circuit)
        let mut lat_w = Vec::with_capacity(iters);
        let tok_q = vec!["state".to_owned()];
        let mut w_est = 0u64;
        for _ in 0..iters {
            let t = Instant::now();
            let r = word_idx.query_tokens(&tok_q, 25);
            lat_w.push(t.elapsed().as_secs_f64() * 1e6);
            w_est = r.total_count_estimate;
        }
        println!(
            "Word [S2] head:  p50={:.2} us, p95={:.2} us (est={w_est})",
            percentile_us(&mut lat_w, 0.50),
            percentile_us(&mut lat_w, 0.95)
        );
    }

    // Warm `isSubtypeOf` p50/p99
    let mut lat = Vec::with_capacity(iters * 5);
    for i in 0..iters * 5 {
        let c = &samples[i % samples.len()];
        let a = &samples[(i * 7 + 1) % 8];
        let t = Instant::now();
        let _ = store.is_subtype_of(c, a);
        lat.push(t.elapsed().as_secs_f64() * 1e6);
    }
    println!(
        "isSubtypeOf:     p50={:.2} us, p99={:.2} us",
        percentile_us(&mut lat, 0.50),
        percentile_us(&mut lat, 0.99)
    );

    // Warm `(pred, arg0)` fact lookup
    let mut lat = Vec::with_capacity(iters);
    for i in 0..iters {
        let a0 = &samples[i % samples.len()];
        let t = Instant::now();
        let _ = store.lookup_facts("is_a", Some(a0), 32);
        lat.push(t.elapsed().as_secs_f64() * 1e6);
    }
    println!(
        "(pred, arg0):    p50={:.2} us, p95={:.2} us",
        percentile_us(&mut lat, 0.50),
        percentile_us(&mut lat, 0.95)
    );

    // Warm batched token grounding (20 tokens)
    let ground_tokens: Vec<String> = vec![
        "action", "agent", "check", "close", "count", "delta", "entry", "error", "frame", "group",
        "index", "input", "layer", "level", "match", "merge", "model", "order", "range", "state",
    ]
    .into_iter()
    .map(String::from)
    .collect();
    let mut lat = Vec::with_capacity(50);
    for _ in 0..50 {
        let t = Instant::now();
        let _ = store.lookup_lexicon_by_tokens(&ground_tokens, 8);
        lat.push(t.elapsed().as_secs_f64() * 1e6);
    }
    println!(
        "Ground (20 tok): p50={:.2} us, p95={:.2} us",
        percentile_us(&mut lat, 0.50),
        percentile_us(&mut lat, 0.95)
    );

    // Warm search benchmarks
    for (label, q) in [
        ("Search exact", "software"),
        ("Search prefix", "action*"),
        ("Search token", "state"),
        ("Search *ing*", "*ing*"),
        ("Search *ion*", "*ion*"),
    ] {
        let mut lat = Vec::with_capacity(iters);
        let mut last_est = 0u64;
        let mut last_trunc = false;
        let mut last_hits = 0usize;
        let mut last_mode = String::new();
        for _ in 0..iters {
            let t = Instant::now();
            let r = store.search(q, 25, 0);
            lat.push(t.elapsed().as_secs_f64() * 1e6);
            last_est = r.total_count_estimate;
            last_trunc = r.is_truncated;
            last_hits = r.hits.len();
            last_mode = r.mode;
        }
        println!(
            "{label:16} p50={:.2} us, p95={:.2} us (mode={last_mode}, hits={last_hits}, est={last_est}, trunc={last_trunc})",
            percentile_us(&mut lat, 0.50),
            percentile_us(&mut lat, 0.95)
        );
    }

    // Warm landmark load
    let mut lat = Vec::with_capacity(50);
    for _ in 0..50 {
        let t = Instant::now();
        let _ = store.get_landmarks(64, 128);
        lat.push(t.elapsed().as_secs_f64() * 1e6);
    }
    println!(
        "Landmarks:       p50={:.2} us, p95={:.2} us",
        percentile_us(&mut lat, 0.50),
        percentile_us(&mut lat, 0.95)
    );

    // Warm 2-hop neighborhood
    let mut lat = Vec::with_capacity(50);
    for i in 0..50 {
        let c = &samples[i % samples.len()];
        let t = Instant::now();
        let _ = store.get_neighborhood(c, 2, 50);
        lat.push(t.elapsed().as_secs_f64() * 1e6);
    }
    println!(
        "2-hop top-50:    p50={:.2} us, p95={:.2} us",
        percentile_us(&mut lat, 0.50),
        percentile_us(&mut lat, 0.95)
    );

    // Warm item detail (+zstd cold provenance frame)
    let mut lat = Vec::with_capacity(50);
    for i in 0..50 {
        let id = format!("l1:f:{}", i * 100);
        let t = Instant::now();
        let _ = store.get_item_detail(&id);
        lat.push(t.elapsed().as_secs_f64() * 1e6);
    }
    println!(
        "Item detail+zst: p50={:.2} us, p95={:.2} us",
        percentile_us(&mut lat, 0.50),
        percentile_us(&mut lat, 0.95)
    );

    // L2.5 upsert latency
    let mut lat = Vec::with_capacity(100);
    for i in 0..100 {
        let t = Instant::now();
        let _ = store.upsert_fact(
            "used_for".to_owned(),
            format!("ws_item_{i}"),
            Some("software".to_owned()),
            EvidenceGrade::ObservedFact,
            TruthValue::True,
            None,
            "bench_ws".to_owned(),
            "Apache-2.0".to_owned(),
            "{}".to_owned(),
        )?;
        lat.push(t.elapsed().as_secs_f64() * 1e6);
    }
    println!(
        "L2.5 upsert:     p50={:.2} us, p95={:.2} us",
        percentile_us(&mut lat, 0.50),
        percentile_us(&mut lat, 0.95)
    );

    if let Some(rss) = peak_rss_mib() {
        println!("Peak RSS (end):  {rss:.1} MiB");
    }
    drop(store);
    if !keep {
        let _ = fs::remove_dir_all(&dir);
        println!("Cleaned up temp dir: {}", dir.display());
    } else {
        println!("Kept temp dir: {}", PathBuf::from(&dir).display());
    }
    Ok(())
}

fn main() {
    let args: Vec<String> = env::args().collect();
    let mut sizes = Vec::new();
    let mut with_trigram = true;
    let mut keep = false;
    let mut mem_mb = 512usize;

    let mut i = 1usize;
    while i < args.len() {
        match args[i].as_str() {
            "--sizes" => {
                if let Some(val) = args.get(i + 1) {
                    for part in val.split(',') {
                        if let Ok(n) = part.trim().parse::<usize>() {
                            sizes.push(n);
                        }
                    }
                    i += 1;
                }
            }
            "--no-trigram" => with_trigram = false,
            "--keep" => keep = true,
            "--mem-mb" => {
                if let Some(val) = args.get(i + 1) {
                    if let Ok(n) = val.parse::<usize>() {
                        mem_mb = n;
                    }
                    i += 1;
                }
            }
            _ => {}
        }
        i += 1;
    }
    if sizes.is_empty() {
        sizes = vec![1_000_000, 10_000_000];
    }

    for sz in sizes {
        if let Err(e) = run_scale(sz, with_trigram, keep, mem_mb) {
            eprintln!("Benchmark failed for {sz}: {e}");
            std::process::exit(1);
        }
    }
}
