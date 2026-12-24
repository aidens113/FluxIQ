# Worker Report: p6-sdk-knowledge-api

## Outcome
Done

## What Changed and Why
Implemented `@fluxiq/sdk`'s browser-safe Client Knowledge Pack & Teacher-LLM Fine-Tuning API under `packages/sdk/src/knowledge/` and re-exported it from both `@fluxiq/sdk` (`packages/sdk/src/index.ts`) and `@fluxiq/sdk/client` (`packages/sdk/src/client.ts`):

- `packages/sdk/src/knowledge/types.ts`: Defined `KnowledgePackDraft`, `KnowledgePackDiff` (+ `KnowledgePackSectionDiff`, `KnowledgePackUpdatedEntry`, `KnowledgePackDiffSummary`), `KnowledgeFineTuneExample`, `KnowledgeFineTuneTrace` (+ `KnowledgeFineTuneTraceStep`), `KnowledgeTeacherRequest`, `KnowledgeTeacherProposal`, `KnowledgeTeacherPort`, `KnowledgePackVerifierPort` (+ `KnowledgePackVerificationIssue`, `KnowledgePackVerificationResult` structurally compatible with Core's `verifyKnowledgeBase`), `KnowledgeFineTuneInput`, `KnowledgeFineTuneRejectedItem`, `KnowledgeFineTuneAcceptedItems`, and `KnowledgeFineTuneResult`.
- `packages/sdk/src/knowledge/define-pack.ts`: Implemented `defineKnowledgePack(draft)`, which strips any stale `digest`, validates via `knowledgePackSchema`, stamps a canonical SHA-256 `digest` via `computeKnowledgePackDigest`, and returns a deeply frozen immutable `KnowledgePack`.
- `packages/sdk/src/knowledge/diff-packs.ts`: Implemented `diffKnowledgePacks(before, after)` (deterministic ID-sorted `added` / `updated` / `removed` diffs for `facts`, `lexicon`, and `rules` using canonical JSON equality) and `formatKnowledgePackDiff(diff)` for human-readable review output.
- `packages/sdk/src/knowledge/fine-tune.ts`: Implemented `fineTuneKnowledgePack(input)`, which invokes `teacher.propose`, validates every proposed fact/lexicon/rule individually against `@fluxiq/contracts/connections` schemas (recording malformed entries in `rejected[]` instead of crashing), merges valid entries deterministically into a candidate pack, runs `verify(candidatePack)` if supplied (surgically dropping only offending proposed rules referenced by error issues via `ruleId` or `relatedRuleId` and re-verifying until clean or returning `verified: false` with exact issues), stamps canonical SHA-256 `digest`, and returns `{ pack, diff, accepted, rejected, verified, verificationIssues }`.
- `packages/sdk/src/knowledge/index.ts`: Barrel exporting the knowledge module.
- `packages/sdk/src/knowledge/tests/knowledge.test.ts`: 11 unit tests covering `defineKnowledgePack`, `diffKnowledgePacks`, `formatKnowledgePackDiff`, `fineTuneKnowledgePack` (valid additions, malformed proposal isolation, verifier rejection of cyclic/unsafe/conflicting rules, unresolvable verifier failure, empty `nextVersion`), and SDK entry re-exports.
- `packages/sdk/src/index.ts` and `packages/sdk/src/client.ts`: Re-exported `./knowledge/index.ts`, `computeKnowledgePackDigest`, `knowledgePackSchema`, and key `@fluxiq/contracts/connections` types (`KnowledgePack`, `ConnectionRule`, `KnowledgeFact`, `ConceptLexiconEntry`, `GoalSpec`, `FactRule`, `TransitionRule`, `MethodRule`, `RuleProvenance`, `KnowledgeLayer`, `EvidenceGrade`, `FactAtom`, `FactTerm`, `ViewStateDiff`).

## Commands Run and Observed Results
- `pnpm --filter @fluxiq/sdk exec vitest run src/knowledge` -> Exit 0 (`1 passed (1)`, `11 passed (11)`).
- `node scripts/typecheck-changed.mjs` -> Exit 0 (`typecheck-changed: 238 file(s) in 5 project(s), 0 error(s), 14.7 s`).
- `node scripts/structure-audit.mjs --rule web-vocabulary --rule browser-imports --rule module-reach --rule bounds-register` -> Exit 0 (`structure-audit: passed (0 warning(s), 6 baselined).`).
- `pnpm --filter @fluxiq/sdk run build` -> Exit 0 (`sdk:build`, 441 files built cleanly).
- `pnpm --filter @fluxiq/sdk test` -> 29 passed / 3 failed test files (181 passed, 2 skipped, 3 failed). Notably `src/tests/client-entry-bundle.test.ts` (browser bundle check for `packages/sdk/src/client.ts`) passed (2/2), and `src/knowledge/tests/knowledge.test.ts` passed (11/11). The 3 failures (`checked-client-settings.test.ts`, `run-overrides.test.ts`, `define-fluxnode.test.ts`) are pre-existing outside our owned paths (`expected ... to have property "prediction"` from the new `prediction.*` registry entries).
- `node scripts/structure-audit.mjs` (full repo) -> 0 violations in `packages/sdk/**` (2 unrelated violations outside owned paths: `tools/knowledge-trainer/train-pack.ts` and `docs/working/README.md`).

## Not Verified
- Live execution against a real remote LLM provider (tests use deterministic injected `KnowledgeTeacherPort` and `KnowledgePackVerifierPort` doubles).
- End-to-end integration test importing Core's `verifyKnowledgeBase` directly inside `@fluxiq/sdk` (the SDK does not depend on `fluxiq`; structural compatibility with Core's `KnowledgeVerificationResult` / `KnowledgeVerificationIssue` was checked against `packages/fluxiq/src/runtime/connections/knowledge-base/types.ts`).

## Open Questions or Contradictions Found
- Running the full `@fluxiq/sdk` test suite surfaces 3 pre-existing failures in `packages/sdk/src/connection/tests/checked-client-settings.test.ts`, `packages/sdk/src/client/tests/run-overrides.test.ts`, and `packages/sdk/src/define/tests/define-fluxnode.test.ts` because their sample setting maps do not yet include `prediction` (`reasoner` / `teacherOnGap`) added in Phase 0. Those files are outside this brief's owned paths and were left untouched.
