# Worker Report: upgrade-3d-web-viewer

## Outcome
Done

## What Changed and Why
Upgraded the Web-Based Symbolic Model Debug Viewer in `apps/web/src/features/connections-inspector/` from flat 2D dots to an interactive zero-dependency 3D perspective graph viewer with click-any-node & click-any-edge Discovery Drawer, plus a Plain-English Predicate Translator and collapsible Syntax & Predicate Guide:

1. **Pure TypeScript 3D Engine & Discovery Math (`model/`):**
   - `model/types.ts`, `model/visuals.ts`, `model/format.ts`, `model/layout.ts`: Added 3D scene/camera/projection/selection/neighborhood/hit-test types, distinct semantic node shapes (`hexagon`, `circle`, `diamond`, `rounded_square`, `triangle`, `octagon`), edge-kind color tokens, and `zDimension` on `ProjectionConfig`.
   - `model/layout-3d.ts`: Implemented **`3d_web` (3D Layered Constellation)** separating Knowledge Layers across Z-planes (`L1 Global`, `L2 Env`, `L2.5 Workspace`, `L3 Task`) with semantic kind rings and gentle in-plane edge cohesion, plus **`3d_axes` (3D Dimension Cube)** mapping any 3 chosen dimensions onto X/Y/Z inside a 12-edge wireframe bounding cube with axis titles & ticks.
   - `model/projection-3d.ts`: Pure TypeScript yaw/pitch rotation matrix, perspective projection, depth-cued opacity/scaling, and back-to-front painter Z-sorting.
   - `model/neighborhood.ts`: Implemented `computeNeighborhood(snapshot, focusNodeId, 1 | 2)` for 1-hop/2-hop ego-network spotlighting and `describeEdgeConnection(snapshot, edge)` for plain-English edge explanations + source/target metadata.
   - `model/hit-test-3d.ts`: Front-to-back projected 3D node hit-testing and screen-space point-to-segment projected 3D edge hit-testing.
   - `model/predicate-glossary.ts`: Plain-English translator (`translateAtomToEnglish`, `translateConditionClauseToEnglish`, `translateTruthAssertionToEnglish`, `translateActionSpecToEnglish`, `translateTransitionExpectationToEnglish`, `translateMethodStepToEnglish`) and `SYNTAX_GLOSSARY` + `PREDICATE_DICTIONARY` covering all core observation, derived-fact, taxonomy, and linguistic predicates.

2. **Interactive 3D Canvas, Discovery Drawer & Plain-English Views (`components/`, `styles/`):**
   - `components/ModelGraph3DCanvas.tsx`, `components/Graph3DControlsBar.tsx`, `components/Graph3DLegend.tsx`, `components/ShapeLegendGlyph.tsx`, `components/renderGraph3D.ts`, `components/canvasPrimitives.ts`: High-DPI HTML5 `<canvas>` supporting orbit drag, Shift/right-drag pan, wheel zoom, click node/edge selection, double-click node -> `/connections/[itemId]`, live hover tooltip, distinct shapes, glowing beams & directional arrowheads on edges, collision-avoiding pill-backed floating labels (`Smart labels` / `All labels` / `Focus only`), 1-hop/2-hop isolation, Auto-Orbit, Reset Camera, and shape/color/edge legends reading live FluxIQ CSS tokens.
   - `components/DiscoveryDrawer.tsx`: Replaces `QuickInspectCard` in the workspace with Node Discovery mode (badges, shape icon, metrics bars, 1-hop/2-hop depth toggle, clickable incoming/outgoing connections to jump focus or inspect edges, prominent `Open Full Fact Page ->` link), Edge Discovery mode (plain-English explanation, clickable Source & Target node cards with `Focus in 3D` and `Open Fact Page ->`), and Discovery Launchpad mode with collapsible Syntax & Predicate Guide.
   - `components/SymbolicClauseLine.tsx` & `components/SyntaxPredicateGuide.tsx`: Integrated into `ItemStructuredDefinition.tsx`, `ItemDetailView.tsx`, and `DiscoveryDrawer.tsx` so every symbolic atom/clause/action/expectation/step leads with a plain-English sentence above the subtle raw formula with hover/inline predicate dictionary definitions and a collapsible `?name:type` / K3 truth / predicate guide.
   - `components/FilterToolbar.tsx` & `components/ConnectionsInspectorWorkspace.tsx`: Defaulted to `3d_web` (`3D Constellation`), added `3D Dimension Cube` (`3d_axes`), kept `2D Dimension Projection` (`projection`) and `Contrastive Proof Trees` intact.
   - `styles/inspector.css`, `styles/inspector-graph.css`, `styles/inspector-glossary.css`: Split cleanly under 400 lines each using strictly FluxIQ CSS design tokens (zero color literals, zero gradients).

3. **Tests (`tests/`):**
   - Added `tests/layout-3d.test.ts` (5 tests covering 3D rotation/projection, Z-plane constellation, 3D axes cube + Z-sorting, 1-hop/2-hop neighborhoods + edge descriptions, front-to-back node & edge hit-testing).
   - Added `tests/predicate-glossary.test.ts` (3 tests covering plain-English translations, K3 truth clauses, actions/expectations/steps, syntax glossary, and core predicate dictionary).
   - Updated `tests/layout.test.ts` and `tests/components.test.tsx` to cover 3D Constellation default, 3D Cube X/Y/Z axis selection, Node & Edge Discovery modes, Plain-English translations, Syntax & Predicate Guide, 2D projection, ProofTreePanel, and ItemDetailView.

## Commands Run and Observed Results
- `pnpm --filter @fluxiq/contracts --filter fluxiq --filter @fluxiq/ui-components build` -> Exit 0 (required because sibling edits to `packages/fluxiq/src/runtime/connections/global-model/trained-v1.json` left Core `dist/` stale for `@fluxiq/web` vitest).
- `pnpm --filter @fluxiq/web exec vitest run src/features/connections-inspector src/app/api/connections/tests/routes.test.ts src/tests/panel-tokens.test.ts` -> Exit 0: `6 passed (6)`, `21 passed (21)` (`panel-tokens.test.ts`, `predicate-glossary.test.ts`, `routes.test.ts`, `layout-3d.test.ts`, `layout.test.ts`, `components.test.tsx`).
- `node scripts/typecheck-changed.mjs` -> Exit 0: `typecheck-changed: 273 file(s) in 5 project(s), 0 error(s), 16.8 s`.
- `node scripts/structure-audit.mjs --rule bounds-register --rule server-client-boundary --rule imports --rule file-lines` -> 0 warnings and 0 failures across all files in `apps/web/src/features/connections-inspector/**` (the single reported FAIL is `tools/knowledge-trainer/dataset-assembly/schema-org.ts: 828 lines`, outside owned paths).

## Not Verified
- Live interactive browser rendering (pointer drag/zoom/double-click at 60fps in a real Chromium window) was not run by this worker; unit tests verified projection math, hit-testing, theme token compliance, and React component interactions.

## Open Questions or Contradictions Found
- None in owned paths. Note that `tools/knowledge-trainer/dataset-assembly/schema-org.ts` currently exceeds the 800-line `[file-lines]` audit limit (828 lines), owned outside this brief (`tools/` must not touch).
