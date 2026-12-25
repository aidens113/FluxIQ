# Real-Website Symbolic Chrome Lab Iteration Loop

Status: Active
Status detail: Iteration 1 live 12-website baseline and parallel Core + Web Extension symbolic audits running on `exp/connections` (`dev`/`main` untouched).
Created: 2026-12-25
Last updated: 2026-12-25
Owner: Senior supervisor agent
Scope: Continuous real-website Chrome Lab iteration loop testing the real FluxIQ Web Extension and Core's symbolic Connections Engine on messy live public websites (navigation + multi-column data extraction), feeding general root-cause improvements back into Core and Web Extension on `exp/connections`.
Paired document: none
Related: [AGENTS.md](../../AGENTS.md), [symbolic-connections-engine-plan.md](./symbolic-connections-engine-plan.md), [connections-scale-and-intelligence-plan.md](./connections-scale-and-intelligence-plan.md)

---

## Current State

- **Active Phase:** Iteration 0 (finishing MeritRouter Google AI Studio model-routing fix commit/push + launching real-website Chrome Lab baseline).
- **Goal:** Continuously iterate (`test on real live public websites with real FluxIQ Chrome Extension -> diagnose root-cause failures -> dispatch parallel Core + Extension + Research teams -> verify unit/typecheck/structure-audit -> re-test live on real websites -> commit & push to exp/connections`) to maximize symbolic intelligence, messy real-world web navigation, multi-column data extraction, pagination, filtering, sorting, drill-down, and L1/L2/L3 adaptation without ever hardcoding or cheating for a specific website.
- **Hard Rules:**
  - Never touch `dev` or `main` in either repo.
  - Real public websites ONLY for lab testing (read-only `acts: ["read"]`, zero write/sign-in/purchase). Never bypass CAPTCHAs or anti-bot walls; record any CAPTCHA-gated site honestly and exclude it from automated retries.
  - Always keep `recordings: true` and `offlineEngine: true` on every live test run.
  - Zero site-specific selectors, CSS classes, URLs, or domain hacks in Core or Web Extension. Every improvement must be general, structural, and root-cause.
  - Core-relevant gains go into Core (`D:\FluxIQ_Connections_Experimental`); web-environment/extension gains go into Web Extension (`D:\FluxIQWebExtension-Connections-Experimental`).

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
| 1 | 2026-12-25 | Real-Website Chrome Lab 12-site baseline + Core & Extension audits | **0/11 achieved** (`1/12` Cloudflare 403 `so-typescript-votes` skipped; `0` LLM calls; `p50=2648ms`, `osrs=151.7s`, `mdn=>300s`) | Built zero-cheat real-extension Chrome Lab (`real-web-lab.mjs`); pinpointed 5 P0 root causes: Goal Compiler miscompilation, Rust `decide_full_ir` ~O(N^2.15), `mintCachedNodeId` collision bug, false-positive `covering`/spinners, and `dismiss-modal-close` clicking skip-links | `real-web-lab.mjs` (ext) |
