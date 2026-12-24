# Worker Report: p6-offline-trainer-benchmark

## Outcome
Done

## What changed and why
Built the external offline knowledge trainer and reproducible 5-environment A/B benchmark runner strictly outside `packages/` under `tools/knowledge-trainer/`:

- `tools/knowledge-trainer/tsconfig.json`: Extends `../../tsconfig.base.json` with `noEmit: true` so `tsc` and `scripts/typecheck-changed.mjs` typecheck `tools/knowledge-trainer/` under full strict TypeScript settings (`exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`).
- `tools/knowledge-trainer/sources.ts`: Curated, license-clean source pack builders (`buildCuratedSchemaOrgFacts`, `buildCuratedWordNetLexicon`, `buildCuratedSourcePack`) emitting Apache-2.0 (`schema.org-curated-ext`) structured facts and CC-BY-4.0 (`oewn-curated-ext`) lexical entries expanding on `FLUXIQ_GLOBAL_MODEL_V0` across commerce, form, account, and directory domains with zero ConceptNet/Wikidata dumps and zero web/DOM/browser vocabulary.
- `tools/knowledge-trainer/train-pack.ts`: `runOfflineKnowledgeTrainer(...)` invoking the injected teacher proposal function, validating every proposed fact/lexicon/rule against `@fluxiq/contracts/connections` Zod schemas (`knowledgeFactSchema`, `conceptLexiconEntrySchema`, `connectionRuleSchema`), running Core's real `verifyKnowledgeBase([...basePacks, candidatePack], environment)` Static Knowledge Verifier, rejecting schema-invalid, duplicate, cyclic, conflicting, undeclared, and unsafe rules with explicit rejection audit records, and stamping canonical SHA-256 `digest` via `computeKnowledgePackDigest`.
- `tools/knowledge-trainer/benchmark-types.ts`: Shared benchmark report types and `REFERENCE_LLM_BASELINE_MODEL` (explicitly marked `estimated: true` using FluxIQ's `claude-haiku-5-5` pricing).
- `tools/knowledge-trainer/teacher-decay-benchmark.ts`: `runTeacherCostDecayBenchmark` exercising a cold surprise control -> `KnowledgeGap` -> 1 scripted ref/secret-free Teacher call -> typed LGG induction (`induceTransitionRuleFromSamples`) -> Static Verifier + offline replay promotion (`evaluateAndPromoteRule`) -> Run #2 repeat and Run #3 unseen variant at 0 teacher calls.
- `tools/knowledge-trainer/benchmark-ab.ts`: `runSymbolicAbBenchmark()` and `formatAbBenchmarkMarkdown(report)` running all 5 synthetic environments (`catalog-store-a`, `catalog-store-b`, `auth-detour-portal`, `form-submission`, `paginated-directory`), Store A -> unseen Store B `MethodRule` chunk transfer, Store A Run #2 compiled Flow replay (`replayCompiledSymbolicFlow`), Teacher-on-Gap cost decay, and the estimated reference LLM-every-step scaling curve.
- `tools/knowledge-trainer/cli.ts`: Runnable CLI entrypoint (`runKnowledgeTrainerCli`) printing the formatted Markdown A/B benchmark report (`node --experimental-transform-types tools/knowledge-trainer/cli.ts`).
- `tools/knowledge-trainer/index.ts`: Directory barrel exporting all trainer and benchmark modules.
- `tools/knowledge-trainer/tests/trainer.test.ts`: End-to-end Vitest suite verifying curated source licensing/verification, Static Verifier rejection of cyclic/unsafe/conflicting/undeclared/schema-invalid teacher proposals, and all 5 A/B benchmark assertions.

## Commands run and observed results

1. `pnpm exec vitest run tools/knowledge-trainer/tests/trainer.test.ts`
   - Result: `Test Files 1 passed (1)`, `Tests 3 passed (3)` (`968ms` test execution, exit code 0).
2. `node scripts/typecheck-changed.mjs -- tools/knowledge-trainer/index.ts tools/knowledge-trainer/sources.ts tools/knowledge-trainer/train-pack.ts tools/knowledge-trainer/benchmark-types.ts tools/knowledge-trainer/teacher-decay-benchmark.ts tools/knowledge-trainer/benchmark-ab.ts tools/knowledge-trainer/cli.ts tools/knowledge-trainer/tests/trainer.test.ts`
   - Result: `typecheck-changed: 8 file(s) in 1 project(s), 0 error(s), 5.5 s` (exit code 0).
3. `node scripts/structure-audit.mjs --rule imports --rule web-vocabulary --rule module-reach`
   - Result: `structure-audit: passed (0 warning(s), 68 baselined).` (exit code 0).
4. `node --experimental-transform-types tools/knowledge-trainer/cli.ts`
   - Result: exited 0 and printed the reproducible Markdown A/B benchmark report below.

## Actual Printed Markdown A/B Benchmark Report

```markdown
# Symbolic Connections Engine - Reproducible 5-Environment A/B Benchmark Report

- **Global Model:** `fluxiq.global-model.v0` (`1a6ce2366783...`)
- **Shared L2 Pack:** `fluxiq.benchmark.shared-l2` (`2f69cf55ecfc...`)
- **Generated:** 2026-12-24T04:48:59.328Z

## 1. Symbolic Cold L2 (All 5 Synthetic Environments, 1 Shared L2 Pack)

| Environment | Status | Decisions | Actions | Rules Eval | Median Decision (ms) | Wall-Clock (ms) | Verifier Issues | LLM Calls | Proof Coverage |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `catalog-store-a` | PASS | 4 | 3 | 42 | 0.890 | 78.217 | 0 | 0 | 100% |
| `catalog-store-b` | PASS | 4 | 3 | 42 | 0.729 | 72.132 | 0 | 0 | 100% |
| `auth-detour-portal` | PASS | 4 | 3 | 42 | 1.107 | 62.858 | 0 | 0 | 100% |
| `form-submission` | PASS | 5 | 4 | 56 | 1.317 | 95.763 | 0 | 0 | 100% |
| `paginated-directory` | PASS | 6 | 5 | 70 | 0.731 | 100.948 | 0 | 0 | 100% |
| **Total / Aggregate** | **5/5 PASS** | **23** | **18** | **252** | **0.845** | **409.918** | **0** | **0** | **100%** |

## 2. Symbolic Chunked Transfer (Store A -> MethodRule Chunk -> Unseen Store B)

| Mode | Target Environment | Status | Rules Evaluated | Reduction | Chunk Steps | Fallback Steps | Total Decision (ms) | Verifier Issues | LLM Calls |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Cold L2 Baseline | `catalog-store-b` | PASS | 42 | 0.0% | 0 | 3 | 3.072 | 0 | 0 |
| Chunked (`chunk.l2_5.purchase-cheapest-available-drinkware.nzp4jeoq`) | `catalog-store-b` | PASS | 18 | **-57.1% (24 saved)** | 2 | 1 | 3.337 | 0 | 0 |

## 3. Symbolic Compiled Flow Replay (Store A Run #2 via `replayCompiledSymbolicFlow`)

| Scenario | Flow ID | Offline Verification | Replay Status | Steps Executed | Reasoning Decisions | LLM Calls | Wall-Clock (ms) |
| --- | --- | --- | --- | ---: | ---: | ---: | ---: |
| `catalog-store-a` | `flow.store-a.purchase-cheapest` | PASS (0 issues) | PASS | 3 | **0** | **0** | 2.449 |

## 4. Teacher-on-Gap + Learning Cost Decay Curve (Surprise Control -> LGG Induction -> L2.5 Promotion)

- **Induced Rule:** `l2_5.trans.authorize-approval-gate` | **Promoted Grade:** `validated` | **Static Verifier Issues:** 0 | **Ref/Secret-Free Teacher Request:** YES

| Run | Description | Status | Teacher Calls | Cumulative Teacher Calls | Decision (ms) | Resolution Source | Winning Rule |
| ---: | --- | --- | ---: | ---: | ---: | --- | --- |
| 1 | Run #1 (Cold surprise control -> teacher + LGG induction) | PASS | 1 | 1 | 11.402 | `teacher_then_induced` | `l2_5.trans.authorize-approval-gate` |
| 2 | Run #2 (Same environment -> learned L2.5 rule) | PASS | 0 | 1 | 0.673 | `learned_l2_5_rule` | `l2_5.trans.authorize-approval-gate` |
| 3 | Run #3 (Unseen variant -> new refs & distractors) | PASS | 0 | 1 | 1.038 | `learned_l2_5_rule` | `l2_5.trans.authorize-approval-gate` |

## 5. Reference LLM-Every-Step Baseline Comparison (Estimated Reference Model)

> **Note (Estimated Reference Model):** The LLM-every-step figures below are **estimated** using FluxIQ's `claude-haiku-5-5` pricing ($0.10/MTok input, $0.50/MTok output, $0.01/MTok cache hit; 2500 input + 250 output tokens/decision; 850 ms/decision) contrasted against the **real measured** symbolic timings above.

- **1x Suite (18 action decisions):** Estimated LLM latency **15300 ms** vs. Measured Symbolic Cold L2 **28.015 ms** (~**546x** faster).

| Suite Runs (N) | LLM-Every-Step Est. Cost (USD) | LLM-Every-Step Est. Time (s) | Symbolic Cold L2 Cost (USD) | Symbolic Cold L2 Projected Time (s) | Symbolic + 1 Teacher Gap Est. Cost (USD) | Compiled Flow Replay Cost (USD) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | $0.0050 | 15.30s | $0.0000 | 0.028s | $0.0004 | $0.0000 |
| 10 | $0.0500 | 153.00s | $0.0000 | 0.280s | $0.0004 | $0.0000 |
| 100 | $0.4995 | 1530.00s | $0.0000 | 2.802s | $0.0004 | $0.0000 |
| 1,000 | $4.9950 | 15300.00s | $0.0000 | 28.015s | $0.0004 | $0.0000 |
| 10,000 | $49.9500 | 153000.00s | $0.0000 | 280.150s | $0.0004 | $0.0000 |
```

## Not verified
- Live paid LLM API calls were not run (Section 5 uses an explicitly labeled estimated reference model based on FluxIQ's `claude-haiku-5-5` pricing; all symbolic numbers are real measured timings).
- Full repository `pnpm check` was not run (scoped to trainer tests, `typecheck-changed`, and `structure-audit` rules per brief; full `structure-audit.mjs` flagged only the pre-existing `docs/working/README.md` index update which belongs to the lead).

## Open questions or contradictions found
- None. Note that running `tools/knowledge-trainer/cli.ts` directly under Node 22 requires `--experimental-transform-types` (rather than `--experimental-strip-types`) because transitive Core source files use TypeScript constructor parameter properties.
