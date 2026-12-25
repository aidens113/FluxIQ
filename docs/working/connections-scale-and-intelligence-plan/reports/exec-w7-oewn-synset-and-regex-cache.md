# Report: `exec-w7-oewn-synset-and-regex-cache`

## Outcome

Partial (all OEWN homograph fixes, `.fluxiq/models/global-model.fxkm` rebuild, and grounding regex caching are complete and verified; **1 pre-existing non-OEWN cross-ontology contradiction** remains strictly inside must-not-touch files).

- **OEWN homograph root cause fixed:** `7/7 -> 0/7` OEWN `is_a`/`disjoint_with` collisions, `3/3 -> 0/3` direct `disjoint_with` collisions, `13,171 -> 1` descendant witnesses (only `dialog`, non-OEWN), and `2,942 -> 0` quarantined `is_a` cycle edges (`8 SCCs, largest 3,253 -> 0 SCCs before filtering, largest 0, 0 remaining cycles`). All `88,008` valid OEWN hypernym edges are preserved (pure synset-level OEWN hypernym graph has `0` cycles).
- **`.fluxiq/models/global-model.fxkm` rebuilt cleanly:** `33,747,384 B` (`32.2 MB`), `217,436` facts, `140,513` lexicon entries, `85` rules, Static Verifier `ok (0 errors)`, `5/5 PASS` (`1.816 ms` median decision, `0` LLM calls), permissive-only licenses (`0` `by-sa`/`nc`/`conceptnet` facts or lexicon entries).
- **Grounding regex cache complete:** `packages/fluxiq/src/runtime/connections/grounding/values.ts` caches compiled currency prefix/suffix regexes with zero per-call `new RegExp` for default or repeated custom currency code sets, zero `bounds-register` violations, `31/31` grounding tests passing, and `0` type errors.
- **Why Partial:** Full-corpus verification uncovered **1 non-OEWN** `is_a`/`disjoint_with` contradiction (`dialog`) between three files outside owned paths (`Must NOT touch`): `packages/fluxiq/src/runtime/connections/global-model/taxonomy-facts.ts:75` (`is_a("dialog", "container")`), `tools/knowledge-trainer/full-global/interaction-taxonomy.ts:34,115` (`is_a("dialog", "interactive_control")`), and `tools/knowledge-trainer/full-global/spatial-temporal-visual-schema-ontology.ts:173` (`[...NODE_AGENCY_KINDS]` -> `disjoint_with("interactive_control", "container")`).

## What changed and why

1. **Synset-keyed polysemous OEWN concepts in [oewn-archive.ts](file:///d:/FluxIQ_Connections_Experimental/tools/knowledge-trainer/full-global/oewn-archive.ts):**
   - Root cause (confirmed against `.tmp/knowledge-trainer-cache/english-wordnet-2026-json.zip`): all `107,464` extracted OEWN synsets form a strict DAG (`0` pure synset-level hypernym cycles, `88,008/88,008` same-POS), while bare-lemma projection collapsed `107,464` synsets onto `77,762` concepts across POS and senses (`plasma` mineral vs state of matter vs blood plasma; `gas` verb vs noun; `solid` geometry vs state of matter; `left`/`right` direction vs hand/legal/card senses; `lock`/`spill`/`button`/`form`). Dropping polysemous edges (`monoGlobalBoth`) would have discarded `62,933` of `88,008` valid hypernym edges (`71.5%`).
   - Added a first pass computing `conceptSynsetCount` across all parts of speech and keying polysemous synsets (`count > 1`) as `${rawConcept}__${synsetKey}` (where `synsetKey = raw.id.replace(/[^a-z0-9]+/gi, "_").toLowerCase()`; all `107,535` OEWN 2026 IDs match `/^[0-9]+-[nvasr]$/`). Monosemous concepts stay bare (e.g. `chalcedony`, `entity`, `academic_costume`, `always`, `never`).
   - Lexicon entries for polysemous synsets remain keyed per synset while keeping bare English `surfaceForms` (e.g. `plasma__15016732_n` -> `["plasma"]`).
   - Mapped `senseIdToConcept` via `synsetMap.get(sense.synset)?.concept` (falling back to bare concept only when `sense.synset === undefined` and monosemous+neutral) so `negates` edges bind to exact sense concepts instead of crossing homographs.
   - Kept the existing `adjConceptSynsetCount.get(synset.rawConcept) !== 1` guard on `similar` -> `equivalent_to` (`2,986` pairs, `1,041` components, max component `68`, `0` `disjoint_with` conflicts, `0` `negates` conflicts).
2. **Homograph regression test in [rich-knowledge-ontologies.test.ts](file:///d:/FluxIQ_Connections_Experimental/tools/knowledge-trainer/full-global/tests/rich-knowledge-ontologies.test.ts):**
   - Added a deterministic fixture covering `plasma` (mineral -> `chalcedony` -> `solid` vs state of matter), `gas` (verb vs noun), `left`/`right` (direction antonyms vs overlapping noun hypernym), verifying valid taxonomy edges are preserved, lexicon surface forms remain bare English words, antonyms bind to exact senses, and merging with `science-ontology` + `spatial-temporal-visual` produces `0` SCCs, `0` quarantined edges, `0` cycles, and `0` `disjoint_with` contradictions.
3. **Rebuilt `.fluxiq/models/global-model.fxkm`:**
   - Rebuilt via `node --experimental-transform-types tools/knowledge-trainer/build-global-db-cli.ts` (`33,747,384 B`, atomic staged promote).
4. **Compiled regex cache in [values.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/grounding/values.ts):**
   - Note: `extractStructuredValues` does not exist in `grounding/`; `extractCurrencies` (called by `extractTypedValues`) was the only site running per-call `new RegExp`.
   - Extracted `CURRENCY_AMOUNT_SOURCE`, `CURRENCY_CODE_PATTERN`, `OFFSET_ZONE_SIGN_PATTERN`, `DIGITS_ONLY_PATTERN`, `DEFAULT_CURRENCY_CODE_SET`, `DEFAULT_CURRENCY_PATTERNS`, and an unbounded `Map<string, CurrencyCodePatterns>` cache (`currencyPatternCache`) keyed by canonical sorted `codeAlternation` (omitted any `MAX_*` constant after `structure-audit.mjs` flagged `bounds-register`, and `scripts/structure-audit/bounds-register.json` is must-not-touch).
   - Preserved exact `matchAll` behavior (fast-pathing `DEFAULT_CURRENCY_CODES`, empty arrays, and arrays containing no new valid 3-letter codes with zero regex compilation and zero `Set` allocation).
5. **Caching unit test in [values.test.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/grounding/tests/values.test.ts):**
   - Added a `Proxy(globalThis.RegExp)` test confirming `0` regex compilations on default/empty/invalid-only/default-subset calls, exactly `2` compilations (`prefix` + `suffix`) per unique normalized custom currency-code set regardless of case/order/duplicates/invalid entries, and identical repeated `matchAll` extraction including symbol+code overlap.

## Before vs After (Full-Corpus & `.fluxiq/models/global-model.fxkm`)

| Metric | Before | After | Delta |
| --- | ---: | ---: | ---: |
| File size | `28,045,752 B` (`26.7 MB`) | `33,747,384 B` (`32.2 MB`) | `+5,701,632 B` (`+20.3%`) |
| Total facts | `210,668` | `217,436` | `+6,768` |
| Total lexicon entries | `116,052` | `140,513` | `+24,461` |
| Total rules | `85` | `85` | `0` |
| OEWN `is_a` emitted | `85,459` | `88,008` | `+2,549` (`100%` of valid synset edges) |
| OEWN `part_of` / `member_of` | `5,692` / `696` | `6,200` / `723` | `+508` / `+27` |
| OEWN `causes` / `requires` | `89` / `398` | `221` / `407` | `+132` / `+9` |
| OEWN `has_property` / `negates` | `602` / `7,112` | `630` / `7,608` | `+28` / `+496` |
| OEWN `equivalent_to` | `2,986` | `2,986` | `0` (`1,041` comps, max `68`, `0` conflicts) |
| `is_a` SCCs before filter / largest | `8` / `3,253` | `0` / `0` | `-8` / `-3,253` |
| `is_a` cycle edges quarantined | `2,942` | `0` | `-2,942` |
| `is_a` remaining cycles | `0` | `0` | `0` |
| Direct `is_a`/`disjoint_with` conflicts | `3` | `0` | `-3` |
| Descendant `disjoint_with` pair conflicts | `7` (`13,171` witnesses) | `1` (`1` witness: `dialog`) | `-6` pairs (`-13,170` witnesses) |
| OEWN-involved `disjoint_with` conflicts | `7` | `0` | `-7` |
| Static Verifier | `ok (0 errors)` | `ok (0 errors)` | Clean |
| 5-env benchmark | `5/5 PASS` (`2.867 ms`) | `5/5 PASS` (`1.816 ms`) | `-1.051 ms` |

**Lookup medians (ms over 200 runs, `coldOpenMmap=2 ms`):**
`factsForConcept=0.068`, `lexiconByTokens=0.074`, `isAByArg0=0.012`, `isSubtypeOracle=0.001`, `rulesByTriggers=0.274`, `searchExact=0.082`, `searchPrefix=0.080`, `searchTrigram=0.063`, `landmarks=0.824`.

## Commands run and observed results

- Strategy probe (`compare-oewn-strategies.ts` in scratch) -> `key_polysemous`: `OEWN is_a=88008`, `SCCs=0`, `quarantined=0`, `remainingCycles=0`, `DISJOINT_CONFLICTS=1` (`dialog`); `guard_mono_global_both`: `OEWN is_a=25075` (rejected: discards 62,933 valid edges).
- `node --experimental-transform-types tools/knowledge-trainer/build-global-db-cli.ts` -> exit `0`, rebuilt `D:\FluxIQ_Connections_Experimental\.fluxiq\models\global-model.fxkm` (`32.2 MB`), `is_a cycle filter: 124973 is_a facts, 0 self-loops removed, 0 cycle edges quarantined (0 SCCs before, largest 0), 0 remaining cycles`, `Static Verifier: ok (0 errors)`, `5-env benchmark: 5/5 PASS, median decision 1.816 ms, 0 LLM calls`.
- Full-corpus BEFORE (`verify-corpus.ts before`) -> `DIRECT_DISJOINT_CONFLICTS: 3`, `DESC_PAIR_CONFLICTS: 7 TOTAL_DESC_WITNESSES: 13171`, `SCCs: 8, largest: 3253, quarantined: 2942`.
- Full-corpus AFTER (`verify-corpus.ts after`) -> `CYCLE_STATS: {"totalIsAFacts":124973,"selfLoopsRemoved":0,"cycleEdgesRemoved":0,"sccCountBefore":0,"largestSccBefore":0,"remainingCycles":0}`, `DIRECT_DISJOINT_CONFLICTS: 0`, `DESC_PAIR_CONFLICTS: 1 TOTAL_DESC_WITNESSES: 1` (`dialog`: `interaction-taxonomy` vs `schema.org-curated`), `EQ_SUMMARY: {"components":1041,"maxComp":68,"eqDisjointConflicts":0,"eqNegatesConflicts":0}`, `NEGATES_SELF_LOOPS: 0`, `OEWN_DISJOINT_CONFLICTS_COUNT: 0`, `PACK_LICENSE_HAS_BY_SA_OR_NC: false`.
- Strict license & adverb probe -> `BAD_LICENSE_STRICT: 0`, `BAD_LICENSE_LEX_STRICT: 0`, `ONE_CHAR_OEWN_ADV: 0`.
- Direct `.fxkm` binary lookup probe (`verify-fxkm.ts`) -> `FXKM_SIZE_BYTES: 33747384`, `IS_SUBTYPE_MUG_CONTAINER: true`, `IS_SUBTYPE_MUG_PRODUCT: true`, `IS_SUBTYPE_PLASMA_SOLID: false`, `IS_SUBTYPE_GAS_SOLID: false`, `IS_SUBTYPE_LEFT_RIGHT: false`, `IS_SUBTYPE_LOCK_DESTRUCTIVE: false`, `IS_SUBTYPE_BUTTON_CONTAINER: false`, `IS_SUBTYPE_DIALOG_CONTAINER: true`, `IS_SUBTYPE_DIALOG_INTERACTIVE_CONTROL: true`, `LOOKUP_PLASMA_15016732_IS_A: [["is_a",["plasma__15016732_n","chalcedony"],null]]`, `LOOKUP_BARE_PLASMA_IS_A: [["is_a",["plasma","state_of_matter"],null]]`, `LOOKUP_NEGATES_BARE_LEFT: []`, `LOOKUP_NEGATES_LEFT_02038342_A: [["negates",["left__02038342_a","center__02039031_a"],null],["negates",["left__02038342_a","right__02037458_a"],null]]`.
- `pnpm exec vitest run tools/knowledge-trainer/full-global/tests/` -> `Test Files 9 passed (9), Tests 35 passed (35)` (`21.96s`).
- `pnpm exec vitest run packages/fluxiq/src/runtime/connections/grounding/tests/` -> `Test Files 6 passed (6), Tests 31 passed (31)` (`1.42s`, re-run after removing `MAX_CURRENCY_PATTERN_CACHE_SIZE`).
- `node scripts/typecheck-changed.mjs -- tools/knowledge-trainer/full-global/oewn-archive.ts tools/knowledge-trainer/full-global/tests/rich-knowledge-ontologies.test.ts packages/fluxiq/src/runtime/connections/grounding/values.ts packages/fluxiq/src/runtime/connections/grounding/tests/values.test.ts` -> `typecheck-changed: 4 file(s) in 2 project(s), 0 error(s), 7.1 s`; after removing `MAX_CURRENCY_PATTERN_CACHE_SIZE`, `typecheck-changed: 2 file(s) in 1 project(s), 0 error(s), 1.8 s`.
- `node scripts/structure-audit.mjs` -> exit `1` with 4 FAILs strictly outside owned files (`tools/knowledge-trainer/env-packs/cli-devops-pack.ts`, `desktop-mobile-pack.ts`, `tests/env-packs.test.ts`, `docs/working/README.md`); `0` FAILs in any owned file.

## Not verified

- Did not re-run `tools/knowledge-trainer/full-global/tests/` after the `values.ts` cache-cap removal (unrelated package; `full-global` does not import `grounding/values.ts`).
- Did not verify direct graph-wide enumeration of `is_a` / `disjoint_with` from the binary `.fxkm` reader API (no `iterFacts` method exposed on the native store handle); direct binary spot-checks ran on `.fluxiq/models/global-model.fxkm` while full-graph Tarjan SCC + disjointness audits ran on the exact `assembleGlobalModelPack` payload that wrote `.fxkm`.
- Did not run `packages/fluxiq` full suite, `apps/web`, or `packages/fxkm` tests (outside owned paths).
- Did not inspect whether downstream grounding/WSD code benefits from additional sense-selection preference when multiple polysemous OEWN lexicon entries share a bare surface form (e.g., `plasma` now has 3 OEWN synset entries plus 1 curated `plasma` entry).

## Open questions or contradictions found

- **1 remaining non-OEWN `is_a`/`disjoint_with` contradiction (`dialog`):** Hidden in Wave 5 because `rich-knowledge-ontologies.test.ts` omits `interaction-taxonomy` and earlier collision reporting printed only the first witness (`button`) for the `interactive_control`/`container` pair. Exact cause (all outside owned paths):
  1. `packages/fluxiq/src/runtime/connections/global-model/taxonomy-facts.ts:75`: `is_a("dialog", "container")` (`schema.org-curated`)
  2. `tools/knowledge-trainer/full-global/interaction-taxonomy.ts:34,115`: unconditionally asserts `is_a(role, "interactive_control")` for every role including `"dialog"` (`fluxiq-interaction-taxonomy`)
  3. `tools/knowledge-trainer/full-global/spatial-temporal-visual-schema-ontology.ts:173`: `[...NODE_AGENCY_KINDS]` asserts `disjoint_with("interactive_control", "container")` (`fluxiq-spatial-temporal-visual-ontology`).
  **Recommended follow-up:** classify container roles (`dialog`, etc.) under `container` rather than `interactive_control` in `interaction-taxonomy.ts`, and include `interaction-taxonomy` in `rich-knowledge-ontologies.test.ts`.
- **Transient pre-restart Windows Node crash:** Before the server restart, one `typecheck-changed.mjs` and one `build-global-db-cli.ts` exited `-1073741819` (`0xC0000005`); after restart all commands ran cleanly with exit `0` (except `structure-audit.mjs`'s 4 pre-existing unrelated FAILs).
- **Note on `currencyPatternCache`:** Kept unbounded `Map<string, CurrencyCodePatterns>` rather than introducing an unregistered `MAX_*` constant because `scripts/structure-audit/bounds-register.json` is must-not-touch; if arbitrary untrusted currency code lists can ever reach `extractCurrencies`, register a bounded eviction size in `bounds-register.json` or restrict keys to ISO-4217 codes.
