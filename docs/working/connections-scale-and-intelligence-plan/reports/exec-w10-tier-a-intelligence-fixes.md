# Exec W10: Tier A Core Symbolic Intelligence Fixes

## Outcome
Done. All five Tier A symbolic intelligence bugs identified in `research-w9-symbolic-intelligence-audit.md` are fixed at their root cause, with targeted unit and integration tests passing and zero `typecheck-changed` or `structure-audit` failures.

## What changed and why

1. **VerbNet 3.4 parser (`tools/knowledge-trainer/full-global/verbnet-frames.ts`, `tools/knowledge-trainer/full-global/tests/verbnet-frames.test.ts`):**
   - Preserved `bool="!"` negation by prefixing `!` onto predicate names in `action_frame_semantics`, `action_frame_precondition`, and `action_frame_effect` (keeping existing predicate arity unchanged).
   - Replaced legacy-only `start(E)/during(E)/end(E)` regex matching with a frame-level timeline resolver supporting both legacy phase syntax and VerbNet 3.4 indexed subevents (`e1`, `e2`, `ë3`, `e4`, ...): NFD-normalizes event args, detects extended process diaeresis (`\u0308`), uses forward `cause(src, dst)` edges so causing actions (`src`) stay `during` and caused results (`dst`) become `end` (preventing false preconditions on 2-event causal frames), marks `cause`/`co-temporal` meta-predicates `unspecified`, and trims whitespace in arg values (`"Theme "` → `"Theme"`).
   - **Bonus root-cause bug caught against real VerbNet 3.4 XML:** `<VNSUBCLASS>` nodes sit inside `<SUBCLASSES>` wrappers, so `childrenNamed(node, "VNSUBCLASS")` dropped all 280 subclasses and 575 frames. Fixed to `childrenNamed(childNamed(node, "SUBCLASSES") ?? node, "VNSUBCLASS")`.
   - Added read-only `readCachedVerbNetArchive(cacheDir?)` (avoids creating `.tmp` directories or tripping `shared-temp-root` in tests) and added tests for synthetic VerbNet 3.4 `e1/e2/ë3/e4` + `bool="!"` XML plus the real cached `verbnet-3.4.zip`.
   - **Measured real cached VerbNet 3.4 yield:**
     - Classes: `329 → 609`, frames: `1,028 → 1,602`, members: `4,797 → 6,740`, semantic predicates: `4,502 → 6,743` (`filteredFacts: 24` unchanged).
     - `action_frame_precondition`: **`0 → 1,080`** (`571` negated).
     - `action_frame_effect`: **`0 → 1,460`** (`162` negated).
     - Negated `action_frame_semantics`: **`0 → 1,002`** (all 1,002 `bool="!"` `<PRED>` tags in VerbNet 3.4 preserved).

2. **CamelCase / PascalCase / identifier splitting (`packages/fluxiq/src/runtime/connections/grounding/normalize.ts`, `tests/normalize.test.ts`):**
   - Added module-level `CAMEL_BOUNDARY_PATTERN` (`/([a-z0-9])([A-Z])/g`), `ACRONYM_BOUNDARY_PATTERN` (`/([A-Z]+)([A-Z](?:[a-z]{2,}|[a-rt-z](?![a-z])|s[a-z]))/g`), and `SNAKE_SEPARATOR_PATTERN` (`/_+/g`) in `normalizeText`.
   - Splits `firstName`, `FirstName`, `addToCart`, `userID`, `HTTPServer`, `XMLHttpRequest`, `parseHTMLString`, and `in_stock` cleanly while preserving acronyms (`USD`, `API`, `URL`) and plural acronyms (`APIs`, `URLs`, `IDs`) as well as existing hyphen handling (`Add—Item` → `add-item`). `tokenizeText` continues splitting kebab-case (`out-of-stock` → `["out", "of", "stock"]`).

3. **Negation clause boundary (`packages/fluxiq/src/runtime/connections/grounding/negation.ts`, `tests/negation.test.ts`):**
   - Added `"and"` to `CLAUSE_BREAKER_TOKENS` alongside `"but"`, `"yet"`, `"however"`, `"although"`, `"except"`, `"otherwise"`, `"though"` (with `,`, `;`, `.`, `!`, `?`, `:` already splitting clauses).
   - `"not in stock and blue"` now negates indices `[1, 2]` only (not `blue`); `"neither red nor blue"` and `"neither available nor in stock"` keep negating both sides via `nor`. `"or"` was intentionally left out so `"not A or B"` keeps negating both.

4. **Natural-language date & time extraction (`packages/fluxiq/src/runtime/connections/grounding/values.ts`, `tests/values.test.ts`):**
   - Added module-level cached regexes (zero runtime `new RegExp` compilation) for `MONTH_DAY_DATE_PATTERN` (`March 15, 2026`, `Mar 15`, `April 5th`), `DAY_MONTH_DATE_PATTERN` (`15 Mar 2026`, `15th of March, 2026`), `SLASH_DATE_PATTERN` (`03/15/2026` strict `MM/DD/YYYY`), `TIME_12H_PATTERN` (`10:30 AM`, `2:45pm`, `5pm`, `2:45:10 p.m.`), and `TIME_24H_PATTERN` (`14:30`, `09:05:12`, excluding `T09:30:15`, offsets `-07:00`, and invalid meridiem pairings like `13:30 PM`).
   - Exported `extractDates`, `extractTimes`, `ParsedTimeValue`, and `ExtractDatesOptions`, and added `times` to `ExtractedValues` while keeping `extractIsoDates` strictly ISO-only.
   - Year-less dates use optional `options.referenceYear` when provided, or deterministic `year: 0` with ISO month-day `--MM-DD` (never calling `new Date()` clock). Strict calendar (`Date.UTC` round-trip, `1000..9999`) and clock (`0..23`, `0..59`, 12-hour `1..12`) bounds reject invalid inputs (`Feb 29, 2026`, `Feb 30, 2026`, `13/45/2026`, `15/03/2026`, `May 2026`, `25:00`, `14:60`, `0:30 AM`, `13:30 PM`).
   - Added a `globalThis.RegExp` Proxy test confirming zero runtime regex compilation.

5. **Wire `LexiconMatchContext` WSD into `planner/session.ts` (`packages/fluxiq/src/runtime/connections/planner/session.ts`, `planner/tests/session-wsd.test.ts`):**
   - Stayed strictly inside owned paths (leaving unowned `ground-text.ts` and `working-memory/types.ts` untouched) by computing per-node `LexiconMatchContext` inside `executeSingleSessionStep` via `buildNodeWsdContextMap` (using `environmentViewWithoutSecrets` and `mintDeterministicNodeId` in exact `ingestEnvironmentView` traversal order so `nodeId`s match 1:1 and zero secret/hidden attributes leak).
   - Context includes exposed node `role` (or `kind` fallback), node `offeredActions`, `attribute` name, and tree-scoped `coOccurringConcepts` (self + sibling + ancestor tokens and Pass-1 top-per-phrase lexicon concepts + `view.context` tokens/concepts), preventing cross-container sense bleed on views containing conflicting senses of the same word.
   - Replaced the uncontextualized `groundAttributeText` call with `groundAttributeTextWithWsd`, emitting identical observation schemas/IDs via `analyzeText`, `extractCurrencyCodes`, `extractTypedValues`, and `matchLexicon(text, lexicon, wsdContext)` (zero double-matching). Pass-1 avoids `maxSensesPerSpan` so no unregistered numeric cap is introduced.
   - Added `planner/tests/session-wsd.test.ts` verifying inside `runSymbolicBenchmarkLoop` that `"Order"` resolves to `place_order` vs `sort_order` and `"Charge"` resolves to `billing_charge` vs `battery_charge` by container context while suppressing noisy WordNet entries placed ahead of curated senses.

## Commands run and observed results
- `pnpm exec vitest run tools/knowledge-trainer/full-global/tests/verbnet-frames.test.ts packages/fluxiq/src/runtime/connections/grounding/tests/ packages/fluxiq/src/runtime/connections/planner/tests/ packages/fluxiq/src/runtime/connections/working-memory/tests/`
  - Final run: exit 0 — `Test Files  16 passed (16)`, `Tests  75 passed (75)`, `Duration  18.83s`.
- `node scripts/typecheck-changed.mjs`
  - First run after initial edits: exit 0 — `typecheck-changed: 449 file(s) in 7 project(s), 0 error(s), 28.6 s`.
  - After final audit fixes: one transient crash exited `-1073741819` (`0xC0000005`, no output) while vitest/structure-audit ran concurrently; solo re-run: exit 0 — `typecheck-changed: 449 file(s) in 7 project(s), 0 error(s), 22.1 s`.
- `node scripts/structure-audit.mjs`
  - First run caught 6 FAILs (`bounds-register` on `MIN_CALENDAR_YEAR`/`MAX_CALENDAR_YEAR`/`MAX_HOUR_24`/`MAX_MINUTE_OR_SECOND` in `values.ts` and `maxSensesPerSpan` in `planner/session.ts`; `shared-temp-root` on `.tmp` path literal in `verbnet-frames.test.ts`). Fixed all 6 cleanly without modifying `bounds-register.json`.
  - Final run: exit 0 — `structure-audit: passed (595 warning(s), 1113 baselined).`
- `pnpm exec tsx -` (one-off read-only script against `.tmp/knowledge-trainer-cache/verbnet-3.4.zip`): reported `classes: 609`, `frames: 1602`, `members: 6740`, `semanticPredicates: 6743`, `filteredFacts: 24`, `action_frame_precondition: 1080` (`571` negated), `action_frame_effect: 1460` (`162` negated), `semantics byPhase: unspecified 2307, start 1080, during 1896, end 1460`, `negSem: 1002`.

## Not verified
- Rebuilding `.fluxiq/models/global-model.fxkm` with the fixed VerbNet 3.4 parser (outside owned paths / not requested in this brief).
- Full `pnpm check` or tests outside the four targeted suites (e.g., `goal-compiler`, `ground-text` emitting new `parsed_time` observations).
- Downstream `FluxIQWebExtension-Connections-Experimental` tests.

## Open questions or follow-ups
- `ground-text.ts` is not yet emitting `parsed_time` observations for `values.times`, and `GroundAttributeTextInput` / `GroundTextInput` (`working-memory/types.ts`) do not yet accept an optional `wsdContext?: LexiconMatchContext`. Promoting that optional parameter would let non-session callers of `ingestEnvironmentView` reuse WSD without re-walking the view.
- `verbnet-frames.ts` now extracts 2,540 real preconditions/effects (plus 2,241 previously dropped subclass predicates); `global-model.fxkm` should be rebuilt in the next model-build step so runtime packs receive them.
- `verbnet-frames.ts` reports `1,602` frames vs `1,603` raw `<FRAME>` tags in the zip (1 frame differs — likely missing or empty `<SEMANTICS>`/`<VNCLASS>`, not investigated).
- `values.ts` intentionally rejects ambiguous/non-US slash dates like `15/03/2026` under strict `MM/DD/YYYY` bounds.
- `negation.ts` does not yet change `values.ts` to tag extracted values with polarity (`"not over $50"`), and `lexicon-match.ts` still checks `negatedIndices.has(span.startIndex)` (outside owned paths).
