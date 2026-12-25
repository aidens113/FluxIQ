# Real-Website Symbolic Chrome Lab Iteration Loop

Status: Active
Status detail: Machine handoff from unstable Windows host (`exp/connections` ONLY — `dev`/`main` untouched). Iterations 1–3 complete; Iteration 4 code written across Core & Web Extension and pushed as WIP on `exp/connections` for the takeover machine to build, verify, and run the live 12-website Chrome Lab.
Created: 2026-12-25
Last updated: 2026-12-25
Owner: Senior supervisor agent
Scope: Continuous real-website Chrome Lab iteration loop testing the real FluxIQ Web Extension and Core's symbolic Connections Engine on messy live public websites (navigation + multi-column data extraction), feeding general root-cause improvements back into Core and Web Extension on `exp/connections`.
Paired document: none
Related: [AGENTS.md](../../AGENTS.md), [symbolic-connections-engine-plan.md](./symbolic-connections-engine-plan.md), [connections-scale-and-intelligence-plan.md](./connections-scale-and-intelligence-plan.md)

---

## Current State

- **Active Phase:** Iteration 4 (code written across Core + Web Extension; interrupted mid-validation by host Windows machine crash/restart; pushed as WIP on `origin/exp/connections` in BOTH repos for another machine to take over).
- **Mission (User's Standing Instructions):**
  - Continuously iterate in a loop (`test real Chrome extension on 12 real live public websites -> diagnose root-cause failures -> dispatch parallel Core + Web Extension teams -> verify unit tests / typecheck / structure-audit / rebuild -> commit & push to exp/connections -> post a short Iteration Results Summary -> re-test live -> repeat`).
  - Maximize genuine, site-agnostic symbolic intelligence, real-world adaptation, messy navigation, search, sort, filtering, pagination, multi-column data extraction, drill-down, offline verification, and Attempt-2 replay.
  - **Hard Rules:**
    - **NEVER touch `dev` or `main` in either repo** — `exp/connections` ONLY!
    - **ZERO cheating / ZERO site-specific hacks:** no site names, URLs, CSS classes, XPaths, or pre-authored `GoalSpec`s in Core or Web Extension. Every improvement must be general, structural, and root-cause.
    - **Core stays 100% domain-neutral (`web-vocabulary` 0 violations) and zero-LLM inside `runtime/connections/` (`connections-zero-llm` 0 violations).**
    - **Real public websites ONLY** for lab testing (`acts: ["read"]`, zero write/sign-in/purchase). Never bypass CAPTCHAs or anti-bot walls — log `captcha_blocked` honestly and skip.
    - **ALWAYS keep `recordings: true` and `offlineEngine: true`** on every live test run.
    - **Between each iteration:** give the user a short plain-English summary of results and keep iterating.

---

## Takeover Handoff (New Machine — Start Here)

### 1. Repos & Branch (BOTH strictly on `exp/connections`)
- **FluxIQ Core:** `https://github.com/aidens113/FluxIQ` — branch `exp/connections`
- **FluxIQ Web Extension:** `https://github.com/aidens113/FluxIQWebExtension` — branch `exp/connections`
- **Important:** Generated `.fxkm` model binaries are gitignored and MUST be rebuilt locally on the new machine before running the live Chrome Lab:
  1. Core Rust native addon + Global L1 model:
     - `packages/fxkm/native/fxkm.<platform>.node` (build via `pnpm --filter @fluxiq/fxkm build` or `cargo build --release` inside `packages/fxkm` if switching OS/arch; Windows x64 binary is already committed/updated in repo if on win32-x64).
     - `.fluxiq/models/global-model.fxkm` — rebuild via `tools/knowledge-trainer/build-global-db-cli.ts` (or copy from old machine; ~34 MB, `229,169` facts, `141,403` lexicon, `106` rules).
  2. Web Extension L2 model + Chrome extension bundle:
     - Build Core libraries first: `pnpm --filter @fluxiq/contracts --filter @fluxiq/fxkm --filter fluxiq --filter @fluxiq/sdk --filter @fluxiq/client-gateway-websocket --filter @fluxiq/ui-components build`
     - Build Web Extension `domain`: `pnpm --filter @fluxiq-web-extension/domain build`
     - Rebuild `.fluxiq/models/env-web.fxkm`: `node domain/dist/connections/train-web-l2-cli.js --offline-only` (in Web Extension repo)
     - Build Chrome extension (`apps/extension/dist/chrome`): `pnpm --filter @fluxiq-web-extension/extension build` (or `node apps/extension/scripts/build-extension.mjs`)

### 2. Exact State of Iteration 4 WIP (Already Committed & Pushed on `exp/connections`)
Iteration 3 got **12 / 12 real-website human prompts compiling losslessly at `< 0.5 ms` and `0` LLM calls**, and fixed DOM capture/pagination/hover/headers in Web Extension (`14/14` domain tests, `102/102` extension tests). Launching the Iteration 3 live Chrome Lab immediately revealed **two root causes** that Iteration 4 was fixing when the old PC crashed:

1. **Iteration 4A — Core `inference/` Hash-Join Performance + `context_matches` + `default-host.ts` (ALL CODE WRITTEN, NEEDS VERIFICATION):**
   - **Problem found live:** Multi-stage `sequence` / `extract_data` goals fell back from Rust FXKM to TS `ts_reference`. Unindexed multi-literal joins in TS `runStratifiedInference` ran `~O(N^2.3)` (`93 ms` at 40 nodes -> `3,943 ms` at 200 nodes -> V8 heap OOM crash at 407 nodes on live HN). Also `default-host.ts` only passed outer `sequence.inputBindings` instead of the active subgoal's `inputBindings`.
   - **Files written (pushed as WIP in Core):**
     - `packages/fluxiq/src/runtime/connections/inference/fact-index.ts` (new variable-indexed fact lookup table)
     - `packages/fluxiq/src/runtime/connections/inference/{unify,forward-chain,text-match,assertions,builtins,types,index}.ts` (hash-join + selective clause ordering + domain-neutral `context_matches(key, query)` + `_`/`-` normalization in `matches_query`)
     - `packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/default-host.ts` (active subgoal `inputBindings` propagation + fallback caching, trimmed under 800 lines)
     - `packages/fluxiq/src/runtime/connections/inference/tests/context-match-and-perf.test.ts` (new perf & `context_matches` tests)
   - **Status:** Edits completed right before PC crash; **NOT yet compiled or tested**.

2. **Iteration 4B — Core Goal Compiler & Planner Canonical Contract Alignment (ALL CODE WRITTEN, PARTIALLY TESTED):**
   - **Problem found live:** Goal Compiler emitted `search_results_shown(true)` + `targetSection`/`targetQuery`, whereas L2 rules expected `view_state("search_results")` + `searchQuery` / `navCategory` / `sortOption` (and UI sort clauses on `arxiv`/`crates.io` were not emitted as latched `sequence` steps).
   - **Files written (pushed as WIP in Core):**
     - `packages/fluxiq/src/runtime/connections/goal-compiler/{multi-clause-compiler,clause-splitter,for-each-compiler,intent-patterns,parse-english-goal}.ts`
     - `packages/fluxiq/src/runtime/connections/planner/{resolve,candidate-eval,goal-check}.ts`
     - `packages/fluxiq/src/runtime/connections/goal-compiler/tests/{iter3-goal-compiler,multi-clause-goal-compiler}.test.ts` (both passed right before crash!)
     - `packages/fluxiq/src/runtime/connections/planner/tests/iter4-contract-alignment.test.ts` (new)
   - **Status:** Edits completed; vitest was interrupted mid-run by PC crash.

3. **Iteration 4C — Web Extension L2 View-State & Transition Rules (ALL CODE WRITTEN, NEEDS RE-TEST AGAINST REBUILT CORE):**
   - **Problem found live:** Real websites rarely print literal `"Search results"` text or put top nav bars in `<nav>` (e.g., HN uses `<table>`). Added site-agnostic URL/title/`h1`/`current`/`value` view-state completion detection using `context_matches` and generalized nav/search/sort rules + `"learn more"` negation.
   - **Files written (pushed as WIP in Web Extension):**
     - `domain/src/connections/web/rules/view-state-fact-rules.ts` (new)
     - `domain/src/connections/web/rules/{fact-rules,search-transition-rules,transition-rules}.ts`
     - `domain/src/connections/web/lexicon.ts`
     - `domain/src/connections/tests/web-l2-generalization.test.ts`
     - `scripts/connections/real-web-lab/extension-session.mjs` (added `try/catch` cleanup so Chrome context never leaks on startup timeout)
   - **Status:** Code written and `env-web.fxkm` built (`2a27ad91...`), needs re-test once Core `dist` with `context_matches` is built.

### 3. Exact First Steps on the Takeover Machine
1. Pull `origin/exp/connections` in BOTH repos (`FluxIQ` and `FluxIQWebExtension`).
2. **Verify & finish Iteration 4 in Core:**
   - Run `pnpm --filter fluxiq build` (and build other Core packages if needed so Web Extension `core-build.mjs` stamps are fresh).
   - Run Core tests:
     - `packages/fluxiq`: `node ../../scripts/vitest-groups.mjs --groups=parallel,real-sql src/runtime/connections/inference/tests/ src/runtime/connections/goal-compiler/tests/ src/runtime/connections/planner/tests/ src/runtime/connections/adapter/tests/ src/runtime/connections/knowledge-gap/tests/ src/framework/automation-service/service/fluxnode/symbolic/tests/`
   - Run `node scripts/structure-audit.mjs` and `node scripts/typecheck-changed.mjs` -> fix any Iteration 4 WIP compile/test/audit issues!
   - Rebuild `.fluxiq/models/global-model.fxkm` if missing on the new machine.
3. **Verify & finish Iteration 4 in Web Extension:**
   - Rebuild `domain` + `.fluxiq/models/env-web.fxkm` + Chrome extension `apps/extension/dist/chrome`.
   - Run `node domain/scripts/test-domain.mjs src/connections/tests/` (expect `14/14` pass!) and extension unit tests + `node scripts/structure-audit.mjs` (`0` violations).
4. **Commit & push verified Iteration 4 fixes to `origin/exp/connections` in BOTH repos.**
5. **Run the live 12-website Chrome Lab (`iter4.json`):**
   - `node scripts/connections/real-web-lab.mjs --fresh-flows --timeout-ms 45000 --json .fluxiq/real-web-lab/iter4.json`
   - Inspect EVERY task's actual extracted rows, columns, step traces, latencies, offline verification, and Attempt-2 replay!
   - Post the short **Iteration 4 Results Summary**, diagnose the next bottlenecks, launch Iteration 5 -> 6 -> ... and keep iterating!

### 4. Local-Only Notes (Not Pushed from Old Machine)
- **5 untouched Codex files remained local on the old PC** (`docs/working/global-knowledge-expansion-plan.md`, `docs/working/symbolic-connections-engine-plan.md`, `docs/working/connections-search-performance-plan.md`, `docs/working/connections-search-performance/`, `docs/working/symbolic-connections-engine-plan/reports/search-index-audit.md`) — intentionally NOT staged per git hygiene rules.
- **Note on `so-typescript-votes` & `pypi.org/search`:** Stack Overflow returned Cloudflare HTTP 403 (`cf_challenge_platform`); Team 3C also noted `pypi.org/search/?q=fastapi` may trigger a bot challenge. Always log `captcha_blocked` honestly and NEVER bypass.
- **Old PC had unstable V8/Windows memory crashes** (`3221225477` / `-2147483645` during parallel `tsc` / `structure-audit` / 3 concurrent subagents) — the new machine should run much more reliably.

---

## Real-Website Benchmark Suite (12 Live Public Websites)

| # | Task ID | Real Site | Hard Human Capabilities Tested |
| --- | --- | --- | --- |
| 1 | `hn-show-2pages` | `https://news.ycombinator.com/` | Nav link (`show`), 2-page pagination (`More`), numeric threshold filters (`points >= 20`, `comments >= 5`), multi-column table extraction (`title`, `points`, `comments`, `url`) |
| 2 | `hn-top-stories` | `https://news.ycombinator.com/` | Paired multi-row table layout (title row + subtext row!), column extraction (`title`, `points`, `author`, `comments`, `url`) |
| 3 | `wiki-apollo-missions` | `https://en.wikipedia.org/` | Search + article nav + messy HTML `<table>` with rowspans/citations + semantic row filtering (Moon-landing crewed missions) + columns (`mission`, `launchDate`, `crew`, `duration`) |
| 4 | `osrs-wiki-quests` | `https://oldschool.runescape.wiki/w/Quests/List` | Dense real-world gaming wiki table, multi-column extraction + filtering (`name`, `difficulty`, `length`, `questPoints`) |
| 5 | `arxiv-agents-2pages` | `https://arxiv.org/` | Search input + sort dropdown + 2-page pagination + text predicate filter (`web` or `browser`) + card extraction (`id`, `title`, `authors`, `submittedDate`) |
| 6 | `github-search-playwright` | `https://github.com/search?q=playwright+typescript&type=repositories` | Complex modern web app, repeating repo cards, numeric abbreviations (`12.4k`), columns (`repo`, `description`, `language`, `stars`) |
| 7 | `pypi-search-2pages` | `https://pypi.org/` | Search + 2-page pagination + package card extraction (`name`, `version`, `releaseDate`, `description`) |
| 8 | `crates-io-async` | `https://crates.io/` | Client-rendered SPA (Ember), search + sort + repeating cards (`name`, `version`, `downloads`, `description`) |
| 9 | `mdn-array-drilldown` | `https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array` | Messy doc hierarchy + top-N drill-down into linked pages + cross-page synthesis (`method`, `summary`, `url`) |
| 10 | `so-typescript-votes` | `https://stackoverflow.com/questions/tagged/typescript?tab=Votes` | Messy Q&A cards with stats blocks + tags + author (`title`, `votes`, `answers`, `views`, `tags`, `url`) |
| 11 | `openlibrary-search` | `https://openlibrary.org/` | Book search + pagination + messy metadata extraction (`title`, `author`, `firstPublished`, `editions`) |
| 12 | `lobsters-newest-2pages` | `https://lobste.rs/` | Tech link aggregator, nav + 2-page pagination + score filter (`title`, `score`, `comments`, `domain`, `tags`, `url`) |

## Work Ledger

| Iteration | Date | Scope | Live Real-Site Result | Key Structural Gains | Commits |
| --- | --- | --- | --- | --- | --- |
| 0 | 2026-12-25 | MeritRouter Google AI Studio saved-model & discovery fix | Pending live baseline | `caller-key-choice` keeps live-discovered models; `ModelRouterService` respects Settings default + `discoveredModels`; Google catalog updated to Gemini 3.5 | `09b161c8e`, `ba8ab65ba` |
| 1 | 2026-12-25 | Real-Website Chrome Lab 12-site baseline + Core & Extension audits | **0/11 achieved** (`1/12` Cloudflare 403 `so-typescript-votes` skipped; `0` LLM calls; `p50=2648ms`, `osrs=151.7s`, `mdn=>300s`) | Built zero-cheat real-extension Chrome Lab (`real-web-lab.mjs`); pinpointed 5 P0 root causes: Goal Compiler miscompilation, Rust `decide_full_ir` ~O(N^2.15), `mintCachedNodeId` collision bug, false-positive `covering`/spinners, and `dismiss-modal-close` clicking skip-links | `67fc5a648` (ext) |
| 2 | 2026-12-25 | 8 parallel Core + Rust FXKM + Web Extension workstreams | **0/11 achieved** (`1/12` Cloudflare 403 skipped; `0` LLM calls; `231` rows captured; **`p50=1.91ms`, `p95=2.96ms`** — 1,386x–4,375x speedup; full 12-site suite in **1m46s**, zero hangs; 9 blocked at `goal_compile`, 2 miscompiled) | Eliminated Rust `~O(N^2.15)` blow-up + `u16` wire overflow + `mintCachedNodeId` collisions; built structural WM (`runs-of`, `rowspan`/`colspan` grid), multi-column extraction engine, subgoal stack, grounded metrics/durations, O(N) XPath, clean overlay/spinner detection, upgraded L1 (`229,169` facts) & L2 (`env-web.fxkm`, `184` rules) | `84c6dea4b` (core), `67fc5a648` (ext) |
| 3 | 2026-12-25 | Goal Compiler generalization, Planner/Safe-Prober hardening, DOM capture & search-toggle L2 | **`12/12` real prompts compile at `<0.5ms`, `0` LLM calls**; `14/14` domain tests, `102/102` extension tests; live launch exposed `ts_reference` OOM at 407 nodes & Goal<->L2 predicate mismatch | Fixed all 12 real-site prompt compilations; fixed non-fatal `hover` + auth-wall zero-dispatch refusal + `"Learn more"` pagination (`explicitCoverageMore === false`); fixed `github` pagination noise (`24->2`), OSRS `Quest points` headers (177 rows), `crates.io` downloads, `arxiv`/`openlibrary` search-toggle L2 rules | `a05027dd5` (core), `bb44b050e` (ext) |
| 4 (WIP) | 2026-12-25 | TS `inference/` hash-join + `context_matches`, Goal<->L2 canonical contract alignment, L2 view-state completion rules | Pushed as WIP on `exp/connections` for machine takeover (host PC crashed mid-validation) | Added `fact-index.ts` hash-join + `context_matches` + active-subgoal `inputBindings` in `default-host.ts`; aligned `searchQuery`/`navCategory`/`sortOption` + `view_state("search_results"|"sorted_results")`; added `view-state-fact-rules.ts` & leak-proof `extension-session.mjs` | WIP commit on `exp/connections` (core + ext) |
