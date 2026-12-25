# Worker Report: `exec-m2-abstract-ir`

## Outcome
Done

## What Changed and Why

1. **Domain-neutral Abstract IR Contracts (`packages/contracts/src/connections/`):**
   - `recovery/` (`failure-kind.ts`, `retry-safety.ts`, `strategy.ts`, `policy.ts`, `index.ts`, `tests/recovery.test.ts`): Added `failureKindSchema` (11 canonical failure kinds), `retrySafetySchema` (`"safe" | "reconcile_first" | "never"`), `recoveryStrategySchema` (8 strategies), and pure `resolveRecoveryPolicy` enforcing the hard safety invariant (never auto-retry `lasting` or non-`safe` actions on `timeout`, `partial_completion`, or `unclassified_fault`, always routing strictly to `reconcile_state` or `escalate_to_person`).
   - `lifecycle/` (`state.ts`, `transition.ts`, `index.ts`, `tests/lifecycle.test.ts`): Added `lifecycleStateSchema` (11 canonical states), `TERMINAL_LIFECYCLE_STATES`, and `lifecycleTransitionSchema` with optional prerequisites, compensating action class, retry safety, idempotence, and terminal marker.
   - `spatial/` (`reference-frame.ts`, `node-agency.ts`, `qualitative.ts`, `vector.ts`, `extent.ts`, `index.ts`, `tests/spatial.test.ts`): Added `referenceFrameKindSchema`, `referenceFrameSchema`, `nodeAgencyKindSchema`, `qualitativeDirectionSchema`, `depthBucketSchema`, `distanceBucketSchema`, dimension-agnostic finite `spatialVectorSchema`, and dimension/bound-validated `spatialExtentSchema`.
   - `temporal/` (`metric-trend.ts`, `execution-mode.ts`, `index.ts`, `tests/temporal.test.ts`): Added `metricTrendSchema` and supervisory `actionExecutionModeSchema` (`instant`, `hold_ms`, `until_condition`, `step_toward`).
   - `scoring/calibration.ts`, `scoring/index.ts`, `scoring/tests/calibration.test.ts`: Added `calibrationStatsSchema` (`"beta_binomial" | "isotonic"`, sample-count > 0 refinement, ordered `[lowerBound90, pointEstimate, upperBound90]` refinement, optional `[0, 1]` `heldOutBrierScore`) kept strictly separate from ordinal `EvidenceGrade`.
   - `packages/contracts/src/connections/index.ts`: Re-exported `recovery`, `lifecycle`, `spatial`, and `temporal` barrels.
   - All schemas are pure browser-safe Zod contracts with zero pixel/web/DOM/game/robot-vendor vocabulary.

2. **Decoupled Planner Field Constraints (`packages/fluxiq/src/runtime/connections/planner/constraints.ts`):**
   - Removed hardcoded `if (field === "available")` and `if (field === "price")` branches in `resolveNodeFieldValue`.
   - Added generic declarative `field_projection(fieldName, derivedPredicate, argIndex, mode)` resolution (`resolveFieldProjections`, `FIELD_PROJECTION_MODES`, `DEFAULT_FIELD_PROJECTIONS`) supporting derived facts, `extraFacts`, and layered KB facts (`L3 > L2.5 > L2 > L1`) across `"truth" | "truth_or_phrase" | "number" | "string" | "boolean" | "literal"` modes, falling back cleanly to `DEFAULT_FIELD_PROJECTIONS` (`item_available` / `container_price`) when no declarative projection is defined.
   - Added focused unit tests in `packages/fluxiq/src/runtime/connections/planner/tests/constraints.test.ts` covering custom domain-neutral numeric/boolean/string projections, default L1 projections, and higher-layer declarative overrides.

## Commands Run and Observed Results

- `pnpm --filter @fluxiq/contracts exec vitest run src/connections` -> `Test Files 16 passed (16), Tests 39 passed (39)` (exit 0)
- `pnpm --filter fluxiq exec vitest run src/runtime/connections/planner/tests` -> `Test Files 4 passed (4), Tests 16 passed (16)` (including `constraints.test.ts` 3/3 and `phase1-benchmarks.test.ts` 6/6; exit 0)
- `node scripts/typecheck-changed.mjs` -> `typecheck-changed: 362 file(s) in 6 project(s), 0 error(s), 18.3 s` (exit 0)
- `node scripts/structure-audit.mjs` -> 0 failures, 0 warnings, and 0 `web-vocabulary` hits on all owned files (only unrelated repo-level `FAIL [working-docs] docs/working/README.md` outside owned paths)

## Not Verified

- Full workspace `pnpm test` and `pnpm build` (not requested by brief; targeted package tests, typecheck-changed, and structure-audit were run).

## Open Questions or Contradictions Found

- None. Note for supervisor: `docs/working/README.md` currently triggers `structure-audit` `[working-docs]` sync check (must not touch per brief).
