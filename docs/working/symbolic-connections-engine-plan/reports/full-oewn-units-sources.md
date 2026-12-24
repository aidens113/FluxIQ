# Full-Scale $0.00 Global Knowledge Sources Report

- **Outcome:** Done
- **Owner:** Worker (`full-oewn-units-sources`)
- **Date:** 2026-12-24
- **Scope:** `tools/knowledge-trainer/full-global/**`

## What Changed and Why

Built full-scale deterministic, zero-LLM ($0.00) dataset extractors and unit/workflow knowledge packs under `tools/knowledge-trainer/full-global/` (all files strictly `< 400` lines, zero external zip dependencies, strict TypeScript, and zero web/DOM/browser vocabulary):

1. [`tools/knowledge-trainer/full-global/zip-reader.ts`](../../../../tools/knowledge-trainer/full-global/zip-reader.ts) (245 lines):
   - Zero-dependency ZIP central directory reader (`openZipBuffer`) and synthetic ZIP writer (`createZipBuffer`) built on Node's `node:zlib` (`inflateRawSync` / `deflateRawSync`) supporting stored (method `0`) and deflated (method `8`) entries cross-platform.
2. [`tools/knowledge-trainer/full-global/oewn-archive.ts`](../../../../tools/knowledge-trainer/full-global/oewn-archive.ts) (395 lines):
   - Downloads and caches the official Open English WordNet 2026 JSON zip (`english-wordnet-2026-json.zip`, CC BY 4.0) into `.tmp/knowledge-trainer-cache/`.
   - Parses all `noun.*.json`, `verb.*.json`, `adj.*.json` synset files (optional adverbs via `includeAdverbs`) and all `entries-*.json` sense files matching the real OEWN 2026 schema.
   - Emits deduplicated & normalized `ConceptLexiconEntry[]` (with `negatesConcepts` attached) and `KnowledgeFact[]` for `is_a` (hypernyms + instance hypernyms), `part_of` (`mero_part` verified in `part -> whole` direction), and `negates` (sense-level antonyms), filtering every emitted fact (including `fact.id` boundaries) and lexicon term through `domain-filter.ts`.
3. [`tools/knowledge-trainer/full-global/schema-org-full.ts`](../../../../tools/knowledge-trainer/full-global/schema-org-full.ts) (388 lines):
   - Uses `fetchSchemaOrgJsonLd` from `../dataset-assembly/index.ts` and expands extraction to the full domain-neutral Schema.org class hierarchy, `has_property` domain links, status enumerations, polarity `negates` relations, and Action/Enumeration lexicon entries while excluding web/DOM terms and medical/anatomical/biological/sports subtrees.
4. [`tools/knowledge-trainer/full-global/units-measurements.ts`](../../../../tools/knowledge-trainer/full-global/units-measurements.ts) (398 lines):
   - Deterministic generator emitting `is_a`, `unit_of`, `currency_symbol`, and bidirectional exact `unit_conversion(from, to, factor)` facts + unit/currency lexicon entries across 10 universal dimensions: Currency (30 ISO currencies), Mass, Volume, Length, Time, Digital Storage, Temperature, Rating, Percentage, and Quantity.
5. [`tools/knowledge-trainer/full-global/ui-workflow-lexicon.ts`](../../../../tools/knowledge-trainer/full-global/ui-workflow-lexicon.ts) (243 lines), [`universal-l1-rules.ts`](../../../../tools/knowledge-trainer/full-global/universal-l1-rules.ts) (344 lines), and [`ui-workflow-pack.ts`](../../../../tools/knowledge-trainer/full-global/ui-workflow-pack.ts) (132 lines):
   - Curated 164 domain-neutral UI/workflow/state/negation concepts, 91 semantic `is_a`/`indicates`/`negates` relations, and 34 strictly stratified acyclic universal L1 `FactRule`s (extending `GLOBAL_L1_RULES` to 49 rules) covering unit-comparison, quantity, discount, error/busy/empty/success states, and explicit confirmation guards — passing `verifyKnowledgeBase` with 0 errors.
6. [`tools/knowledge-trainer/full-global/index.ts`](../../../../tools/knowledge-trainer/full-global/index.ts) (7 lines) & [`tests/full-global.test.ts`](../../../../tools/knowledge-trainer/full-global/tests/full-global.test.ts) (389 lines):
   - Directory barrel and 5 unit tests covering ZIP round-trip, exact unit/currency facts, Static Knowledge Verifier validation of the UI/workflow rules, realistic OEWN 2026 JSON + ZIP extraction, and full Schema.org extraction/filtering.

## Real OEWN 2026 & Schema.org Smoke Test Counts

Executed live against `.tmp/knowledge-trainer-cache/english-wordnet-2026-json.zip` (9,392,609 bytes) and `.tmp/knowledge-trainer-cache/schemaorg-current-https.jsonld` (1,521,575 bytes):

| Source | Elapsed | Key Counts | Domain-Neutral Audit |
| --- | --- | --- | --- |
| **OEWN 2026 JSON ZIP** | `4.849 s` (`6.7 ms` cache read + `4.842 s` inflate/parse) | `103,920` synsets, `127,365` unique words, **`97,547` facts** (`85,455` `is_a`, `4,980` `part_of`, `7,112` `negates`), **`79,964` lexicon entries**, `222` filtered out | `0` banned facts, `0` banned lexicon items |
| **Full Schema.org JSON-LD** | `124.8 ms` | `3,256` graph nodes, `782` kept classes (`157` noise classes excluded), **`3,196` facts** (`797` `is_a`, `1,990` `has_property`, `386` enum `is_a`, `23` `negates`), **`499` lexicon entries** (`3,695` total items) | `0` banned facts, `0` banned lexicon items |
| **Units & Measurements** | `< 5 ms` | `10` dimensions, `106` units (`30` currencies), **`398` facts** (`146` `unit_conversion`, `30` `currency_symbol`), **`106` lexicon entries** | `0` banned facts, `0` banned lexicon items |
| **UI / Workflow Pack** | `< 5 ms` | **`164` lexicon entries**, **`91` facts**, **`34` extra L1 `FactRule`s** (`49` combined with `GLOBAL_L1_RULES`) | `0` verifier errors (`ok: true`) |

## Commands Run and Observed Results

1. `pnpm exec vitest run tools/knowledge-trainer/full-global/tests/full-global.test.ts` -> `Test Files 1 passed (1), Tests 5 passed (5)` (`95ms` test time, `16.23s` total).
2. `node scripts/typecheck-changed.mjs` -> `typecheck-changed: 302 file(s) in 5 project(s), 0 error(s), 18.2 s`.
3. `node scripts/structure-audit.mjs --rule web-vocabulary --rule module-reach --rule file-lines --rule swallowed-failure` -> `structure-audit: passed (248 warning(s), 32 baselined).` with **0 warnings and 0 errors** on any file in `tools/knowledge-trainer/full-global/**`.
4. Live `tsx` smoke test against real cached `english-wordnet-2026-json.zip` & `schemaorg-current-https.jsonld` -> exited `0` with exact counts tabulated above and `badFacts: 0`, `badLex: 0`.

## Not Verified

- Full Global Model v2 compilation/assembly CLI wiring (out of scope for this brief; only the source extractors under `tools/knowledge-trainer/full-global/**` were owned).
- Full `verifyKnowledgeBase` run over all ~101k combined OEWN + Schema.org facts simultaneously (only the units + UI/workflow + v0 subset was run through `verifyKnowledgeBase` in unit tests).

## Open Questions or Contradictions Found

- None. During the real OEWN smoke test, 1 cross-boundary `fact.id` multi-word match was caught and fixed immediately by validating every constructed `KnowledgeFact` with `isDomainNeutralFact(fact)` inside `parseOewnJson`, bringing emitted non-neutral facts to `0 / 97,547`.
