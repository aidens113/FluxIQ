# Report: `exec-w5-l1-rich-knowledge`

## Outcome

Done. Expanded FluxIQ's strictly permissive L1 Global Model (`.fluxiq/models/global-model.fxkm` v2) with zero `CC BY-SA` / `NC` licenses, zero trivia bloat, and zero web/DOM/pixel vocabulary. All 34 `full-global` tests pass, `typecheck-changed.mjs` reports 0 errors on all 7 owned files, `structure-audit.mjs` reports 0 violations on all owned files, and the rebuilt `.fluxiq/models/global-model.fxkm` passes Static Verifier (0 errors), 0 `is_a` cycles, sub-ms lookup medians, and 5/5 live reasoning benchmarks (0 LLM calls).

## What changed and why

1. **Unlocked real OEWN 2026 (`CC-BY-4.0`) relations and adverbs in [oewn-archive.ts](file:///d:/FluxIQ_Connections_Experimental/tools/knowledge-trainer/full-global/oewn-archive.ts):**
   - Empirically inspected `.tmp/knowledge-trainer-cache/english-wordnet-2026-json.zip` (81 entries, 107,535 synsets across `noun.*`, `verb.*`, `adj.*`, and 9 `adv.*` files; 185,181 senses) before extracting a single key:
     - `hypernym` (88,106) + `instance_hypernym` → `is_a(child, parent)`
     - `mero_part` (5,387) & `mero_substance` (825, verified `whole -> substance`) → `part_of(part|substance, whole)`
     - `mero_member` (723, verified `whole -> member`) → `member_of(member, whole)`
     - `causes` (221, 129 same-lemma self-loops skipped) → `causes(source, target)`
     - `entails` (407) → `requires(source, target)`
     - `attribute` (1,260, 100% symmetric: 630 `adj->noun`, 630 `noun->adj`) → `has_property(adj, noun)` (emits `adj -> noun` only to prevent inverted edges like `has_property(ability, able)`)
     - `similar` (23,146, 100% symmetric = 10,862 canonical unordered pairs) → **critical root-cause discovery:** projecting raw `similar` onto lemma concepts and closing transitively via `equivalent_to` collapsed **8,218 adjectives (77.5% of the graph)** into ONE bogus component equating `true == false`, `good == bad`, `open == closed`, `active == inactive`, and `available == slow`. Restricting `similar` to **monosemous-both-sides** primary adjective concepts (`adjConceptSynsetCount === 1`), canonical `left < right`, and excluding direct antonym pairs yields **2,986 crisp pairs across 4,026 nodes in 1,040 components (max component 68, 0 antonym conflicts, 0 `disjoint_with` conflicts across the entire corpus)**.
     - `adv.*` (9 files, 3,615 adverb synsets, 0 single-char members): enabled `includeAdverbs: true` by default in both `parseOewnJson` and `parseOewnArchiveBuffer` (capturing `always`, `never`, `immediately`, `partially`, `completely`, `automatically`, `not`, `often`, `rarely`, etc.), with `<2`-char guard.
   - Updated `OewnSynsetRecord` and `OewnExtractionStats` (`adverbSynsets`, `memberOfFacts`, `causesFacts`, `requiresFacts`, `equivalentToFacts`, `hasPropertyFacts`).
2. **Created [error-recovery-lifecycle-ontology.ts](file:///d:/FluxIQ_Connections_Experimental/tools/knowledge-trainer/full-global/error-recovery-lifecycle-ontology.ts) (`Apache-2.0`, 512 lines, +321 facts / +53 lexicon):**
   - Covers all 11 `FailureKind`s, 3 `RetrySafety` levels (`safe`, `reconcile_first`, `never`), 8 `RecoveryStrategy` values, 11 `LifecycleState`s (6 terminal / 5 non-terminal matching `TERMINAL_LIFECYCLE_STATES`), 27 `lifecycle_transition` triples, and all 10 bidirectional `compensating_action` + `opposite_of` pairs (`create`/`delete`, `open`/`close`, `lock`/`unlock`, `enable`/`disable`, `subscribe`/`unsubscribe`, `pause`/`resume`, `assign`/`unassign`, `archive`/`restore`, `approve`/`reject`, `connect`/`disconnect`).
   - Encodes `disjoint_with` (including all 55 pairwise lifecycle-state exclusions and `unclassified_fault` kept uncommitted to transient/permanent/state-mismatch), `precedes`, `causes`, `prevents` (forbidding blind `retry_direct` on `timeout`, `partial_completion`, `invalid_input`, `missing_prerequisite`, `permission_denied`, etc.), `requires`, and `enables`. Single-word lexicon forms capped at `matchWeight: 0.75`.
3. **Created [spatial-temporal-visual-schema-ontology.ts](file:///d:/FluxIQ_Connections_Experimental/tools/knowledge-trainer/full-global/spatial-temporal-visual-schema-ontology.ts) (`Apache-2.0`, 536 lines, +355 facts / +86 lexicon):**
   - Covers qualitative spatial/topological relations (`contains`, `inside`, `adjacent_to`, `aligned_with`, `occludes`, `overlaps`, `touches`, `disconnected_from`, `QUALITATIVE_DIRECTIONS`), 5 `DEPTH_BUCKETS`, 5 `DISTANCE_BUCKETS`, 4 `REFERENCE_FRAME_KINDS`, 4 `NODE_AGENCY_KINDS`, motion/kinematics (`approaching`, `receding`, `converging_to`, `stalled`), and 5 `METRIC_TRENDS`.
   - Covers temporal/calendar concepts (`interval`, `instant`, `duration`, `deadline`, `expiry`, `recurrence`, `business_day`, `calendar_day`, `weekend_day`, `holiday_day`, `timezone`, `utc_offset`, `overdue`, `on_time`) and all 13 mutually disjoint Allen interval relations (`inverse_of` + `opposite_of` + 78 pairwise `disjoint_with`).
   - Covers all 12+ neutral structural-visual affordance schemas (`bounded_region`, `aligned_grid`, `foreground_overlay`, `high_contrast_cta`, `muted_disabled`, `progress_indicator`, `icon_control`, `focus_ring`, `text_bearing_region`, `status_badge`, `interactive_affordance` `disjoint_with` `passive_decoration`, etc.) with zero pixel/DOM/browser/screenshot vocabulary. Single-word lexicon forms capped at `matchWeight: 0.75`.
4. **Wired exports, CLI reporting, and tests:**
   - Exported both new ontologies from [index.ts](file:///d:/FluxIQ_Connections_Experimental/tools/knowledge-trainer/full-global/index.ts).
   - Wired both into [build-global-db-cli.ts](file:///d:/FluxIQ_Connections_Experimental/tools/knowledge-trainer/build-global-db-cli.ts) and added per-relation and expanded OEWN summary lines (still strictly permissive `Apache-2.0 AND CC-BY-4.0 AND CC0-1.0 AND VerbNet-3.x`, zero ConceptNet `CC-BY-SA-4.0`).
   - Extended [full-global.test.ts](file:///d:/FluxIQ_Connections_Experimental/tools/knowledge-trainer/full-global/tests/full-global.test.ts) (new OEWN relations, default `includeAdverbs: true` + opt-out, monosemous-only `similar` guard) and added [rich-knowledge-ontologies.test.ts](file:///d:/FluxIQ_Connections_Experimental/tools/knowledge-trainer/full-global/tests/rich-knowledge-ontologies.test.ts).

## Before vs After (`.fluxiq/models/global-model.fxkm` v2)

| Metric | Before | After | Delta |
| --- | ---: | ---: | ---: |
| File size | `27,500,984 B` (`26.23 MiB` / `26.2 MB`) | `28,045,752 B` (`26.75 MiB` / `26.7 MB`) | `+544,768 B` (`+0.52 MiB`, `+2.0%`) |
| Total facts | `204,510` | `210,668` | `+6,158` |
| Total lexicon entries | `112,867` | `116,052` | `+3,185` |
| Total rules | `85` | `85` | `0` |
| OEWN synsets | `103,920` | `107,535` (`3,615` adv) | `+3,615` |
| `is_a` | `119,174` | `119,416` | `+242` |
| `causes` | `5` | `115` | `+110` (`23.0x`) |
| `requires` | `14` | `436` | `+422` (`31.1x`) |
| `part_of` | `5,020` | `5,744` | `+724` |
| `member_of` | `0` | `696` | `+696` |
| `equivalent_to` | `1` | `2,987` | `+2,986` |
| `antonym_of` | `0` | `0` | `0` (OEWN uses `negates`: `7,211`) |
| `opposite_of` | `36` | `70` | `+34` |
| `negates` | `7,211` | `7,211` | `0` |
| `disjoint_with` | `65` | `259` | `+194` (`4.0x`) |
| `has_property` | `1,998` | `2,600` | `+602` |
| `precedes` | `5` | `23` | `+18` |
| `prevents` | `12` | `28` | `+16` |
| `enables` | `6` | `18` | `+12` |
| `lifecycle_transition` | `0` | `27` | `+27` |
| `terminal_state` | `0` | `11` | `+11` |
| `compensating_action` | `0` | `20` | `+20` |
| `retry_safety` | `0` | `11` | `+11` |
| `is_a` remaining cycles | `0` | `0` | `2,942` cycle edges quarantined (`8` SCCs, largest `3,253`) |
| Static Verifier | `ok (0 errors)` | `ok (0 errors)` | Clean |
| 5-env benchmark | `5/5 PASS` | `5/5 PASS` (`2.867 ms` median decision, `0` LLM calls) | Clean |
| License profile | Permissive-only (0 `CC BY-SA` / `NC`) | Permissive-only (0 `CC BY-SA` / `NC`) | Clean |

**Post-rebuild lookup medians (ms over 200 runs, cold open mmap `1 ms`):**
`factsForConcept=0.071`, `lexiconByTokens=0.076`, `isAByArg0=0.015`, `isSubtypeOracle=0.002`, `rulesByTriggers=0.285`, `searchExact=0.081`, `searchPrefix=0.079`, `searchTrigram=0.066`, `landmarks=0.892`.

**Per-source contributions added:** `error-recovery-lifecycle` `+321 facts, +53 lexicon`; `spatial-temporal-visual` `+355 facts, +86 lexicon`; `open-english-wordnet-2026` `102,912 facts, 83,001 lexicon` (`is_a=85,459, part_of=5,692, member_of=696, causes=89, requires=398, equivalent_to=2,986, has_property=602, negates=7,112`). Duplicates merged: `1,945 facts, 13 lexicon, 15 rules`.

## Commands run and observed results

- OEWN zip key/direction/component probes via `node --experimental-transform-types --input-type=module` -> confirmed exact keys, `mero_member`/`mero_substance` whole→part direction, `attribute` 100% symmetry (`630 a->n`, `630 n->a`), raw `similar` 8,218-node giant component vs monosemous `similar` (`2,986` pairs, max component `68`, `0` antonym conflicts), and `0` single-char adverb members.
- `pnpm exec vitest run tools/knowledge-trainer/full-global/tests/` -> `Test Files 9 passed (9), Tests 34 passed (34)` (`22.00s`).
- `node scripts/typecheck-changed.mjs -- tools/knowledge-trainer/full-global/oewn-archive.ts tools/knowledge-trainer/full-global/error-recovery-lifecycle-ontology.ts tools/knowledge-trainer/full-global/spatial-temporal-visual-schema-ontology.ts tools/knowledge-trainer/full-global/index.ts tools/knowledge-trainer/full-global/tests/full-global.test.ts tools/knowledge-trainer/full-global/tests/rich-knowledge-ontologies.test.ts tools/knowledge-trainer/build-global-db-cli.ts` -> `typecheck-changed: 7 file(s) in 1 project(s), 0 error(s), 6.8 s`.
- `node scripts/structure-audit.mjs` -> exit `1` due to 26 violations strictly outside my scope (`packages/flux-visual-adapter/**`, `model-db/fxkm-kb-provider.ts`, `inspector-api/model-db-source.ts`, `docs/working/README.md`); `0` violations in any `tools/knowledge-trainer/**` file.
- `node --experimental-transform-types tools/knowledge-trainer/build-global-db-cli.ts` -> exit `0`, rebuilt `D:\FluxIQ_Connections_Experimental\.fluxiq\models\global-model.fxkm` (`26.7 MB`), `Static Verifier: ok (0 errors)`, `0 remaining cycles`, `5/5 PASS`, `median decision 2.867 ms`, `0 LLM calls`.
- Full-corpus soundness audit via `node --experimental-transform-types --input-type=module` -> `badLicense facts: 0`, `pack license has by-sa/nc: false`, `equivalent_to components: 1041 maxComp: 68`, `equivalent_to vs disjoint_with conflicts: 0`, `equivalent_to vs negates conflicts: 0`, `1-char bare lexicon entries (erlc, stv, oewn-adv): 0 0 0`, and `full-corpus is_a vs disjoint_with conflicts: 7` (all 7 traced through `oewn-2026-json`; see Open questions).

## Not verified

- Did not modify or re-run `packages/fluxiq/**`, `packages/fxkm/**`, `packages/flux-visual-adapter/**`, or `apps/web/**` tests (outside owned paths).
- Did not inspect whether downstream `FluxVisualAdapter` consumes exact concept IDs beyond the neutral schema names specified in the brief.
- Did not verify optional `--include-conceptnet-cc-by-sa` build path (permissive-only default verified and rebuilt).

## Open questions or contradictions found

- **Systemic root cause — OEWN lemma-projected `hypernym` merges unrelated homographs:**
  Zero `is_a`/`disjoint_with` conflicts exist among the curated ontologies (`core-v1`, `ui-workflow`, `units`, `math`, `coding`, `science`, `error-recovery-lifecycle`, `spatial-temporal-visual`). Across the full merged corpus including `oewn-2026-json`, **7** cross-corpus `is_a` vs `disjoint_with` collisions exist — 4 pre-existing from Wave 4 `science-ontology` (`solid`/`liquid` via `spill`, `solid`/`gas` via `gas`, `solid`/`plasma` via `plasma`, `liquid`/`gas` via `punch`) and 3 colliding with contract-exact concepts in the new ontologies:
  1. `lock -> (oewn) hold -> cover -> endow -> give -> lead -> section -> slice -> strike -> delete -> destructive_lifecycle_action` (conflicts with `lock -> reversible_lifecycle_action`)
  2. `alert -> (schema.org) issue -> (oewn) come -> change -> action -> drive -> hit -> dose -> indefinite_quantity -> measure -> container` (conflicts with `alert -> (interaction-taxonomy) interactive_control`)
  3. `left -> (oewn) hand -> lead -> graphite -> carbon -> copy -> representation -> right` (conflicts with `disjoint_with(left, right)`)
  I intentionally did **not** weaken or rename contract-aligned concepts (`left`, `right`, `container`, `lock`, `delete`) to mask OEWN homograph conflation. **Recommended follow-up:** keep OEWN `hypernym` edges keyed by sense/synset ID (or POS+sense cluster) before projecting to lemma concepts — this removes both the 3,253-node `is_a` SCC (2,942 quarantined edges) and all 7 homograph `disjoint_with` collisions at their root.
- **Note on `antonym_of` vs `negates`:** OEWN 2026 antonyms emit `negates` (7,211 facts, preserved for existing contract/tests); curated ontologies emit `opposite_of` (70 facts, indexed directly by `RelationClosureIndex`). `antonym_of` count remains `0` because `RelationClosureIndex` folds `antonym_of` into `opposite_of`.
