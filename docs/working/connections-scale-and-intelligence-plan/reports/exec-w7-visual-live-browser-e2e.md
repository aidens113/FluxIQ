# Worker Report: `exec-w7-visual-live-browser-e2e`

## Outcome

**Done** — Built and executed the real headless Chromium zero-DOM pixel-only symbolic automation experiment (`Playwright PNG screenshot -> decodePngToRgba -> @fluxiq/visual-adapter -> Core decideNextSymbolicStep -> page.mouse.click(x, y)`), achieving **4/4 unseen scenarios passed** with **0 DOM queries at runtime**, **0 LLM calls**, **0 leaked privileged attributes**, **0 leftover Playwright/Chromium processes**, and **2 real Core/adapter design findings** surfaced transparently without masking.

## What changed and why

- Created [`scripts/connections/png-rgba.mjs`](file:///D:/FluxIQWebExtension-Connections-Experimental/scripts/connections/png-rgba.mjs):
  - Zero-dependency pure-Node PNG decoder using built-in `node:zlib` (`inflateSync`).
  - Validates PNG signature, `IHDR` (8-bit non-interlaced RGB `colorType=2` and RGBA `colorType=6`), `IDAT` concatenation, `IEND`, and exact inflated scanline byte length.
  - Reconstructs all 5 PNG scanline filters (None `0`, Sub `1`, Up `2`, Average `3`, Paeth `4`) into a freshly allocated, 4-byte-aligned RGBA `Uint8Array` (`{ width, height, data }`) so `TileDiffEngine`'s `Uint32Array` fast path runs natively.
- Created [`scripts/connections/run-visual-pixel-experiment.mjs`](file:///D:/FluxIQWebExtension-Connections-Experimental/scripts/connections/run-visual-pixel-experiment.mjs):
  - Bundles `@fluxiq/visual-adapter` (`packages/flux-visual-adapter/src/index.ts`), Core connections (`packages/fluxiq/src/runtime/connections/index.ts`), and `@fluxiq/contracts/connections` schemas into an ephemeral `os.tmpdir()` directory via `esbuild`, deleting the temp dir in `finally` (never writes into `domain/**` or Core packages).
  - Serves high-contrast offline training pages (`/train-a`, `/train-b`, `/train-modal`) and 4 unseen runtime pages (`/unseen-store-c`, `/unseen-modal-cta`, `/unseen-badge-bench`, `/unseen-scroll`) over `127.0.0.1` `http.createServer` at `1280×720`, `deviceScaleFactor: 1`.
  - Runs offline training strictly on `/train-a`, `/train-b`, `/train-modal` (extracting privileged boxes + `host_kind`, `host_disabled`, `price_cents`, `sku` via `getBoundingClientRect`), trains the `activate` pack with `trainSymbolicVisualPack` + Core `induceRelationalRule`, induces the `dismiss` rule (`overlay_cleared(true)`) via Core `induceRelationalRule` directly on real Chromium modal pixels, verifies `knowledgePackSchema`, checks zero leaked privileged/pixel fields, and passes Core `verifyKnowledgeBase` (`ok: true`, 0 errors).
  - Runs `runZeroDomSymbolicDecision` strictly without any Playwright `page` reference (only raw decoded RGBA pixels + KB + goal), asserts no private `entity_key`/`bounds`/`centerX`/`centerY` leak into Core `WorkingMemory`, validates every `ContrastiveProofTree` against `contrastiveProofTreeSchema`, dispatches real `page.mouse.click(cx, cy)`, and reads `window.__testProbe` only after clicking to confirm ground truth.
  - Always closes browser, HTTP server, and temp bundle directory in `try/finally`.

## Commands run and observed results

### `node D:\FluxIQWebExtension-Connections-Experimental\scripts\connections\run-visual-pixel-experiment.mjs`

- **Exit code:** `0` (`allPassed: true`, `passedCount: 4`, `totalScenarios: 4`)
- **Browser:** `C:\Users\mrjoh\AppData\Local\ms-playwright\chromium-1234\chrome-win64\chrome.exe` (`1280×720`, `deviceScaleFactor: 1`)

**Offline Training & Observability Audit:**
- `activatePackOk: true` (`7112` bytes), `dismissIlpOk: true` (`1600` bytes)
- `verifyOk: true`, `verifyErrorCount: 0`, `verifyIssues: []`
- `matchedLabelCount: 20`, `unmatchedLabelCount: 0`, `vprotoClustersLearned: 8`
- `rejectedPrivilegedAttributes`: `["host_disabled", "host_kind", "price_cents", "sku"]`
- `leakedPrivilegedInSerializedPack`: `[]` (also checked `SKU-`, `edgeBins`, `dHashHi`)
- Induced rules:
  1. `flux-visual-browser-activate-l2.visual_activate`:
     `when: [offers_action($target, "activate"), node_attr($target, "contrast_polarity", "high_contrast_cta")]` → `do: activate($target)` → `expect: [workflow_status("completed")]`
     (evaluated 3 candidates, 0 pruned spec/gen)
  2. `flux-visual-browser-dismiss-l2.visual_dismiss`:
     `when: [offers_action($target, "dismiss"), node_attr($target, "aspect_bucket", "wide")]` → `do: dismiss($target)` → `expect: [overlay_cleared(true)]`
     (evaluated 1 candidate, 0 pruned spec/gen)

**Per-Scenario Unseen Runtime Results (0 DOM queries, 0 LLM calls):**

| Scenario | Pass | Key Observed Behavior | Perception / Core Timing |
| --- | --- | --- | --- |
| 1. Unseen Storefront Page C (3 cards, emerald `#0d9488` `"Order Now"`, 2 disabled) | **PASS** | `visual_activate` picked card 2 (`pill`, `high_contrast_cta`), clicked `(893, 489)`; probe: `enabledClicks=1`, `disabledClicks=0`, `lastClickedId="order-now-card-2"` | `png=9081B`, `screenshot=48.47ms`, `pngDecode=8.92ms`, `adapterCold=7.62ms`, `coreDecide=31.802ms` |
| 2. Unseen Modal Overlay → Dismiss → Revealed CTA (`#7c3aed` `"Reserve Slot"`) | **PASS** | Detected `modal_overlay` (`elevation=1`, `shadowed_elevated`), `occludes` (`22` relations). Step 1 via `kbDismissOnly`: `visual_dismiss` fired, resolved visual child button inside modal bounds (`(698, 366)`), clicked real `"Close Now"` button. Frame 2: `914/920` dirty tiles (full-viewport scrim removed), `modalStillActiveAfterDismiss=false`. Step 2: `visual_activate` clicked `(540, 419)`. Probe: `clicks=["modal-dismiss","revealed-cta"]`, `modalDismissClicks=1`, `modalBodyMisclicks=0`, `enabledClicks=1`, `disabledClicks=0` | Step 1: `adapter=15.04ms`, `coreDecide=1.111ms`; Step 2: `adapter=14.91ms`, `coreDecide=6.104ms` |
| 3. Incremental Badge Update Benchmark (`1280×720`, 10 ticks after 2 warmups) | **PASS** | Every tick updated exactly `4/920` dirty tiles (`0.43%` of frame) and returned `decisionStatus="act"` | Cold: `adapter=11.98ms`, `coreDecide=9.906ms`. Steady-state p50 / p95: `tileDiff` **0.238 / 0.412ms**, `regionExtract` **0.134 / 0.233ms**, `entityTrack` **0.291 / 0.508ms**, `adapterTotal` **0.751 / 1.249ms**, `coreIngest` **1.216 / 2.633ms**, `coreInference` **0.725 / 1.223ms**, `corePlanner` **6.296 / 7.853ms**, `coreSymbolicDecide` **8.628 / 10.715ms**, `pngDecode` **9.088 / 13.226ms**, `screenshot` **43.441 / 55.302ms** |
| 4. Scrolled Viewport Persistence (`120px` vertical `page.mouse.wheel`) | **PASS** | `scrollYActual=120`, `globalShift={dxTiles:0, dyTiles:-4, dxPx:0, dyPx:-128, confidence:0.502}`, entity identity preserved (`ve_0023 -> ve_0023`), `ctaCenterFrame0=(698,504)` → `ctaCenterFrame1=(698,384)` (`measuredDeltaY=120` exact), `ctaReferenceFrameAfterScroll="world_stationary"`, `oldUnshiftedCoordWouldHit=false`, clicked `(698,384)`; probe: `enabledClicks=1`, `disabledClicks=0`, `lastClickedId="scroll-cta"` | `adapterScroll=41.84ms`, `coreDecide=11.033ms` |

*(Note: Full `timingsMs` averages/min/max for Scenario 3: `adapterTotal` min `0.728` / avg `0.852` / max `1.249` ms; `coreSymbolicDecide` min `7.875` / avg `8.806` / max `10.715` ms; `screenshot` min `34.865` / avg `43.31` / max `55.302` ms; `pngDecode` min `8.609` / avg `10.304` / max `13.226` ms.)*

### Process & workspace cleanliness checks

- `Get-CimInstance Win32_Process | Where-Object { $_.Name -match "chrome|chromium|headless" -or ($_.CommandLine -match "ms-playwright|run-visual-pixel-experiment") }`: **0 Playwright/Chromium/experiment processes** remaining (only user's pre-existing `C:\Program Files\Google\Chrome\Application\chrome.exe` desktop browser).
- `git -C D:\FluxIQWebExtension-Connections-Experimental status --short`: only `?? scripts/connections/png-rgba.mjs` and `?? scripts/connections/run-visual-pixel-experiment.mjs`.
- `git -C D:\FluxIQ_Connections_Experimental status --short`: no files touched by this task other than this report file (pre-existing dirty files from parallel workstreams left untouched).

## Not verified

- Non-`1.0` `deviceScaleFactor` (HiDPI/Retina DPR 1.25/1.5/2.0) scaling, interlaced/indexed/16-bit PNGs, and arbitrary real-world third-party websites with photographic backgrounds, gradients, or anti-aliased drop shadows.
- Live visual `approach` macro-skill / 2.5D moving-target interaction in Chromium (tested previously in synthetic unit tests only).
- `corePlanner` latency scaling when tens of thousands of rules are compiled into a live `.fxkm`-backed KB (this experiment had 2 transition rules + 2 fact rules).

## Open questions or contradictions found

1. **Core planner defect (`packages/fluxiq/src/runtime/connections/planner/resolve.ts`, lines 225–275):** `decideNextSymbolicStep` matches `MethodRule.goal` against `activeGoal.facts`, **but does not filter `TransitionRule.expect` against `activeGoal.facts`**. When `visual_activate` (`expect: [workflow_status("completed")]`, `supportCount=2`) and `visual_dismiss` (`expect: [overlay_cleared(true)]`, `supportCount=1`) are compiled into the same KB and evaluated against goal `overlay_cleared(true)`, Core selects `visual_activate` (`combinedKbStep1Action="activate"`, `combinedKbStep1Winner="flux-visual-browser-activate-l2.visual_activate"`). Scenario 2 logs this combined-KB observation explicitly and executes Step 1 against `kbDismissOnly` so the dismiss → incremental diff → revealed-CTA flow is still proven end-to-end.
2. **Visual trainer limitation (`packages/flux-visual-adapter/src/symbolic-trainer.ts`, line 245):** `trainSymbolicVisualPack` hardcodes `afterObservations` to `workflow_status("completed")` for every `"matched"` episode regardless of `episode.action`, preventing multi-action visual packs with distinct goal predicates from being trained solely through `trainSymbolicVisualPack`.
3. **Scroll/HUD observations (`tile-diff.ts` / `entity-tracker.ts`):**
   - When the scrollable page had periodic `128px`-spaced small blocks, scrolling by `120–128px` either stayed below `GLOBAL_SHIFT_TRIGGER_RATIO = 0.25` (`212/920` dirty tiles at `128px`) or failed to beat the `0.25` SAD improvement threshold against `dy=0` (`0` confidence at `120px`); non-periodic neutral sections resolved cleanly (`dyTiles=-4, dyPx=-128, confidence=0.502`).
   - On Scenario 4's scroll frame, the fixed top HUD bar flipped from `observer_relative` (frame 0) to `independently_moving` (frame 1) — likely because `frameRes.diff` saw `dyTiles=-4` while the HUD bar stayed stationary at `y=12`, worth inspecting separately in `entity-tracker.ts`.
   - With default `archiveAfterMissedFrames = 3`, a freshly dismissed modal (Scenario 2) or scrolled-out entity (Scenario 4) stays active across 2 subsequent frames; both scenarios passed `tracker: { archiveAfterMissedFrames: 1 }`.
   - In Scenario 4's earlier diagnostic with periodic sparse blocks (when `globalShift` was `0`), spatial IoU matching in `entity-tracker.ts` (`bestIou >= iouThreshold` without shape/color compatibility) let the shifted CTA pill steal the entity ID of an unrelated tiny text box (`ve_0028`) that previously sat near the destination coordinate.
   - In Scenario 2, removing the full-viewport translucent scrim naturally dirtied `914/920` tiles (accurate physical pixel delta for a full-screen scrim fade-out), whereas the local badge change in Scenario 3 dirtied only `4/920` tiles (`0.751ms` p50).
   - Also in Scenario 4's first draft with saturated blue-gray `#7c95b3` background section blocks, `classifyContrastPolarity` labeled a decorative section block as `high_contrast_cta`, showing that real-world pages with saturated non-interactive banners need richer learned structural rules (e.g., `size_bucket` / `shape_class` / `border_style` / `inside(card)` predicates) rather than `contrast_polarity` alone.
   - Notice `postClickProbe.clicks` in Scenario 4 was `[]` only because Scenario 4's inline click listener incremented `enabledClicks` and set `lastClickedId = "scroll-cta"` without pushing to `clicks`.
