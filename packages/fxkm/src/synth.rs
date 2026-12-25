//! Deterministic seeded synthetic corpus generator matching real v2 measurements:
//! - 60% facts / 40% lexicon (+ sparse rules)
//! - Heaps vocabulary scaling (`beta = 0.75`, or stress `beta = 1.0`)
//! - English-like morpheme table reproducing `"ing"` (~13.6%), `"ion"` (~6%), `"ent"` (~4%) skew
//! - 14.6% multi-parent `is_a` edges + optional cycle injection
//! - Zipfian mega-hubs (`person`, `software`, `physical_object`, `region`, etc.).

use crate::builder::{RawFactInput, RawLexiconInput, RawRuleInput, StreamingBuilder};
use crate::format::{EvidenceGrade, KnowledgeLayer, PartOfSpeech, Polarity, RuleKind, TruthValue};

pub struct XorShift64 {
    state: u64,
}

impl XorShift64 {
    pub fn new(seed: u64) -> Self {
        Self {
            state: seed.max(0x9e37_79b9_7f4a_7c15),
        }
    }

    #[inline]
    pub fn next_u64(&mut self) -> u64 {
        let mut x = self.state;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.state = x;
        x
    }

    #[inline]
    pub fn gen_range(&mut self, bound: usize) -> usize {
        if bound <= 1 {
            return 0;
        }
        (self.next_u64() as usize) % bound
    }
}

const ROOTS: &[&str] = &[
    "action", "agent", "amount", "asset", "audio", "block", "board", "build", "cache", "check",
    "claim", "clear", "close", "color", "count", "craft", "delta", "depth", "draft", "drive",
    "entry", "error", "event", "field", "focus", "force", "frame", "graph", "group", "guard",
    "index", "input", "issue", "item", "label", "layer", "level", "limit", "local", "logic",
    "match", "media", "merge", "meter", "model", "mount", "multi", "notes", "offer", "order",
    "panel", "parse", "patch", "phase", "place", "plain", "point", "power", "prime", "print",
    "proof", "query", "queue", "quick", "range", "ratio", "reach", "react", "ready", "reply",
    "reset", "route", "scale", "scene", "scope", "score", "sense", "shape", "share", "sheet",
    "shift", "short", "slice", "solid", "sound", "space", "speed", "split", "stack", "stage",
    "start", "state", "steam", "steps", "stock", "store", "strip", "style", "suite", "table",
    "terms", "theme", "timer", "title", "token", "tools", "total", "trace", "track", "trade",
    "trail", "trend", "trust", "types", "units", "usage", "valid", "value", "vault", "views",
    "watch", "width", "words", "world", "write", "zones",
];

// Weighted suffixes calibrated so `"ing"` occurs on ~13.6% of generated symbols (two-root names).
const SUFFIXES: &[&str] = &[
    "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "",
    "ing", "ing",
    "ion",
    "ent",
    "ate", "ter", "er", "ed", "al", "ly", "or", "ty", "ry",
];

const MEGA_HUBS: &[&str] = &[
    "software",
    "physical_object",
    "file_format",
    "region",
    "geographic_region",
    "person",
    "people",
    "concept",
    "action_item",
    "record",
    "container",
    "resource",
    "device",
    "service",
    "quantity",
    "currency",
];

const PREDICATES: &[(&str, usize)] = &[
    ("is_a", 37),
    ("used_for", 12),
    ("external_ref", 9),
    ("negates", 8),
    ("capable_of", 8),
    ("has_prerequisite", 8),
    ("action_frame", 7),
    ("causes", 6),
    ("part_of", 5),
];

fn make_vocab_name(idx: usize) -> String {
    let r1 = ROOTS[idx % ROOTS.len()];
    let s1 = SUFFIXES[(idx / 7) % SUFFIXES.len()];
    let tier = idx / (ROOTS.len() * 4);
    if tier == 0 {
        format!("{r1}{s1}_{}", idx % 1000)
    } else {
        let r2 = ROOTS[(idx / ROOTS.len()) % ROOTS.len()];
        let s2 = SUFFIXES[(idx / 13) % SUFFIXES.len()];
        format!("{r1}{s1}_{r2}{s2}_{}", idx / 256)
    }
}

pub struct SynthStats {
    pub vocab_size: usize,
    pub facts_generated: usize,
    pub lexicon_generated: usize,
    pub rules_generated: usize,
    pub sample_concepts: Vec<String>,
}

/// Streams `total_entries` (60% facts / 40% lexicon + sparse rules) directly into `StreamingBuilder`.
pub fn generate_synthetic_corpus(
    builder: &mut StreamingBuilder,
    total_entries: usize,
    seed: u64,
    heaps_beta: f64,
    inject_cycles: bool,
) -> Result<SynthStats, String> {
    let mut rng = XorShift64::new(seed);
    let fact_count = (total_entries * 6) / 10;
    let lex_count = total_entries - fact_count;
    let rule_count = (total_entries / 20_000).clamp(8, 256);

    // Calibrated to v2: ~468,937 indexed symbols at 538,429 records (`K ≈ 23.56`, `beta = 0.75`).
    let vocab_size = ((23.56 * (total_entries as f64).powf(heaps_beta)).round() as usize)
        .max(256)
        .min(total_entries.max(256));
    let tax_nodes = (vocab_size / 5).max(32);

    // Precompute predicate roulette table (100 slots).
    let mut pred_table = Vec::with_capacity(100);
    for &(p, w) in PREDICATES {
        for _ in 0..w {
            pred_table.push(p);
        }
    }

    // Generate taxonomy backbone (14.6% multi-parent `is_a`, optional 1% cycle injection).
    let mut facts_done = 0usize;
    let mut sample_concepts = Vec::with_capacity(32);
    for (i, &h) in MEGA_HUBS.iter().enumerate() {
        sample_concepts.push(h.to_owned());
        if i > 0 && facts_done < fact_count {
            builder.push_fact(&RawFactInput {
                predicate: "is_a".to_owned(),
                arg0: h.to_owned(),
                arg1: Some(MEGA_HUBS[0].to_owned()),
                layer: KnowledgeLayer::L1Global,
                grade: EvidenceGrade::Validated,
                truth: TruthValue::True,
                extras: None,
                source: "synth_backbone".to_owned(),
                license: "CC0-1.0".to_owned(),
                metadata_json: "{}".to_owned(),
            })?;
            facts_done += 1;
        }
    }

    // Attach taxonomy nodes to parents (guaranteed DAG backbone + 14.6% second parent).
    for node_i in 0..tax_nodes.min(fact_count.saturating_sub(facts_done)) {
        let child = make_vocab_name(node_i);
        if sample_concepts.len() < 32 && node_i % 4 == 0 {
            sample_concepts.push(child.clone());
        }
        let parent = if node_i < MEGA_HUBS.len() * 4 {
            MEGA_HUBS[rng.gen_range(MEGA_HUBS.len())].to_owned()
        } else {
            make_vocab_name(rng.gen_range(node_i))
        };
        builder.push_fact(&RawFactInput {
            predicate: "is_a".to_owned(),
            arg0: child.clone(),
            arg1: Some(parent),
            layer: KnowledgeLayer::L1Global,
            grade: EvidenceGrade::Corroborated,
            truth: TruthValue::True,
            extras: None,
            source: "synth_taxonomy".to_owned(),
            license: "Apache-2.0".to_owned(),
            metadata_json: "{}".to_owned(),
        })?;
        facts_done += 1;

        // 14.6% multi-parent DAG edges
        if facts_done < fact_count && node_i > 2 && rng.gen_range(1000) < 146 {
            let p2 = if rng.gen_range(4) == 0 {
                MEGA_HUBS[rng.gen_range(MEGA_HUBS.len())].to_owned()
            } else {
                make_vocab_name(rng.gen_range(node_i))
            };
            builder.push_fact(&RawFactInput {
                predicate: "is_a".to_owned(),
                arg0: child.clone(),
                arg1: Some(p2),
                layer: KnowledgeLayer::L1Global,
                grade: EvidenceGrade::Hypothesis,
                truth: TruthValue::True,
                extras: None,
                source: "synth_multiparent".to_owned(),
                license: "Apache-2.0".to_owned(),
                metadata_json: "{}".to_owned(),
            })?;
            facts_done += 1;
        }

        // Optional 1% cycle injection mirroring ConceptNet SCCs.
        if inject_cycles && facts_done < fact_count && node_i > 10 && rng.gen_range(100) == 0 {
            let target_child = make_vocab_name((node_i + 1).min(tax_nodes - 1));
            builder.push_fact(&RawFactInput {
                predicate: "is_a".to_owned(),
                arg0: make_vocab_name(node_i.saturating_sub(2)),
                arg1: Some(target_child),
                layer: KnowledgeLayer::L1Global,
                grade: EvidenceGrade::Hypothesis,
                truth: TruthValue::True,
                extras: None,
                source: "synth_cycle".to_owned(),
                license: "CC0-1.0".to_owned(),
                metadata_json: "{}".to_owned(),
            })?;
            facts_done += 1;
        }
    }

    // Fill remaining facts with Zipfian hub skew.
    while facts_done < fact_count {
        let pred = pred_table[rng.gen_range(pred_table.len())];
        let a0 = if rng.gen_range(10) == 0 {
            MEGA_HUBS[rng.gen_range(MEGA_HUBS.len())].to_owned()
        } else {
            make_vocab_name(rng.gen_range(vocab_size))
        };
        let a1 = if pred == "is_a" {
            // Keep bulk random `is_a` edges pointing upward into taxonomy nodes/hubs.
            if rng.gen_range(3) == 0 {
                MEGA_HUBS[rng.gen_range(MEGA_HUBS.len())].to_owned()
            } else {
                make_vocab_name(rng.gen_range(tax_nodes))
            }
        } else if rng.gen_range(5) == 0 {
            MEGA_HUBS[rng.gen_range(MEGA_HUBS.len())].to_owned()
        } else {
            make_vocab_name(rng.gen_range(vocab_size))
        };
        let grade = EvidenceGrade::from_u8((rng.gen_range(5)) as u8);
        builder.push_fact(&RawFactInput {
            predicate: pred.to_owned(),
            arg0: a0,
            arg1: Some(a1),
            layer: KnowledgeLayer::L1Global,
            grade,
            truth: TruthValue::True,
            extras: None,
            source: "synth_bulk".to_owned(),
            license: "CC0-1.0".to_owned(),
            metadata_json: "{\"gen\":1}".to_owned(),
        })?;
        facts_done += 1;
    }

    // Generate lexicon entries (60% multi-word phrases).
    for i in 0..lex_count {
        let cid = rng.gen_range(vocab_size);
        let concept = if i < MEGA_HUBS.len() {
            MEGA_HUBS[i].to_owned()
        } else {
            make_vocab_name(cid)
        };
        let sf = if rng.gen_range(10) < 6 {
            let w1 = ROOTS[rng.gen_range(ROOTS.len())];
            let s1 = SUFFIXES[rng.gen_range(SUFFIXES.len())];
            let w2 = ROOTS[rng.gen_range(ROOTS.len())];
            format!("{w1}{s1} {w2}")
        } else {
            format!(
                "{}{}",
                ROOTS[rng.gen_range(ROOTS.len())],
                SUFFIXES[rng.gen_range(SUFFIXES.len())]
            )
        };
        builder.push_lexicon(&RawLexiconInput {
            concept,
            surface_forms: vec![sf],
            polarity: if rng.gen_range(20) == 0 {
                Polarity::Negative
            } else {
                Polarity::Positive
            },
            pos: Some(PartOfSpeech::from_u8(rng.gen_range(6) as u8).unwrap_or(PartOfSpeech::Noun)),
            layer: KnowledgeLayer::L1Global,
            grade: EvidenceGrade::from_u8(rng.gen_range(6) as u8),
            weight_q8: (100 + rng.gen_range(156)) as u8,
            negates: Vec::new(),
            synonyms: Vec::new(),
            source: "synth_lex".to_owned(),
            license: "CC-BY-4.0".to_owned(),
            metadata_json: "{}".to_owned(),
        })?;
    }

    // Generate sparse rules with role-split triggers.
    for i in 0..rule_count {
        let pred = PREDICATES[i % PREDICATES.len()].0.to_owned();
        let hub = MEGA_HUBS[i % MEGA_HUBS.len()].to_owned();
        builder.push_rule(&RawRuleInput {
            rule_id: format!("synth_rule_{i}"),
            name: format!("Synthetic rule {i}"),
            kind: match i % 3 {
                0 => RuleKind::Fact,
                1 => RuleKind::Transition,
                _ => RuleKind::Method,
            },
            layer: KnowledgeLayer::L1Global,
            grade: EvidenceGrade::Validated,
            enabled: true,
            goal_preds: vec![pred.clone()],
            when_preds: vec!["is_a".to_owned()],
            actions: vec![format!("act_{}", i % 16)],
            concepts: vec![hub],
            body_json: format!("{{\"id\":\"synth_rule_{i}\"}}").into_bytes(),
            source: "synth_rules".to_owned(),
            license: "Apache-2.0".to_owned(),
            metadata_json: "{}".to_owned(),
        })?;
    }

    Ok(SynthStats {
        vocab_size,
        facts_generated: facts_done,
        lexicon_generated: lex_count,
        rules_generated: rule_count,
        sample_concepts,
    })
}
