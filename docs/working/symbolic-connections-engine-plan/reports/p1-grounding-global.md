# Worker Report: p1-grounding-global

## Outcome

Done

## What Changed and Why

Implemented the deterministic linguistic/value grounding pipeline and the seed domain-neutral Global Model v0 under `packages/fluxiq/src/runtime/connections/`:

1. **`packages/fluxiq/src/runtime/connections/grounding/`**
   - `normalize.ts`: deterministic NFKC + lowercase + punctuation/contraction normalization (`normalizeText`), alphanumeric tokenization (`tokenizeText`), lightweight English lemmatizer with irregulars, silent-e stems, doubled-consonant handling, and invariant guards (`lemmatizeToken`, `lemmatizeTokens`), plus combined `analyzeText`.
   - `negation.ts`: clause-scoped negation analysis (`findNegatedTokenIndices`, `analyzeNegation`, `detectPolarity`, `flipPolarity`) covering multi-word negative phrases (`out of stock`, `sold out`, `not available`, `no items`, etc.), negation triggers (`not`, `no`, `cannot`, etc.), inherent negative states (`disabled`, `unavailable`, etc.), and `un-` prefixes with a non-negative allowlist (`unit`, `unique`, etc.).
   - `values.ts`: deterministic typed extractors (`extractCurrencies`, `extractRatings`, `extractPercents`, `extractCounts`, `extractIsoDates`, `extractTypedValues`) covering currency symbols & ISO codes, fraction/star ratings (without colliding with dates), percentages, labeled/unit counts with lemmatized units, and calendar-validated ISO dates.
   - `lexicon-match.ts`: deterministic `matchLexicon` matching normalized tokens, lemmas, and single-gap verb+object phrases against `ConceptLexiconEntry[]`, flipping polarity under clause-scoped preceding negation, propagating `negatesConcepts`, and sorting deterministically by strength and canonical tie-breakers.
   - `ground-text.ts`: `groundAttributeText` emitting strictly typed, schema-valid `SymbolicObservation[]` (`text_tokens`, `parsed_currency`, `parsed_rating`, `parsed_percent`, `parsed_count`, `parsed_date`, and `phrase_concept` with `evidenceGrade: "linguistic_hypothesis"`).
   - `index.ts`: directory barrel.
   - `tests/{normalize,negation,values,lexicon-match,ground-text}.test.ts`: 20 unit tests verifying determinism, lemmatization, negation scoping/flipping, value extraction, lexicon matching, and `symbolicObservationSchema` conformance.

2. **`packages/fluxiq/src/runtime/connections/global-model/`**
   - `taxonomy-facts.ts`: `GLOBAL_TAXONOMY_FACTS` with curated domain-neutral Schema.org/OEWN-inspired `is_a`, `part_of`, `contains`, `indicates`, `negates`, `associated_with`, and `has_property` facts.
   - `core-lexicon.ts`: `CORE_LEXICON_ENTRIES` covering `add_to_cart`, `open_item`, `submit_form`, `confirm_order`, `available`, `unavailable`, `auth_gate`, `next_batch`, `previous_batch`, `search`, `remove_item`, `validation_error`, `order_confirmed`, `triage_flag`, `approve_item`, `reject_item`, and `cart_view` with rich surface forms and synonyms.
   - `l1-rules.ts`: `GLOBAL_L1_RULES` with 15 strictly stratified (strata 0–2), acyclic `FactRule`s propagating `container_price`, `container_rating`, `item_available`, `view_state`, `control_unavailable`, `view_blocked`, `container_purchasable`, and `workflow_status`.
   - `global-model.ts`: assembles `FLUXIQ_GLOBAL_MODEL_V0: KnowledgePack` (`layer: "l1_global"`, `license: "Apache-2.0 / CC-BY-4.0 curated"`) with canonical SHA-256 `digest` via `computeKnowledgePackDigest`.
   - `index.ts`: directory barrel.
   - `tests/global-model.test.ts`: 4 unit tests validating `knowledgePackSchema`, digest integrity, unique IDs, required taxonomy/lexicon coverage, and strict stratification with zero cycles.

## Commands Run and Observed Results

- `pnpm --filter fluxiq exec vitest run src/runtime/connections/grounding src/runtime/connections/global-model` -> `Test Files 6 passed (6), Tests 24 passed (24)` (1.08s).
- `node scripts/typecheck-changed.mjs` -> `typecheck-changed: 123 file(s) in 2 project(s), 0 error(s), 4.0 s`.
- `node scripts/structure-audit.mjs --rule web-vocabulary --rule module-reach --rule bounds-register` -> `structure-audit: passed (0 warning(s), 6 baselined).`
- `node scripts/structure-audit.mjs` (full audit) -> 0 violations and 0 warnings on any file in `grounding/` or `global-model/` (1 unrelated repo-wide violation: `docs/working/README.md` out of date with working-doc headers).

## Not Verified

- Integration with `working-memory/`, `knowledge-base/` Static Verifier, and `inference/` forward chainer (built in parallel/next steps and outside this worker's owned paths).
- Full `pnpm check` / `pnpm test` across all packages.

## Open Questions or Contradictions Found

- None. Note for downstream `working-memory/` / `inference/` integration: L1 `FactRule`s assume parent links are emitted as `node_parent(childNodeId, parentNodeId)`, node attributes as `node_attr(nodeId, attrName, value)`, and grounded observations use the exact predicates produced by `groundAttributeText` (`parsed_currency`, `parsed_rating`, `phrase_concept`, etc.).
