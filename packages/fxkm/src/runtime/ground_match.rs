//! Fast cached multi-word phrase grounding matching `grounding/normalize.ts`,
//! `grounding/negation.ts`, and `grounding/lexicon-match.ts` over `[S5]` + `WalMirror`.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use crate::format::{
    cmp_utf16_code_units, semantic_lexicon_key, EvidenceGrade, KnowledgeLayer, Polarity,
};
use crate::reader::FxkmFile;
use crate::runtime::grounder::parse_typed_values;
use crate::runtime::rule_ir::{TermVal, WalMirror};

/// Grounded observation produced for one exposed string attribute on a node.
#[derive(Clone, Debug)]
pub struct RichObs {
    pub pred: &'static str,
    pub args: Vec<TermVal>,
    pub match_strength: Option<f64>,
}

/// Normalized phrase tokens and lemmas for fast contiguous matching.
#[derive(Clone, Debug)]
struct CachedPhrase {
    tokens: Vec<String>,
    lemmas: Vec<String>,
    is_synonym: bool,
}

#[derive(Clone, Debug)]
struct CachedLexEntry {
    concept: String,
    polarity: Polarity,
    layer: KnowledgeLayer,
    grade: EvidenceGrade,
    weight: f64,
    negates: Vec<String>,
    phrases: Vec<CachedPhrase>,
    is_curated: bool,
}

/// Session-local per-token `[S5]` + `WalMirror` phrase cache AND per-text template cache
/// (both invalidated cleanly on `lex_epoch` or `demand_hash`).
#[derive(Default)]
pub struct PhraseGroundingCache {
    cached_epoch: u32,
    cached_demand_hash: u64,
    by_token: HashMap<String, Vec<Arc<CachedLexEntry>>>,
    by_text: HashMap<String, Vec<RichObsTemplate>>,
}

/// Node-independent template observation (`args[0]` filled with `NodeId` on cache hit).
#[derive(Clone, Debug)]
struct RichObsTemplate {
    pred: &'static str,
    rest_args: Vec<TermVal>,
    match_strength: Option<f64>,
}

impl PhraseGroundingCache {
    pub fn new() -> Self {
        Self::default()
    }

    #[inline]
    pub fn sync_epoch(&mut self, lex_epoch: u32) {
        if self.cached_epoch != lex_epoch {
            self.by_token.clear();
            self.by_text.clear();
            self.cached_epoch = lex_epoch;
        }
    }

    #[inline]
    pub fn sync_demand(&mut self, lex_epoch: u32, demand_hash: u64) {
        if self.cached_epoch != lex_epoch || self.cached_demand_hash != demand_hash {
            self.by_token.clear();
            self.by_text.clear();
            self.cached_epoch = lex_epoch;
            self.cached_demand_hash = demand_hash;
        }
    }

    fn lookup_token(
        &mut self,
        tok: &str,
        l1: Option<&FxkmFile>,
        l2: &[Arc<FxkmFile>],
        l2_5_base: Option<&FxkmFile>,
        wal: &WalMirror,
        demand_concepts: Option<&HashSet<String>>,
    ) -> &[Arc<CachedLexEntry>] {
        if !self.by_token.contains_key(tok) {
            let mut entries: Vec<Arc<CachedLexEntry>> = Vec::with_capacity(16);
            let mut seen_sem: HashSet<u64> = HashSet::new();
            let wants_entry = |concept: &str, negates: &[String]| -> bool {
                match demand_concepts {
                    None => true,
                    Some(set) => {
                        set.contains(concept) || negates.iter().any(|n| set.contains(n))
                    }
                }
            };

            // 1. Live L2.5 WAL lexicon (highest precedence)
            for wl in wal.lexicon.values() {
                if wal.lex_tombstones.contains(&wl.sem_key) {
                    continue;
                }
                if !wants_entry(&wl.concept, &wl.negates) {
                    continue;
                }
                let matches_tok = wl.surface_forms.iter().chain(wl.synonyms.iter()).any(|sf| {
                    let norm = analyze_text(sf);
                    norm.tokens.iter().any(|t| t == tok) || norm.lemmas.iter().any(|l| l == tok)
                });
                if !matches_tok {
                    continue;
                }
                seen_sem.insert(wl.sem_key);
                entries.push(Arc::new(build_cached_entry(
                    &wl.concept,
                    wl.polarity,
                    wl.layer,
                    wl.grade,
                    wl.weight_q8 as f64 / 255.0,
                    &wl.surface_forms,
                    &wl.synonyms,
                    &wl.negates,
                    true,
                )));
            }

            // 2. Immutable layers descending: L2.5 base, L2[] reversed, L1
            let mut push_from_file = |f: &FxkmFile, is_l1: bool| {
                let lv = f.lexicon();
                let dict = f.dict();
                let mut cbuf = Vec::with_capacity(64);
                let hits = lv.lookup_by_token(tok, 64);
                for h in hits {
                    let Some(concept) = dict.read_into(h.concept_id, &mut cbuf).map(str::to_owned)
                    else {
                        continue;
                    };
                    if !wants_entry(&concept, &h.negates) {
                        continue;
                    }
                    let primary = h
                        .surface_forms
                        .first()
                        .map(String::as_str)
                        .unwrap_or("");
                    let sk = semantic_lexicon_key(&concept, primary, h.polarity);
                    if wal.lex_tombstones.contains(&sk) || !seen_sem.insert(sk) {
                        continue;
                    }
                    let is_curated = !is_l1 || !is_synset_like(&concept);
                    entries.push(Arc::new(build_cached_entry(
                        &concept,
                        h.polarity,
                        h.layer,
                        h.grade,
                        h.weight_q8 as f64 / 255.0,
                        &h.surface_forms,
                        &h.synonyms,
                        &h.negates,
                        is_curated,
                    )));
                }
            };

            if let Some(fb) = l2_5_base {
                push_from_file(fb, false);
            }
            for f2 in l2.iter().rev() {
                push_from_file(f2, false);
            }
            if let Some(f1) = l1 {
                push_from_file(f1, true);
            }

            self.by_token.insert(tok.to_owned(), entries);
        }
        self.by_token.get(tok).map(Vec::as_slice).unwrap_or(&[])
    }
}

fn is_synset_like(concept: &str) -> bool {
    let b = concept.as_bytes();
    if concept.contains(".n.") || concept.contains(".v.") || concept.contains(".a.") || concept.contains(".r.") {
        return true;
    }
    b.starts_with(b"oewn") || b.starts_with(b"wn.")
}

#[allow(clippy::too_many_arguments)]
fn build_cached_entry(
    concept: &str,
    polarity: Polarity,
    layer: KnowledgeLayer,
    grade: EvidenceGrade,
    weight: f64,
    surface_forms: &[String],
    synonyms: &[String],
    negates: &[String],
    is_curated: bool,
) -> CachedLexEntry {
    let mut phrases = Vec::with_capacity(surface_forms.len() + synonyms.len());
    for sf in surface_forms {
        let a = analyze_text(sf);
        if !a.tokens.is_empty() {
            phrases.push(CachedPhrase {
                tokens: a.tokens,
                lemmas: a.lemmas,
                is_synonym: false,
            });
        }
    }
    for syn in synonyms {
        let a = analyze_text(syn);
        if !a.tokens.is_empty() {
            phrases.push(CachedPhrase {
                tokens: a.tokens,
                lemmas: a.lemmas,
                is_synonym: true,
            });
        }
    }
    CachedLexEntry {
        concept: concept.to_owned(),
        polarity,
        layer,
        grade,
        weight: weight.clamp(0.0, 1.0),
        negates: negates.to_vec(),
        phrases,
        is_curated,
    }
}

#[derive(Clone, Debug)]
pub struct NormalizedText {
    pub normalized: String,
    pub tokens: Vec<String>,
    pub lemmas: Vec<String>,
}

/// Deterministic normalization matching `grounding/normalize.ts`.
pub fn analyze_text(raw: &str) -> NormalizedText {
    let mut expanded = raw.to_lowercase();
    for (pat, rep) in [
        ("can't", "cannot"),
        ("won't", "will not"),
        ("don't", "do not"),
        ("doesn't", "does not"),
        ("didn't", "did not"),
        ("isn't", "is not"),
        ("aren't", "are not"),
        ("wasn't", "was not"),
        ("weren't", "were not"),
        ("haven't", "have not"),
        ("hasn't", "has not"),
        ("couldn't", "could not"),
        ("shouldn't", "should not"),
        ("wouldn't", "would not"),
        ("mustn't", "must not"),
    ] {
        if expanded.contains(pat) {
            expanded = expanded.replace(pat, rep);
        }
    }
    let mut tokens: Vec<String> = Vec::new();
    let mut cur = String::new();
    for ch in expanded.chars() {
        if ch.is_alphanumeric() {
            cur.push(ch);
        } else if !cur.is_empty() {
            tokens.push(std::mem::take(&mut cur));
        }
    }
    if !cur.is_empty() {
        tokens.push(cur);
    }
    let normalized = tokens.join(" ");
    let lemmas = tokens.iter().map(|t| lemmatize(t).to_owned()).collect();
    NormalizedText {
        normalized,
        tokens,
        lemmas,
    }
}

pub fn lemmatize(tok: &str) -> &str {
    match tok {
        "adding" | "added" | "adds" => "add",
        "applying" | "applied" | "applies" => "apply",
        "bought" | "buying" | "buys" => "buy",
        "canceling" | "cancelling" | "canceled" | "cancelled" | "cancels" => "cancel",
        "categories" => "category",
        "checking" | "checked" | "checks" => "check",
        "closing" | "closed" | "closes" => "close",
        "completing" | "completed" | "completes" => "complete",
        "confirming" | "confirmed" | "confirms" => "confirm",
        "continuing" | "continued" | "continues" => "continue",
        "deleting" | "deleted" | "deletes" => "delete",
        "entries" => "entry",
        "filtering" | "filtered" | "filters" => "filter",
        "finding" | "found" | "finds" => "find",
        "items" => "item",
        "loading" | "loaded" | "loads" => "load",
        "matches" | "matching" | "matched" => "match",
        "mugs" => "mug",
        "opening" | "opened" | "opens" => "open",
        "ordering" | "ordered" | "orders" => "order",
        "paid" | "paying" | "pays" => "pay",
        "placing" | "placed" | "places" => "place",
        "proceeding" | "proceeded" | "proceeds" => "proceed",
        "purchasing" | "purchased" | "purchases" => "purchase",
        "removing" | "removed" | "removes" => "remove",
        "saving" | "saved" | "saves" => "save",
        "searches" | "searching" | "searched" => "search",
        "selecting" | "selected" | "selects" => "select",
        "sending" | "sent" | "sends" => "send",
        "shipping" | "shipped" | "ships" => "ship",
        "submitted" | "submitting" | "submits" => "submit",
        "verified" | "verifying" | "verifies" => "verify",
        "viewing" | "viewed" | "views" => "view",
        _ => {
            let b = tok.as_bytes();
            if b.len() > 4 && b.ends_with(b"ing") {
                &tok[..tok.len() - 3]
            } else if b.len() > 3 && b.ends_with(b"ed") {
                &tok[..tok.len() - 2]
            } else if b.len() > 3 && b.ends_with(b"es") {
                &tok[..tok.len() - 2]
            } else if b.len() > 3 && b.ends_with(b"s") && !b.ends_with(b"ss") {
                &tok[..tok.len() - 1]
            } else {
                tok
            }
        }
    }
}

fn has_negation_trigger_ci(raw: &str) -> bool {
    const TRIGS: [&[u8]; 12] = [
        b"avoid", b"cannot", b"cant", b"neither", b"never", b"no", b"none", b"nor", b"not",
        b"unable", b"without", b"zero",
    ];
    let b = raw.as_bytes();
    TRIGS
        .iter()
        .any(|pat| b.windows(pat.len()).any(|w| w.eq_ignore_ascii_case(pat)))
}

fn find_negated_indices(raw: &str) -> HashSet<usize> {
    if !has_negation_trigger_ci(raw) {
        return HashSet::new();
    }
    let raw_lower = raw.to_lowercase();
    let mut set = HashSet::new();
    let mut global_idx = 0usize;
    for clause in raw_lower.split(|c: char| matches!(c, ',' | ';' | '.' | '!' | '?' | ':')) {
        let mut in_neg = false;
        let analyzed = analyze_text(clause);
        for tok in &analyzed.tokens {
            if matches!(
                tok.as_str(),
                "although" | "but" | "except" | "however" | "otherwise" | "though" | "yet"
            ) {
                in_neg = false;
            } else if matches!(
                tok.as_str(),
                "avoid" | "cannot" | "cant" | "neither" | "never" | "no" | "none" | "nor"
                    | "not" | "unable" | "without" | "zero"
            ) {
                in_neg = true;
            } else if in_neg {
                set.insert(global_idx);
            }
            global_idx += 1;
        }
    }
    set
}

#[inline]
fn flip_polarity(p: Polarity) -> Polarity {
    match p {
        Polarity::Positive => Polarity::Negative,
        Polarity::Negative => Polarity::Positive,
        Polarity::Neutral => Polarity::Negative,
    }
}

fn match_phrase_span(
    text_tokens: &[String],
    text_lemmas: &[String],
    phrase: &CachedPhrase,
) -> Option<(usize, bool)> {
    let plen = phrase.tokens.len();
    if plen == 0 || plen > text_tokens.len() {
        return None;
    }
    let max_start = text_tokens.len() - plen;
    for start in 0..=max_start {
        let exact = (0..plen).all(|o| text_tokens[start + o] == phrase.tokens[o]);
        if exact {
            return Some((start, true));
        }
    }
    for start in 0..=max_start {
        let lemma = (0..plen).all(|o| text_lemmas[start + o] == phrase.lemmas[o]);
        if lemma {
            return Some((start, false));
        }
    }
    None
}

#[inline]
fn round3(v: f64) -> f64 {
    (v.clamp(0.0, 1.0) * 1000.0 + 0.5).floor() / 1000.0
}

#[allow(clippy::too_many_arguments)]
pub fn ground_attribute_rich(
    cache: &mut PhraseGroundingCache,
    node_id: &str,
    attr_name: &str,
    text: &str,
    l1: Option<&FxkmFile>,
    l2: &[Arc<FxkmFile>],
    l2_5_base: Option<&FxkmFile>,
    wal: &WalMirror,
    demand_concepts: Option<&HashSet<String>>,
    emit_text_tokens: bool,
    out: &mut Vec<RichObs>,
) {
    if text.is_empty() {
        return;
    }
    let target = TermVal::NodeId(node_id.to_owned());
    // Fast text-template cache hit (`~1 µs` vs `~100–300 µs` on repeated UI strings).
    if let Some(templates) = cache.by_text.get(text) {
        for tmpl in templates {
            if !emit_text_tokens && tmpl.pred == "text_tokens" {
                continue;
            }
            let mut args = Vec::with_capacity(1 + tmpl.rest_args.len());
            args.push(target.clone());
            if tmpl.pred == "text_tokens" {
                args.push(TermVal::Str(attr_name.to_owned()));
                for a in tmpl.rest_args.iter().skip(1) {
                    args.push(a.clone());
                }
            } else {
                args.extend(tmpl.rest_args.iter().cloned());
            }
            out.push(RichObs {
                pred: tmpl.pred,
                args,
                match_strength: tmpl.match_strength,
            });
        }
        return;
    }

    let analyzed = analyze_text(text);
    if analyzed.tokens.is_empty() {
        cache.by_text.insert(text.to_owned(), Vec::new());
        return;
    }
    let mut templates: Vec<RichObsTemplate> = Vec::with_capacity(8);
    if emit_text_tokens {
        templates.push(RichObsTemplate {
            pred: "text_tokens",
            rest_args: vec![
                TermVal::Str(String::new()),
                TermVal::Str(analyzed.normalized.clone()),
                TermVal::Str(analyzed.lemmas.join(" ")),
            ],
            match_strength: None,
        });
    }

    // Typed values (regex-free single-pass byte FSM)
    let mut vals = Vec::new();
    parse_typed_values(text, &mut vals);
    for pv in vals {
        match pv {
            crate::runtime::grounder::ParsedValue::Currency { amount, code } => {
                let code_str = std::str::from_utf8(&code).unwrap_or("USD").to_owned();
                templates.push(RichObsTemplate {
                    pred: "parsed_currency",
                    rest_args: vec![TermVal::Num(amount), TermVal::Str(code_str)],
                    match_strength: None,
                });
            }
            crate::runtime::grounder::ParsedValue::Rating { score, max } => {
                templates.push(RichObsTemplate {
                    pred: "parsed_rating",
                    rest_args: vec![TermVal::Num(score), TermVal::Num(max)],
                    match_strength: None,
                });
            }
            crate::runtime::grounder::ParsedValue::Percent(v) => {
                templates.push(RichObsTemplate {
                    pred: "parsed_percent",
                    rest_args: vec![TermVal::Num(v)],
                    match_strength: None,
                });
            }
            crate::runtime::grounder::ParsedValue::Count(v) => {
                templates.push(RichObsTemplate {
                    pred: "parsed_count",
                    rest_args: vec![TermVal::Num(v), TermVal::Str(String::new())],
                    match_strength: None,
                });
            }
            crate::runtime::grounder::ParsedValue::Date { y, m, d } => {
                templates.push(RichObsTemplate {
                    pred: "parsed_date",
                    rest_args: vec![TermVal::Str(format!("{y:04}-{m:02}-{d:02}"))],
                    match_strength: None,
                });
            }
            crate::runtime::grounder::ParsedValue::DateTime { y, m, d, hh, mm, ss } => {
                templates.push(RichObsTemplate {
                    pred: "parsed_datetime",
                    rest_args: vec![TermVal::Str(format!(
                        "{y:04}-{m:02}-{d:02}T{hh:02}:{mm:02}:{ss:02}"
                    ))],
                    match_strength: None,
                });
            }
            crate::runtime::grounder::ParsedValue::FileExt { ext, len } => {
                let s = std::str::from_utf8(&ext[..len as usize]).unwrap_or("").to_owned();
                templates.push(RichObsTemplate {
                    pred: "parsed_file_extension",
                    rest_args: vec![TermVal::Str(s)],
                    match_strength: None,
                });
            }
        }
    }

    // Gather unique candidate lexicon entries matching any token/lemma in this text
    let mut query_toks: Vec<&str> = Vec::with_capacity(analyzed.tokens.len() * 2);
    let mut tok_set: HashSet<&str> = HashSet::with_capacity(analyzed.tokens.len());
    let mut lemma_set: HashSet<&str> = HashSet::with_capacity(analyzed.lemmas.len());
    for (t, l) in analyzed.tokens.iter().zip(analyzed.lemmas.iter()) {
        if tok_set.insert(t.as_str()) {
            query_toks.push(t.as_str());
        }
        if lemma_set.insert(l.as_str()) && l != t && !tok_set.contains(l.as_str()) {
            query_toks.push(l.as_str());
        }
    }
    let mut candidates: Vec<Arc<CachedLexEntry>> = Vec::new();
    let mut seen_ptr: HashSet<*const CachedLexEntry> = HashSet::new();
    for &tok in &query_toks {
        for entry in cache.lookup_token(tok, l1, l2, l2_5_base, wal, demand_concepts) {
            let p = Arc::as_ptr(entry);
            if seen_ptr.insert(p) {
                candidates.push(Arc::clone(entry));
            }
        }
    }

    let negated_indices = find_negated_indices(text);
    let input_tok_len = analyzed.tokens.len();
    let mut best_by_key: HashMap<(String, u8), (Polarity, f64, bool, u8, u8)> = HashMap::new();
    let mut negated_concepts: Vec<(String, f64)> = Vec::new();

    for entry in &candidates {
        let mut best_match: Option<(usize, usize, bool, bool)> = None;
        for ph in &entry.phrases {
            let Some(first_t) = ph.tokens.first() else {
                continue;
            };
            let first_l = &ph.lemmas[0];
            if !tok_set.contains(first_t.as_str()) && !lemma_set.contains(first_l.as_str()) {
                continue;
            }
            if let Some((start, exact)) = match_phrase_span(&analyzed.tokens, &analyzed.lemmas, ph) {
                let len = ph.tokens.len();
                let replace = match best_match {
                    None => true,
                    Some((_, b_len, b_exact, b_syn)) => {
                        (exact && !b_exact)
                            || (exact == b_exact && len > b_len)
                            || (exact == b_exact && len == b_len && b_syn && !ph.is_synonym)
                    }
                };
                if replace {
                    best_match = Some((start, len, exact, ph.is_synonym));
                }
            }
        }
        let Some((start, len, exact, _is_syn)) = best_match else {
            continue;
        };
        let is_negated = (start..start + len).any(|idx| negated_indices.contains(&idx));
        let pol = if is_negated {
            flip_polarity(entry.polarity)
        } else {
            entry.polarity
        };
        // Exact matchStrength formula from `grounding/lexicon-match.ts`:
        // coverageFactor = (len === inputLen) ? 1 : (1 + len / inputLen) / 2
        let coverage_factor = if len == input_tok_len {
            1.0
        } else {
            (1.0 + (len as f64) / (input_tok_len as f64)) / 2.0
        };
        let mode_factor = if exact { 1.0 } else { 0.9 };
        let strength = round3(coverage_factor * mode_factor * entry.weight);
        let key = (entry.concept.clone(), pol as u8);
        let layer_r = entry.layer as u8;
        let grade_r = entry.grade as u8;
        let replace = match best_by_key.get(&key) {
            None => true,
            Some(&(_, s, cur, lr, gr)) => {
                (entry.is_curated && !cur)
                    || (entry.is_curated == cur && lr < layer_r)
                    || (entry.is_curated == cur && lr == layer_r && gr < grade_r)
                    || (entry.is_curated == cur && lr == layer_r && gr == grade_r && strength > s)
            }
        };
        if replace {
            best_by_key.insert(key, (pol, strength, entry.is_curated, layer_r, grade_r));
        }
        for neg_c in &entry.negates {
            negated_concepts.push((neg_c.clone(), strength));
        }
    }

    for (nc, strength) in negated_concepts {
        let key = (nc.clone(), Polarity::Negative as u8);
        best_by_key
            .entry(key)
            .or_insert((Polarity::Negative, strength, true, 1, 5));
    }

    let mut emitted: Vec<(String, Polarity, f64)> = best_by_key
        .into_iter()
        .map(|((concept, _), (pol, strength, _, _, _))| (concept, pol, strength))
        .collect();
    emitted.sort_by(|a, b| {
        cmp_utf16_code_units(&a.0, &b.0).then_with(|| (a.1 as u8).cmp(&(b.1 as u8)))
    });
    for (concept, pol, strength) in emitted {
        templates.push(RichObsTemplate {
            pred: "phrase_concept",
            rest_args: vec![TermVal::Str(concept), TermVal::Str(pol.as_str().to_owned())],
            match_strength: Some(strength),
        });
    }

    for tmpl in &templates {
        let mut args = Vec::with_capacity(1 + tmpl.rest_args.len());
        args.push(target.clone());
        if tmpl.pred == "text_tokens" {
            args.push(TermVal::Str(attr_name.to_owned()));
            for a in tmpl.rest_args.iter().skip(1) {
                args.push(a.clone());
            }
        } else {
            args.extend(tmpl.rest_args.iter().cloned());
        }
        out.push(RichObs {
            pred: tmpl.pred,
            args,
            match_strength: tmpl.match_strength,
        });
    }
    cache.by_text.insert(text.to_owned(), templates);
}
