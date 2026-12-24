# Worker Report: `p4-learning-induction`

## Outcome
Done

## What changed and why

1. **Explainable Rule Induction & Promotion (`packages/fluxiq/src/runtime/connections/learning/`):**
   - `types.ts`: Defined `ObservedTransitionSample`, `CounterexampleRecord`, `InductionCandidateResult`, `SpecializeRuleResult`, `DetourTriggerHypothesis`, `VerificationRecording`, `PromotionContradiction`, and `PromotionDecision`.
   - `fault-classifier.ts`: Implemented `classifyExecutionOutcome(sample)` and `recordExecutionSampleOutcome(rule, sample)` strictly separating transient environment faults (`transport_error`, `timeout`, `unsettled`, `lost_answer`, disconnect/channel faults -> increments `environmentFaultCount`, preserves `evidenceGrade` and guards without refuting) from clean executions producing an unexpected `StateDiff` (`logical_counterexample` -> increments `logicalCounterexampleCount` and feeds specialization).
   - `expectation-induction.ts` & `anti-unify.ts`: Implemented Plotkin's typed Least General Generalization (`induceTransitionRuleFromSamples`) over positive samples sharing one action:
     - Preserves common target/parent structural clauses (`offers_action`, constant exposed non-secret `node_attr` such as `role`, shared `phrase_concept`, `child_of` + common parent structure, shared view-level invariants).
     - Generalizes varying values matching `inputBindings` across all positives into typed `$var` bindings; drops volatile non-matching attributes.
     - Derives common `TransitionExpectation[]` (`context_changed`, `attr_changed`, `node_removed`, `node_added`, `data_returned`, novel view-level `fact` assertions) from `stateDiff`s and `afterObservations`.
     - Populates full `RuleProvenance` (`supportCount`, `distinctContextCount`, `supportIds`, `specificity`, `linguisticMatchStrength`, `logicalCounterexampleCount: 0`, `environmentFaultCount`) and derives fail-closed `safety` from `environment.actions[action]`.
   - `specialize.ts`: Implemented `specializeRuleFromCounterexample` comparing `beforeObservations`/`beforeFacts`/`targetAttributes` of positive samples vs. a logical counterexample to synthesize the minimal safe distinguishing `when` guard (positive invariant `expectedTruth: "true"`, explicit false `"false"`, or open-world K3 absence `"unknown"`), preserving support & counterexample lineage without blind refutation and extracting a `DetourTriggerHypothesis` when the counterexample detours to an unexpected context/state.
   - `replay-check.ts` & `promote.ts`: Implemented `evaluateAndPromoteRule` gating every candidate through `verifyKnowledgeBase` (Static Knowledge Verifier) and offline replay against all held-out `verificationRecordings` (supporting both `ObservedTransitionSample` sequences and raw `beforeView`/`afterView` `EnvironmentView` snapshots via `ingestEnvironmentView`, `runStratifiedInference`, and `evaluateConditionClauses`), rejecting immediately on static errors or contradictions and deterministically advancing grades (`hypothesis` -> `corroborated` -> `validated` -> `promoted`).
   - `index.ts`: Barrel exporting all public learning modules.
   - `tests/fixtures.ts`, `tests/learning.test.ts`, `tests/promotion.test.ts`: 8 unit tests verifying (a) 3-sample LGG induction + provenance + `$var` generalization, (b) 1 auth-redirect logical counterexample guard specialization + detour hypothesis, (c) transient transport fault isolation on `environmentFaultCount` without refutation, (d) held-out recording contradiction rejection + post-specialization promotion, plus lasting-action fail-closed safety, Static Verifier rejection, open-world absence-guard synthesis, and full `hypothesis -> corroborated -> validated -> promoted` progression.

2. **L2.5 SQLite Workspace Persistence (`packages/fluxiq/src/framework/persistence/automation/connections/`):**
   - `schema.ts`: Defined SQLite DDL (`CONNECTIONS_WORKSPACE_SCHEMA_STATEMENTS`) for `connections_workspace_rules`, `connections_workspace_facts`, `connections_workspace_lexicon`, and `connections_workspace_counterexamples` partitioned by `(project_id, environment_id)`.
   - `types.ts`: Defined store contracts compatible with raw `sqlite3.Database` and async SQL executors.
   - `store.ts`: Implemented `createConnectionsWorkspaceStore(db)` with Zod-validated round-trip `upsertRule`, `getRule`, `listRules`, `deleteRule`, `upsertFact`, `listFacts`, `upsertLexiconEntry`, `listLexiconEntries`, `recordCounterexample`, `listCounterexamples`, and `exportWorkspacePack({ projectId, environmentId }) -> KnowledgePack` (`layer: "l2_5_workspace"`, excluding `"refuted"` rules by default, validated via `knowledgePackSchema` with canonical SHA-256 `digest` via `computeKnowledgePackDigest`).
   - `index.ts`: Barrel exporting `types.ts`, `schema.ts`, and `store.ts`.
   - `tests/store.test.ts`: Marked with `// @fluxiq-test-group real-sql` in the leading comment block; opens `:memory:` `sqlite3.Database` and verifies scoped round-trip persistence, reload through a fresh store instance, `exportWorkspacePack` SHA-256 digest + `verifyKnowledgeBase` + `compileKnowledgeBase`, and rule deletion.

## Commands run and observed results

- `pnpm --filter fluxiq exec vitest run src/runtime/connections/learning`
  - Observed: `Test Files  2 passed (2)`, `Tests  8 passed (8)` (`learning.test.ts` 4 tests, `promotion.test.ts` 4 tests, 124 ms).
- `pnpm --filter fluxiq exec vitest run src/framework/persistence/automation/connections/tests/store.test.ts`
  - Observed: `Test Files  1 passed (1)`, `Tests  2 passed (2)` (24 ms).
- `node scripts/typecheck-changed.mjs`
  - Observed: `typecheck-changed: 227 file(s) in 3 project(s), 0 error(s), 11.6 s`.
- `node scripts/structure-audit.mjs --rule web-vocabulary --rule module-reach --rule bounds-register`
  - Observed: `structure-audit: passed (0 warning(s), 6 baselined).`
- `node scripts/structure-audit.mjs --rule web-vocabulary --rule module-reach --rule bounds-register --rule file-lines --rule imports --rule naming --rule test-placement --rule import-cycles`
  - Observed: `structure-audit: passed (239 warning(s), 222 baselined).` (0 errors across all checked rules).

## Not verified

- Full monorepo `pnpm test` and `pnpm build` were not run (outside bounded brief validation commands).
- Re-exporting `learning/` from `packages/fluxiq/src/runtime/connections/index.ts` or `connections/` from `packages/fluxiq/src/framework/persistence/automation/index.ts` was not done because both parent barrels are outside owned paths (`runtime/connections/index.ts` is explicitly in Must not touch).

## Open questions or contradictions found

- None. Note for supervisor integration: `packages/fluxiq/src/runtime/connections/index.ts` and `packages/fluxiq/src/framework/persistence/automation/index.ts` can re-export `./learning/index.ts` and `./connections/index.ts` respectively during Phase 4/5 integration.
