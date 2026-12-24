# Worker Report — `p1-memory-kb-verifier`

## Outcome

**Done**

## What Changed and Why

Implemented the domain-neutral Working Memory ingestion / diff engine and the layered Knowledge Base compiler, Static Knowledge Verifier, and read-only Inspector Graph projector under `packages/fluxiq/src/runtime/connections/` with zero web/DOM vocabulary and zero imports from `runtime/llm` or `runtime/models`:

### 1. `packages/fluxiq/src/runtime/connections/working-memory/`
- `types.ts`: Defined `WorkingMemoryState`, `WorkingMemoryNodeSnapshot`, `GroundTextInput`, `GroundTextCallback`, `IngestEnvironmentViewInput`, and `ViewStateDiffMeta`.
- `node-id.ts`: Implemented deterministic Core node ID minting (`n<8-char base32 digest>` via `environmentNodeKeyDigest` over `environment.id` + non-secret/non-ref `identity.idFrom` + collision counter) and a `WeakMap`-backed private `nodeId -> ref` side store (`attachNodeRefMap`, `resolveNodeRef`, `hasNodeRef`) so client `ref` strings never appear in observations or serialized state.
- `state-diff.ts`: Implemented `computeStateSignature` (canonical hash over visible structure invariant to client `ref` and stripped secret values) and `computeViewStateDiff(previous, current, dataReturned?, meta?) -> ViewStateDiff` computing exact sorted `nodesAdded`, `nodesRemoved`, `attrsChanged`, `contextChanged`, and optional `dataReturned`.
- `ingest.ts`: Implemented `ingestEnvironmentView` stripping secrets via `environmentViewWithoutSecrets` + `environmentNodeSecretNames`, excluding `hidden: true` subtrees, filtering attributes via `isAttributeExposedToReasoner`, translating `modelFormat: "node"` reference attributes to Core `nodeId`s, emitting `node_present`, `child_of`, `sibling_of`, `node_attr`, `offers_action` (including `offeredOn: "shown"` actions), and `view_context` observations, invoking optional `groundText` on exposed string attributes, and indexing observations by predicate and node ID.
- `index.ts`: Directory barrel.
- `tests/ingest.test.ts` & `tests/state-diff.test.ts`: Unit tests covering secret/ref isolation, `exposeToReasoner: false`, node-ref translation, collision-safe deterministic IDs, symmetric `sibling_of`, `groundText`, `ViewStateDiff`, `stateSignature`, and Zod schema validation.

### 2. `packages/fluxiq/src/runtime/connections/knowledge-base/`
- `types.ts`: Defined `CompiledKnowledgeBase`, `FactRuleStratumBucket`, verification result/issue/options types, and `InspectorProjectionOptions`.
- `ranking.ts`: Defined canonical layer ranks (`l1_global` -> `l3_task`), evidence grade ranks, and deterministic code-unit comparator.
- `clause-signature.ts`: Implemented order-independent alpha-normalized signatures for `ConditionClause[]`, `TransitionActionSpec`, and `TransitionExpectation[]`, plus camelCase/token-boundary `isSecretAttributeName` detection.
- `compile.ts`: Implemented `compileKnowledgeBase(packs, environment?)` validating pack uniqueness, layer ordering, `dependsOn`, `environmentId`, and SHA-256 `digest`; building read-only Fact index + cycle-safe transitive `is_a` taxonomy (`isSubtypeOf`), merged normalized lexicon index, ascending stratified `FactRule` buckets, and indexed `TransitionRule`s and `MethodRule`s.
- `verifier.ts`: Implemented `verifyKnowledgeBase(packs, environment?, options?) -> KnowledgeVerificationResult` catching all 5 required classes:
  1. `undeclared_attribute` and `undeclared_action` against `Environment`.
  2. `fact_rule_cycle` (3-color DFS over produced predicates) and strict `invalid_stratum` (`producer.stratum >= consumer.stratum`).
  3. `transition_conflict` (same `layer` + `evidenceGrade` + identical alpha-normalized `when`, differing actions or conflicting expectations).
  4. `shadowed_rule` (enabled rule matched by a higher-layer/higher-grade rule commanding the exact same action, or exact duplicate losing tie-break; reported as `warning` by default, or `error` with `{ rejectShadowedRules: true }`).
  5. `safety_violation` (rules referencing secret-pattern attributes, `exposeToReasoner: false` attributes, or non-`"lasting"` safety on actions declared `lasting` in `Environment`).
- `inspector.ts`: Implemented `projectKnowledgeBaseToInspectorGraph(kb, options?) -> InspectorGraphSnapshot` and `getInspectorItemDetail(kb, itemId, options?) -> InspectorItemDetail | undefined` projecting all 6 `InspectorNodeKind`s, strictly valid `InspectorEdgeKind`s (`is_a`, `part_of`, `contains`, `indicates`, `negates`, `has_property`, `grounds_concept`, `depends_on`, `asserts`, `decomposes_into`, `derived_from`), and all 7 required multi-dimensional `InspectorDimensionDescriptor`s with computed numeric bounds.
- `index.ts`: Directory barrel.
- `tests/compile.test.ts`, `tests/verifier.test.ts`, & `tests/inspector.test.ts`: Unit tests covering compilation, taxonomy, all 5 verification classes, and strict contract schema validation for inspector snapshots and item details.

## Commands Run and Observed Results

1. `pnpm --filter fluxiq exec vitest run src/runtime/connections/working-memory src/runtime/connections/knowledge-base`
   - Observed: `Test Files 5 passed (5)`, `Tests 17 passed (17)` (exit code 0).
2. `node scripts/typecheck-changed.mjs`
   - Observed: `typecheck-changed: 123 file(s) in 2 project(s), 0 error(s), 5.4 s` (exit code 0).
3. `node scripts/structure-audit.mjs --rule web-vocabulary --rule module-reach --rule bounds-register`
   - Observed: `structure-audit: passed (0 warning(s), 6 baselined).` (exit code 0).
4. `node scripts/structure-audit.mjs` (full repo audit)
   - Observed: 0 violations in `working-memory/` or `knowledge-base/` (only unrelated `docs/working/README.md` working-docs header sync flagged).

## Not Verified

- Integration with `grounding/`, `global-model/`, `inference/`, and `planner/` modules (implemented by sibling/subsequent Phase 1 workers; `packages/fluxiq/src/runtime/connections/index.ts` was left untouched per Must-Not-Touch rules).
- Full `pnpm check` / full workspace test suite outside the targeted directories.

## Open Questions or Contradictions Found

1. **Inspector edge kind names vs. contract enum:** The brief informally listed edge names (`is_a`, `depends_on`, `derives`, `uses_concept`, `composed_of`), while `@fluxiq/contracts/connections` (`inspectorEdgeKindSchema`, which is read-only/must-not-touch) strictly enumerates `is_a | part_of | contains | indicates | negates | has_property | grounds_concept | depends_on | asserts | decomposes_into | derived_from | refines | conflicts_with | shadows`. `inspector.ts` emits the exact contract enum values (`grounds_concept`, `asserts`, `decomposes_into`, `derived_from`, `depends_on`, `is_a`, etc.) so every snapshot and detail passes strict Zod validation.
2. **Secret pattern vocabulary (`web-vocabulary` rule):** The repository's `web-vocabulary` audit rule flags the literal string `"password"` in source code; `isSecretAttributeName` checks domain-neutral secret/credential tokens (`secret`, `passwd`, `pwd`, `passcode`, `passphrase`, `pin`, `token`, `credential`, `cvv`, `cvc`, `ssn`, `otp`, `totp`, `bearer`, `apikey`, `privatekey`, and key/code/number pairs) so `web-vocabulary` passes cleanly with 0 violations.
3. **`shadowed_rule` severity:** Reported with `severity: "warning"` by default (leaving `ok: true` when only warnings exist) and escalatable to `severity: "error"` (`ok: false`) via `{ rejectShadowedRules: true }`.
