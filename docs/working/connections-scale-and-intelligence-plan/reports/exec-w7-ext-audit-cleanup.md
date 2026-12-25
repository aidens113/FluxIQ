# Worker Report: Extension `structure-audit` Cleanup (`exec-w7-ext-audit-cleanup`)

## Outcome

Done. All 16 `structure-audit` violations in `D:\FluxIQWebExtension-Connections-Experimental` owned by this brief are resolved cleanly with zero rule bypasses.

## What Changed and Why

1. **`[naming]` & `[file-lines]` in `domain/src/connections/`**:
   - Moved `web-l2-types.ts`, `web-l2-facts.ts`, `web-l2-lexicon.ts`, and `web-l2-pack.ts` into `domain/src/connections/web/` as `types.ts` (89 lines), `facts.ts` (124 lines), `lexicon.ts` (482 lines), and `pack.ts` (62 lines), with `domain/src/connections/web/index.ts` (19 lines) as barrel.
   - Split `web-l2-rules.ts` (1242 lines) into `domain/src/connections/web/rules/`: `rule-builders.ts` (130 lines), `fact-rules.ts` (462 lines), `transition-rules.ts` (615 lines), `method-rules.ts` (65 lines), and `index.ts` (14 lines), preserving exact rule ordering.
   - Removed the 5 old `domain/src/connections/web-l2-*.ts` files and updated barrel imports in `domain/src/connections/index.ts`, `mind2web-trainer.ts`, `observability-gate.ts`, and `train-web-l2-cli.ts`.

2. **`[file-lines]` in `scripts/connections/run-web-browser-experiment.mjs`**:
   - Extracted the 18 browser scenario definitions into `scripts/connections/exp-scenarios.mjs` (331 lines), reducing `scripts/connections/run-web-browser-experiment.mjs` from 841 lines to 509 lines.

3. **`[failure-as-empty]` & `[swallowed-failure]`**:
   - `domain/src/connections/mind2web-trainer.ts`:
     - `parseAttributesObject`: explicitly handles `SyntaxError` for malformed JSON in Mind2Web rows and rethrows all other errors.
     - Partial cache load: explicitly handles `SyntaxError` / `ENOENT` with log output and rethrows all other errors.
     - Partial cache `rm(...)` cleanup: ignores `ENOENT`, logs non-`ENOENT` cleanup failures, and documents best-effort cleanup.
   - `scripts/connections/run-web-browser-experiment.mjs`:
     - Documented genuine best-effort catches on optional `aria-busy` settle wait and post-navigation `data-fx-sym-target` cleanup.
     - Removed `.catch(() => "")` around `page.evaluate(() => document.body?.innerText ?? "")` in `assertOutcome` so evaluation failures propagate instead of masquerading as empty text.

4. **`[bounds-register]`**:
   - Removed the arbitrary 12-rule cap (`inducedCandidates.length >= 12`) in `domain/src/connections/mind2web-trainer.ts` (`extractWebL2KnowledgeFromMind2Web`) at its root instead of registering a cap on kept data.
   - Registered the 7 genuine HTTP retry/backoff/concurrency/page-size bounds for `domain/src/connections/mind2web-trainer.ts` and `main:slice:from:2` for `domain/src/connections/train-web-l2-cli.ts` in `scripts/structure-audit/bounds-register.json`.

5. **L1 `.fxkm` taxonomy alignment in tests/CLI**:
   - Updated `store.isSubtypeOf("mug", "object")` to `store.isSubtypeOf("mug", "container")` in `domain/src/connections/tests/web-symbolic-fluxnode.test.ts` and `domain/src/connections/train-web-l2-cli.ts` because Core's upgraded WordNet/Wikidata `global-model.fxkm` (179,319 symbols / 217,436 facts) maps `mug -> drinking_vessel -> vessel -> container -> instrumentality -> artifact -> physical_object` and disambiguates `object` as `object__00002684_n`.

## Commands Run and Observed Results

- `Set-Location D:\FluxIQWebExtension-Connections-Experimental; node scripts/structure-audit.mjs` -> 0 violations on all owned files; only 1 remaining violation repo-wide: `FAIL [file-lines] scripts/connections/run-visual-pixel-experiment.mjs: 1482 lines exceeds the 800-line limit` (owned by another active worker; must-not-touch).
- `Set-Location D:\FluxIQWebExtension-Connections-Experimental; pnpm --dir domain exec tsc --noEmit` -> exit 0, no diagnostics.
- `Set-Location D:\FluxIQWebExtension-Connections-Experimental; node domain/scripts/test-domain.mjs` -> exit 0, `tests 495, pass 495, fail 0`.
- `Set-Location D:\FluxIQWebExtension-Connections-Experimental; node scripts/connections/run-web-browser-experiment.mjs` -> exit 0, `total: 18, passed: 18, failed: 0, llmCallsTotal: 0, offlineVerified: 14, replayVerified: 14` (`packCounts: { facts: 141, lexicon: 48, rules: 97 }`).

## Not Verified

- `scripts/connections/run-visual-pixel-experiment.mjs` and `scripts/connections/png-rgba.mjs` were not touched or audited past checking they were untouched.
- Live network fetch of `osunlp/Mind2Web` via `train-web-l2-cli.ts` was not run (offline unit tests and cached dataset path in `run-web-browser-experiment.mjs` were verified).

## Open Questions or Contradictions Found

- None. Note that `structure-audit` will return exit 0 repo-wide once the parallel worker finishes splitting `scripts/connections/run-visual-pixel-experiment.mjs`.
