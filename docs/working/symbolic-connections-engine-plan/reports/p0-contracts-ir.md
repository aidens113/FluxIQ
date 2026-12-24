# Worker Report: p0-contracts-ir

## Outcome
Done

## What changed and why
Implemented the browser-safe `@fluxiq/contracts/connections` symbolic IR subpath with Zod schemas, strict TypeScript types, Kleene strong K3 truth operations, canonical SHA-256 `KnowledgePack` digesting, and unit tests across all 11 required domains:

- `packages/contracts/package.json`: Added `"./connections"` export mapping to `./dist/connections.d.ts` and `./dist/connections.js`.
- `packages/contracts/src/connections.ts` & `packages/contracts/src/connections/index.ts`: Public subpath barrel re-exporting all 11 domain barrels.
- `packages/contracts/src/connections/truth/` (`truth-value.ts`, `kleene.ts`, `index.ts`, `tests/kleene.test.ts`): `TruthValue` (`"true" | "false" | "unknown"`), `k3And`, `k3Or`, `k3Not`, `k3AndAll`, `k3OrAll`.
- `packages/contracts/src/connections/scoring/` (`knowledge-layer.ts`, `evidence-grade.ts`, `rule-provenance.ts`, `score-breakdown.ts`, `index.ts`, `tests/scoring.test.ts`): `KnowledgeLayer`, `EvidenceGrade`, `RuleProvenance` (keeping `environmentFaultCount` separate from `logicalCounterexampleCount`), `ScoreContribution`, `ScoreBreakdown`.
- `packages/contracts/src/connections/facts/` (`json-value.ts`, `fact-term.ts`, `fact-atom.ts`, `knowledge-fact.ts`, `index.ts`, `tests/facts.test.ts`): JSON Zod schemas over `../../core.ts`, `FactTerm` (`literal | nodeId | variable`), `FactAtom`, timeless `KnowledgeFact`.
- `packages/contracts/src/connections/lexicon/` (`polarity.ts`, `concept-lexicon-entry.ts`, `index.ts`, `tests/lexicon.test.ts`): `Polarity`, `LexiconPartOfSpeech`, `ConceptLexiconEntry`.
- `packages/contracts/src/connections/observations/` (`symbolic-observation.ts`, `view-state-diff.ts`, `index.ts`, `tests/observations.test.ts`): `SymbolicObservation`, `AttributeChange`, `ContextChange`, `ViewStateDiff`.
- `packages/contracts/src/connections/rules/` (`condition.ts`, `fact-rule.ts`, `transition-rule.ts`, `method-rule.ts`, `connection-rule.ts`, `index.ts`, `tests/rules.test.ts`): `ActionSafetyLevel`, `ConditionClause`, stratified `FactRule`, STRIPS `TransitionRule` (`when`/`do`/`expect`/`safety`), HTN/chunk `MethodRule` (`goal`/`when`/`steps`/`verify`/`lineage`), and `ConnectionRule` union.
- `packages/contracts/src/connections/goals/` (`constraint.ts`, `goal-spec.ts`, `index.ts`, `tests/goals.test.ts`): `GoalConstraint`, `GoalSelection`, recursive `GoalSpec` (`achieve_facts | extract_data | sequence | any_of`) with `constraints`, `select`, `verify`, `inputBindings`, `sourceTextHash`.
- `packages/contracts/src/connections/packs/` (`canonical-json.ts`, `knowledge-pack.ts`, `pack-digest.ts`, `index.ts`, `tests/pack-digest.test.ts`): `KnowledgePack`, `serializeCanonicalJson`, and deterministic `computeKnowledgePackDigest` using `sha256` from `@noble/hashes/sha2.js` and `bytesToHex`/`utf8ToBytes` from `@noble/hashes/utils.js` (note: `@noble/hashes` v2.4.0 exposes SHA-256 at `@noble/hashes/sha2.js`, matching existing `dataset-capture-digest`). Excludes any pre-existing `digest` field, sorts object keys by code units, and canonically orders top-level `facts`, `lexicon`, and `rules` by `id`.
- `packages/contracts/src/connections/proof/` (`derivation-step.ts`, `runner-up.ts`, `contrastive-proof-tree.ts`, `index.ts`, `tests/proof.test.ts`): recursive `DerivationStep`, `ContrastiveRunnerUp` with `RunnerUpReason`, `WinningDecision`, `ContrastiveProofTree`.
- `packages/contracts/src/connections/gaps/` (`knowledge-gap.ts`, `index.ts`, `tests/gaps.test.ts`): `KnowledgeGapKind` and `KnowledgeGap`.
- `packages/contracts/src/connections/inspector/` (`node.ts`, `edge.ts`, `dimension.ts`, `snapshot.ts`, `item-detail.ts`, `index.ts`, `tests/inspector.test.ts`): `InspectorGraphNode`, `InspectorGraphEdge`, `InspectorDimensionDescriptor`, `InspectorGraphSnapshot`, `InspectorItemPayload`, `InspectorItemDetail`.

All files use browser-safe imports only (`zod`, `@noble/hashes/sha2.js`, `@noble/hashes/utils.js`, `../../core.ts`), `.ts` relative extensions, barrel imports, zero web/DOM/browser vocabulary, and zero `structure-audit` findings.

## Commands run and observed results
- `pnpm --filter @fluxiq/contracts exec vitest run src/connections` -> Exit 0; `Test Files 11 passed (11)`, `Tests 24 passed (24)`.
- `node scripts/typecheck-changed.mjs` -> Exit 0; `typecheck-changed: 87 file(s) in 2 project(s), 0 error(s), 4.6 s`.
- `pnpm --filter @fluxiq/contracts check` -> Exit 0 (`contracts:check` passed).
- `pnpm --filter @fluxiq/contracts build` + `Test-Path packages/contracts/dist/connections.{js,d.ts}` -> Exit 0; emitted `dist/connections.js` (`True`) and `dist/connections.d.ts` (`True`).
- `node scripts/structure-audit.mjs` -> 0 violations and 0 warnings across `packages/contracts/src/connections/**`, `packages/contracts/src/connections.ts`, and `packages/contracts/package.json` (2 unrelated violations outside owned paths: `environment-nodes/attributes/` naming and `docs/working/README.md`).

## Not verified
- Full monorepo test suite (`pnpm test`) and downstream bundle integration (`apps/web` or `@fluxiq/sdk` consuming `@fluxiq/contracts/connections`) were not run; only `@fluxiq/contracts` unit tests, typecheck, build, and `structure-audit` were run.

## Open questions or contradictions found
- Minor note: the brief referenced `@noble/hashes/sha256`, while `@noble/hashes@2.4.0` in `packages/contracts/package.json` exports SHA-256 via `@noble/hashes/sha2.js` (and `bytesToHex`/`utf8ToBytes` via `@noble/hashes/utils.js`), matching `packages/contracts/src/dataset-capture-digest/digest.ts`. Used `@noble/hashes/sha2.js` accordingly.
