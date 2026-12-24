# Report: p2-web-debug-viewer

## Outcome
Done

## What Changed and Why

1. **Read-Only Core Connections Inspector API (`fluxiq/connections/inspector`):**
   - Added `packages/fluxiq/src/runtime/connections/inspector-api/` (`types.ts`, `filter.ts`, `service.ts`, `default-model.ts`, `index.ts`, `tests/service.test.ts`).
   - Cleanly re-exports `Inspector*`, `ContrastiveProofTree`, `ScoreBreakdown`, `RuleProvenance`, `FactRule`/`TransitionRule`/`MethodRule`, and enum constant lists (`INSPECTOR_NODE_KINDS`, `INSPECTOR_EDGE_KINDS`, `KNOWLEDGE_LAYERS`, `EVIDENCE_GRADES`, `RUNNER_UP_REASONS`) so `apps/web` never imports `@fluxiq/contracts` directly.
   - `createConnectionsInspectorService({ kb, proofTrees?, generatedAtMs? })` projects `InspectorGraphSnapshot` enriched with `degree` and `stratum` dimensions, supports filtering by `layers`, `kinds`, `grades`, `edgeKinds`, `search`, and numeric `dimensionRanges`, resolves `getItemDetail(itemId)` with `proofOccurrences`, `relatedNodes`, and Static Knowledge Verifier `verificationStatus`, and exposes `listProofTrees()` and `getVerificationSummary()`.
   - `createDefaultConnectionsInspectorService()` compiles and caches `FLUXIQ_GLOBAL_MODEL_V0` together with domain-neutral sample L2 and L2.5 packs (covering all 6 node kinds, multiple layers, evidence grades, and counterexample/chunk lineage) and two scored `ContrastiveProofTree` records computed with `scoreCandidateRule()` so `/connections` opens immediately to a rich, statically verified symbolic model.
   - Wired `"./connections/inspector"` in `packages/fluxiq/package.json` and `"fluxiq/connections/inspector"` in `tsconfig.base.json`. Zero web/DOM vocabulary and zero LLM imports in `inspector-api/`.

2. **Next.js Read-Only API Routes (`apps/web/src/app/api/connections/`):**
   - `graph/route.ts`: `GET` returning filtered `InspectorGraphSnapshot` JSON (`search`, `layer`, `kind`, `grade`, `edgeKind`, and `min_<dim>`/`max_<dim>` query params).
   - `items/[itemId]/route.ts`: `GET` returning `InspectorItemDetailResponse` JSON (`detail`, `proofOccurrences`, `relatedNodes`, `verificationStatus`) or `404` when unknown.
   - `proofs/route.ts`: `GET` returning `{ proofTrees }`.
   - Added `apps/web/src/app/api/connections/tests/routes.test.ts` testing all three route handlers (including 200 and 404 cases).

3. **Web-Based Symbolic Model Debug Viewer (`apps/web/src/features/connections-inspector/` + `/connections` & `/connections/[itemId]`):**
   - `model/` (`types.ts`, `dimensions.ts`, `layout.ts`, `format.ts`, `index.ts`): pure deterministic Web Graph layered-radial layout with spring annealing, arbitrary 2D Multi-Dimensional Projection (`X-axis`, `Y-axis`, `Node Color`, `Node Size` across `layer`, `kind`, `evidenceGrade`, `degree`, `stratum`, `supportCount`, `distinctContextCount`, `specificity`, `logicalCounterexampleCount`), client snapshot filter, and structured rule/atom formatting.
   - `styles/inspector.css`: dark/light panel styling using exclusively shared FluxIQ design tokens (zero color literals or gradients; verified by `panel-tokens.test.ts`).
   - `components/` (1 PascalCase component per file, `"use client"`):
     - `ModelGraphCanvas.tsx`: interactive SVG canvas supporting `Web Graph` and `2D Dimension Projection` modes, zoom controls, edge/label toggles, hover tooltip, color legend, and direct clickable node links to `/connections/<encodedId>`.
     - `FilterToolbar.tsx`: search, view mode switch, layer/kind/grade/edge-kind toggles, numeric support/counterexample bounds, and reset.
     - `QuickInspectCard.tsx`: hover/pinned node quick summary card with direct link to the full item page.
     - `ProofTreePanel.tsx`: Contrastive Proof Tree Inspector showing winning rule, bindings, action, exact named `ScoreBreakdown` formula table, nested `DerivationStep` chain, and every contrastive runner-up with rejection reason, score delta, and failed clauses.
     - `ItemStructuredDefinition.tsx` & `ItemDetailView.tsx`: dedicated Fact/Concept/Lexicon/Rule/Chunk detail page with metadata, Static Verifier status, structured `WHEN/DO/EXPECT`/taxonomy/lexicon/chunk definitions, Multi-Dimensional Metrics & Provenance card, clickable Incoming & Outgoing Connections, and Proof Tree Occurrences.
     - `ConnectionsInspectorWorkspace.tsx`: top-level `/connections` workspace.
   - Server pages: `apps/web/src/app/(panel)/connections/page.tsx` and `apps/web/src/app/(panel)/connections/[itemId]/page.tsx`.
   - Unit & component tests: `apps/web/src/features/connections-inspector/tests/layout.test.ts` and `components.test.tsx`.

## Commands Run and Observed Results

- `pnpm --filter "@fluxiq/web^..." build` -> exit 0 (`contracts`, `sdk`, `fluxiq`, `ui-components` built cleanly).
- `pnpm --filter fluxiq exec vitest run src/runtime/connections/inspector-api` -> exit 0 (`1 passed (1)`, `4 passed (4)`).
- `pnpm --filter @fluxiq/web exec vitest run src/features/connections-inspector src/app/api/connections/tests/routes.test.ts src/tests/panel-tokens.test.ts` -> exit 0 (`4 passed (4)`, `13 passed (13)`).
- `node scripts/typecheck-changed.mjs` -> exit 0 (`typecheck-changed: 194 file(s) in 3 project(s), 0 error(s), 11.1 s`).
- `node scripts/structure-audit.mjs --rule web-vocabulary --rule module-reach --rule server-client-boundary --rule imports --rule bounds-register --rule package-exports --rule browser-imports` -> exit 0 (`structure-audit: passed (0 warning(s), 68 baselined).`).

## Not Verified

- Live Next.js dev server / interactive browser rendering of `/connections` and `/connections/[itemId]` (not started in this worker run; verified via `react-test-renderer`, `renderToStaticMarkup`, direct API route tests, and `server-client-boundary` audit).
- Full `pnpm --filter @fluxiq/web build` (Next.js production build) was not run.
- Note: the brief's validation command mentioned `--rule forbidden-imports`, which `scripts/structure-audit.mjs` reported as `unknown rule: forbidden-imports`; the actual rule implementing `forbiddenImports` is `--rule imports`, which was run and passed.

## Open Questions or Contradictions Found

- None. Note that panel navigation/preset visibility (if `/connections` should appear in the panel sidebar navigation menu) lives outside this brief's owned paths (`apps/web/src/app/(panel)/product/` / `panel-shell`) and can be wired by the lead if desired.
