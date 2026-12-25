# Iteration 2 — Core Wave 1: WS-0 (Contracts & FXKM Parity Gate) & WS-1 (Value Grounding & Unified WSD)

## Outcome

**Done** for all owned paths (`packages/contracts/src/connections/goals/*`, `packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/default-host.ts`, `packages/fluxiq/src/runtime/connections/grounding/*`). Zero edits outside owned paths, zero changes to `scripts/structure-audit/bounds-register.json`, and zero web vocabulary introduced.

Note: Adding `kind: "for_each"` to the `GoalSpec` union surfaces **4 downstream type errors** in files outside our owned paths (listed verbatim under **Downstream `for_each` Updates Required** below); those are expected follow-ups for WS-5/WS-6 and related runtime files. `@fluxiq/contracts` builds cleanly, `structure-audit` passes with 0 violations, and all targeted Vitest suites pass.

## What Changed and Why

### WS-0 — Contracts & FXKM Parity Gate
- [`packages/contracts/src/connections/goals/constraint.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/contracts/src/connections/goals/constraint.ts):
  - Added `GOAL_FILTER_VALUE_KINDS = ["number", "date", "duration", "text"]`, `goalFilterValueKindSchema`, and `GoalFilterValueKind`.
  - Extended `goalConstraintSchema` / `GoalConstraint` with optional `targetFields?: string[]`, `unit?: string`, and `valueKind?: GoalFilterValueKind`.
  - Exported `goalSelectionDirectionSchema` / `GoalSelectionDirection` for reuse in `ExtractionPolicy`.
- [`packages/contracts/src/connections/goals/filter.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/contracts/src/connections/goals/filter.ts) (new):
  - Added recursive `GoalFilterPredicate`, `GoalFilterExpr` (`and` | `or` | `not` | `predicate`), `goalFilterPredicateSchema`, and `goalFilterExprSchema` (strict Zod schemas with non-empty `exprs` and `targetFields`).
- [`packages/contracts/src/connections/goals/extraction-policy.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/contracts/src/connections/goals/extraction-policy.ts) (new):
  - Added `extractionSortSchema` / `ExtractionSort` (`{ field, direction, applyInEnvironment? }`) and `extractionPolicySchema` / `ExtractionPolicy` (`batchLimit`, `rowLimit`, `dedupeBy: string[] | "all"`, `preserveOrder`, `optionalFields`, `minFieldCoverage` in `[0, 1]`, `sourceHint`, `sort`).
- [`packages/contracts/src/connections/goals/goal-spec.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/contracts/src/connections/goals/goal-spec.ts):
  - Extended `ExtractDataGoalSpec` with optional `filter?: GoalFilterExpr` and `extraction?: ExtractionPolicy`.
  - Extended `SequenceGoalSpec` with optional `latchCompleted?: boolean`.
  - Added `ForEachGoalSpec` (`kind: "for_each"`, `source: ExtractDataGoalSpec`, `limit?: number`, `itemGoal: GoalSpec`, `returnToSource?: boolean`) to the `GoalSpec` discriminated union and `goalSpecSchema` (reusing `extractDataGoalSpecSchema`).
- [`packages/contracts/src/connections/goals/index.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/contracts/src/connections/goals/index.ts):
  - Re-exported `./filter.ts` and `./extraction-policy.ts`.
- [`packages/contracts/src/connections/goals/tests/goals.test.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/contracts/src/connections/goals/tests/goals.test.ts):
  - Added unit tests for recursive `GoalFilterExpr`, `ExtractionPolicy` bounds/validation, extended `extract_data`, latched `sequence`, and `for_each`.
- [`packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/default-host.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/default-host.ts):
  - Replaced `hasExtractDataFromPattern` with recursive `findGoalRustParityGap(goal)` in `findRustParityGap`, falling back cleanly to the TS reference planner for `for_each`, `extract_data.fromPattern`, `extract_data.filter`, any `extract_data.extraction.*` field (`batchLimit`, `rowLimit`, `dedupeBy`, `optionalFields`, `minFieldCoverage`, `sort`, `sourceHint`, `preserveOrder`), and `sequence` with `latchCompleted === true` (including nested inside `sequence` and `any_of`). Plain `sequence` goals without `latchCompleted: true` remain eligible for Rust FXKM so existing parity tests keep running on Rust.
  - Updated `collectGoalSeeds` to handle `any_of` explicitly and recurse into `source` and `itemGoal` for `for_each`.

### WS-1 — Real-World Value Grounding & Unified WSD
- [`packages/fluxiq/src/runtime/connections/grounding/duration.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/grounding/duration.ts) (new):
  - Added `extractDurationSpans` and `extractDurations` converting compound natural/compact durations (`127 hours 18 minutes` -> `458280`, `3d 4h 22m` -> `274920`, `2h30m` -> `9000`, `1 hour, 2 minutes and 3 seconds` -> `3723`) and colon forms (`04:22` -> `262`, `1:04:22` -> `3862`) to canonical seconds.
  - Splits greedily joined adjacent durations whenever unit rank stops strictly decreasing (fixing `"2h30m and 1 hour, 2 minutes and 3 seconds"`).
  - Excludes relative-time spans (`ago` / `from now`), uppercase standalone single-letter units (`1.2M`, `3D`), decimal/plus bare `m` (`1.2m`, `5m+`), bare `m` before metric nouns (`5m views`), 12-hour `AM`/`PM` times, and ISO date-time/timezone offsets.
  - Uses named constants (`SECONDS_PER_MINUTE`, etc.) to avoid false `bounds-register` hits on `min`/`mins` property keys.
- [`packages/fluxiq/src/runtime/connections/grounding/relative-time.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/grounding/relative-time.ts) (new):
  - Added `extractRelativeTimeSpans` and `extractRelativeTimes` converting `3 hours ago` (`-10800`), `2d ago` (`-172800`), `15 minutes ago` (`-900`), `an hour ago` (`-3600`), `yesterday` (`-86400`), `just now`/`right now` (`0`), `tomorrow` (`86400`), and `in 5 minutes` (`300`) to canonical delta seconds.
- [`packages/fluxiq/src/runtime/connections/grounding/metrics.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/grounding/metrics.ts) (new):
  - Added `parseFormattedNumber` supporting comma-separated numbers (`1,234`) and magnitude suffixes (`k`/`m`/`b`/`t`) with floating-point rounding cleanup (`1.15 * 1000` -> `1150`).
  - Added `extractAbbreviatedNumbers` (`12.4k` -> `12400`, `1.2M` -> `1200000`, `3.5B` -> `3500000000`, `2.1T` -> `2100000000000`) with collision guards against durations/relative times (`3d 4h 22m`, `15m ago`) and physical units (`1.2kg`, `5km`, `250ms`).
  - Added `extractMetrics` supporting both suffix (`<number> <unitNoun>`: `234 comments`, `56 points`, `1,234 stars`, `245 views`, `18 answers`, `42 upvotes`, `12.4k downloads`) and prefix (`<labelPrefix> [: = #]? <number>`: `lvl 75`, `level 99`, `rank 4`, `score: 88`) with lemmatized lowercase unit keys, stop-word/currency/date/time-unit exclusion, separator-prefix precedence over suffix (preventing `"4 score"` from stealing `"score: 88"` in `"rank 4 score: 88"`), and `(?!\s*[:=#])` on suffix nouns.
- [`packages/fluxiq/src/runtime/connections/grounding/values.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/grounding/values.ts):
  - Added and exported discriminated `TypedValue` union (`currency`, `rating`, `percent`, `count`, `metric`, `abbreviated_number`, `duration`, `relative_time`, `date`, `time`, `datetime`, `file_extension`) and extended `ExtractedValues` with `metrics`, `abbreviatedNumbers`, `durations`, `relativeTimes`, and `typedValues`.
  - Enabled abbreviated magnitude suffixes on currency amounts (`$1.2k` -> `1200 USD`, `EUR 2.5M` -> `2500000 EUR`) and counts/metrics.
  - Fixed star rating scale bug: updated `STAR_RATING_PATTERN` / `STAR_UNICODE_RATING_PATTERN` to accept commas without splitting `"1,234 stars"` into `"234 stars"`; expanded `UNIT_COUNT_PATTERN` (fixing unicode `★` boundary matching without `\b`) and skipped `star` counts `<= 5` so `4.5 stars` stays a rating while `1,234 stars`, `12.4k stars`, and `1,234 ★` become counts and metrics.
  - Excluded only 12-hour `AM`/`PM` times (not bare 24-hour `HH:MM`) from duration extraction so `"04:22"` produces `{ kind: "duration", seconds: 262 }` in `extractTypedValues("04:22")` while preserving `extractTimes`.
- [`packages/fluxiq/src/runtime/connections/grounding/ground-text.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/grounding/ground-text.ts):
  - Added optional `wsdContext?: LexiconMatchContext | undefined` on `GroundAttributeTextInput` and passed it to `matchLexicon` when present.
  - Emitted `parsed_metric`, `parsed_abbreviated_number`, `parsed_duration`, and `parsed_relative_time` `SymbolicObservation` records.
- [`packages/fluxiq/src/runtime/connections/grounding/index.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/grounding/index.ts):
  - Re-exported `./duration.ts`, `./relative-time.ts`, and `./metrics.ts`.
- [`packages/fluxiq/src/runtime/connections/grounding/tests/values.test.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/grounding/tests/values.test.ts) & [`ground-text.test.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/grounding/tests/ground-text.test.ts):
  - Added comprehensive tests covering 30 real-world value samples, star rating vs count split, duration splitting, relative times, abbreviated numbers, stop-word filtering, new observation predicates, and `wsdContext` disambiguation inside `groundAttributeText`.

## Downstream `for_each` Updates Required (Outside Owned Paths)

### Files failing `tsc --noEmit -p packages/fluxiq/tsconfig.build.json`
1. `packages/fluxiq/src/framework/persistence/automation/connections/model-db/slice-builder.ts:131` — `else` branch accesses `current.alternatives` on `AnyOfGoalSpec | ForEachGoalSpec`.
2. `packages/fluxiq/src/runtime/connections/chunking/generalize.ts:479-481` — falls through to `extract_data` and accesses `goal.fromPattern` and `goal.fields` on `ExtractDataGoalSpec | ForEachGoalSpec`.
3. `packages/fluxiq/src/runtime/connections/knowledge-base/in-memory-provider.ts:240` — `else` branch accesses `current.alternatives` on `AnyOfGoalSpec | ForEachGoalSpec`.
4. `packages/fluxiq/src/runtime/connections/planner/goal-check.ts:173, 187, 198, 201` — `else` branch accesses `goal.alternatives` on `AnyOfGoalSpec | ForEachGoalSpec` (with implicit `any` cascade on lines 187, 198).

### Non-error call sites to update alongside WS-5/WS-6
- `packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/symbolic-run.ts:528-532` — `stripNestedGoalSecrets` returns `goal` unchanged for `for_each` (should recurse into `source` and `itemGoal`).
- `packages/fluxiq/src/runtime/connections/chunking/generalize.ts:64-72` — `collectGoalInputBindings` skips `for_each`.
- `packages/fluxiq/src/runtime/connections/knowledge-gap/diagnose.ts:41-77` — `extractPrimaryGoalAtom` and `collectGoalPredicates` have no `case "for_each":`.
- `packages/fluxiq/src/runtime/connections/planner/gap-builder.ts:93-98` — returns `undefined` `goalAtom` for `for_each`.
- `packages/fluxiq/src/runtime/connections/planner/session.ts:360-425` — duplicate `groundAttributeTextWithWsd` can now delegate to/be replaced by `groundAttributeText({ ..., wsdContext })`.
- `packages/fluxiq/src/runtime/connections/adapter/driver.ts:44-52` — can now pass `wsdContext` into `groundAttributeText`.

## Commands Run and Observed Results

1. `pnpm --filter @fluxiq/contracts build` (first run) -> exit 1 (`goal-spec.ts` `TS2322`/`TS2345` because `extractDataGoalSpecSchema` had explicit `z.ZodType<ExtractDataGoalSpec>` annotation instead of `ZodObject`). Fixed by removing the annotation.
2. `pnpm --filter @fluxiq/contracts build` (after fix) -> exit 0 (`{"build-cache":"build","step":"contracts:build","reason":"no stamp; stored in the shared store (3237 file(s), 4879597 bytes)","ms":12122,"source":"command"}`).
3. `pnpm exec vitest run --pool=forks --poolOptions.forks.singleFork packages/contracts/src/connections/goals/tests/goals.test.ts packages/fluxiq/src/runtime/connections/grounding/tests/` (first run) -> exit 1 (2 failures / 48 tests: compound duration greedy join on `"2h30m and 1 hour, 2 minutes and 3 seconds"` and 24-hour `times` blocking `"04:22"` duration). Fixed both at root cause in `duration.ts` and `values.ts`.
4. `node scripts/structure-audit.mjs` (first run) -> exit 1 (4 `bounds-register` hits on `min: 60` / `mins: 60` in `duration.ts` and `relative-time.ts`). Fixed by extracting `SECONDS_PER_MINUTE` etc.
5. `pnpm exec vitest run --pool=forks --poolOptions.forks.singleFork packages/contracts/src/connections/goals/tests/goals.test.ts packages/fluxiq/src/runtime/connections/grounding/tests/` (after fixes) -> exit 0 (`Test Files 7 passed (7), Tests 48 passed (48), Duration 2.05s`).
6. `pnpm exec vitest run --pool=forks --poolOptions.forks.singleFork packages/contracts/src/fluxnode/spec/tests/goal-spec.test.ts` -> exit 0 (`Test Files 1 passed (1), Tests 4 passed (4), Duration 2.93s`).
7. `node scripts/structure-audit.mjs` (after fixes) -> exit 0 (`structure-audit: passed (616 warning(s), 1113 baselined).`).
8. `pnpm exec vitest run --pool=forks --poolOptions.forks.singleFork packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/tests/symbolic-run.test.ts` -> exit 0 (`Test Files 1 passed (1), Tests 7 passed (7), Duration 20.08s`).
9. `pnpm exec vitest run --pool=forks --poolOptions.forks.singleFork packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/tests/fluxnode-service-symbolic.test.ts` -> exit 0 (`Test Files 1 passed (1), Tests 5 passed (5), Duration 23.07s`).
   (Note: an earlier run of the full `symbolic/tests/` directory concurrently with `structure-audit` and `tsc` crashed V8 with `Unknown type: 65535`; re-running the test files sequentially passed cleanly.)
10. `node --max-old-space-size=4096 packages/fluxiq/node_modules/typescript/bin/tsc --noEmit -p packages/fluxiq/tsconfig.build.json` -> exit 1 with **0 errors in owned paths** and **9 errors across the 4 downstream files** listed above.
    (Note: running `tsc --noEmit -p packages/fluxiq/tsconfig.json` concurrently with other heavy tasks crashed V8 with a native stacktrace, so `tsconfig.build.json` was run solo to capture exact production errors.)
11. `git status --short` -> confirmed only owned paths modified/created (plus unrelated `working-memory/*` changes from parallel Lane B and existing docs changes).

## Not Verified

- Full `packages/fluxiq/tsconfig.json` (including test files) typecheck was not completed because Node crashed with V8 contention on the initial concurrent run; `tsconfig.build.json` ran solo and reported only the 4 downstream non-test files above. Test files outside owned paths that switch exhaustively on `GoalSpec` may also need updates when WS-5/WS-6 land.
- `packages/fluxiq` build (`pnpm --filter fluxiq build`) was not run because the 4 downstream files outside owned paths currently fail typechecking on `for_each`.
- Dedicated unit tests calling `findRustParityGap` directly with `filter`, `extraction.*`, `for_each`, and `latchCompleted: true` were not added because `findRustParityGap` is private in `default-host.ts` and `symbolic/tests/` is outside owned paths; existing Rust FXKM tests (`fluxnode-service-symbolic.test.ts`) were verified green.
- Full repo `pnpm test` and live Chrome Lab benchmarks were not run (out of scope for Wave 1 unit work).

## Open Questions or Contradictions Found

1. **Bare 24-hour clock times vs `MM:SS` durations:** On ambiguous input like `"14:30"` or `"04:22"`, `extractTypedValues` now emits both `{ kind: "time", isoTime: "14:30" }` and `{ kind: "duration", seconds: 870 }` (unless paired with `AM`/`PM`, ISO `T`, or timezone offset). Downstream callers (WS-5/WS-6) should select `kind: "duration"` vs `kind: "time"` using the column/field `valueKind` or attribute context.
2. **Rust FXKM parity fallback scope for `ExtractionPolicy`:** Beyond the brief's minimum list (`batchLimit`, `dedupeBy`, `optionalFields`), `findRustParityGap` also falls back to TS for `rowLimit`, `minFieldCoverage`, `sort`, `sourceHint`, and `preserveOrder` so Rust FXKM never silently ignores any declared `ExtractionPolicy` field.
3. **`latchCompleted` default:** Audit Section 4.2 proposes defaulting `latchCompleted` to `true` once WS-5/WS-6 implement latching. For Wave 1, `findRustParityGap` checks `goal.latchCompleted === true` so existing plain `sequence` tests continue exercising Rust FXKM until WS-5/WS-6 flip the default.
