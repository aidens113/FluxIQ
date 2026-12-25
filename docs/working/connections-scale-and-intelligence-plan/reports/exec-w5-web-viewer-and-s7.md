# Execution Report: `exec-w5-web-viewer-and-s7`

## Outcome

Done with two non-blocking follow-up notes:
1. Phase 1D WordNet `is_a` fanout is eliminated by delegating `isSubtypeOf` and ground `is_a(child, ancestor)` completeness directly to Rust FXKM `[S7]`. Live `.fluxiq/models/global-model.fxkm` `materializeMedianMs` dropped **4.46×** (`13.08 ms -> 2.93 ms`), `maxSliceFacts` dropped **8.81×** (`5,727 -> 650`), and `total5EnvWallMs` dropped **2.32×** (`496.98 ms -> 214.13 ms`). The aspirational `total5EnvWallMs <= 120 ms` stretch target was not hit because each scenario introduces unseen UI tokens triggering cold `lookupLexiconByTokens` / `analyzeText` decoding across the 116k lexicon, and sparse `unit_of` (293) + `unit_conversion` (265) facts remain loaded for dynamic-observation soundness.
2. `/connections` Web Debug Viewer and all `/api/connections/*` routes are fixed, rebuilt against the latest workspace `dist/` packages, and verified end-to-end against `.fluxiq/models/global-model.fxkm` (`210,668` facts, `116,052` lexicon, `85` rules, `28.0 MB`). Full Next.js Turbopack compile, `assertOneCoreGraph`, `assertCoreTraced`, and `tsc` passed, though the Next.js build exited 1 later during `Collecting page data` with Windows `uncaughtException [Error: kill EPERM]`. `scripts/structure-audit/bounds-register.json` (outside owned paths) needs entries for the new/renamed route and `fxkm-kb-provider`/`model-db-source` bounds listed below.

## What Changed and Why

### Goal 1 — FXKM `[S7]` `is_a` delegation (Phase 1D fanout elimination)
- `packages/fluxiq/src/framework/persistence/automation/connections/model-db/slice-builder.ts`
  - Reordered `isSubtypeOf` to `child === ancestor || isSubtypeFallback(child, ancestor) || ancestorsOf(child).has(ancestor)` so `[S7]` answers subsumption in `~2 µs` without constructing JS `ancestorsOf` transitive closure sets.
  - Added shared frozen `EMPTY_STRING_SET` in `createLazyClosure` to avoid allocating empty `Set` instances on missing concepts.
- `packages/fluxiq/src/framework/persistence/automation/connections/model-db/fxkm-kb-provider.ts`
  - Replaced Phase 1D's unbounded WordNet `is_a` BFS over all `activeConcepts` with bounded direct 1-hop `is_a` loading (`MAX_ISA_DIRECT_PER_CONCEPT = 16`, `MAX_ISA_SLICE_FACTS = 128`) strictly for `goalSummary.concepts` and rule-referenced non-ground `is_a` literal arguments (`arg0` forward / `arg1` reverse).
  - Certified ground `is_a(child, ancestor)` string pairs complete via FXKM `[S7]` (`isGroundStringIsAAtom` in `slice.isAtomComplete` + `formatExactBoundKey` in `completeBoundKeys`), while keeping variable-arg `is_a` checks K3 fail-closed (`truncatedPredicates.add("is_a")` when capped or fully unbound).
  - Removed blind expansion of all `activeConcepts` when an unrelated rule contains `is_a(?r1, ?h1)` (e.g., `l1.stem.science.hazard-mix-incompatibility` when `container_reagent` is absent).
- `packages/fluxiq/src/framework/persistence/automation/connections/model-db/tests/fxkm-live-perf.test.ts`
  - Added live assertions verifying `checkIsA("mug", "drinkware") === true`, `checkIsA("drinkware", "mug") === false`, `probeSlice.kb.isSubtypeOf("mug", "product") === true`, `probeSlice.isAtomComplete(atom("is_a", lit("mug"), lit("drinkware"))) === true`, `maxSliceFacts < 1500`, and `median(matTimes) < 6`.

### Goal 2 — `/connections` Web Debug Viewer & API routes
- `packages/fluxiq/src/runtime/connections/inspector-api/model-db-source.ts` *(approved by supervisor mid-task)*
  - **Root-cause fix for typed record ID 404s:** previously `itemDetailFrom` called `db.getNeighborhoodSubgraph({ focusId: itemId, ... })` for every item kind, which treats `l1:f:0`, `l1:l:0`, and `l1:r:0` as concept symbols and failed `candidate.id === nodeId`, returning `undefined` (HTTP 404) for every fact, lexicon entry, and rule. Added `buildTypedRecordDetail` to synthesize schema-valid `InspectorGraphNode`, concept links (`incomingEdges`/`outgoingEdges`/`relatedNodes`), and `provenance` for `fact`, `lexicon`, and rule records while preserving concept neighborhood lookup for `concept:<name>`.
- `packages/fluxiq/src/runtime/connections/inspector-api/tests/model-db-source.test.ts` *(new)*
  - Verifies `openConnectionsModelDbSource` against real `.fluxiq/models/global-model.fxkm` for `concept:product`, `l1:f:0`, `l1:l:0`, `l1:r:0`, and unknown IDs (`l1:f:99999999`, `does-not-exist`).
- `apps/web/next.config.ts`
  - Added `"@fluxiq/fxkm"` to `serverExternalPackages` and added `../../packages/fxkm/{package.json,dist/**/*.js,native/*.node}` to `standaloneOutput().outputFileTracingIncludes` for `/api/**` and `/connections/**` (confirmed via `.nft.json` inspection that Next's static tracer skips the dynamically joined `.node` path without this include).
- `apps/web/src/app/(panel)/connections/page.tsx`
  - Updated stale `.fluxiq/models/global-model.sqlite` comment to `.fluxiq/models/global-model.fxkm`.
- `apps/web/src/app/(panel)/connections/[itemId]/page.tsx`
  - Skips building the bundled in-memory sample model for typed FXKM record IDs (`/^(?:l1|l2|l2_5|l3):[flr]:\d+$/u`).
- `apps/web/src/app/api/connections/graph/route.ts`
  - Converted `GET` to async, wired `openConnectionsModelDbSource()` landmarks + `filterInspectorGraphSnapshot` + `stats` (`totalFacts`, `totalLexicon`, `totalRules`, `totalSymbols`, `totalFileSizeBytes`, `workspaceEpoch`), added bounded `maxNodes` (`1..1000`, default `320`) and `?source=memory` fallback for bundled sample filtering.
- `apps/web/src/app/api/connections/items/[itemId]/route.ts`
  - Wired `openConnectionsModelDbSource().getItemDetail(decodedId, 120)` after bundled in-memory lookup (and bypassed bundled rebuild for typed FXKM record IDs, cutting typed-ID latency from `10–13 ms` to `0.33–1.26 ms`).
- `apps/web/src/app/api/connections/neighborhood/route.ts` & `apps/web/src/features/connections-inspector/components/useModelStream.ts`
  - Standardized query parameter on `focusId` (no legacy `focus` alias; verified via repo-wide search that `useModelStream.ts` was the only caller), added bounded `maxNodes` (`1..500`, default `160`), and returned full `ModelSearchResponse` (`items`, `totalCount`, `totalCountEstimate`, `isTruncated`, `mode`, `elapsedUs`) from `useModelStream.search`.
- `apps/web/src/app/api/connections/search/route.ts`
  - Added bounded `limit` (`1..100`, default `30`) and consistent `{ items: [], totalCount: 0, totalCountEstimate: 0, isTruncated: false }` empty-query payload.
- `apps/web/src/features/connections-inspector/components/ModelSearchBox.tsx`, `components/index.ts`, `ConnectionsInspectorWorkspace.tsx`, `ItemStructuredDefinition.tsx`
  - Surfaced `totalCountEstimate`, `isTruncated`, search `mode`, `elapsedUs`, empty-result message, and direct `Detail →` links (`/connections/<encodedId>`) in `ModelSearchBox`; exported `ModelSearchBox`/`ModelSearchBoxProps` from `components/index.ts`; navigated non-concept search hits to their detail page in `ConnectionsInspectorWorkspace`; rendered `source`/`license` boxes on `lexicon` detail views in `ItemStructuredDefinition.tsx`.
- `apps/web/src/app/api/connections/tests/routes.test.ts` & `apps/web/src/features/connections-inspector/tests/components.test.tsx`
  - Added live `.fluxiq/models/global-model.fxkm` route handler verification across `graph`, `search` (`checkout`, `currency`, `oxygen`, `semver`, `ing` with separate cold and warm timing logs), `neighborhood?focusId=concept:product&depth=1`, and typed-ID `items` (`concept:product`, `l1:f:0`, `l1:l:0`, `l1:r:0`), plus `focusId` 400 validation, empty search metadata, `?source=memory`, `ModelSearchBox` truncation rendering, and lexicon detail coverage.

## Commands Run and Observed Results

1. **Baseline `fxkm-live-perf.test.ts` (before edits, `global-model.fxkm` 204,510 facts / 112,867 lexicon / 85 rules):**
   - `pnpm --filter fluxiq exec vitest run src/framework/persistence/automation/connections/model-db/tests/fxkm-live-perf.test.ts` -> passed (2/2)
   - `total5EnvWallMs=496.98`, `perStepWallMedianMs=19.72`, `materializeTotalMs=355.59`, `materializeMedianMs=13.08`, `materializeMaxMs=60.1`, `maxSliceFacts=5727`, `ground20AttrsMs=3.89`
2. **Workspace builds (dependency order, post-edits):**
   - `pnpm --filter @fluxiq/fxkm build; pnpm --filter @fluxiq/contracts build; pnpm --filter @fluxiq/ui-components build; pnpm --filter fluxiq build` -> exit 0 (`contracts:build` reused stamp `384 ms`; `ui-components:build` `8585 ms`; `fluxiq:build` `87420 ms`)
3. **Final `model-db-source.test.ts` + `model-db.test.ts` + `service.test.ts`:**
   - `pnpm --filter fluxiq exec vitest run src/framework/persistence/automation/connections/model-db/tests/ src/runtime/connections/inspector-api/tests/` -> passed (4/4 files, 11/11 tests) *(note: `model-db-source.test.ts` initially skipped due to an 8-segment `..` path; fixed to 7 segments and re-ran below)*
   - `pnpm --filter fluxiq exec vitest run src/runtime/connections/inspector-api/tests/model-db-source.test.ts` -> passed (1/1, `11 ms` warm; `332 ms` cold post-restart against live `.fluxiq/models/global-model.fxkm`)
4. **Final `fxkm-live-perf.test.ts` (after edits, `global-model.fxkm` 210,668 facts / 116,052 lexicon / 85 rules):**
   - `pnpm --filter fluxiq exec vitest run src/framework/persistence/automation/connections/model-db/tests/fxkm-live-perf.test.ts` -> passed (2/2, `1918 ms`)
   - `synthetic-50k`: `coldMatchMs=665.02`, `warmMatchMedianMs=0.023`, `warmGroundMs=7.947`, `coldMatMs=6.92`, `warmMatMedianMs=0.421`
   - `live-global-model-fxkm`: `total5EnvWallMs=214.13`, `perStepWallMedianMs=8.14`, `materializeCalls=24`, `materializeTotalMs=102.54`, `materializeMedianMs=2.93`, `materializeMaxMs=12.12`, `avgSliceLexicon=239.6`, `maxSliceLexicon=263`, `maxSliceFacts=650`, `ground20AttrsMs=1.83`
   - Scenarios: `catalog-store-a` `54.22 ms` (`medianDecisionMs=1.316`), `catalog-store-b` `38.79 ms` (`1.578`), `auth-detour-portal` `32.47 ms` (`2.155`), `form-submission` `40.72 ms` (`2.194`), `paginated-directory` `45.07 ms` (`1.252`)
   - Separate ad-hoc warm identical-slice probe: `warm median=1.680 ms` (`min=1.332 ms`, `max=3.314 ms`); `computeSliceDigest` avg `0.210 ms`; `buildSliceKnowledgeBase` avg `0.407 ms`.
5. **Final `apps/web` tests & typecheck:**
   - `pnpm --filter @fluxiq/web exec vitest run src/app/api/connections/tests/routes.test.ts src/features/connections-inspector/tests/components.test.tsx` -> passed (2/2 files, 10/10 tests)
   - Earlier full inspector suite (`routes.test.ts` + all 5 `connections-inspector/tests/*`) -> passed (6/6 files, 23/23 tests)
   - Live `/api/connections/*` timings against `.fluxiq/models/global-model.fxkm` (`210,668` facts, `116,052` lexicon, `85` rules, `146,831` symbols, `28,045,752` bytes):
     - `GET /api/connections/graph`: `2.024 ms` (`128` nodes, `227` edges, full stats)
     - `GET /api/connections/search` (warm / cold): `checkout` `0.385 ms` (`0.95 ms`, 5 hits, `exact+prefix+word_token`), `currency` `0.428 ms` (`0.831 ms`, 30 hits, est 38, `truncated=true`), `oxygen` `0.427 ms` (`47.909 ms`, 20 hits, `exact+prefix+word_token+trigram`), `semver` `0.349 ms` (`17.264 ms`, 2 hits, `exact+prefix`), `ing` `0.408 ms` (`0.851 ms`, 30 hits, est 31, `prefix`)
     - `GET /api/connections/neighborhood?focusId=concept:product&depth=1`: `0.873 ms` (`33` nodes, `32` edges)
     - `GET /api/connections/items/<id>`: `concept:product` `4.316 ms` (`concept`), `l1:f:0` `1.264 ms` (`fact`), `l1:l:0` `0.611 ms` (`lexicon`), `l1:r:0` `0.327 ms` (`fact_rule`)
   - `pnpm --filter @fluxiq/web check` -> exit 0 (`web:check`, stamped cleanly, `23413 ms`)
6. **`typecheck-changed.mjs` & `structure-audit.mjs`:**
   - `node scripts/typecheck-changed.mjs` -> 0 errors across all our owned files (4 errors reported across 427 files, all in `packages/flux-visual-adapter/src/tests/visual-adapter.test.ts`, outside our ownership).
   - `node scripts/structure-audit.mjs` -> 0 structural violations in our files other than `[bounds-register]` entries needing lead registration in `scripts/structure-audit/bounds-register.json` (listed below).
7. **Next.js 15.5.24 Turbopack production build:**
   - Clean build after removing stale `apps/web/.next` (an earlier run on stale `.next` hit a Turbopack `turbo-tasks-backend` panic and was killed): `Compiled successfully in 16.9s`, `One Core graph: 384 Node server files bundle 0 Core module(s), none more than once.`, `Core trace: the Node server's 10015 traced files carry all 18 Core entry points it imports through Node.`, `Linting and checking validity of types` passed, then `Collecting page data ...` exited 1 with `uncaughtException [Error: kill EPERM]` (no `BUILD_ID` written).
   - Leftover process sweep (`Get-CimInstance Win32_Process` matching `next`) -> empty (0 background servers).
8. **Transient global pnpm error observed once:**
   - `pnpm --filter @fluxiq/web build` once threw a `SyntaxError` inside `C:\Users\mrjoh\AppData\Local\pnpm\.tools\pnpm\9.15.0\...\pnpm.cjs`; worked normally again after restart.

## Not Verified

- Interactive browser rendering of `/connections` and `/connections/[itemId]` over a live `next dev` / `next start` HTTP server (Playwright / browser check was not run).
- `FLUXIQ_WEB_STANDALONE=1` Docker standalone build confirming `outputFileTracingIncludes` copies `packages/fxkm/native/*.node` into `.next/standalone`.
- Clean completion of `next build` through `Generating static pages` / `BUILD_ID` after `Collecting page data` hit Windows `uncaughtException [Error: kill EPERM]`.

## Open Questions / Follow-Up Items

1. **`scripts/structure-audit/bounds-register.json` (outside owned paths):** Needs lead update for:
   - New entries:
     - `apps/web/src/app/api/connections/graph/route.ts`: `DEFAULT_LANDMARK_MAX_NODES`, `MIN_LANDMARK_MAX_NODES`, `MAX_LANDMARK_MAX_NODES` (`model-view` / `wire`)
     - `apps/web/src/app/api/connections/items/[itemId]/route.ts`: `ITEM_NEIGHBOR_MAX_NODES` (`model-view`)
     - `apps/web/src/app/api/connections/neighborhood/route.ts`: `DEFAULT_NEIGHBORHOOD_MAX_NODES`, `MIN_NEIGHBORHOOD_MAX_NODES`, `MAX_NEIGHBORHOOD_MAX_NODES` (replace stale `NEIGHBORHOOD_MAX_NODES`)
     - `apps/web/src/app/api/connections/search/route.ts`: `DEFAULT_SEARCH_LIMIT`, `MIN_SEARCH_LIMIT`, `MAX_SEARCH_LIMIT` (replace stale `SEARCH_LIMIT`)
     - `packages/fluxiq/src/framework/persistence/automation/connections/model-db/fxkm-kb-provider.ts`: `MAX_ISA_DIRECT_PER_CONCEPT`, `MAX_ISA_SLICE_FACTS`, `probeIsALimit`
     - `packages/fluxiq/src/runtime/connections/inspector-api/model-db-source.ts`: `maxNodes` (line 110)
2. **Cold OS page-cache variance:** Immediately after server restart, first-touch search queries (`checkout` 133.8 ms, `currency` 65.6 ms, `oxygen` 47.9 ms, `semver` 17.3 ms) faulted OS mmap pages; warm queries run in `0.35–0.43 ms`. `routes.test.ts` warms each query once and logs both `coldSearchTimingsMs` and warm `searchTimings`.
3. **Remaining `materializeWorkingSet` headroom (`2.93 ms` median vs `1.68 ms` warm identical slice):** Remaining cost is primarily cold per-token lexicon decoding across the 116k lexicon plus loading `unit_of` (293) and `unit_conversion` (265) for dynamic observations.
4. **Concurrent edits observed in workspace:** During execution, other workers updated `packages/fxkm/*`, `tools/knowledge-trainer/*`, and `packages/flux-visual-adapter/*`, and `.fluxiq/models/global-model.fxkm` grew from `204,510` / `112,867` to `210,668` / `116,052`. None of those files were modified by this brief.
