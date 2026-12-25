//! Single-pass regex-free FSM typed value parser (currency, rating, percent,
//! count, date, datetime, file_ext) + fast token-ID WSD lexicon matcher.

use crate::format::{hash64, Polarity};

/// Observation predicate codes stored compactly in `ArenaObs.pred_code`.
pub const OBS_CURRENCY: u16 = 1;
pub const OBS_RATING: u16 = 2;
pub const OBS_PERCENT: u16 = 3;
pub const OBS_COUNT: u16 = 4;
pub const OBS_DATE: u16 = 5;
pub const OBS_DATETIME: u16 = 6;
pub const OBS_FILE_EXT: u16 = 7;
pub const OBS_CONCEPT: u16 = 8;
pub const OBS_TOKEN: u16 = 9;
pub const OBS_NEGATED_CONCEPT: u16 = 10;

/// Parsed typed value emitted by the single-pass byte FSM (zero `regex` crate!).
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum ParsedValue {
    Currency { amount: f64, code: [u8; 3] },
    Rating { score: f64, max: f64 },
    Percent(f64),
    Count(f64),
    Date { y: u16, m: u8, d: u8 },
    DateTime { y: u16, m: u8, d: u8, hh: u8, mm: u8, ss: u8 },
    FileExt { ext: [u8; 8], len: u8 },
}

/// Scans `text` in a single byte pass with zero heap allocations on non-matching input.
pub fn parse_typed_values(text: &str, out: &mut Vec<ParsedValue>) {
    let b = text.as_bytes();
    let n = b.len();
    let mut i = 0usize;

    while i < n {
        let c = b[i];

        // 1. Currency prefix symbol (`$`, `€`, `£`, `¥`)
        if c == b'$' {
            if let Some((val, end)) = scan_number(b, skip_ws(b, i + 1)) {
                out.push(ParsedValue::Currency {
                    amount: val,
                    code: *b"USD",
                });
                i = end;
                continue;
            }
        } else if c == 0xE2 && i + 2 < n && b[i + 1] == 0x82 && b[i + 2] == 0xAC {
            // UTF-8 `€`
            if let Some((val, end)) = scan_number(b, skip_ws(b, i + 3)) {
                out.push(ParsedValue::Currency {
                    amount: val,
                    code: *b"EUR",
                });
                i = end;
                continue;
            }
        } else if c == 0xC2 && i + 1 < n && (b[i + 1] == 0xA3 || b[i + 1] == 0xA5) {
            // UTF-8 `£` (GBP) or `¥` (JPY)
            let code = if b[i + 1] == 0xA3 { *b"GBP" } else { *b"JPY" };
            if let Some((val, end)) = scan_number(b, skip_ws(b, i + 2)) {
                out.push(ParsedValue::Currency { amount: val, code });
                i = end;
                continue;
            }
        }

        // 2. File extension token (`.pdf`, `.csv`, `.json`, `.xlsx`, etc.)
        if c == b'.' && i + 2 < n && (i == 0 || !b[i - 1].is_ascii_digit()) {
            let start = i + 1;
            let mut end = start;
            while end < n && end - start < 8 && b[end].is_ascii_alphanumeric() {
                end += 1;
            }
            let len = end - start;
            if (2..=6).contains(&len)
                && (end == n || !b[end].is_ascii_alphanumeric())
                && is_known_file_ext(&b[start..end])
            {
                let mut ext = [0u8; 8];
                for k in 0..len {
                    ext[k] = b[start + k].to_ascii_lowercase();
                }
                out.push(ParsedValue::FileExt {
                    ext,
                    len: len as u8,
                });
                i = end;
                continue;
            }
        }

        // 3. Number-headed patterns: ISO Date/DateTime, Rating (`x/y`), Percent (`x%`), Currency suffix, Count (`1.5k`)
        let is_neg = c == b'-' && i + 1 < n && b[i + 1].is_ascii_digit();
        if c.is_ascii_digit() || is_neg {
            // ISO Date / DateTime: YYYY-MM-DD[THH:MM[:SS]]
            if !is_neg && i + 10 <= n && b[i + 4] == b'-' && b[i + 7] == b'-' {
                if let Some((y, m, d)) = parse_iso_date(&b[i..i + 10]) {
                    if i + 16 <= n && (b[i + 10] == b'T' || b[i + 10] == b' ') && b[i + 13] == b':' {
                        let hh = parse_2d(&b[i + 11..i + 13]);
                        let mm = parse_2d(&b[i + 14..i + 16]);
                        let (ss, consumed) = if i + 19 <= n && b[i + 16] == b':' {
                            (parse_2d(&b[i + 17..i + 19]).unwrap_or(0), 19)
                        } else {
                            (0, 16)
                        };
                        if let (Some(h), Some(min)) = (hh, mm) {
                            if h < 24 && min < 60 && ss < 60 {
                                out.push(ParsedValue::DateTime {
                                    y,
                                    m,
                                    d,
                                    hh: h,
                                    mm: min,
                                    ss,
                                });
                                i += consumed;
                                continue;
                            }
                        }
                    }
                    out.push(ParsedValue::Date { y, m, d });
                    i += 10;
                    continue;
                }
            }

            if let Some((val, end)) = scan_number(b, i) {
                let ws_end = skip_ws(b, end);
                // Percent (`25%` / `-3.5 %`)
                if ws_end < n && b[ws_end] == b'%' {
                    out.push(ParsedValue::Percent(val));
                    i = ws_end + 1;
                    continue;
                }
                // Rating (`4.5/5`, `8 / 10`)
                if ws_end < n && b[ws_end] == b'/' && !is_neg {
                    if let Some((denom, dend)) = scan_number(b, skip_ws(b, ws_end + 1)) {
                        if denom >= 1.0 && denom <= 100.0 && val >= 0.0 && val <= denom {
                            out.push(ParsedValue::Rating {
                                score: val,
                                max: denom,
                            });
                            i = dend;
                            continue;
                        }
                    }
                }
                // Rating (`4.5 out of 5` / `4.5 stars`)
                if !is_neg && starts_with_ci(&b[ws_end..], b"out of ") {
                    if let Some((denom, dend)) = scan_number(b, skip_ws(b, ws_end + 7)) {
                        if denom >= 1.0 && val <= denom {
                            out.push(ParsedValue::Rating {
                                score: val,
                                max: denom,
                            });
                            i = dend;
                            continue;
                        }
                    }
                }
                if !is_neg && (starts_with_ci(&b[ws_end..], b"stars") || starts_with_ci(&b[ws_end..], b"star")) {
                    out.push(ParsedValue::Rating {
                        score: val,
                        max: 5.0,
                    });
                    i = ws_end + 4;
                    continue;
                }
                // Trailing ISO currency (`49.99 USD`, `100 EUR`)
                if ws_end + 3 <= n {
                    if let Some(code) = match_iso_currency(&b[ws_end..ws_end + 3]) {
                        let after = ws_end + 3;
                        if after == n || !b[after].is_ascii_alphanumeric() {
                            out.push(ParsedValue::Currency { amount: val, code });
                            i = after;
                            continue;
                        }
                    }
                }
                // Magnitude-suffixed count (`1.5k`, `2M`, `3B`)
                if !is_neg && end < n && (b[end] == b'k' || b[end] == b'K' || b[end] == b'm' || b[end] == b'M' || b[end] == b'b' || b[end] == b'B') {
                    let after = end + 1;
                    if after == n || !b[after].is_ascii_alphanumeric() {
                        let mult = match b[end].to_ascii_lowercase() {
                            b'k' => 1_000.0,
                            b'm' => 1_000_000.0,
                            _ => 1_000_000_000.0,
                        };
                        out.push(ParsedValue::Count(val * mult));
                        i = after;
                        continue;
                    }
                }
                out.push(ParsedValue::Count(val));
                i = end;
                continue;
            }
        }

        i += 1;
    }
}

#[inline]
fn skip_ws(b: &[u8], mut i: usize) -> usize {
    while i < b.len() && (b[i] == b' ' || b[i] == b'\t') {
        i += 1;
    }
    i
}

fn scan_number(b: &[u8], start: usize) -> Option<(f64, usize)> {
    let n = b.len();
    let mut i = start;
    if i >= n {
        return None;
    }
    let mut neg = false;
    if b[i] == b'-' {
        neg = true;
        i += 1;
    }
    if i >= n || !b[i].is_ascii_digit() {
        return None;
    }
    let mut val = 0.0f64;
    let mut digits = 0usize;
    while i < n && (b[i].is_ascii_digit() || b[i] == b',') {
        if b[i] != b',' {
            val = val * 10.0 + (b[i] - b'0') as f64;
            digits += 1;
        }
        i += 1;
    }
    if digits == 0 {
        return None;
    }
    if i + 1 < n && b[i] == b'.' && b[i + 1].is_ascii_digit() {
        i += 1;
        let mut frac = 0.1f64;
        while i < n && b[i].is_ascii_digit() {
            val += (b[i] - b'0') as f64 * frac;
            frac *= 0.1;
            i += 1;
        }
    }
    if neg {
        val = -val;
    }
    Some((val, i))
}

#[inline]
fn parse_2d(b: &[u8]) -> Option<u8> {
    if b.len() < 2 || !b[0].is_ascii_digit() || !b[1].is_ascii_digit() {
        return None;
    }
    Some((b[0] - b'0') * 10 + (b[1] - b'0'))
}

fn parse_iso_date(b: &[u8]) -> Option<(u16, u8, u8)> {
    if b.len() < 10 {
        return None;
    }
    let y1 = parse_2d(&b[0..2])? as u16;
    let y2 = parse_2d(&b[2..4])? as u16;
    let y = y1 * 100 + y2;
    let m = parse_2d(&b[5..7])?;
    let d = parse_2d(&b[8..10])?;
    if (1900..=2200).contains(&y) && (1..=12).contains(&m) && (1..=31).contains(&d) {
        Some((y, m, d))
    } else {
        None
    }
}

#[inline]
fn starts_with_ci(hay: &[u8], needle_lower: &[u8]) -> bool {
    if hay.len() < needle_lower.len() {
        return false;
    }
    for k in 0..needle_lower.len() {
        if hay[k].to_ascii_lowercase() != needle_lower[k] {
            return false;
        }
    }
    true
}

#[inline]
fn match_iso_currency(b: &[u8]) -> Option<[u8; 3]> {
    if b.len() < 3 {
        return None;
    }
    let code = [
        b[0].to_ascii_uppercase(),
        b[1].to_ascii_uppercase(),
        b[2].to_ascii_uppercase(),
    ];
    match &code {
        b"USD" | b"EUR" | b"GBP" | b"JPY" | b"CAD" | b"AUD" | b"CHF" | b"CNY" | b"INR" | b"KRW"
        | b"MXN" | b"BRL" | b"SEK" | b"NOK" | b"PLN" => Some(code),
        _ => None,
    }
}

fn is_known_file_ext(b: &[u8]) -> bool {
    let mut lower = [0u8; 8];
    let len = b.len().min(8);
    for k in 0..len {
        lower[k] = b[k].to_ascii_lowercase();
    }
    matches!(
        &lower[..len],
        b"pdf" | b"csv" | b"tsv" | b"json" | b"xml" | b"yaml" | b"yml" | b"txt" | b"md"
            | b"doc" | b"docx" | b"xls" | b"xlsx" | b"ppt" | b"pptx" | b"png" | b"jpg"
            | b"jpeg" | b"gif" | b"svg" | b"webp" | b"mp3" | b"mp4" | b"wav" | b"zip"
            | b"tar" | b"gz" | b"rs" | b"ts" | b"js" | b"py" | b"sql" | b"log" | b"bin"
    )
}

/// Matched lexicon sense returned by `LexiconLookupPort`.
#[derive(Clone, Debug)]
pub struct GroundedSense {
    pub concept_hash: u64,
    pub weight_q8: u8,
    pub polarity: Polarity,
    pub negates_hashes: Vec<u64>,
    pub surface_tokens: usize,
}

/// Tokenizes `text` into lowercase alphanumeric slices (stack buffer fast path).
pub fn tokenize_ascii_lower_into(text: &str, out: &mut Vec<String>) {
    out.clear();
    let b = text.as_bytes();
    let mut start: Option<usize> = None;
    for (i, &ch) in b.iter().enumerate() {
        if ch.is_ascii_alphanumeric() {
            if start.is_none() {
                start = Some(i);
            }
        } else if let Some(s) = start.take() {
            if i > s {
                out.push(text[s..i].to_ascii_lowercase());
            }
        }
    }
    if let Some(s) = start {
        if b.len() > s {
            out.push(text[s..].to_ascii_lowercase());
        }
    }
}

/// Simple deterministic English lemma fallback (`items -> item`, `running -> run`, `applied -> apply`).
pub fn stem_token(tok: &str) -> &str {
    let b = tok.as_bytes();
    if b.len() > 4 && b.ends_with(b"ing") {
        return &tok[..tok.len() - 3];
    }
    if b.len() > 3 && b.ends_with(b"ed") {
        return &tok[..tok.len() - 2];
    }
    if b.len() > 3 && b.ends_with(b"es") {
        return &tok[..tok.len() - 2];
    }
    if b.len() > 3 && b.ends_with(b"s") && !b.ends_with(b"ss") {
        return &tok[..tok.len() - 1];
    }
    tok
}

#[inline]
pub fn is_negation_cue(tok: &str) -> bool {
    matches!(
        tok,
        "not" | "no" | "never" | "without" | "none" | "disable" | "disabled" | "cancel" | "hide"
            | "remove"
    )
}

/// Compact grounded concept emission from WSD matching.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct GroundedConcept {
    pub concept_hash: u64,
    pub negated: bool,
    pub weight_q8: u8,
}

/// Grounds `text` tokens through caller-provided `[S10]`/`[S5]` lookup closure,
/// applying negation cues, `negates_concepts`, `max_senses_per_span`, and deterministic sorting.
pub fn ground_tokens_wsd<F>(
    text: &str,
    max_senses_per_span: usize,
    tok_buf: &mut Vec<String>,
    out_concepts: &mut Vec<GroundedConcept>,
    mut lookup_token: F,
) where
    F: FnMut(&str, &mut Vec<GroundedSense>),
{
    tokenize_ascii_lower_into(text, tok_buf);
    let mut senses_buf: Vec<GroundedSense> = Vec::with_capacity(8);
    let mut negated_set: Vec<u64> = Vec::new();
    let mut prev_neg = false;
    let max_s = max_senses_per_span.max(1);

    for tok in tok_buf.iter() {
        if is_negation_cue(tok) {
            prev_neg = true;
            continue;
        }
        senses_buf.clear();
        lookup_token(tok, &mut senses_buf);
        if senses_buf.is_empty() {
            let stem = stem_token(tok);
            if stem != tok.as_str() {
                lookup_token(stem, &mut senses_buf);
            }
        }
        if !senses_buf.is_empty() {
            // Deterministic tie-break: weight desc, surface_tokens desc, concept_hash asc.
            senses_buf.sort_unstable_by(|a, b| {
                b.weight_q8
                    .cmp(&a.weight_q8)
                    .then_with(|| b.surface_tokens.cmp(&a.surface_tokens))
                    .then_with(|| a.concept_hash.cmp(&b.concept_hash))
            });
            for s in senses_buf.iter().take(max_s) {
                let negated = prev_neg || s.polarity == Polarity::Negative;
                out_concepts.push(GroundedConcept {
                    concept_hash: s.concept_hash,
                    negated,
                    weight_q8: s.weight_q8,
                });
                for &nh in &s.negates_hashes {
                    if !negated_set.contains(&nh) {
                        negated_set.push(nh);
                    }
                }
            }
        }
        prev_neg = false;
    }

    // Apply explicit `negates_concepts` overrides deterministically.
    for c in out_concepts.iter_mut() {
        if negated_set.contains(&c.concept_hash) {
            c.negated = true;
        }
    }
    let _ = hash64;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fsm_parses_values_without_regex() {
        let mut out = Vec::new();
        parse_typed_values("Price $49.99, 4.5/5, -12.5%, 2.5k items, 2026-12-25T09:30:00 report.pdf", &mut out);
        assert!(out.contains(&ParsedValue::Currency {
            amount: 49.99,
            code: *b"USD"
        }));
        assert!(out.contains(&ParsedValue::Rating {
            score: 4.5,
            max: 5.0
        }));
        assert!(out.contains(&ParsedValue::Percent(-12.5)));
        assert!(out.contains(&ParsedValue::Count(2500.0)));
        assert!(out.contains(&ParsedValue::DateTime {
            y: 2026,
            m: 12,
            d: 25,
            hh: 9,
            mm: 30,
            ss: 0
        }));
        assert!(out.iter().any(|v| matches!(v, ParsedValue::FileExt { ext, len: 3 } if &ext[..3] == b"pdf")));
    }

    #[test]
    fn wsd_matcher_handles_negation_and_max_senses() {
        let mut toks = Vec::new();
        let mut out = Vec::new();
        ground_tokens_wsd("not confirm", 2, &mut toks, &mut out, |t, s| {
            if t == "confirm" {
                s.push(GroundedSense {
                    concept_hash: 100,
                    weight_q8: 220,
                    polarity: Polarity::Positive,
                    negates_hashes: vec![],
                    surface_tokens: 1,
                });
            }
        });
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].concept_hash, 100);
        assert!(out[0].negated);
    }
}
