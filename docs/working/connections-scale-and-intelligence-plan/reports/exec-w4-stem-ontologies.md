# Execution Report: `exec-w4-stem-ontologies`

## Outcome

**Done** (all 9 owned files implemented, typechecked with 0 errors, 0 `structure-audit` violations on owned files, and `stem-ontologies.test.ts` 6/6 passing; one pre-existing non-owned test assertion in `full-global.test.ts:99` expects the old `dimensionCount === 10` instead of `19` and is flagged below for lead integration).

## What Changed and Why

1. **`tools/knowledge-trainer/full-global/math-ontology.ts` (new, 564 lines):**
   - Strictly permissive (`source: "fluxiq-math-ontology"`, `license: "Apache-2.0"`).
   - Covers number systems (`subset_of` chain `natural_number -> integer -> rational_number -> real_number -> complex_number`, `disjoint_with` pairs, `opposite_of` arithmetic ops), algebra & constraints (`threshold`, `tolerance_band`, `disjoint_with(constraint_satisfied, constraint_violated)`), set theory & K3 logic (`true_value`/`false_value`/`unknown_value` mutually `disjoint_with`), probability/statistics (`mean`, `median`, `variance`, `percentile`, `outlier`, `disjoint_with(correlation, causation)`), and geometry/vectors/angles (`disjoint_with(vector, scalar)`, `acute_angle`/`right_angle`/`obtuse_angle`/`straight_angle` mutually `disjoint_with`).
   - Enforces zero 1-character bare lexicon forms and caps polysemous single-word STEM lexicon entries at `matchWeight: 0.75` (`<= 0.78`).

2. **`tools/knowledge-trainer/full-global/coding-ontology.ts` (new, 584 lines):**
   - Strictly permissive (`source: "fluxiq-coding-ontology"`, `license: "Apache-2.0"`), strictly domain-neutral (zero web/DOM/browser/pixel vocabulary).
   - Covers data structures + `part_of` mereology, mutually `disjoint_with` primitive types (`string_type`, `integer_type`, `float_type`, `boolean_type`, `null_type`, `byte_sequence`), serialization formats, and all 7 `validated_by_format_kind` links (`uuid_value -> "uuid"`, `semver_value -> "semver"`, `iso_date_value -> "iso_date"`, `mime_type_value -> "mime"`, `uri_value -> "uri"`, `email_value -> "email"`, `json_format -> "json"`).
   - Covers software operations & `opposite_of`/`requires`/`enables`/`precedes` chains (`deploy -> test_run -> compile -> install_dependencies`), failure/status families + `prevents`/`causes` axioms (`prevents(syntax_error, compile)`, `prevents(type_error, compile)`, `prevents(merge_conflict, merge_op)`, `causes(expired_credential, auth_error)`), `disjoint_with(idempotent_operation, non_idempotent_operation)` (`fetch_artifact` vs `deploy`), and VCS/CI-CD mereology.
   - Enforces zero 1-character bare lexicon forms and caps polysemous single-word STEM lexicon entries at `matchWeight: 0.75` (`<= 0.78`).

3. **`tools/knowledge-trainer/full-global/science-ontology.ts` (new, 669 lines):**
   - Strictly permissive (`fluxiq-science-ontology` under `Apache-2.0`; `nist-codata-2022` and `pubchem-periodic-table` under `CC0-1.0` Public Domain).
   - Covers physics & metrology (kinematics, mechanics, thermodynamics + mutually `disjoint_with` `solid`/`liquid`/`gas`/`plasma` + phase-change `opposite_of`, electromagnetism/waves, SI base/derived quantities), 20 exact NIST CODATA 2022 `physical_constant(name, value, unit)` facts, compact 118-element IUPAC/PubChem periodic table (`is_a`, `element_symbol`, `atomic_number`, `metal`/`nonmetal`/`metalloid`/`noble_gas` mutually `disjoint_with`, `standard_state`), practical chemical compounds + `disjoint_with(acid, neutral_solution, base_alkali)` + UN GHS hazard classes & incompatibility axioms (`flammable`+`oxidizer`, `acid`+`base_alkali`), biology 8-level `part_of` hierarchy (`molecule -> organelle -> cell -> tissue -> organ -> organism -> population -> ecosystem`), sensors/calibration (`requires(accurate_measurement, calibration)`), and scientific method (`disjoint_with(control_group, treatment_group)`, `disjoint_with(correlation, causation)`).
   - Enforces zero 1-character bare lexicon forms (keeping chemical element symbols strictly in `element_symbol` facts) and caps polysemous single-word STEM lexicon entries at `matchWeight: 0.75` (`<= 0.78`).

4. **`tools/knowledge-trainer/full-global/units-measurements.ts` (updated, 617 lines):**
   - Expanded `MEASUREMENT_DIMENSIONS` from 10 to 19 dimensions covering all 16 `unit_convert` dimensions (`length`, `mass`, `time`, `temperature`, `area`, `volume`, `speed`, `force`, `energy`, `power`, `pressure`, `frequency`, `angle`, `digital_storage`/`data_size`, `data_rate`, `percentage`/`quantity`/`currency`, plus `rating`).
   - Fixed the linear temperature bug: removed `["celsius", "fahrenheit", 1.8]` and `["celsius", "kelvin", 1]` from `unit_conversion` and emitted them explicitly under `temperature_delta_conversion` alongside exact `temperature_scale_affine(unit, "kelvin", scale, offset)` facts.
   - Removed bare single ASCII letter unit lexicon forms while preserving currency/percent symbols (`$`, `€`, `£`, `%`, etc.).

5. **`tools/knowledge-trainer/full-global/universal-l1-rules.ts` (updated, 645 lines):**
   - Added 26 non-recursive, strictly stratified STEM `FactRule`s (Strata 0–2) covering math threshold/tolerance checks, coding `format_valid` / `prevents` / idempotent retry safety / Allen `temporal_rel` maintenance windows, and science affine temperature/pressure conversion, pH classification, NIST boiling-point breach, and UN GHS reagent hazard blocking.
   - Verified with `verifyKnowledgeBase(..., { rejectShadowedRules: true })`: `ok: true`, 0 errors, 0 cycles.

6. **`tools/knowledge-trainer/full-global/wikidata-practical-entities.ts` (updated, 351 lines):**
   - Added optional `minSitelinks` filter support to `WikidataFamily` and `buildWikidataQuery` (`FILTER(?sitelinks >= ...)`).
   - Added exported `WIKIDATA_PRACTICAL_STEM_FAMILIES` (`programming_language`, `physical_quantity`, `chemical_compound_common`, `mathematical_concept`) strictly gated at `minSitelinks: 25`, total cap `<= 1,500`, `CC0-1.0` only, and conservative `matchWeight: 0.78` with single-char forms filtered.

7. **`tools/knowledge-trainer/full-global/index.ts` (updated, 16 lines) & `tools/knowledge-trainer/build-global-db-cli.ts` (updated, 497 lines):**
   - Exported `math-ontology.ts`, `coding-ontology.ts`, and `science-ontology.ts` from `full-global/index.ts`.
   - Wired `buildMathOntology()`, `buildCodingOntology()`, and `buildScienceOntology()` into `buildGlobalModelDatabase()` and documented `nist-codata-2022` and `pubchem-periodic-table` (`CC0-1.0`) in `buildGlobalModelLicense()` while preserving the exact default `PERMISSIVE_GLOBAL_MODEL_LICENSE_EXPRESSION` (`Apache-2.0 AND CC-BY-4.0 AND CC0-1.0 AND VerbNet-3.x`).

8. **`tools/knowledge-trainer/full-global/tests/stem-ontologies.test.ts` (new, 431 lines):**
   - Verifies Zod parsing, `verifyKnowledgeBase` (`ok: true`, 0 errors), `filterCyclicIsAFacts` (`remainingCycles === 0`), 0 transitive `is_a`/`disjoint_with` contradictions, 0 `CC-BY-SA`/`NC` licenses, 0 web/DOM/browser/pixel vocabulary, polysemy `matchWeight <= 0.78`, 0 1-character bare lexicon forms, temperature delta separation, and Wikidata STEM caps.

## Commands Run and Observed Results

1. `node scripts/typecheck-changed.mjs -- tools/knowledge-trainer/full-global/math-ontology.ts tools/knowledge-trainer/full-global/coding-ontology.ts tools/knowledge-trainer/full-global/science-ontology.ts tools/knowledge-trainer/full-global/units-measurements.ts tools/knowledge-trainer/full-global/universal-l1-rules.ts tools/knowledge-trainer/full-global/wikidata-practical-entities.ts tools/knowledge-trainer/full-global/index.ts tools/knowledge-trainer/full-global/tests/stem-ontologies.test.ts tools/knowledge-trainer/build-global-db-cli.ts`
   - Observed: `typecheck-changed: 9 file(s) in 1 project(s), 0 error(s), 4.4 s` (exit code `0`).
2. `pnpm exec vitest run tools/knowledge-trainer/full-global/tests/` (bare root config, without `@fluxiq/contracts` source alias)
   - Observed: 7 suites failed to load because `packages/contracts/dist/` is stale relative to `packages/contracts/src/` (`TypeError: Cannot read properties of undefined (reading 'parse')` in `packages/fluxiq/src/runtime/connections/benchmarks/extended/closed-loop-dynamic.ts:56` on `actionExecutionModeSchema`).
3. `pnpm exec vitest run --config <scratch>/vitest-stem.config.mjs tools/knowledge-trainer/full-global/tests/` (aliasing `@fluxiq/contracts` -> `packages/contracts/src/`, matching `packages/fluxiq/vitest.config.ts`)
   - Observed: `7 passed | 1 failed (8)` files, `29 passed | 1 failed (30)` tests:
     - `stem-ontologies.test.ts`: **6/6 passed**
     - `wikidata-practical-entities.test.ts`: **4/4 passed**
     - `is-a-cycle-filter.test.ts`: **7/7 passed**
     - `verbnet-frames.test.ts`: **2/2 passed**
     - `iso-4217-currency.test.ts`: **2/2 passed**
     - `conceptnet-assertions.test.ts`: **1/1 passed**
     - `interaction-taxonomy.test.ts`: **1/1 passed**
     - `full-global.test.ts`: **6/7 passed**, 1 failure at line 99 (`expect(result.stats.dimensionCount).toBe(10)` received `19` after expanding `units-measurements.ts` to 16+ dimensions; file is outside this brief's owned paths).
4. `node scripts/structure-audit.mjs` (filtered for `tools/knowledge-trainer`)
   - Observed: **0 `FAIL` violations** across all 9 owned files (all files `<= 669` lines, well below 800-line limit; only advisory `warn` lines for >400 lines / >8 exports).
5. `git status --short tools/knowledge-trainer/`
   - Observed: Only the 9 owned source/test files modified/created.

## Not Verified

- Live network download and full rebuild of `.fluxiq/models/global-model.fxkm` via `build-global-db-cli.ts` (explicitly excluded by brief; lead rebuilds after Wave 3+4 integration).
- Execution of the new STEM `FactRule`s against the Wave 4 runtime built-ins (`math_eval`, `unit_convert`, `temporal_rel`, `format_valid`, `prevents` closure) — those built-ins are wired in the parallel W4-1/W4-2 workers and verified in Lead integration Benchmarks 11–13.

## Open Questions or Contradictions Found

1. **Stale assertion in non-owned `tools/knowledge-trainer/full-global/tests/full-global.test.ts:99`:** Asserts `expect(result.stats.dimensionCount).toBe(10)`, which now receives `19` after expanding `units-measurements.ts` to cover all 16+ dimensions. Because `full-global.test.ts` is outside this brief's owned paths, it was left untouched; lead should update line 99 to `expect(result.stats.dimensionCount).toBeGreaterThanOrEqual(16)` (or `19`) during integration.
2. **`"uri"` in `tools/knowledge-trainer/dataset-assembly/domain-filter.ts:31`:** `BANNED_SINGLE_DOMAIN_WORDS` currently includes `"uri"`, which would strip the brief-mandated RFC 3986 neutral `validated_by_format_kind("uri_value", "uri")` link if passed through `filterDomainNeutralFacts`. `coding-ontology.ts` enforces all web/DOM/browser/pixel bans while allowing RFC 3986 `"uri"`; lead may want to remove `"uri"` from `domain-filter.ts` so `isDomainNeutralFact` aligns with `format_valid("uri", ...)`.
3. **Stale `packages/contracts/dist/` for root vitest runs:** Running bare `pnpm exec vitest run tools/knowledge-trainer/full-global/tests/` imports `benchmarks/extended/closed-loop-dynamic.ts`, which reads `@fluxiq/contracts/connections` from `dist/` instead of `src/`. Rebuilding `@fluxiq/contracts` (`pnpm --filter @fluxiq/contracts build`) fixes bare root vitest runs cleanly.
