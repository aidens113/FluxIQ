# Execution Report — W11 Deep Mind2Web Miner & Safe Web Exploration

## Outcome
Done. All tasks executed cleanly inside `D:\FluxIQWebExtension-Connections-Experimental` with 0 forbidden edits, 0 structure-audit violations, 0 Core Static Verifier errors/warnings, 497/497 domain tests passed, 18/18 browser experiment scenarios passed (0 LLM calls), 6/6 hard human E2E scenarios passed (0 LLM calls), and 0 leftover Playwright Chromium processes.

## What Changed and Why

1. **Deep Mind2Web Miner (`domain/src/connections/mind2web-miner.ts`, new, 657 lines):**
   - **Tag/role/inputType rescue (`mapMind2WebKind`):** Rescued unmapped HTML/ARIA tags (`label`, `img`, `td`, `th`, `tr`, `h1`–`h6`, `link`, `p`, `i`, `path`, `circle`, `use`, `option`, `tab`, `menuitem`, `switch`, `listitem`, `gridcell`, `listbox`, `textbox`, `summary`, `dt`, `generic`) and `input[type=search/email/password/tel/number/url/date/checkbox/radio/submit/button/image]`, raising coverage from **7,017/7,775 (90.3%) → 7,751/7,775 (99.7%)** (only 24 custom tags remain unmapped).
   - **Uncapped bigrams & trigrams:** Removed the arbitrary 40-bigram cap and unbroken step-chain drops caused by unmapped tags; mines ALL qualifying bigrams (**40 → 112**) and trigrams (**0 → 247**) across `>= 3` distinct websites (`count >= 4`).
   - **Task-verb & slot alignment mining:** Mines all 1,009 `confirmed_task` strings into site-agnostic `web_task_verb_action_prior` (**161** facts) and value-in-task preposition/shape `web_task_slot_alignment` (**35** facts).
   - **Cross-site UI phrase mining:** Removed the 32-char/4-word phrase ceiling and expanded `MIND2WEB_PHRASE_CONCEPT_MAP` (38 semantic UI concepts); requires `>= 3` distinct websites and filters website/brand slugs and calendar/geo/sports noise, emitting **109** `web_cross_site_phrase` facts and **59** extracted `ConceptLexiconEntry` entries (**12 → 59**).
   - **Contrastive Rule Induction via Core `induceRelationalRule`:** Runs Core's real `induceRelationalRule` over strictly exposed `WEB_SHOWN_ATTRIBUTES` (`kind` and grounded `phrase_concept`, 0 leaks) using both real HF `neg_candidates` (when cached/fetched) and cross-action contrasts, emitting deduplicated stratum-0 `FactRule`s (`web_observed_affordance` and `web_contrast_affordance`) to avoid planner hijacking since Core evaluates `TransitionRule`s without goal-relevance filtering.
   - **Structure-audit cleanliness:** Removed arbitrary `PHRASE_CHAR_CEILING`/`PHRASE_WORD_CEILING`, inline `maxBodyLiterals`/`maxVariables`, and packed statements so `structure-audit.mjs` reports 0 violations.

2. **Trainer & CLI (`domain/src/connections/mind2web-trainer.ts`, `domain/src/connections/train-web-l2-cli.ts`):**
   - Kept `extractWebL2KnowledgeFromMind2Web(dataset, options?)` synchronous and backward-compatible with `run-web-browser-experiment.mjs` and `hard-human-e2e.mjs`.
   - Added `fetchOrLoadMind2WebContrasts` and optional `--fetch-contrasts` (`--contrast-tasks`) flag, caching compact structural contrast pairs (raw HTML stripped, no arbitrary `negsPerStep` default cap) at `.fluxiq/datasets/mind2web-cc-by-4/contrast-sample.json` (605.1 KB: 60 tasks, 32 websites, 455 steps, **336,269 raw `neg_candidates` processed**).
   - Automatically loads cached `contrast-sample.json` in `--offline-only` mode when present, and loads Core's `induceRelationalRule` dynamically via `loadCoreConnectionsRuntime`.

3. **Safe Active Exploration (`domain/src/environment/actions.ts`):**
   - Marked strictly safe, non-lasting, read-only/preview actions (`read`, `read_list`, `wait_for_text`, `hover`, `scroll`) with `explorable: true`.
   - Kept `click`, `type`, `clear`, `select`, `check`, `upload`, `keypress`, `next_page`, `navigate`, `back`, `tab`, `dialog`, `download` strictly fail-closed (no `explorable: true`).

4. **Types, Barrels & Tests:**
   - Updated `domain/src/connections/web/types.ts`, `domain/src/connections/web/index.ts`, `domain/src/connections/index.ts`.
   - Updated `domain/src/connections/tests/web-symbolic-fluxnode.test.ts` (734 lines) to test rescued tags, uncapped bigrams/trigrams, task-verb priors, slot alignment, cross-site phrases, Core `induceRelationalRule` contrastive induction with `neg_candidates`, and `webEnvironment` `explorable` flags.

## Before → After (`env-web.fxkm` & `env-web.report.json`)

| Metric | Before | After | Delta |
| --- | ---: | ---: | ---: |
| `env-web.fxkm` size (bytes) | 238,048 | 508,384 | +270,336 (2.1×) |
| Symbols | 208 | 397 | +189 |
| Total L2 Facts | 141 | 780 | +639 (5.5×) |
| Extracted Mind2Web Facts | 65 | 704 | +639 (10.8×) |
| Total L2 Lexicon | 48 | 95 | +47 (2.0×) |
| Extracted Mind2Web Lexicon | 12 | 59 | +47 (4.9×) |
| Total L2 Rules (`fact` / `transition` / `method`) | 97 (58 / 35 / 4) | 148 (109 / 35 / 4) | +51 fact rules |
| Accepted Mind2Web Induced Rules | 7 | 58 | +51 (**8.3×**) |
| Observability Gate Rejected Rules | 0 | 0 | 0 leaks |
| Core Static Verifier | `ok: true` (0e, 0w) | `ok: true` (0e, 0w) | Clean |
| Rescued Actions | 7,017 / 7,775 (90.3%) | 7,751 / 7,775 (99.7%) | +734 |
| Bigrams / Trigrams | 40 / 0 | 112 / 247 | Uncapped |
| Task Verb Priors / Slot Alignments | 0 / 0 | 161 / 35 | New |
| Cross-Site UI Phrases | 0 | 109 | New |
| ILP Contrast Groups (`realNegSteps` / `crossAction`) | N/A | 94 (455 / 15) | 58 induced, 36 dedup, 0 rejected |

### Layered L1+L2 Lookup Medians (`env-web.report.json`, 100 iterations)
- `layered.lookupLexiconByTokens(cookie+checkout)`: p50 **0.2731 ms** (avg 0.3426 ms, p95 0.5291 ms, 44 hits)
- `layered.isSubtypeOf(3 checks L1+L2)`: p50 **0.0024 ms** (avg 0.0029 ms, p95 0.0028 ms, 3 hits)
- `layered.lookupRulesByTriggers(web actions)`: p50 **0.1118 ms** (avg 0.1239 ms, p95 0.1996 ms, 34 hits)
- `layered.lookupFacts(risk+afford+ngrams+verb)`: p50 **0.2089 ms** (avg 0.2299 ms, p95 0.3998 ms, 52 hits)

## Commands Run and Observed Results
- `node domain/.test-build-scratch/train-web-l2-cli.mjs --fetch-contrasts --contrast-tasks 60` -> exit 0; fetched 12/12 batches (455 steps, 336,269 raw `neg_candidates`, 32 sites) into `contrast-sample.json` (605.1 KB); `ok: true (0 errors, 0 warnings)`.
- `node domain/.test-build-scratch/train-web-l2-cli.mjs --offline-only` (final code) -> exit 0; `facts: 780`, `lexicon: 95`, `rules: 148`, `acceptedInducedRules: 58`, `verification: { ok: true, errorCount: 0, warningCount: 0 }`, `observabilityGap.rejectedRuleCount: 0`, `fileSizeBytes: 508384`.
- `Set-Location D:\FluxIQWebExtension-Connections-Experimental; node scripts/structure-audit.mjs` -> exit 0; `structure-audit: passed (207 warning(s), 482 baselined).` (0 violations).
- `Set-Location D:\FluxIQWebExtension-Connections-Experimental; node domain/scripts/test-domain.mjs` -> exit 0; `tests 497`, `pass 497`, `fail 0` (29.3s).
- `Set-Location D:\FluxIQWebExtension-Connections-Experimental; node scripts/connections/run-web-browser-experiment.mjs` -> exit 0; `total: 18, passed: 18, failed: 0, llmCallsTotal: 0, offlineVerified: 14, replayVerified: 14` (`packCounts: { facts: 780, lexicon: 95, rules: 111 }` — synchronous fallback without `induceRelationalRule`).
- `Set-Location D:\FluxIQWebExtension-Connections-Experimental; node scripts/connections/hard-human-e2e.mjs` -> exit 0; `total: 6, passed: 6, failed: 0, llmCallsTotal: 0`, `layersMounted: 2`, `probeHits: 12`, `forbiddenTokenHits: []`.
- `Get-Process | Where-Object { $_.Path -match "ms-playwright|chromium" }` -> empty (0 leftover Playwright Chromium processes; only regular `C:\Program Files\Google\Chrome\Application\chrome.exe` remained).
- `git -C D:\FluxIQWebExtension-Connections-Experimental status --short` -> only owned files modified/added (`scripts/run-fluxiq-web.mjs` was pre-existing dirty and untouched).

## Not Verified
- Full 1,009-task `neg_candidates` fetch (cached a spread 60-task / 32-site / 336,269-raw-neg sample to keep fetch fast; full stream works via `--fetch-contrasts --contrast-tasks 1009`).
- Core `safe-prober.ts` passing `{ list: nodeId }` for `read_list` or `{ text }` for `wait_for_text` (not modified because `packages/` is outside owned paths).
- Upstream `run-web-browser-experiment.mjs` and `hard-human-e2e.mjs` calling `induceRelationalRule` directly (they remain synchronous callers using the 21 rescued fallback affordances; `env-web.fxkm` holds all 58 Core ILP-verified rules).
- `domain` full `pnpm check` / `pnpm build` (not listed in brief acceptance checks; `test-domain.mjs` compiles and runs all 497 domain tests via esbuild/node).

## Open Questions or Contradictions Found
1. Core's `isSafeExplorableCall` (`packages/fluxiq/src/runtime/connections/knowledge-gap/safe-prober.ts`) validates probe payloads as `{ target: nodeId }` or `{}`, so `read_list` (`{ list }`), `wait_for_text` (`{ text }`), and `scroll` (`{ direction }`) are now accurately flagged `explorable: true` on `webEnvironment`, while only `read` and `hover` currently satisfy `isSafeExplorableCall`'s payload shape.
2. Induced Mind2Web rules are stored as stratum-0 `FactRule`s rather than `TransitionRule`s because Core's planner currently matches `TransitionRule`s without goal-relevance filtering (audit finding #4).
3. `rawCandidateGap` continues to report 13/19 raw Mind2Web DOM attributes rejected (`classNames`, `elementId`, `label`, `role`, plus 8 undeclared attributes) because `mind2web-trainer.ts` audits raw DOM keys directly while `mind2web-miner.ts` folds `role → kind` and projects strictly through `WEB_SHOWN_ATTRIBUTES`.
