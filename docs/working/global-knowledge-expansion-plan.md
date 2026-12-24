# Global Knowledge Expansion

Status: Active
Status detail: Implement and validate the seven data and reasoning expansions requested on 2026-12-24, while preserving source attribution and license boundaries.
Created: 2026-12-24
Last updated: 2026-12-24
Owner: Senior supervisor agent
Scope: Expand the experimental domain-neutral Global Model with commonsense relations, verb frames, polarity, accessibility affordances, typed values, action risk, and a curated practical entity set.
Paired document: none
Related: [symbolic-connections-engine-plan.md](./symbolic-connections-engine-plan.md), [AGENTS.md](../../AGENTS.md), [package boundaries](../architecture/package-boundaries.md)

---

## Current State

The user requested seven Global Model additions: ConceptNet English commonsense relations; VerbNet or FrameNet action frames; broader antonym and state polarity pairs; a platform-neutral control/affordance ontology; typed values and formats; action risk/reversibility; and a curated 30k–50k practical Wikidata subset.

Clarification from the user on 2026-12-24: all seven are to be represented as standardized, FluxIQ-owned nodes and relations. ConceptNet, VerbNet, Wikidata, ISO and accessibility specifications are offline inputs for model training and testing only; the running system must consume the internal node model and never query or depend on those source formats.

The user also specified one SQLite file per layer. All trained Global/L1 data, including normalized ConceptNet-derived facts, goes into one `global-model.sqlite`; preserve per-fact source/license metadata and set the combined artifact's license to include ConceptNet's CC BY-SA terms.

The user clarified that source packages are offline training/testing inputs only. Runtime-facing records use FluxIQ's normalized predicates, terms, lexicon entries and risk facts; no runtime module imports the external source readers. ISO currency codes are taken from SIX's official ISO 4217 List One, which SIX says it publishes online free of charge. Country and subdivision codes are normalized from CC0 Wikidata properties. The requested accessibility `tab` role is retained as a generic control role; `tab` is removed from the trainer's blanket web-vocabulary filter while browser-specific terms remain filtered.

The full source acquisition and L1 build completed. `.fluxiq/models/global-model.sqlite` now contains 323,361 facts, 215,009 lexicon entries and 59 rules in one 211,877,888-byte SQLite file. SQLite `integrity_check` returned `ok`; database metadata reports one `l1_global` layer and the same counts. Indexed readback found the requested ConceptNet predicates, VerbNet frame records, WAI-ARIA control/state facts, ISO currency values, Wikidata country/region/file facts and action-risk facts, with source/license metadata on sampled facts. The 5-environment reasoning benchmark passed 5/5 at 1.286 ms median decision time, with zero LLM calls. Indexed lookup medians were 0.205 ms (facts by concept), 0.101 ms (lexicon tokens), 0.059 ms (`is_a`) and 0.246 ms (rule triggers).

The first unbounded Wikidata class-path query returned HTTP 500. The acquisition now uses finite one-level class paths for general entity families and direct ISO/file-code properties for countries, regions, currencies and formats. Each family is ranked by Wikidata sitelink count, with the item id as a deterministic tie-breaker. The ranked cache contains 27,952 entities; normalization retains 27,618, about 8% below the approximate 30,000 lower anchor, after excluding missing English labels and labels that cannot form an internal concept id. A deeper physical-object class query returned HTTP 500, so the bounded query is retained rather than adding unrelated entity families to inflate the count. The full build's 5/5 benchmark uses the compact reasoning core; the large corpora remain in the SQLite file for indexed lookup and are not all compiled into the planner at once. That benchmark verifies the retained compact reasoning sources, not the semantic quality of every stored corpus fact. `evidenceConfidenceScore` remains the shared grade-to-score function.

Source checks: [ConceptNet license](https://github.com/commonsense/conceptnet5/blob/master/LICENSE.txt) and [ConceptNet FAQ](https://github.com/commonsense/conceptnet5/wiki/FAQ); [VerbNet downloads and 3.x terms](https://verbs.colorado.edu/verbnet_downloads/downloads.html); [Wikidata licensing](https://www.wikidata.org/wiki/Wikidata:Licensing); [ISO's currency-code and reuse page](https://www.iso.org/iso-4217-currency-codes.html); [WAI-ARIA 1.2](https://www.w3.org/TR/wai-aria/). Current FrameNet commercial redistribution terms remain unverified.

### Execution phases

1. **Complete:** Map trainer/runtime/build seams and freeze the normalized node/relation and provenance shape.
2. **Complete:** Parse selected English ConceptNet assertions and VerbNet 3.x frames into FluxIQ facts and lexicon records.
3. **Complete:** Add polarity pairs and platform-neutral control/state affordances, including the WAI-ARIA `tab` role.
4. **Complete:** Ground dates, date-times, currencies, countries, regions and file extensions using standardized internal terms.
5. **Complete:** Exact learned high-risk facts upgrade planned actions to the existing permission gate. The unclassified high-stakes fallback remains fail-closed for autonomous probes; planner actions with an environment contract use exact model classifications, not that generic fallback.
6. **Complete with count limitation:** Fetch and normalize a sitelinks-ranked 27,618-entity Wikidata subset under the 50,000 ceiling, including ISO codes and practical entity families.
7. **Complete:** Build and verify all normalized facts in one L1 SQLite file, retaining per-fact source/license metadata. The staged file was promoted after SQLite integrity, indexed lookup and 5/5 reasoning checks passed.

## Worker Briefs

### Brief: trainer-source-discovery
- Repository: this repository
- Role/model: Discovery/light worker, `gpt-6-luna`, high effort
- Task: Read-only map of the existing dataset assembly and full-global trainer seams needed for this seven-part expansion. Name which source modules and command own downloading, parsing, composition, verification, DB writing and package output; flag shared files that must be integrated serially.
- Required reads: This plan's Current State; `tools/knowledge-trainer/assemble-cli.ts`, `build-global-db-cli.ts`, `full-global/index.ts`, `full-global/oewn-archive.ts`, `full-global/schema-org-full.ts`, `full-global/ui-workflow-pack.ts`, `full-global/units-measurements.ts`, `dataset-assembly/assemble.ts`, and `packages/fluxiq/src/framework/persistence/automation/connections/model-db/layered-db.ts`.
- Owns (may edit): `docs/working/global-knowledge-expansion/reports/trainer-source-discovery.md` only.
- Must not touch: all source files, this plan, `docs/working/README.md`, generated model files, or Git.
- Definition of done: Report a concise source-to-output map, safe extension points, and likely contract or DB mounting changes. Do not implement or run builds/tests.
- Report to: `docs/working/global-knowledge-expansion/reports/trainer-source-discovery.md`

### Constraints

- Keep source attribution and license metadata on each fact and pack. ConceptNet-derived facts carry CC BY-SA 4.0 and required credits in the one combined Global Model artifact. No FrameNet data unless a redistributable commercial license is established.
- Avoid the full Wikidata dump. Use only CC0 structured data and cap the selected entity set at 50,000; measure the actual compressed and SQLite sizes rather than promise a size in advance.
- Keep the Core model domain-neutral. Platform-specific accessibility names are adapter inputs mapped to stable neutral concepts.
- Model risk classifications can only maintain or increase safety. Existing environment declarations and Core permission gates remain authoritative; the unclassified high-stakes fallback blocks autonomous probes, while planned actions require an exact model classification to be upgraded.
- Preserve deterministic builds, provenance, full test data, one SQLite artifact per layer, the `exp/connections` branch boundary, and no backwards-compatibility shims.
- The full database remains local runtime model data; no trainer imports or source formats enter Core runtime. The generated SQLite is used through indexed Model Database readers; the planner's 5-environment check intentionally compiles only the compact reasoning core.

## Work Ledger

### 2026-12-24 — Scope and source-license plan
- Agent: supervisor
- Changed: `docs/working/global-knowledge-expansion-plan.md`, `docs/working/README.md`
- Why: Establish implementation phases and resolve the new request against the older data-source policy before touching the model.
- Validation: `pnpm structure:baseline` -> `baseline already current: 1113 entries across 16 rules`; pending final working-doc index check.
- Outcome: Partial
- Follow-up: Map the existing trainer seam and implement phases 1–7.

### 2026-12-24 — Normalizers, runtime safety and narrow checks
- Agent: supervisor
- Changed: trainer source modules, the L1 SQLite builder, generic value grounding, action safety and safe-probing paths, and focused tests.
- Why: Convert all requested sources to the internal node model, make source provenance survive duplicate merging, and ensure learned high-risk labels reach permission checks.
- Validation: `node scripts/typecheck-changed.mjs` -> `typecheck-changed: 326 file(s) in 5 project(s), 0 error(s), 19.8 s`.
- Validation: targeted Vitest command over 10 trainer, dataset-assembly and runtime files -> `Test Files 10 passed (10); Tests 34 passed (34)`.
- Validation: `pnpm structure:check` -> `structure-audit: 6 violation(s) across 3 rule(s).`; two new cache catches were reported as swallowed failures and the working-doc index needed regeneration. Cache readers now rethrow all errors other than ENOENT; rerun after index update.
- Outcome: Partial
- Follow-up: Fetch configured sources, build and inspect the single SQLite model, then rerun structure audit and narrow checks.

### 2026-12-24 - Full L1 acquisition, build and readback
- Agent: supervisor
- Changed: trainer/runtime expansions and `.fluxiq/models/global-model.sqlite` (generated, gitignored)
- Why: Acquire the configured offline inputs, normalize learned data into one L1 database, and verify stored facts and the reasoning benchmark.
- Validation: `node --experimental-transform-types tools/knowledge-trainer/build-global-db-cli.ts` -> 341,846 facts, 223,847 lexicon entries, 59 rules; 221,237,248 bytes; 5/5 benchmark; 1.402 ms median decision; 0 LLM calls.
- Validation: `sqlite3 -readonly .fluxiq/models/global-model.sqlite "PRAGMA integrity_check; ..."` -> `ok`; 1,078,512 symbols; `freelist_count=0`; one L1 database file.
- Validation: indexed readback -> 12 requested predicate families returned facts; ConceptNet samples retained `CC-BY-SA-4.0`, Wikidata samples `CC0-1.0`, VerbNet and SIX ISO samples retained their source/license labels.
- Validation: direct benchmark probe with the updated risk resolver -> 5/5; changed-file typecheck and focused risk tests passed.
- Outcome: Complete for acquisition, normalization and artifact verification; popularity ranking and semantic coverage of every lookup-only corpus fact remain open.
- Follow-up: Keep the dev site available for the user. Do not shut down until the user explicitly resumes shutdown approval.

### 2026-12-24 - Popularity-ranked L1 rebuild and final readback
- Agent: supervisor
- Changed: Wikidata query/cache policy, trainer tests, generated L1 SQLite and this working document
- Why: Rank the curated Wikidata families by sitelinks, exclude QID-only labels, and rebuild the model without broad unbounded class traversal.
- Validation: `node --experimental-transform-types tools/knowledge-trainer/build-global-db-cli.ts` -> 323,361 facts, 215,009 lexicon entries, 59 rules; 211,877,888 bytes; 5/5 benchmark; 1.286 ms median decision; 0 LLM calls.
- Validation: `sqlite3 -readonly .fluxiq/models/global-model.sqlite "PRAGMA integrity_check; ..."` -> `ok`; 27,618 normalized Wikidata entities; all requested predicates had stored rows; `freelist_count=0`.
- Validation: focused knowledge, database, scoring and inspector tests -> 58 passed; the three web component tests passed 3/3 under the web package's automatic-JSX config after its three required library builds. The root Vitest runner's three initial component failures were a runner mismatch (`React is not defined`), not an application failure.
- Validation: `node scripts/typecheck-changed.mjs` -> 326 files / 5 projects / 0 errors; targeted `contracts`, `fluxiq` and `ui-components` builds passed; `pnpm structure:check` -> passed (525 advisory warnings, 1113 baselined); `git diff --check` -> passed.
- Validation: local site `GET /`, `GET /connections` and `GET /api/ready` -> HTTP 200.
- Outcome: Complete for model data acquisition, normalization, storage, benchmark and local preview; Git push and shutdown pending.
- Follow-up: Commit and push only `exp/connections`, then stop the preview and shut down as the user requested.

## Open Questions

- The sitelinks-ranked Wikidata subset has 27,618 normalized entities, about 2,382 below the approximate 30,000 lower anchor. A deeper physical-object query returned HTTP 500; adding unrelated categories only to inflate the count was avoided.
- The full-scale stored corpora were not all compiled into the planner; the verified benchmark covers the compact reasoning core while indexed SQLite readback covers storage and provenance. Full-corpus inference integration and semantic coverage remain unverified.
