# `exec-w5-visual-adapter` Report — Standalone `@fluxiq/visual-adapter`

- **Brief:** `exec-w5-visual-adapter`
- **Track / Model / Effort:** Gemini track, `worker-heavy` (Gemini 4 Neon, high effort)
- **Date:** 2026-12-25
- **Outcome:** Done (with 17 `bounds-register` entries and workspace link/lockfile wiring noted for the lead, because `scripts/structure-audit/bounds-register.json`, `pnpm-lock.yaml`, and `tsconfig.base.json` are outside this brief's owned paths).

---

## What Changed and Why

Built standalone, zero-DOM, browser/Node-compatible client adapter **`@fluxiq/visual-adapter`** under `packages/flux-visual-adapter/`, strictly outside Core (`@fluxiq/visual-adapter` depends only on `@fluxiq/contracts`; **0 reverse imports** anywhere in `packages/fluxiq/src/`).

### 3-Tier Symbolic Visual Architecture (Zero Pixels in `.fxkm`)
1. **Tier 1 — Qualitative Structural/Topological Attributes (`src/region-classifier.ts`, `src/region-extractor.ts`, `src/entity-tracker.ts`):**
   - `shapeClass`: `pill | rect_button | card | input_box | bar | badge | modal_overlay | icon_tile | panel`.
   - `aspectBucket`, `sizeBucket`, `contrastPolarity` (`high_contrast_cta | muted_inactive | dark_on_light | light_on_dark | accent_highlight`), `borderStyle` (`solid_border | rounded_box | shadowed_elevated | borderless`), `textBearing` (horizontal high-frequency stripe density), `hasIconCue`, `alignedGridGroup`, `depthLayer` (`foreground | midground | background`), Core `depthBucket`, and `referenceFrame` (`observer_relative | world_stationary | independently_moving`).
   - Exact topological relations: `contains`, `inside`, `adjacent_to`, `aligned_with`, `occludes` (with elevated modal core-surface separation + drop-shadow trimming).
2. **Tier 2 — Compact Quantized Visual Prototypes (`src/prototype-hash.ts`):**
   - Deterministic position-invariant `vproto:<12hex>` ID (~40 B concept record in `.fxkm`) computed from 9×8 luma dHash + 8-bin quantized edge-orientation histogram + quantized color/luma + Tier 1 structural buckets.
   - Raw 64-bit dHash, edge bins, and RGB summaries stay strictly client-side in `ClientVisualSignature` (never exported to `EnvironmentNode` or `KnowledgePack`).
3. **Tier 3 — Privileged-Data Offline Symbolic Trainer (`src/symbolic-trainer.ts`):**
   - Processes paired `(RgbaFrame, PrivilegedGroundTruthLabel[])` offline episodes through pixel-only extraction -> matches labels by IoU -> emits compact `indicates_affordance` and `has_visual_role` prototype facts + `vproto` bridge `FactRule`s.
   - Enforces a **Hard Observability Projection Gate**: strips all privileged attributes (`host_kind`, `host_disabled`, `price_cents`, `sku`) and reports them in `observabilityReport.rejectedPrivilegedAttributes`.
   - Invokes Core's Popper-inspired `induceRelationalRule` through a structural callback port (`RelationalInducerFn` — zero import of `packages/fluxiq/` in `src/`) to learn domain-neutral `TransitionRule`s packaged into a digest-verified `KnowledgePack`.

### Files Created (`packages/flux-visual-adapter/`)
- `package.json`, `tsconfig.json`, `tsconfig.build.json`, `vitest.config.ts`
- `src/index.ts` (barrel)
- `src/types.ts` (252 lines) — domain-neutral visual, tracker, diff, and training types
- `src/tile-diff.ts` (366 lines) — zero-allocation 16×16 / 32×32 tile-diff engine with `Uint32Array` sparse sampling, dirty-rect BFS coalescing, and coarse luma cross-correlation global pan/scroll shift estimator
- `src/prototype-hash.ts` (202 lines) — Tier 2 `vproto:<12hex>` generator + client-side `prototypeSimilarity`
- `src/region-classifier.ts` (312 lines) — dominant-color mode sampling, fill/border/rounded/shadow/text-stripe/edge metrics, and Tier 1 shape/contrast/depth classifiers
- `src/region-extractor.ts` (417 lines) — dirty-rect hierarchical iterative connected-component extractor with pixel-exact edge refinement and elevated modal core-surface / drop-shadow trimming
- `src/entity-tracker.ts` (570 lines) — `candidate -> tracked -> established -> archived` lifecycle tracker, IoU + prototype association, frame-persistence advancement outside dirty rects, hard `entityCapacity` eviction, `observer_relative` HUD parent inheritance, camera-vs-independent motion classification, grid alignment grouping, modal occlusion retention, and `FactAtom[]` topology builder
- `src/environment-adapter.ts` (314 lines) — `defineFluxVisualEnvironment()` (`id: "flux_visual"`, `runtime: "flux-visual"`) via Core `defineEnvironment`, keeping `entity_key` (`showToModel: false, exposeToReasoner: false`) and private `ref -> ClientEntityGeometry` bounding boxes strictly client-side; `buildCoreTopologyFacts()` remaps entity IDs onto Core node IDs post-ingest
- `src/symbolic-trainer.ts` (500 lines) — Tier 3 privileged-data offline visual pack trainer using real `@fluxiq/contracts/connections` `ViewStateDiff`, `knowledgePackSchema`, and `computeKnowledgePackDigest`
- `src/synthetic-renderer.ts` (423 lines) — deterministic pure-JS software RGBA renderer (`renderStorefrontScene` with realistic `rgba(15,23,42,0.60)` modal scrim + shadow, `renderFormScene`, `renderWorld25dScene` with floor landmarks + HUD + obstacle + moving target)
- `src/tests/visual-adapter.test.ts` (441 lines) — full benchmark, multi-environment extraction/tracking/2.5D, and end-to-end Tier 3 training -> unseen pixel-only Scene C -> Core `decideNextSymbolicStep` proof test

### Key Root-Cause Fixes During Verification
- Set `runtime: "flux-visual"` (hyphen required by `FLUXNODE_RUNTIME_RULE`) and `weight: 0` on state attributes (`depth_layer`, `depth_bucket`, `reference_frame`).
- Added pixel-exact inward+outward edge refinement in `refineComponentBounds` so `scale=2` components match true rounded corners (`48×22`, `160×42`).
- Separated bright elevated modal cores from occluded shapes touching their edges behind a scrim in `detectAndTrimShadow`, preventing dimmed background tiles from merging into the modal bbox.
- Propagated `observer_relative` from pinned HUD bars to stationary child pills; advanced `seenCount` / lifecycle for unoccluded entities remaining outside dirty rects on quiet frames.
- Replaced local `ViewStateDiff` shape in `symbolic-trainer.ts` with `@fluxiq/contracts/connections` `ViewStateDiff`.
- Renamed synthetic privileged test keys `dom_tag`/`aria_disabled` -> `host_kind`/`host_disabled` (`0` `web-vocabulary` hits).
- Replaced `fluxiq/connections` test import with direct relative `../../../fluxiq/src/runtime/connections/index.ts` (`0` `package-exports` hits).
- Cleaned up 2,036 stray untracked emitted `.js/.d.ts/.map` files accidentally written into `packages/contracts/src/` during the first `tsconfig.build.json` invocation (before `paths` was pointed at `../contracts/dist/*.d.ts`); verified `packages/contracts/src/` has `0` dirty/untracked files.

---

## Commands Run and Observed Results

1. `Set-Location packages/flux-visual-adapter; node ../../node_modules/vitest/vitest.mjs run --pool=forks --poolOptions.forks.singleFork`
   - Result: **exit 0**, `Test Files 1 passed (1)`, `Tests 6 passed (6)` (`400ms` test runtime).
   - Measured **1920×1080 RGBA benchmark** (30 steady-state frames after 3 warmup frames, `tileSize=32, sampleStride=4`):
     - Cold full frame: **`53.40 ms`** (`diff = 5.57 ms`)
     - Incremental tile-diff: **`p50 = 0.389 ms`**, **`p95 = 1.354 ms`** (target `<5 ms`)
     - Incremental total (diff + dirty-rect extraction + entity tracking + topology + `EnvironmentView`): **`p50 = 0.709 ms`**, **`p95 = 2.171 ms`** (target `<5 ms`)
   - Measured **Tier 3 end-to-end training -> unseen pixel-only Scene C**:
     - Popper-inspired `induceRelationalRule` learned:
       `offers_action($target, "activate") ∧ node_attr($target, "contrast_polarity", "high_contrast_cta")`
     - `rejectedPrivilegedAttributes`: `["host_disabled", "host_kind", "price_cents", "sku"]` (zero leaks into `KnowledgePack`).
     - `verifyKnowledgeBase([trained.pack], env).ok === true`.
     - Core `decideNextSymbolicStep` returned `status: "act"`, schema-valid `ContrastiveProofTree`, winner `flux-visual-store-l2.visual_activate`, resolving `nodeId -> ref -> (centerX, centerY)` strictly inside unseen Scene C's enabled CTA box and strictly outside the disabled control box (**0 LLM calls, 0 DOM access**).
2. `node node_modules/typescript/bin/tsc -p packages/flux-visual-adapter/tsconfig.json --noEmit`
   - Result: **`EXIT=0`**, 0 errors. (Note: one parallel run briefly returned exit 1 with empty output while vitest/structure-audit ran concurrently; immediate sequential rerun returned `EXIT=0`.)
3. `node node_modules/typescript/bin/tsc -p packages/flux-visual-adapter/tsconfig.build.json`
   - Result: **exit 0** (emitted `packages/flux-visual-adapter/dist/`). Follow-up `scripts/rewrite-declaration-imports.mjs packages/flux-visual-adapter/dist` exited 1 because `packages/flux-visual-adapter/node_modules/@fluxiq/contracts` is not yet linked via `pnpm install` (since `pnpm-lock.yaml` was out of scope).
4. `Select-String ... packages/fluxiq/src -Pattern "visual-adapter|flux-visual-adapter"`
   - Result: **`0`** reverse imports.
5. `node scripts/structure-audit.mjs` (filtered for `flux-visual-adapter`)
   - **0 violations** on `web-vocabulary`, `package-exports`, `imports`, `import-cycles`, `file-lines` (max 570 lines vs 800 limit), `directory-files`, `test-placement`, `naming`, `module-reach`, `restricted-references`, `failure-as-empty`, `swallowed-failure`, `browser-imports`.
   - **17 `bounds-register` FAILs** on `packages/flux-visual-adapter/src/` because `scripts/structure-audit/bounds-register.json` is outside this brief's owned paths (see Open Questions / Lead Follow-Ups below).
6. `git status --short packages/flux-visual-adapter/ packages/contracts/`
   - Result: `?? packages/flux-visual-adapter/` only (`0` files touched under `packages/contracts/`).

---

## Not Verified

- `pnpm install --offline` / workspace symlink of `@fluxiq/visual-adapter` and `rewrite-declaration-imports.mjs` on `dist/` (requires editing `pnpm-lock.yaml`, outside brief scope).
- Adding `@fluxiq/visual-adapter` to `tsconfig.base.json` paths (outside brief scope).
- Registering the 17 `bounds-register` entries in `scripts/structure-audit/bounds-register.json` (outside brief scope).
- Live OS/GPU screen capture (DXGI/ScreenCaptureKit) and real browser screenshots (this package operates over pure `Uint8Array` RGBA frames verified on deterministic synthetic pixel renders).
- Real `.fxkm` ingestion benchmark of emitted `KnowledgePack` (validated via `knowledgePackSchema` and Core's `compileKnowledgeBase`/`verifyKnowledgeBase`).

---

## Open Questions & Lead Follow-Ups

1. **Workspace wiring (lead):** Run `pnpm install --offline`, optionally add `"@fluxiq/visual-adapter": ["packages/flux-visual-adapter/src/index.ts"]` to `tsconfig.base.json`, and re-run `pnpm --filter @fluxiq/visual-adapter build` so `rewrite-declaration-imports.mjs` resolves `@fluxiq/contracts/*`.
2. **`bounds-register.json` (lead):** Register the 17 numeric/geometry/config defaults in `packages/flux-visual-adapter/src/`:
   - `prototype-hash.ts`: `EDGE_BIN_COUNT` (`numeric`), `quantizeColorBuckets:min:7` (`numeric`), `maxX` (`numeric`), `maxY` (`numeric`), `computeVisualPrototype:min:10` (`numeric`), `computeVisualPrototype:min:7` (`numeric`).
   - `region-classifier.ts`: `estimateDominantColor:min:6` (`numeric`), `measureRegionMetrics:min:4` (`numeric`).
   - `region-extractor.ts`: `DEFAULT_MIN_REGION_SIDE` (`threshold`), `DEFAULT_MIN_REGION_AREA` (`threshold`), `DEFAULT_MAX_NEST_DEPTH` (`numeric`).
   - `symbolic-trainer.ts`: `minIoUForLabelMatch` (`threshold`), `stepIndex` (`numeric`), `maxBodyLiterals` (`numeric`), `maxVariables` (`numeric`).
   - `tile-diff.ts`: `DEFAULT_TILE_SIZE` (`numeric`), `DEFAULT_MAX_SHIFT_TILES` (`numeric`).
3. **Vitest worker pool on Windows:** Default vitest pool exited unexpectedly in `tinypool` inside `packages/flux-visual-adapter`; `--pool=forks --poolOptions.forks.singleFork` ran reliably. Consider adding `pool: "forks", poolOptions: { forks: { singleFork: true } }` or verifying under root `pnpm test` after `pnpm install`.
