# Report: `exec-w4-relational-core`

## Outcome

Done — all owned files implemented, tested, typechecked (0 errors), and verified against `structure-audit` (0 violations on all rules except the 3 spec-required `bounds-register` constants awaiting registration in shared `scripts/structure-audit/bounds-register.json`).

## What changed and why

1. **`packages/fluxiq/src/runtime/connections/knowledge-base/relation-closures.ts`** *(new, 638 lines)*
   - Exported `ClosedBinaryRelationName` (14 canonical relations), `CLOSED_BINARY_RELATION_NAMES` (14), `RELATIONAL_PREDICATE_NAMES` (16 incl. `contains`, `follows`), `DisjointnessResult`, `RelationClosureIndex`, `buildRelationClosureIndex`, plus reusable `bfsReach` and `bfsTwoPhase` helpers (shared with `inference/relational-builtins.ts`).
   - Indexes only positive (`(fact.truth ?? "true") === "true"`) 2-argument string-literal facts with canonicalization folds: `contains(b,a) -> part_of(a,b)`, `follows(b,a) -> precedes(a,b)`, `antonym_of -> opposite_of` (symmetric), `requires -> depends_on`, and symmetric adjacency for `equivalent_to`, `disjoint_with`, `opposite_of`, `antonym_of`.
   - Implements lazy memoized cycle-safe shortest-path BFS closures (`reachableFrom`, `reachingTo`, `equivalenceClassOf`, `areDisjoint` inheriting downward along `is_a ∪ subset_of` with deterministic `compareCodeUnits` witnesses), `enables` along `causes* · enables+`, non-transitive `prevents` along `causes* · prevents · (requires^-1)*` (never chaining `prevents · prevents`), and upward `member_of` closure along `subset_of`.
2. **`packages/fluxiq/src/runtime/connections/knowledge-base/types.ts`**, **`compile.ts`**, **`index.ts`**
   - Attached `readonly relations: RelationClosureIndex` onto `CompiledKnowledgeBase`, built once during `compileKnowledgeBase` reusing the inverted `directChildrenByConcept` map, and re-exported `relation-closures.ts` from `knowledge-base/index.ts`.
3. **`packages/fluxiq/src/runtime/connections/knowledge-base/slice-completeness.ts`**
   - Exported `PURE_COMPUTE_BUILTIN_PREDICATES` (`math_eval`, `unit_convert`, `temporal_rel`, `spatial_distance`, `format_valid`) and treated them as unconditionally complete (`true` in `isAtomCompleteInManifest`, `"complete"` in `getPredicateCompleteness`) before checking `truncatedPredicates`, since they require zero KB facts.
4. **`packages/fluxiq/src/runtime/connections/inference/relational-builtins.ts`** *(new, 690 lines)*
   - Exported `resolveRelationalBuiltin(atom, context)` (all 14 canonical predicates + `contains`/`follows`) and `resolveDisjointExclusionForIsA(atom, context)` (ground `(x, B)` K3 `"false"` mutual exclusion only), ready for 1-line Lead wiring in `inference/builtins.ts`.
   - Merges static `context.kb.relations` with dynamic edges from `workingMemory.observationsByPredicate`, `extraFacts`, and `derivedFactsByPredicate` using collision-proof `lit:` vs `node:` keys and a `WeakMap<WorkingMemoryState, CachedOverlayEntry>` cache validated against `kb`, `derivedFacts.length`, `lastDerivedId`, `extraFacts` reference, and `extraFacts.length` (preventing stale hits across strata).
   - Implements every algebraic rule and K3 `"true"` / `"false"` (strictly range-restricted to ground pairs!) / `"unknown"` behavior from Section 2.2 of `plan-w4-stem-operators.md`, including cycle-conflict abstention, explicit-false propagation across exact inverses (`part_of <-> contains`, `precedes <-> follows`), `depends_on`/`requires` non-antisymmetry, `member_of` set exclusion (`axiom:set_disjoint:A:set`), `is_a` mutual exclusion (`axiom:disjoint_with:A:B'`), deterministic `compareCodeUnits` sorting, and bounds (`TRANSITIVE_MAX_DEPTH = 16`, `CAUSAL_MAX_DEPTH = 8`, `MAX_ENUMERATED_PAIRS = 512`).
   - Fast path delegates straight to `context.kb.relations` when no positive dynamic edges are present.
5. **Tests**
   - `packages/fluxiq/src/runtime/connections/knowledge-base/tests/relation-closures.test.ts` *(new, 7 tests)*
   - `packages/fluxiq/src/runtime/connections/inference/tests/relational-builtins.test.ts` *(new, 6 tests)*

## Commands run and observed results

1. `pnpm --filter fluxiq exec vitest run src/runtime/connections/knowledge-base/tests/ src/runtime/connections/inference/tests/`
   - Result: `Command exited with code 0` — `Test Files 9 passed (9)`, `Tests 50 passed (50)`, `Duration 4.62s` (includes `relation-closures.test.ts` 7/7, `relational-builtins.test.ts` 6/6, `query-provider.test.ts` 3/3, `compile.test.ts` 3/3, `verifier.test.ts` 7/7, `inspector.test.ts` 1/1, `soundness.test.ts` 6/6, `inference.test.ts` 5/5, and peer `compute-builtins.test.ts` 12/12).
2. `node scripts/typecheck-changed.mjs -- <8 owned files>`
   - Result: `Command exited with code 0` — `typecheck-changed: 8 file(s) in 1 project(s), 0 error(s), 2.3 s`.
3. `node scripts/typecheck-changed.mjs -- packages/fluxiq/src/runtime/connections/knowledge-base/in-memory-provider.ts packages/fluxiq/src/framework/persistence/automation/connections/model-db/slice-builder.ts`
   - Result: `Command exited with code 1` — confirmed exactly 2 downstream `TS2741: Property 'relations' is missing` errors in unowned files (listed below for Lead integration).
4. `node scripts/structure-audit.mjs --json` (filtered to the 8 owned files)
   - Initial run caught 1 `statement-packing` failure (21 lines in `relational-builtins.ts`) and 3 unregistered `bounds-register` entries.
   - After unpacking all 21 lines (file grew from 626 to 690 lines, still well below the 800-line limit), re-run reported: `totalFailures: 31`, `mineCount: 3` — **0 violations** on `statement-packing`, `file-lines`, `web-vocabulary`, `module-reach`/`connections-zero-llm`, test placement, barrels, exports, banned names, and shared prefix; only the 3 unregistered `bounds-register` entries remain in `relational-builtins.ts`:
     - `TRANSITIVE_MAX_DEPTH` (`line 22`, value `16`)
     - `CAUSAL_MAX_DEPTH` (`line 23`, value `8`)
     - `MAX_ENUMERATED_PAIRS` (`line 24`, value `512`)

## Not verified

- End-to-end execution through `inference/builtins.ts` (unowned file — `resolveRelationalBuiltin` and `resolveDisjointExclusionForIsA` are not yet wired into `resolveBuiltinAssertions`).
- Full workspace `tsc` / `pnpm check` (blocked until Lead updates the 2 unowned `CompiledKnowledgeBase` literals and registers bounds in `scripts/structure-audit/bounds-register.json`).
- Live `.fxkm` slice performance with `relations` attached (deferred to Lead integration once `model-db/slice-builder.ts` is updated).

## Open questions or contradictions found

1. **Two unowned `CompiledKnowledgeBase` object literals need 1-line `relations` additions during Lead integration** (because `readonly relations: RelationClosureIndex` is required, matching the brief and the no-backwards-compat rule):
   - `packages/fluxiq/src/runtime/connections/knowledge-base/in-memory-provider.ts:347` -> add `relations: buildRelationClosureIndex(selectedFacts, directParentsByConcept)` (importing `buildRelationClosureIndex` from `./relation-closures.ts`).
   - `packages/fluxiq/src/framework/persistence/automation/connections/model-db/slice-builder.ts:293` -> add `relations: buildRelationClosureIndex(selectedFacts, directParentsByConcept)` (importing `buildRelationClosureIndex` from `runtime/connections/knowledge-base/index.ts`).
2. **Lead wiring in `packages/fluxiq/src/runtime/connections/inference/builtins.ts`:**
   - For `atom.predicate === "is_a"`, return `[...resolveTransitiveIsA(atom, context), ...resolveDisjointExclusionForIsA(atom, context)]`.
   - For `RELATIONAL_PREDICATE_NAMES.has(atom.predicate)`, return `resolveRelationalBuiltin(atom, context)`.
3. **Shared `scripts/structure-audit/bounds-register.json` (unowned):**
   - Register `TRANSITIVE_MAX_DEPTH` (`16`), `CAUSAL_MAX_DEPTH` (`8`), and `MAX_ENUMERATED_PAIRS` (`512`) under `packages/fluxiq/src/runtime/connections/inference/relational-builtins.ts` (flagged by `bounds-register` rule; kept honestly named per spec rather than disguised).
4. **Witness order note:**
   - `areDisjoint(a, b)` emits `witness: [ancA, ancB]` where `ancA` is an ancestor of `a` and `ancB` is an ancestor of `b` (e.g., `is_a("deploy", "idempotent_op")` emits `axiom:disjoint_with:non_idempotent_op:idempotent_op`), matching `plan-w4-stem-operators.md` Section 2.2 (`axiom:disjoint_with:A:B'`).
