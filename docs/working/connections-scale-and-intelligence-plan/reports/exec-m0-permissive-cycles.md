# Worker Report: `exec-m0-permissive-cycles`

## Outcome

Done.

## What Changed and Why

1. **`tools/knowledge-trainer/full-global/is-a-cycle-filter.ts`** (created) and **`tools/knowledge-trainer/full-global/index.ts`** (exported):
   - Implemented `filterCyclicIsAFacts` with an iterative (non-recursive) Tarjan SCC algorithm (`findNonTrivialSccsDense`) safe on 100k+ node graphs without recursion stack overflow.
   - Extracts all binary literal-string `is_a(child, parent)` facts, removes self-loops (`child === parent`), computes initial non-trivial SCC statistics (`sccCountBefore`, `largestSccBefore`), and iteratively breaks every intra-SCC cycle deterministically using subgraph-local SCC splitting + reachability fast-path.
   - Edge removal priority preserves higher-trust sources first (`fluxiq`/`curated`/`core` > `iso-4217` > `schema.org` > `oewn`/`wordnet` > `verbnet` > `wikidata` > other named sources > untagged > `conceptnet`; merged `" | "` sources inherit their highest-trust member), then removes lexicographically-later source strings and lexicographically-later `fact.id` first.
   - Performs a final full-graph Tarjan + self-loop verification pass asserting `remainingCycles === 0` and returns `{ keptFacts, quarantinedFacts, stats: { totalIsAFacts, selfLoopsRemoved, cycleEdgesRemoved, sccCountBefore, largestSccBefore, remainingCycles } }`.

2. **`tools/knowledge-trainer/full-global/tests/is-a-cycle-filter.test.ts`** (created):
   - Added 7 unit tests covering simple 2-cycle order-independent determinism, 3-node and overlapping figure-8 cycles preserving outside DAG edges, self-loop removal alongside non-`is_a` predicates, diamond DAG preservation with zero removals, multi-source priority tie-breaks (including merged sources and custom lexicographical tie-breaks), parallel edges inside an SCC, and a 100k-node chain + 50k-node giant cycle stress test verifying iterative Tarjan does not stack-overflow. Includes an independent Kahn topological sort check confirming strict DAG output.

3. **`tools/knowledge-trainer/build-global-db-cli.ts`** (updated) and **`tools/knowledge-trainer/full-global/tests/full-global.test.ts`** (updated):
   - Made strictly permissive open datasets the default (`includeShareAlikeConceptNet: false` by default; opt-in via `--include-conceptnet-cc-by-sa`).
   - Skips `fetchConceptNetAssertions` and `loadConceptNetAssertions` when `includeShareAlikeConceptNet` is false and emits strictly permissive license metadata (`PERMISSIVE_GLOBAL_MODEL_LICENSE_EXPRESSION = "Apache-2.0 AND CC-BY-4.0 AND CC0-1.0 AND VerbNet-3.x"` with zero `CC-BY-SA-4.0` / `by-sa` / ConceptNet references in the default artifact).
   - Extracted `buildGlobalModelLicense`, `parseBuildGlobalDbCliArgs`, and `assembleGlobalModelPack` so pack assembly always runs `filterCyclicIsAFacts` on merged facts before computing the pack digest, verifying, or writing, and exposes `isACycleStats` and `includeShareAlikeConceptNet` on `BuildGlobalDbResult` and in CLI summary output.
   - Added unit tests in `tools/knowledge-trainer/full-global/tests/full-global.test.ts` verifying default CLI parsing, opt-in flag handling, strictly permissive license output, and cycle quarantine during `assembleGlobalModelPack`.

## Commands Run and Observed Results

- `pnpm exec vitest run tools/knowledge-trainer/full-global/tests/`
  - Exit code `0`: `Test Files  7 passed (7)`, `Tests  24 passed (24)`, duration `20.14s` (`is-a-cycle-filter.test.ts`: 7 passed in `385ms`, including 100k-node chain + 50k-node cycle stress test in `375ms`; `full-global.test.ts`: 7 passed in `141ms`).
- `node scripts/typecheck-changed.mjs`
  - Exit code `0`: `typecheck-changed: 329 file(s) in 5 project(s), 0 error(s), 22.9 s`.
- `node scripts/structure-audit.mjs`
  - Exit code `1`: `structure-audit: 10 violation(s) across 2 rule(s)` — all 10 violations are pre-existing in untouched files (`docs/working/connections-scale-and-intelligence-plan/reports/consultant-critique-and-roadmap-architect.md` broken relative `[docs-links]` and `docs/working/README.md` `[working-docs]` baseline). Zero violations in any file created or edited by this brief.

## Not Verified

- Did not run a live network download or rebuild `.fluxiq/models/global-model.sqlite` (explicitly excluded by brief; moving directly to Rust `.fxkm`).

## Open Questions or Contradictions Found

- None within this brief's scope. Note for supervisor: `scripts/structure-audit.mjs` currently reports 9 broken relative links in `docs/working/connections-scale-and-intelligence-plan/reports/consultant-critique-and-roadmap-architect.md` and a stale `docs/working/README.md` baseline (pre-existing outside this brief's owned paths).
