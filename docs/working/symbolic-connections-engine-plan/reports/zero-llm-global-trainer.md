# Worker Report: zero-llm-global-trainer

## Outcome
Done

## What Changed and Why

Built a deterministic, zero-LLM ($0.00) dataset assembly pipeline that fetches and compiles official **Schema.org JSON-LD (Apache 2.0)** and **Open English WordNet YAML (CC BY 4.0)** plus universal stratified L1 `FactRule`s into the statically verified **FluxIQ Global Model v1 (`FLUXIQ_GLOBAL_MODEL_V1`)**, executed it against the live upstream datasets, and validated it end-to-end.

### New Files
1. `tools/knowledge-trainer/dataset-assembly/domain-filter.ts` — Strict domain-neutrality filter stripping web/browser/DOM/HTML/CSS/URL/selector/page/site/click/tab/cookie/iframe/xpath/scroll/aria terms while preserving neutral English/Schema.org words (`domain`, `table`, `package`, `composite`, `container`, `vessel`, etc.).
2. `tools/knowledge-trainer/dataset-assembly/schema-org.ts` — Fetches official `https://schema.org/version/latest/schemaorg-current-https.jsonld` (cached locally in gitignored `.tmp/knowledge-trainer-cache/`), parses `@graph` deterministically (offline-testable via `parseSchemaOrgOntology`), and extracts:
   - `rdfs:subClassOf` -> `is_a` taxonomy facts across all 37 core automation roots (`Action`, `TradeAction`, `BuyAction`, `OrderAction`, `SearchAction`, `FindAction`, `CreateAction`, `UpdateAction`, `DeleteAction`, `TransferAction`, `InteractAction`, `CommunicateAction`, `ControlAction`, `AssessAction`, `CheckAction`, `ConfirmAction`, `Product`, `Offer`, `Order`, `Invoice`, `Intangible`, `StructuredValue`, `PriceSpecification`, `MonetaryAmount`, `QuantitativeValue`, `Rating`, `Enumeration`, `ItemAvailability`, `ActionStatusType`, `OrderStatus`, `DigitalDocument`, `Message`, `Person`, `Organization`, `ItemList`, `ContactPoint`, `PostalAddress`) and their curated neutral subclasses.
   - Key `rdf:Property` `schema:domainIncludes` -> `has_property` facts (`price`, `availability`, `name`, `description`, `identifier`, `status`, `quantity`, `ratingValue`, `seller`, `customer`, `recipient`, `sender`, `text`, `value`, `totalPrice`, `orderNumber`, etc.).
   - Curated Action subclasses & Enumeration members (`InStock`, `OutOfStock`, `SoldOut`, `Discontinued`, `BackOrder`, `CompletedActionStatus`, `FailedActionStatus`, `ActiveActionStatus`, `OrderDelivered`, `OrderCancelled`, etc.) -> `ConceptLexiconEntry` items + `negates` facts.
3. `tools/knowledge-trainer/dataset-assembly/wordnet.ts` — Fetches official Open English WordNet YAML files from `https://raw.githubusercontent.com/globalwordnet/english-wordnet/main/src/yaml/` (`noun.Tops.yaml`, `noun.artifact.yaml`, `verb.possession.yaml`, `verb.change.yaml`, `verb.communication.yaml`, `verb.contact.yaml`, `verb.cognition.yaml`, `verb.motion.yaml`, `adj.all.yaml`), parses them with a zero-dependency deterministic YAML subset parser (`parseOewnYaml`), and extracts real synset clusters & hypernym `is_a` chains (`mug/cup/tumbler/flask/pitcher -> vessel -> container -> artifact`, `bag/basket/cart/tote/sack -> container`, `buy/purchase/acquire/procure`, `remove/delete/erase/discard`, `send/submit/transmit/dispatch`, `confirm/verify/approve/validate`, `search/locate/find/seek`, `edit/modify/alter/adjust`, `open/enter/launch/access`, `available/stocked/ready`, `unavailable/depleted/exhausted`).
4. `tools/knowledge-trainer/dataset-assembly/assemble.ts` — Merges `FLUXIQ_GLOBAL_MODEL_V0` + Schema.org + OEWN + 10 additional strictly stratified universal L1 `FactRule`s (25 total across strata 0–2), deduplicates by canonical ID and `(predicate, args)` signature, validates via `knowledgePackSchema.parse` and `verifyKnowledgeBase([pack], SHARED_BENCHMARK_ENVIRONMENT, { rejectShadowedRules: true })`, and stamps canonical SHA-256 `digest`.
5. `tools/knowledge-trainer/dataset-assembly/index.ts` — Directory barrel.
6. `tools/knowledge-trainer/dataset-assembly/tests/dataset-assembly.test.ts` — Offline unit tests covering domain filtering, Schema.org JSON-LD parsing, OEWN YAML parsing, and deterministic SHA-256 assembly repeatability.
7. `tools/knowledge-trainer/assemble-cli.ts` — Runnable CLI (`node --experimental-transform-types tools/knowledge-trainer/assemble-cli.ts`) that fetches upstream sources, assembles and writes `trained-v1.json`, verifies cold reload + compile latency, runs the Static Knowledge Verifier, and executes all 5 synthetic benchmark environments.
8. `packages/fluxiq/src/runtime/connections/global-model/trained-v1.json` — Real compiled `FLUXIQ_GLOBAL_MODEL_V1` artifact generated from live upstream Schema.org + OEWN datasets.
9. `packages/fluxiq/src/runtime/connections/global-model/global-model-v1.ts` — Loads `trained-v1.json` via `import trainedV1Raw from "./trained-v1.json" with { type: "json" };`, validates with `knowledgePackSchema.parse` and digest check, and exports `FLUXIQ_GLOBAL_MODEL_V1: KnowledgePack`.
10. `packages/fluxiq/src/runtime/connections/global-model/tests/global-model-v1.test.ts` — End-to-end test suite verifying schema/digest/counts/provenance, Static Verifier (0 errors), transitive Schema.org + OEWN `isSubtypeOf` chains, grounding of unseen synonyms (`Procure`, `Discard`, `Discontinued`, `Vessel`, `Flask`, `Verify`, `Order Delivered`), and all 5 synthetic benchmark environments (5/5 PASS, 0 LLM calls, < 10 ms median latency).

## Real Assembly Stats (`trained-v1.json`)

| Metric | Observed Value |
| --- | --- |
| Pack ID / Version | `fluxiq.global-model.v1` @ `1.0.0` |
| License | `Apache-2.0 AND CC-BY-4.0` |
| SHA-256 Digest | `d61b601786219703f6eccb25f47de916d322e7648015bcb014e842e3e0cbd4c1` (identical across repeated runs) |
| Compiled Model Digest | `pxi6rvnizsmpka5yrc3lrdqjrrysxaukc76ufe662hlla2qgbs2q` |
| Artifact Size | `333,910 bytes` (~326 KB) |
| Total Facts | `571` (`v0=97`, `Schema.org=381`, `OEWN=93`, `deduped=3`) |
| Total Lexicon Entries | `123` (`v0=17`, `Schema.org=83`, `OEWN=23`, `deduped=0`) |
| Stratified L1 Rules | `25` (`15` v0 + `10` universal v1 across strata 0–2) |
| Static Verifier | `ok=true` (`0` errors, `0` warnings) |
| Timings (live fetch / cached) | live fetch `1230.8 ms`, cached fetch `231.0 ms`, assemble `80.5 ms`, cold JSON load+Zod parse+KB compile `19.80–22.12 ms` |
| 5-Environment Benchmark | `5/5 PASS`, `23` decisions, median decision latency `0.993–1.335 ms`, `0` verifier errors, `0` LLM calls |

## Commands Run and Observed Results

1. `node --experimental-transform-types tools/knowledge-trainer/assemble-cli.ts` (run twice: live fetch + cached re-run):
   - Exit 0 both times; identical SHA-256 digest `d61b601786219703f6eccb25f47de916d322e7648015bcb014e842e3e0cbd4c1`.
   - `Facts (571): v0=97, Schema.org=381, OEWN=93, deduped=3`
   - `Lexicon (123): v0=17, Schema.org=83, OEWN=23, deduped=0`
   - `Stratified L1 Rules: 25`
   - `Static Verifier: ok=true (errors=0, warnings=0)`
   - `5-Env Benchmark: 5/5 PASS | decisions=23 | median=0.993ms (run 1) / 1.335ms (run 2) | verifierErrors=0 | llmCalls=0`
2. `pnpm --filter fluxiq exec vitest run src/runtime/connections/global-model`:
   - `Test Files  2 passed (2)`, `Tests  8 passed (8)` (`global-model.test.ts` 4/4, `global-model-v1.test.ts` 4/4).
3. `pnpm exec vitest run tools/knowledge-trainer/dataset-assembly/tests/dataset-assembly.test.ts`:
   - `Test Files  1 passed (1)`, `Tests  3 passed (3)` in 29 ms.
4. `pnpm --filter fluxiq exec tsc -b tsconfig.build.json`:
   - Exit 0 (no errors); verified emitted `packages/fluxiq/dist/runtime/connections/global-model/trained-v1.json` (`True`) and `global-model-v1.js` (`True`).
5. `pnpm exec tsc --noEmit -p tools/knowledge-trainer/tsconfig.json`:
   - Exit 0 (no errors).
6. `node scripts/typecheck-changed.mjs`:
   - `typecheck-changed: 269 file(s) in 5 project(s), 0 error(s), 14.6 s`.
7. `node scripts/structure-audit.mjs --rule web-vocabulary --rule module-reach --rule bounds-register`:
   - `structure-audit: passed (0 warning(s), 6 baselined).`

## Not Verified
- Did not wire `FLUXIQ_GLOBAL_MODEL_V1` into `packages/fluxiq/src/runtime/connections/global-model/index.ts`, `inspector-api/`, or `apps/web/` (explicitly listed under Must not touch; left for supervisor integration).
- Full monorepo `pnpm check` / `pnpm test` across unrelated packages was not run; only the scoped checks named in the brief plus `tsc -b tsconfig.build.json` and offline `dataset-assembly` unit tests were run.

## Open Questions / Notes for Integration
- `packages/fluxiq/src/runtime/connections/global-model/index.ts` does not yet re-export `./global-model-v1.ts` because it was in the must-not-touch list; once the supervisor adds `export * from "./global-model-v1.ts";` to `global-model/index.ts`, `inspector-api` and `runtime/connections/index.ts` can consume `FLUXIQ_GLOBAL_MODEL_V1` directly.
- Note that `shared-l2-pack.ts` declares `dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id]`; callers pairing it with `FLUXIQ_GLOBAL_MODEL_V1` should update or rebase `dependsOn` to `FLUXIQ_GLOBAL_MODEL_V1.id`.
