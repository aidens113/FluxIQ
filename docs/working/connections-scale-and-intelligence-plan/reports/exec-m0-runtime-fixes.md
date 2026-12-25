# Worker Report: `exec-m0-runtime-fixes`

## Outcome

Done

## What changed and why

1. **KB Fact `truth` support**
   - `packages/contracts/src/connections/facts/knowledge-fact.ts`: Imported `truthValueSchema` from `../truth/index.ts` and added optional `truth: truthValueSchema.optional()` to `knowledgeFactSchema` so existing facts omitting `truth` remain valid with default `"true"` semantics while explicit `"true" | "false" | "unknown"` values validate cleanly.
   - `packages/fluxiq/src/runtime/connections/inference/assertions.ts`: Updated `collectCandidateAssertions` for both `kbFacts` and `context.extraFacts` to propagate `const truth = fact.truth ?? "true";` into both the `CandidateAssertion.truth` and `derivationStep.truth` fields instead of hardcoding `"true"`.
   - `packages/contracts/src/connections/facts/tests/facts.test.ts`: Added unit tests verifying optional `truth` parsing (`undefined`, `"true"`, `"false"`, `"unknown"`) and rejection of invalid values.
   - `packages/fluxiq/src/runtime/connections/inference/tests/inference.test.ts`: Added unit tests verifying explicit `truth: "false"`, `truth: "unknown"`, and default-omitted `"true"` facts on both compiled KB facts and `extraFacts` propagate through `collectCandidateAssertions` and evaluate properly under Kleene strong K3 in `evaluateConditionClauses`.

2. **Safety monotonicity in `planner/action-spec.ts`**
   - `packages/fluxiq/src/runtime/connections/planner/action-spec.ts`: Added monotonic safety ordering (`SAFETY_RANK`: `read_only` = 0 < `reversible` = 1 < `lasting` = 2) and `maxSafetyLevel`, fixing `resolveEffectiveSafety` so learned `action_risk` facts can only maintain or raise safety and can never downgrade `declaredSafety` (for example, `declaredSafety: "reversible"` with `modelRisk.risk === "read_only"` now returns `"reversible"`). Also maps `modelRisk.risk === "lasting"` to `"lasting"`.
   - `packages/fluxiq/src/runtime/connections/planner/tests/action-spec.test.ts`: Added dedicated unit test suite covering all `declaredSafety` × `modelRisk` combinations, `requiresPermission: true`, `action_alias` indirection, and environment `lasting` overrides.

3. **Predicate mismatch in `knowledge-gap/diagnose.ts`**
   - `packages/fluxiq/src/runtime/connections/knowledge-gap/diagnose.ts`: Replaced `"parsed_price"` with `"parsed_currency"` in `GROUNDING_PREDICATES` to match `ground-text.ts` and `l1-rules.ts`.
   - `packages/fluxiq/src/runtime/connections/knowledge-gap/tests/diagnose.test.ts`: Added unit tests confirming missing `parsed_currency` is classified as `"missing_entity_grounding"` both in `precondition_unknown` runner-up conditions and in direct goal predicates.

4. **Currency-code extraction cache in `grounding/ground-text.ts`**
   - `packages/fluxiq/src/runtime/connections/grounding/ground-text.ts`: Added module-level `WeakMap<readonly ConceptLexiconEntry[], readonly string[]>` cache and exported `extractCurrencyCodes(lexicon)` (returning a frozen cached array) to avoid re-scanning the full lexicon on every attribute string in `groundAttributeText`.
   - `packages/fluxiq/src/runtime/connections/grounding/tests/ground-text.test.ts`: Added unit test using a read-counting `Proxy` and distinct lexicon arrays to verify `extractCurrencyCodes` scans each lexicon reference once, returns the cached array across repeated calls, isolates distinct lexicon references, and grounds `parsed_currency` accurately across repeated `groundAttributeText` calls.

## Commands run and observed results

- `pnpm --filter @fluxiq/contracts exec vitest run src/connections/facts/tests/facts.test.ts`
  - Observed: `Test Files 1 passed (1)`, `Tests 3 passed (3)` (`Duration 535ms`, exit code `0`).
- `pnpm --filter fluxiq exec vitest run src/runtime/connections/planner/tests/action-spec.test.ts src/runtime/connections/planner/tests/planner.test.ts src/runtime/connections/knowledge-gap/tests/diagnose.test.ts src/runtime/connections/knowledge-gap/tests/knowledge-gap.test.ts src/runtime/connections/grounding/tests/ground-text.test.ts src/runtime/connections/inference/tests/inference.test.ts`
  - Observed: `Test Files 6 passed (6)`, `Tests 26 passed (26)` (`Duration 3.70s`, exit code `0`).
- `node scripts/typecheck-changed.mjs`
  - Observed: `typecheck-changed: 327 file(s) in 5 project(s), 0 error(s), 18.2 s` (exit code `0`).
- `node scripts/structure-audit.mjs`
  - Observed: `structure-audit: 23 violation(s) across 2 rule(s)` (exit code `1`), all 23 pre-existing in `docs/working/connections-scale-and-intelligence-plan/reports/consultant-critique-and-roadmap-architect.md` (`[docs-links]`) and `docs/working/README.md` (`[working-docs]`); `0` violations and `0` warnings across all files touched by this brief (including zero `web-vocabulary` hits).

## Not verified

- Full monorepo `pnpm test` and `pnpm build` (outside targeted brief scope; other Wave 1 workers are executing concurrently in the workspace).
- Re-running `node scripts/structure-audit.mjs` after writing this report file (report uses backticked paths rather than relative markdown links).

## Open questions or contradictions found

- None for this brief's scope. Note for supervisor awareness: pre-existing `[docs-links]` violations in `consultant-critique-and-roadmap-architect.md` and stale `docs/working/README.md` currently cause `node scripts/structure-audit.mjs` to exit `1`.
