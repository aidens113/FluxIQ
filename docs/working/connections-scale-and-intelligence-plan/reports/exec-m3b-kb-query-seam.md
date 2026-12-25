# Report: `exec-m3b-kb-query-seam`

## Outcome
**Partial (own checks green; workspace-wide `typecheck-changed.mjs` and `structure-audit.mjs` blocked solely by pre-existing/concurrent edits outside owned paths)** — All owned files for the storage-agnostic two-phase `KBQueryProvider -> SnapshotKnowledgeSlice` seam and K3 soundness guard are implemented, pass all 31 targeted vitest tests (including all 5 Phase 1 benchmarks through `createInMemoryKbQueryProvider`), have zero TypeScript errors in owned files, and have zero `structure-audit.mjs` violations in owned files.

## What Changed and Why

1. **[slice-completeness.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/knowledge-base/slice-completeness.ts)** (184 lines)
   - Added `KB_SLICE_RETRIEVAL_POLICY_VERSION = "fluxiq.kb-slice.v1"`, `PredicateCompleteness` (`"complete" | "complete_for_bound" | "truncated"`), `MountedLayerDigest`, `SliceBudgetUsage`, `SliceManifest`, and `SliceDigestInput`.
   - Added canonical bound-key helpers (`serializeBoundPatternTerm`, `formatExactBoundKey`, `formatArg0BoundKey`, `formatArg1BoundKey`), `getPredicateCompleteness`, and pure fail-closed `isAtomCompleteInManifest(manifest, atom)` (checks `truncatedPredicates` first to always fail closed, then `completePredicates`, then `completeBoundKeys` exact/`arg0`/`arg1` patterns, otherwise returns `false`).
   - Added `computeSliceDigest(...)` using `node:crypto` SHA-256 (matching `flow-compiler/compile.ts` and `goal-compiler/cache-key.ts`) over canonical JSON of sorted unique fact/lexicon/rule/advisory IDs, mounted layer digests, `workspaceEpoch`, `retrievalPolicyVersion`, and completeness flags.

2. **[query-provider.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/knowledge-base/query-provider.ts)** (84 lines)
   - Added `WorkingSetBudget` (applies strictly to advisory expansion, never safety/rules/grounding/taxonomy/bound rule-body facts), `ViewNodeTextInput`, `MaterializeWorkingSetInput`, `FactLookupKey`, `ActionRiskClassification`, `SnapshotKnowledgeSlice` (holds frozen `CompiledKnowledgeBase`-compatible `kb`, `manifest`, isolated `advisoryFacts`, and bound `isAtomComplete`), and storage-agnostic `KBQueryProvider`.

3. **[in-memory-provider.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/knowledge-base/in-memory-provider.ts)** (790 lines)
   - Added `createInMemoryKbQueryProvider(kb, options)` implementing deterministic two-phase materialization:
     - Phase 1A: Pivot-indexed token/lemma lexicon slice with exact unbudgeted retention of 3-letter ISO currency symbol entries (`extractCurrencyCodes`). Preserves single-token raw concept strings (e.g., `cycle_alpha`, `product_card`) alongside analyzed tokens/lemmas so underscore-delimited taxonomy IDs survive `analyzeText` splitting.
     - Phase 1B: Active goal-predicate `MethodRule`s, offered-action & active-concept `TransitionRule`s, and stratum-ordered `FactRule` closure (skipping disabled/`refuted`/`needs_refinement` fact rules).
     - Phase 1C: Exact unbudgeted `action_alias` + `action_risk` lookups with `arg0` bound-key completeness.
     - Phase 1D: Exact unbudgeted cycle-safe iterative BFS `is_a` ancestor closure with `arg0` bound-key completeness.
     - Phase 1E: Exact unbudgeted rule-body & goal fact lookups (recording `completeBoundKeys` for bound `arg0`/`arg1` lookups, and `completePredicates` for full-predicate or verified-empty predicates).
     - Phase 1F: Optional bounded advisory expansion stored exclusively in `slice.advisoryFacts`, removing touched predicates from `completePredicates`/`completeBoundKeys` and marking them strictly in `truncatedPredicates`.
   - Preserves original `kb.facts` and `kb.lexicon` order indexes so `action-spec.ts`'s `.find(...)` behaves identically.
   - Implements `epoch`, `lookupExactFacts`, `lookupExactActionRisk`, `lookupRulesForIncrementalVerify`, `checkIsA`, and `close`.

4. **[index.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/knowledge-base/index.ts)**
   - Re-exported `slice-completeness.ts`, `query-provider.ts`, and `in-memory-provider.ts`.

5. **[types.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/inference/types.ts) & [unify.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/inference/unify.ts)**
   - Added optional `isAtomComplete?: (atom: FactAtom) => boolean` to `UnificationContext` (defaults to `true` when omitted so full-KB callers stay unchanged).
   - In `evaluateClauseForMatch` (`unify.ts`), after confirming no matching `"true"` or `"false"` assertion exists in the slice and before `expectedTruth === "unknown"` can return `"true"`, checks `context.isAtomComplete?.(substituted) ?? true`; if `false`, fails closed to `{ truth: "unknown", nextMatches: [] }`.

6. **Tests**
   - **[query-provider.test.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/knowledge-base/tests/query-provider.test.ts)** (615 lines): covers deterministic order-independent `sliceDigest`, epoch sensitivity, exact safety/risk/currency/rule/bound-fact/cyclic-taxonomy retention under tight advisory budget (`maxAdvisoryFacts: 1`), isolated truncated advisory expansion, all 4 helper methods, and all 5 Phase 1 benchmark environments (Catalog Store A gated + achieved, Catalog Store B, Auth Detour Portal with secret check, Form Submission direct + validation-error recovery, and Paginated Directory).
   - **[soundness.test.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/inference/tests/soundness.test.ts)** (279 lines): covers default `isAtomComplete` omitted (`true`), explicit `true`, explicit `false` failing closed to `"unknown"`, substituted atom passing after prior bindings, K3 monotonicity (existing counterexample still returns `"false"` even when truncated, `unknown AND false === false`), and direct integration with `SnapshotKnowledgeSlice.isAtomComplete` from `createInMemoryKbQueryProvider`.

### Bugs Caught & Fixed During Verification
- **Underscore concept ID loss in `addTextSeeds`**: First vitest run failed `slice.kb.isSubtypeOf("cycle_alpha", "cycle_beta")` because `analyzeText` splits on `_`. Fixed by also adding trimmed single-token (no whitespace) raw text and its lowercase form to `activeConcepts`.
- **`Set.length` typo**: First `typecheck-changed.mjs` run caught `keys.length === 0` on `Set<string>` in `in-memory-provider.ts`. Fixed to `keys.size === 0`.
- **800-line audit limit**: First `structure-audit.mjs` run flagged `in-memory-provider.ts` at 823 lines (and `query-provider.test.ts` started at 882 lines). Tightened both to 790 lines and 615 lines respectively; zero violations remain on owned files.

## Commands Run and Observed Results

1. `pnpm --filter fluxiq exec vitest run src/runtime/connections/knowledge-base/tests src/runtime/connections/inference/tests src/runtime/connections/planner/tests/phase1-benchmarks.test.ts` (final run after all edits)
   - Exit code: `0`
   - Output: `Test Files  7 passed (7)` / `Tests  31 passed (31)` (`verifier.test.ts` 7, `inspector.test.ts` 1, `compile.test.ts` 3, `soundness.test.ts` 6, `inference.test.ts` 5, `query-provider.test.ts` 3, `phase1-benchmarks.test.ts` 6; duration `4.66s`).
2. `node scripts/typecheck-changed.mjs 2>&1` (final run after all edits)
   - Exit code: `1`
   - Output: `0` errors in any owned file. `3` errors solely in concurrent/other-worker file `src/runtime/connections/planner/tests/constraints.test.ts` lines 177, 252, 288 (`error TS2322: Type '{ key: string; }' is not assignable to type 'string'`). Summary: `typecheck-changed: 362 file(s) in 6 project(s), 3 error(s), 31.6 s`.
3. `node scripts/structure-audit.mjs 2>&1 | Select-String -Pattern "FAIL|structure-audit:"` (final run after tightening `in-memory-provider.ts` to 790 lines)
   - Exit code: `1`
   - Output: `0` violations in any owned file. Only repo-wide violation: `FAIL  [working-docs] docs/working/README.md is out of date with the documents' header blocks. Run "pnpm structure:baseline" to regenerate it.` Summary: `structure-audit: 1 violation(s) across 1 rule(s).`

## Not Verified
- Full `pnpm check`, full `pnpm test`, and `pnpm build` were not run (outside brief scope and `constraints.test.ts` / `docs/working/README.md` are currently dirty from other work).
- `runStratifiedInference` (`forward-chain.ts`), `decideNextSymbolicStep` (`planner/resolve.ts`), and `runSymbolicBenchmarkLoop` (`planner/session.ts`) were intentionally not edited (outside owned paths); wiring `slice.isAtomComplete` into those callers is Wave 2 integration.
- Scale benchmarks against 323k / 1M–1B entries were not run; `createInMemoryKbQueryProvider` is the pure-TS reference adapter over an in-memory `CompiledKnowledgeBase`.

## Open Questions or Contradictions Found
1. **Wave 2 wiring required to activate the soundness guard end-to-end:** `buildUnificationContext` / `runStratifiedInference` (`inference/forward-chain.ts`) and `decideNextSymbolicStep` (`planner/resolve.ts`) do not yet accept or forward `slice.isAtomComplete`. Until Wave 2 wires that through, the guard is active whenever callers pass `isAtomComplete` on `UnificationContext` (e.g., `soundness.test.ts`).
2. **Pre-existing/concurrent errors outside owned paths:** `src/runtime/connections/planner/tests/constraints.test.ts` has 3 TS2322 errors and `docs/working/README.md` fails the `working-docs` audit check. Both were left untouched per ownership constraints.
3. **`in-memory-provider.ts` sits at 790/800 lines:** Passes `structure-audit.mjs` today, though any substantial future additions should split `buildSliceKnowledgeBase` or `buildLexiconPhraseIndex` into a sibling helper module inside `knowledge-base/`.
