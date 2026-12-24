# Worker Report: p3-knowledge-gap-teacher

## Outcome
Done

## What Changed and Why
Implemented `packages/fluxiq/src/runtime/connections/knowledge-gap/` for Phase 3 (open-world `KnowledgeGap` diagnosis, offline-recording lookup, fail-closed safe probing, injected Teacher-LLM-on-Gap bridge, and `waiting_for_person` pause fallback) with zero LLM/model-provider imports and zero web/DOM vocabulary:

- `packages/fluxiq/src/runtime/connections/knowledge-gap/types.ts`: Defined `KnowledgeGapTeacherPort`, strictly ref-free/secret-free `KnowledgeGapTeacherRequest`, `KnowledgeGapTeacherProposal`, `KnowledgeGapPersonQuestion`, `KnowledgeGapResolution`, and input/match types for diagnosis, recording lookup, and safe probing.
- `packages/fluxiq/src/runtime/connections/knowledge-gap/diagnose.ts`: Implemented `diagnoseKnowledgeGap` classifying all 5 `KnowledgeGapKind` values (`missing_entity_grounding`, `unknown_action_effect`, `missing_decomposition`, `unexpected_transition`, `precondition_blocked`), populating `missingConditions`, `candidateRuleIds`, `candidateNodeIds`, `observedDiff`, and `recoverableBySafeProbe`, strictly conforming to `knowledgeGapSchema`.
- `packages/fluxiq/src/runtime/connections/knowledge-gap/recording-lookup.ts`: Implemented `findActionInRecordings` searching past `SymbolicFluxNodeTraceRecording[]` first ($0.00, 0 live actions) for clean advancing steps matching exact `stateSignature` (tier 1) or exposed node attributes (tier 2), skipping errored/non-advancing recordings and remapping live Core `nodeId`s.
- `packages/fluxiq/src/runtime/connections/knowledge-gap/safe-prober.ts`: Implemented fail-closed `selectSafeProbeCandidate`, `isSafeExplorableCall`, and `buildSafeProbeKey`. Only selects untried declared actions where `explorable === true`, `lasting === undefined`, `consequences === undefined`, `environment.lastingAct` does not flag the call, and action params validate without unprovided free-form arguments; prefers read-only (`returns: "data"`) probes first and returns `undefined` when exhausted.
- `packages/fluxiq/src/runtime/connections/knowledge-gap/teacher-bridge.ts`: Implemented `resolveKnowledgeGap`, `buildKnowledgeGapTeacherRequest`, and `buildPersonQuestion` enforcing the deterministic escalation order (`offline_recording` -> `safe_probe` -> `teacher` when `teacherOnGap === "auto"` and `teacherPort` supplied -> `waiting_for_person`). Strips raw `ref`, secret attributes, and `showToModel: false` attributes from teacher requests, strictly validates proposals against `environment.actions` + live `workingMemory` + Zod parameter schemas, derives `safety` (including dynamic `lastingAct`) so callers still run resolved actions through `repeatGuard` and `authorizeSymbolicAction`, and pauses cleanly without calling `teacherPort` when `teacherOnGap === "off"`.
- `packages/fluxiq/src/runtime/connections/knowledge-gap/index.ts`: Directory barrel re-exporting all module exports.
- `packages/fluxiq/src/runtime/connections/knowledge-gap/tests/{probe-fixture,diagnose.test,knowledge-gap.test}.ts`: Unit tests covering all 5 `KnowledgeGapKind` classifications (`knowledgeGapSchema` validated), offline-recording recovery (`stateSignature` + exposed node attributes), fail-closed safe-probe refusal on lasting/unannotated/consequences/dynamic-lasting/missing-param actions, safe probing and escalation on `explorable: true` non-lasting actions, scripted teacher recovery on an unexpected auth detour with strict ref/secret/`showToModel: false` stripping + `repeatGuard`/`authorizeSymbolicAction` compatibility + invalid proposal rejection, lasting-action permission enforcement on teacher proposals, and `teacherOnGap: "off"` `waiting_for_person` pause.

## Commands Run and Observed Results
- `pnpm --filter fluxiq exec vitest run src/runtime/connections/knowledge-gap`
  - Observed: `Test Files 2 passed (2)`, `Tests 7 passed (7)` (`diagnose.test.ts` 1 test, `knowledge-gap.test.ts` 6 tests; 191ms).
- `node scripts/typecheck-changed.mjs`
  - Observed: `typecheck-changed: 222 file(s) in 3 project(s), 3 error(s), 11.9 s` — **0 errors in `packages/fluxiq/src/runtime/connections/knowledge-gap/**`**. All 3 errors are in `src/runtime/connections/learning/{anti-unify,specialize}.ts` (owned by parallel worker `p4-learning-induction`, in our Must-not-touch paths).
- `node scripts/structure-audit.mjs --rule web-vocabulary --rule module-reach --rule bounds-register`
  - Observed: `structure-audit: passed (0 warning(s), 6 baselined).`
- `node scripts/structure-audit.mjs --rule file-lines --rule test-placement`
  - Observed: **0 violations and 0 warnings in `packages/fluxiq/src/runtime/connections/knowledge-gap/**`** (4 unrelated `file-lines` violations in parallel workers' `chunking/` and `learning/` files).

## Not Verified
- Integration wiring into `packages/fluxiq/src/runtime/connections/index.ts` and `packages/fluxiq/src/runtime/connections/adapter/` (explicitly in Must-not-touch for this brief; ready for lead integration).
- Full repo `typecheck-changed` exit 0 once parallel worker `p4-learning-induction` resolves its 3 `JsonPrimitive` errors in `runtime/connections/learning/`.

## Open Questions or Contradictions Found
None.
