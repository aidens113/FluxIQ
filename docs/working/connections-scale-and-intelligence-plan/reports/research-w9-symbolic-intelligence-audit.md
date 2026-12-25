# Symbolic Intelligence & Dataset Mining Audit (W9)

**Date:** 2026-12-25  
**Scope:** Read-only audit of FluxIQ's `.fxkm` knowledge stores, Mind2Web trainer and cached 1,009-task dataset, L1/L2 rules, planner, goal compiler, grounding, working memory, learning, and safe probing subsystems.  
**Verdict:** FluxIQ's symbolic infrastructure (`FXKM`, K3 soundness, stratified forward chaining, observability gate, static verifier, Popper-style ILP primitives) is **architecturally sound**, but its **actual deployed intelligence is severely bottlenecked by 4 systemic disconnects** — not by fundamental limits of symbolic reasoning:
1. **Unwired engines & dead knowledge:** 28,376+ VerbNet facts in `global-model.fxkm`, `induceRelationalRule`, `extractMdlPredicateAbstractions`, `compileHierarchicalSubgoalChunks`, and all 771 lines of WSD in `grounding/lexicon-match.ts` have **zero live runtime callers** (or are called without context).
2. **A silent VerbNet 3.4 parser bug:** `verbnet-frames.ts` drops `bool="!"` negation and regex-matches legacy `start(E)/end(E)` syntax instead of VerbNet 3.4's `e1/e2/e3/e4` subevent ordering, reducing **4,502 semantic predicates to 0 parsed preconditions and 0 parsed effects** (only the 2 curated `purchase.standard` facts exist).
3. **Massive data discard in Mind2Web:** `mind2web-trainer.ts` only induces `kind::action` affordance facts (capped at **7 rules**), throws away **~2.5–3.3M real negative DOM candidates** (measured **419 neg/step** on rows 0–4), discards all `cleaned_html` trees (no step→step diffs or parent→child structure), drops 9.7% unmapped tags and 10.1% longer labels, and ignores all 1,009 task instructions.
4. **Hand-tuned crutches masking planner/compiler gaps:** `goal-compiler/grammar.ts` misses **95.8% (967/1,009)** of real Mind2Web tasks; `web/rules/transition-rules.ts` substitutes fake `supportCount`/`specificity` integers for goal-directed planning and relies on 13 magic `input_binding` names, while `webEnvironmentActions` sets **`explorable: true` on 0 actions** (disabling safe probing on web entirely).

---

## Baseline Empirical Measurements (Verified on Disk)

| Artifact | Key Facts |
| --- | --- |
| `D:\FluxIQ_Connections_Experimental\.fluxiq\models\global-model.fxkm` | **34.1 MB** (`FXKM v2`), permissive build: `179,319` symbols, `217,435` facts, `140,513` lexicon entries, **`85` rules** (`fact: 85`, `transition: 0`, `method: 0`). Sources: `fluxiq-global-v0` (15), `fluxiq-global-v1` (10), `fluxiq-ui-workflow-pack` (60; stale doc comment says 34). |
| `D:\FluxIQ_Connections_Experimental\.fluxiq\models\global-model.sqlite` | **253.3 MB** legacy SQLite (`CC-BY-SA-4.0` ConceptNet 5.7 included — **stale** vs `.fxkm`): `1,032,676` symbols, `323,361` facts, `215,009` lexicon, `59` rules. VerbNet predicate counts: `action_frame: 20,108`, `action_frame_semantics: 4,502`, `action_frame_role: 3,762`, **`action_frame_precondition: 2`, `action_frame_effect: 2`**. |
| `D:\FluxIQWebExtension-Connections-Experimental\.fluxiq\models\env-web.fxkm` | **233.9 KB**: `141` facts, `48` lexicon, `97` rules (`fact: 58`, `transition: 35`, `method: 4`). Rule sources: `fluxiq.env-web.l2` (90), **`dataset:osunlp/Mind2Web@CC-BY-4.0` (7)**. |
| `env-cli-devops.fxkm` / `env-desktop-mobile.fxkm` | `193.0 KB` (`40` L2 rules: 31 fact, 9 transition) / `168.4 KB` (`28` L2 rules: 18 fact, 10 transition). |
| `structural-sample.json` (Mind2Web `CC-BY-4.0`) | **4.31 MB**: `1,009` tasks (HF `train` split only), `7,775` actions, `73` websites, `3` domains (`Travel: 4,082`, `Shopping: 2,309`, `Entertainment: 1,384`), `17` subdomains. Task step length: min `2`, p25 `4`, median `6`, p75 `10`, p90 `14`, max `37`, avg `7.71`. |
| Live Mind2Web rows 0–4 (`datasets-server.huggingface.co`) | `58` positive candidates vs **`24,321` negative DOM candidates** (`187.7`, `173.4`, `520.1`, `700.6`, `761.3` neg/step; avg **`419.3` neg/step**). Every step has `cleaned_html` and `raw_html`. |
| `goal-compiler/grammar.ts` vs 1,009 Mind2Web tasks | **Hits: `42/1,009` (4.2%)** — `purchase: 41`, `extract: 1`, `submit: 0`, `restricted: 0`. **Misses: `967/1,009` (95.8%)**. |

---

## 1. Plain English Instruction Understanding Without an LLM

### Current Reality & Measured Gaps
- `packages/fluxiq/src/runtime/connections/goal-compiler/grammar.ts` is 4 hardcoded regex buckets (`PURCHASE_VERB_RE`, `EXTRACT_VERB_RE`, `SUBMIT_VERB_RE`, `RESTRICTED_VERB_RE`).
  - Top real Mind2Web opening verbs it completely misses: `find` (401 tasks, 39.7%), `show` (101), `search` (72), `browse` (60), `check` (48), `add` (43), `book` (38), `get` (25), `open` (17), `look` (15), `what` (14), `view` (13).
  - Even on its 41 `purchase` hits, `extractPurchaseTargetPhrase` blindly strips stop words and dumps the entire remaining sentence into one `item matches_concept "..."` literal constraint.
- **Linguistic phenomena across the 1,009 real Mind2Web tasks:**
  - `for` / beneficiary / scope clauses: **441** (43.7%)
  - Quantifiers / numeric counts (`all`, `every`, `each`, `first`, `top K`, `<N> <noun>`): **403** (39.9%)
  - Coordination (`and`): **372** (36.9%)
  - Non-ISO dates / times (`March 18`, `April 5th`, `5pm`, `next week`): **251** (24.9%)
  - Comparatives / superlatives (`cheapest`, `highest rated`, `lowest`, `best`, `nearest`): **225** (22.3%)
  - Multi-clause commas: **222** (22.0%)
  - Pronouns / demonstratives (`it`, `them`, `that`, `those`, `this`, `these`): **147** (14.6%)
  - Ranges (`from ... to ...`): **123** (12.2%)
  - Price/metric bounds (`under`, `below`, `less than`, `at most`): **54** (5.4%)
  - Conditionals (`if`, `when`, `unless`): **23** (2.3%)
  - Negation (`not`, `no`, `without`, `except`, `excluding`, `avoid`): **22** (2.2%)
  - Disjunction (`or`): **10** (1.0%); explicit sequencing (`then`): **8** (0.8%)
- **Huge tractable win:** **77.7% (`981/1,262`) of real `TYPE`/`SELECT` action values appear verbatim as substrings of `confirmed_task`** (`phrase: 836`, `date: 195`, `number: 101`, `shortCode: 99`, `email: 31`).
- **Value/text grounding defects:**
  - `grounding/values.ts`: Only parses `ISO_DATE_PATTERN` (`YYYY-MM-DD`). Zero support for `"March 18"`, `"April 5th 2023"`, `"04/05/2023"`, `"5pm"`, `"11 am"`, `"$25 to $50"` ranges, `"under 10 dollar"` (missing bare `dollar`/`dollars`/`usd` words), email addresses, phone numbers, or ZIP codes.
  - `grounding/negation.ts:192-215`: `inNegationScope` stays `true` until punctuation or `CLAUSE_BREAKER_TOKENS`, so `"not expensive and in stock"` falsely negates `"in stock"`. `lexicon-match.ts:593` only checks `negatedIndices.has(span.startIndex)` (missing mid-phrase negation), and `values.ts` ignores negation completely (`"not over $50"` / `"avoid $20"` still emits positive `parsed_currency`).
  - `grounding/normalize.ts:305`: `normalizeText` does **not** split camelCase (`"firstName"` → `"firstname"`), breaking `web.fact.field-matches-*` against UI labels like `"First Name"`.
  - **Dead WSD:** `planner/session.ts:154-161` → `ground-text.ts:192` calls `matchLexicon(text, lexicon)` with **no `LexiconMatchContext`** (`role`, `offeredActions`, `coOccurringConcepts`). All 771 lines of context-aware WSD in `lexicon-match.ts` are bypassed in live execution.

### How Far We Can Push Compositional Zero-LLM Parsing (Concrete Architecture)
1. **Fix VerbNet 3.4 ingestion (`tools/knowledge-trainer/full-global/verbnet-frames.ts:133-239`)** — parse ordered subevents (`e1` initial state, `e2` action, `e3`/`e4` culminating state, plus NFD normalization for `ë` → `e`), preserve `PRED bool="!"` polarity, and emit real `action_frame_precondition` / `action_frame_effect` with signed polarity. Verify against real VerbNet 3.4 XML, not synthetic 3.2 snippets.
2. **Stage 1 — Typed Entity & Value Span Extractor:** Expand `grounding/values.ts` to cover relative/natural dates & times (anchored to an explicit injected `referenceDate`, keeping replay deterministic!), numeric ranges (`from X to Y`, `$X–$Y`, `between X and Y`), bare currency words (`dollar(s)`, `euro(s)`, `pound(s)`), emails, phone numbers, postal codes, and comparative bounds (`lt/lte/gt/gte/neq`) — tagging every span with polarity from local negation scope.
3. **Stage 2 — Clause Segmentation & Discourse Graph:** Split on explicit discourse markers (`then`, `before`, `after`, `and` between verb phrases, `or`, `if/when/unless`, `,`) producing typed AST nodes: `sequence(...)`, `all_of(...)`, `any_of(...)`, `conditional(cond, then, else?)`. Scope negation strictly to the current NP/VP/PP chunk rather than running across `and`.
4. **Stage 3 — VerbNet Frame Slot Filler:** Lookup the clause head verb in L1 `action_frame` + `action_frame_role` + `action_frame_semantics` (and `is_a` verb clustering so `book`/`reserve`/`schedule` share booking slots and `find`/`search`/`browse`/`show`/`check`/`locate` share query/retrieval slots!). Map syntactic prepositions (`in/at/near` → `Location`, `from` → `Initial_Location`, `to` → `Destination`, `on/for` → `Time/Duration`, `with` → `Attribute/Filter`, `under/below/over` → numeric `Constraint`) into structured `GoalSpec` slots & `inputBindings` instead of magic hardcoded names.
5. **Stage 4 — Quantifiers & Discourse Anaphora:**
   - Map `all/every/each` → `select: { mode: "all" }`, `first N / top K` → `limit: N`, `cheapest/lowest/earliest/nearest` → `orderBy + direction: "asc"`, `highest/most/latest/newest` → `orderBy + direction: "desc"`, `none/no/without/excluding` → negated `GoalConstraint`.
   - Maintain a lightweight salience-ordered entity register across clauses (`last_item`, `last_set`, `last_container`, number agreement `singular` vs `plural`) to bind `it/this/that` → singular entity and `them/these/those` → plural set.
6. **Stage 5 — Exact Ambiguity Detection (Never Guess):** Emit a typed `GoalParseOutcome = { kind: "compiled", goal } | { kind: "ambiguous", candidates[], reason } | { kind: "unparsed", span, missingConcept }` whenever:
   - Two VerbNet frames or slot attachments tie within a margin (e.g., PP-attachment ambiguity: `"find hotels with pools in Paris or London"`),
   - A pronoun has ≥2 compatible antecedents in the salience register,
   - A quantifier scope is ambiguous (`"every item under $20 or $30"`),
   - Negation conflicts with a polarity-flipped lexical sense, or
   - Required frame slots are missing (e.g., `"book a flight"` without origin/destination/date).
   - Ambiguous parses route cleanly to **Teacher-LLM-on-gap** (or user clarification when the goal itself is underspecified).

### Honest Ceiling (Zero-LLM NL Understanding)
- **Today:** **4.2%** exact grammar hit rate on real Mind2Web tasks.
- **Realistic ceiling after Stages 1–5 + VerbNet 3.4 fix:** **~55–70%** zero-LLM compilation on structured procedural/imperative tasks (catalog/search/filter/booking/form/CLI/data-extraction), plus **~15–20%** converted into *safe* `ambiguous` / `missing_slot` diagnostics instead of silent garbage constraints. *(Estimate based on Mind2Web task structure — must be measured via held-out split.)*
- **Permanent LLM/Human territory (~15–30% of open-ended instructions):** Pragmatic/world-knowledge intent (`"pick something my dad would like"`), implicit multi-sentence coreference across >2 entities, idioms/sarcasm/indirect requests, open-ended synthesis/writing/judgment (`"summarize why this looks suspicious"`), novel domain jargon not in L1/L2/L2.5, and genuinely underspecified prompts. Keep **Teacher-LLM-on-gap + cached `goalHash` template reuse** permanently for this tail.

---

## 2. Automatically Understanding Unfamiliar Environments

### Current Reality & Measured Gaps
- **`working-memory/state-diff.ts`** computes purely syntactic diffs (`nodesAdded`, `nodesRemoved`, `attrsChanged`, `contextChanged`).
  - **Identity-churn bug:** Because `webEnvironment` sets `WEB_SHOWN_ATTRIBUTES.text.weight = 24`, any action mutating a control's text (`"Add to Cart"` → `"Added"`, `"Show more"` → `"Show less"`, `"Follow"` → `"Following"`) causes `mintDeterministicNodeId` to mint a **new `nodeId`**. `state-diff.ts` emits `nodesRemoved: [old]` + `nodesAdded: [new]` instead of `attrsChanged(node, text)`, blinding causal diff learners to in-place state toggles.
- **`working-memory/ingest.ts:276-298`** emits `sibling_of` as **`O(k²)` pairwise observations** (a 100-row table generates **9,900 `sibling_of` facts per step**!) while emitting **no** `child_index`, `next_sibling`, `descendant_of` (bounded depth), `subtree_size`, or repeating-template group IDs.
- **`knowledge-gap/safe-prober.ts`** ranks candidates purely alphabetically (`action`, `nodeId`) with `returns: "data"` first — zero structural-class deduplication (would probe 50 identical product links one by one!) and zero information-gain ranking. Worse: **`domain/src/environment/actions.ts` declares `explorable: true` on zero actions**, so safe probing is **100% inactive on the real web environment**.
- **No causal discovery engine:** Nothing turns `(beforeState, action, targetCluster, afterState, diff)` into inferred semantic roles (modal, validation error, filter, cart, pagination, loading, auth gate).

### Concrete Design for Unfamiliar Environment Comprehension
1. **Structural Node Alignment & Semantic Diff Classifier (`working-memory/causal-diff.ts`):**
   - Align `removed` ↔ `added` nodes within the same `parentId` (or matched container) by `(child_index, kind/actions, non-text attributes)` before classifying removals/additions, recovering true in-place toggles (`"Add to Cart"` → `"Added"`, `"Expand"` → `"Collapse"`).
   - Emit domain-neutral causal event observations (`causal_effect(action, targetCluster, effectKind, evidence)`):
     - **`overlay_opened` / `overlay_closed`**: sudden appearance/disappearance of a subtree whose root sets `covered` / `modal` / `layer` or suppresses background node actionability across ≥N background siblings.
     - **`validation_error_appeared` / `cleared`**: new non-actionable negative-polarity node appearing adjacent to an input/submit target without context/route change, or `invalid` flag flipping.
     - **`collection_filtered`**: repeated-template container count changes (`|after| < |before|` or item-set subset) while header/nav/chrome stays intact and a filter/search control was acted on.
     - **`window_paginated`**: repeated-template container count stays ~constant, **item-set Jaccard overlap ≈ 0** (disjoint items!), template signature matches, and chrome stays intact.
     - **`loading_transition`**: transient appearance of disabled controls / status text / shrinking item list with `settled: false`, followed by restoration of `settled: true` and new content.
     - **`auth_gate_triggered`**: route/overlay transition introducing a `credential_control` (e.g., `field:password`) or auth prompt blocking the prior goal container.
     - **`collection_accumulated` (cart/watchlist/selection)**: scalar counter inside a persistent header/badge increments by `+1` (parsed integer delta!) after acting inside a repeated card item.
     - **`route_navigated` / `state_toggled` / `no_op`**.
   - Store inferred effects as `l2_5_workspace` `hypothesis` facts with exact empirical counts so later planning/exploration updates priors online (Bayesian/beta confidence) without contaminating L1/L2.
2. **Unsupervised Structural Role & Hierarchy Induction (`working-memory/structure-induction.ts`):**
   - Replace `O(k²)` `sibling_of` with `O(k)` `next_sibling`, `child_index`, bounded-depth `ancestor_of(node, anc, depth)` (fixing the 1-hop `child_of` & depth-2 modal hardcodes!).
   - Compute a 1–2 hop Weisfeiler-Lehman subtree hash over `(kind, actions, child_kinds_multiset)` (never text values!). Siblings sharing the same hash with count ≥ 3 induce a **`repeating_group(parentId, templateHash, count)`** and promote each sibling to a **`record_container`**, automatically associating deeply nested prices, badges, ratings, and action buttons with their owning card without site-specific rules!
   - Induce zone roles from graph statistics: high link-to-text density repeated across views → `chrome_nav`/`footer`; cluster of input/select/checkbox nodes sharing one parent with a positive-polarity submit trigger → `form_region`; subtree covering background nodes → `overlay_region`.
3. **Safe Non-Lasting Active Exploration (Upgrade `safe-prober.ts` + `webEnvironmentActions`):**
   - **Equivalence-class deduplication:** Group candidate `(action, node)` probes by `(action, templateHash, zoneRole, concept)`; probe at most **1 representative per class** per state signature instead of all 50 product links.
   - **Information-gain / novelty scoring:** Prefer untried structural classes, read-only actions (`read`, `read_list`, `wait_for_text`), and actions predicted to resolve an active `missingConditions` predicate in the proof tree's `runnerUps`.
   - **Undo-verified reversibility:** Track pre-probe `stateSignature` and auto-record whether a follow-up inverse action (`close`, `clear`, `back`, toggle off) restores it — promoting verified-reversible controls and quarantining unexpected side effects.
   - **Web env fix:** Mark genuinely safe read-only/non-mutating actions (`read`, `read_list`, `hover`, `scroll`, `wait_for_text`) as `explorable: true` (keeping `click`, `type`, `keypress`, `dialog`, `upload`, `download`, `navigate` fail-closed unless explicitly verified non-lasting via `lastingAct` + `action_risk`!).
4. **Cross-Environment Transfer (Web, Desktop, Mobile, CLI, Visual):**
   - **What transfers directly today:** L1 abstract concepts (`action_risk`, `action_alias`, `unit_conversion`, `format_valid`, `temporal_rel`, `math_eval`, `is_a` closures) and abstract causal event kinds (`overlay_opened`, `collection_filtered`, `window_paginated`, `auth_gate_triggered`, `validation_error_appeared`, `loading_transition`).
   - **What blocks transfer today:** L2 packs invent incompatible predicate names (`web_view_loading` vs L1 `view_state("loading_state")`; `web_auth_gate_active` vs L1 `view_state("auth_gate")`; `web_form_incomplete` vs L1 `workflow_status`). Standardizing on **one L1 canonical state & role ontology** lets Web (`click`/`button`/`dialog`), Desktop/Mobile (`tap`/`press`/`modal_sheet`), CLI (`exec`/`flag`/`confirm_prompt`), and Visual (bounding-box-derived `container`/`occludes`/`adjacent_to`) all share **one set of L1 transition/recovery rules and causal state-diff classifiers** while each L2 pack only maps raw client attributes/actions → canonical roles + `action_alias`.

---

## 3. Mining 10–50× More Procedural Intelligence from Datasets

### Root-Cause Diagnosis: Why Mind2Web Only Yielded 7 Induced Rules
Inspecting `D:\FluxIQWebExtension-Connections-Experimental\domain\src\connections\mind2web-trainer.ts` alongside `structural-sample.json` and `env-web.report.json`:

1. **Rule induction is mathematically capped at ~10–15 rules:** Lines 670–676 *only* call `buildSyntheticAffordanceFactRule(kind, actionName, ...)` for `sites >= 5 && count >= 15`. With 13 keys in `TAG_TO_WEB_KIND` (mapping to ~10 distinct `kind` values) and only 3 ops observed in Mind2Web (`click`, `type`, `select`), it is **mathematically impossible** to get more than a handful of rules! Exactly 7 pass (`link::click` 2102/73s, `button::click` 1955/71s, `clickable::click` 924/69s, `field::type` 900/73s, `field::click` 453/59s, `li::click` 319/45s, `select::select` 288/45s); `checkbox::click` (42/4s) is dropped.
2. **Discards ~2.5–3.3M real negative DOM candidates:** `fetchOrLoadMind2WebSample` (line 185 comment + lines 318–323) strips `neg_candidates`, `raw_html`, and `cleaned_html` immediately on download. Live inspection of HF rows 0–4 showed **58 positive vs 24,321 negative candidates (~419 neg/step)**. Extrapolated to 7,775 steps, the trainer throws away the **entire contrastive signal** needed to learn *why* a user clicked element X instead of the other 418 elements on the page!
3. **Discards 9.7% unmapped tags (`758/7,775` actions):** `label` (372), `img` (147), `path` (40), `td` (39), `link` (32), `p` (19), `h4` (13), `i` (10), `circle` (9), `h3` (9). (117 other actions like `filter-chip`, `select-checkbox`, `fsw-airport-item` were rescued via `roleAttr`.) Unmapped tags also **break bigram chains** (`prevAction = undefined` at line 529!).
4. **Crippled lexicon mining:** Drops phrases `> 32 chars` or `> 4 words` (`787/7,775` = **10.1%**), then *only* retains phrases matching a hardcoded 21-regex `PHRASE_CONCEPT_MAP` — covering only **`1,319/7,775` (17.0%)** actions total and **`847/7,775` (10.9%)** multi-site! It discards **324 multi-site phrases** (`sites >= 2`) such as `last name` (14s/26c), `from` (13s/37c), `price` (13s/24c), `first name` (13s/18c), `to` (12s/43c), `price low to high` (12s/35c), `email address` (11s/13c), `zip code` (8s/12c), `distance` (8s/10c), `filters` (6s/15c), `book now` (6s/8c), `price lowest first` (6s/9c), `highest rated` (4s/14c).
5. **Truncated passive n-grams:** Emits bigrams as passive facts (never `TransitionRule`/`MethodRule` priors!), **hard-truncated at 40** even though `structural-sample.json` contains **101 bigrams (`sites>=3, count>=4`), 247 trigrams, and 226 4-grams**!
6. **Observability projection mismatch (`env-web.report.json`):** `rawCandidateGap` rejects **13/19** raw Mind2Web DOM attributes:
   - Hidden (`showToModel: false`): `classNames` (6,590), `elementId` (2,103), `label`/`aria_label` (1,498), `role` (1,436). *(Note: intentionally hidden for LLM context, but `label` & `role` are folded client-side into `name`/`kind` — the trainer checks raw names instead of mapping `aria_label → name` and `role → kind`!)*
   - Undeclared: `bounding_box_rect` (7,362 = 94.7%), `backend_node_id` (7,362), `data_pw_testid_buckeye_candidate` (7,362), `is_clickable` (3,909 = 50.3%!), `input_value` (1,340 = 17.2%!), `text_value` (13), `input_checked` (10), `aria_description` (2).
7. **Zero task-instruction mining:** Completely ignores `confirmed_task` (1,009 strings) and `value` alignment (where **77.7%** of typed/selected values appear verbatim in `confirmed_task`!).
8. **Dataset size note:** HF `datasets-server` only exposes `train` (1,009 tasks); keep upstream test splits (`test_task`, `test_website`, `test_domain`) strictly held out for evaluation — **never** train on them.

### Exact Algorithms to Mine 10–50× More Real Intelligence from Mind2Web
1. **Hard-Negative Contrastive Rule Mining (Target: ~80–200 real `FactRule`/`TransitionRule` candidates):**
   - Stream `osunlp/Mind2Web` rows one task at a time (without persisting raw HTML dumps); parse `cleaned_html` into `EnvironmentView`-equivalent attribute vectors (mapped strictly through `webEnvironment` exposed attributes: `kind`, `text`, `name`, `placeholder`, `value`, `checked`, `disabled`, `required`, `offers_action`, plus `parent_kind`, `ancestor_depth`, `is_in_form`, `is_in_header_nav`, `is_in_dialog`, `sibling_count`).
   - Pair each `pos_candidate` against **hard negatives** (same `tag`/`kind` OR same `offers_action` OR overlapping task tokens — *not* trivial `<div id="Root">` wrappers!).
   - Run **information-gain / precision-recall decision-list induction** (or upgraded `induceRelationalRule` with mode bias + Gini splitting) conditioned on `(task_intent_class, step_op)`: learn exact discriminative predicates separating chosen controls from unchosen distractors (e.g., `task=search + op=TYPE` → `kind=field[search] | placeholder~search`, not generic `input`; `task=filter + op=CLICK` → `in_sidebar/aside & kind=checkbox|button`, not `header nav link`; `op=CLICK` on `sort` vs `pagination` vs `variant` vs `add_to_cart`).
   - Stamp every rule with **real empirical `supportCount`, `distinctContextCount` (websites), held-out precision/recall**, and pass through `filterRulesByObservabilityGate` + `verifyKnowledgeBase`.
2. **Multi-Step Sequence & State-Transition Workflow Mining (Target: ~40–100 `MethodRule` workflow skeletons):**
   - Parse step `t`'s `cleaned_html` and step `t+1`'s `cleaned_html` to extract **real DOM state-transition diffs** (form expanded, dropdown opened, filter applied, modal opened/closed, cart/count changed, results replaced).
   - Lift raw `(tag, op)` sequences into canonical `(role, op, concept_or_slot, effect_kind)` events and run **PrefixSpan** (minimum support: `sites >= 3`, `count >= 4`) to mine variable-length reusable `MethodRule` subgoal sequences (`search_field:type -> search_submit:click -> results_loaded`, `filter_toggle:click -> apply_filter:click`, `variant_select -> add_to_cart -> proceed_checkout`, `field(first_name):type -> field(last_name):type -> field(email):type -> submit:click`).
   - Remove the arbitrary 40-bigram cap; store ranked Markov transition priors (`P(next_step | prev_step, task_verb)`) in L2 to guide planner tie-breaking *instead* of fake `supportCount` constants!
3. **Cross-Site Distributional Synonym & Affordance Clustering (Zero Regex Hardcoding):**
   - Build a sparse feature vector for every multi-site normalized action phrase (`sites >= 2`, relaxing the 32-char/4-word cap via head-phrase extraction so `"Add to bag - Free Shipping"` contributes `"add to bag"`!): features = `[op distribution, element kind/role distribution, parent zone, task verb co-occurrence, previous/next step concept distribution, state-diff effect kind]`.
   - Cluster phrases via **cosine similarity / mutual-information graph connected components** (strictly within compatible `op` + `effect_kind` so `"Delete"` never merges with `"Save"`!).
   - Automatically discovers cross-site equivalences from real data: `"add to bag" ≈ "add to cart" ≈ "buy now" ≈ "add to basket"`, `"price low to high" ≈ "price lowest first"`, `"book now" ≈ "reserve"`, `"zip code" ≈ "postal code"`, `"filters" ≈ "refine"`, `"email address" ≈ "email"`. Feed into L2 lexicon as `evidenceGrade: "corroborated"` with `matchWeight` scaled by cluster coherence!
4. **Task-Verb → Slot → Target-Attribute Alignment Mining:**
   - For the `981/1,262` (77.7%) steps where `value` appears verbatim in `confirmed_task`, extract the `(left_preposition, value_type, target_placeholder/name/label, op)` tuple (e.g., `"on <DATE>"` → `date input`, `"email <EMAIL>"` → `email field`, `"from <LOC> to <LOC>"` → origin/destination fields, `"for <N> guests"` → guest select/input, `"under $<NUM>"` → max-price filter). This trains **both** the compositional goal parser (Section 1) and the field-binding matcher (fixing hardcoded `input_binding` names!).

### Verified Permissive Additional Datasets (Live API / License Check on 2026-12-25)

| Dataset / Repo | Verified License (Source) | Gated? | Real Extractable Symbolic Value | Use |
| --- | --- | --- | --- | --- |
| `osunlp/Mind2Web` | **`CC-BY-4.0`** (HF API) | No | 1,009 train tasks, 7,775 steps, **~419 neg candidates/step**, `cleaned_html` trees (train only; hold out upstream test splits!) | **Train L2 Web** |
| `iMeanAI/Mind2Web-Live` | **`CC-BY-4.0`** (HF API) | No | Live web task instructions + `train`/`test` splits; key-node evaluation definitions | **Train (train) + Eval (test)** |
| `osunlp/Online-Mind2Web` | **`CC-BY-4.0`** (HF API) | Auto | Modern live web task benchmark | **Eval only** |
| `AmazonScience/massive` | **`CC-BY-4.0`** (HF API) | No | 1M multilingual (incl. EN) intent + slot-tagged utterances (dates, counts, places, actions) | **Train L1 NL slot grammar** |
| `Salesforce/xlam-function-calling-60k` | **`CC-BY-4.0`** (HF API) | Auto | 60k verified NL-instruction → structured JSON tool/arg mappings | **Train L1 verb→arg slot frames** |
| `google-research/android_control` | **`Apache-2.0`** (GitHub LICENSE) | Repo | Android a11y trees + multi-step trajectories (`smolagents/android-control` HF mirror lists `license: null` — pull from official Google repo!) | **Train L2 Desktop/Mobile** |
| `xlang-ai/OSWorld` (`osworld_v2_tasks`) | **`Apache-2.0`** (GitHub + HF API) | Tasks auto | Cross-app desktop tasks, evaluator specs, instruction verb/app priors | **Train priors + Eval** |
| `Writer/omniact` | **`MIT`** (HF API) | No | Web + desktop multi-step action workflows | **Train L2 cross-env** |
| `rootsautomation/ScreenSpot` & `OS-Copilot/ScreenSpot-v2` | **`Apache-2.0`** (HF API) | No | Text instruction → UI widget grounding across web, desktop, mobile | **Train/Eval Visual grounding** |
| `likaixin/ScreenSpot-Pro` | **`MIT`** (HF API) | No | High-res professional desktop UI grounding | **Eval Visual grounding** |
| `Farama-Foundation/MiniWoB-PlusPlus` | **`MIT`** (GitHub LICENSE) | No | Executable HTML/DOM micro-tasks for **synthetic offline self-play & diff mining** | **Synthetic Train + Eval** |
| `princeton-nlp/WebShop` | **`MIT`** (GitHub API) | No | Simulated e-commerce with product attrs, filters, prices, variants | **Eval / synthetic self-play** |
| `web-arena-x/webarena` / `visualwebarena` | **`Apache-2.0`** / **`MIT`** (GitHub) | No | Self-hosted realistic web apps for full end-to-end eval | **Eval only** |
| `stonybrooknlp/appworld` | **`Apache-2.0`** (GitHub LICENSE) | No | Multi-app API + state verification tasks | **Eval / CLI-API** |
| `glaiveai/glaive-function-calling-v2` | `apache-2.0` (HF API)* | No | Synthetic tool-call dialogues (*double-check upstream notice; secondary web summaries conflict with `cc-by-sa-4.0`) | Verify before use |
| `rootsautomation/RICO-WidgetCaptioning` | `cc-by-4.0` (HF API)* | No | Mobile UI widget captions (*double-check original Rico research-only/non-commercial upstream terms before redistribution!) | Legal review before use |

**Strictly EXCLUDE (Do Not Ingest into Permissive Packs):**
- `osunlp/Multimodal-Mind2Web` — **`openrail`** (blocked by `FORBIDDEN_DATASET_PATTERNS`)
- `McGill-NLP/WebLINX` — **`cc-by-nc-sa-4.0`** (non-commercial)
- `ConceptNet 5.7` — **`CC-BY-SA-4.0`** (share-alike; purge stale `global-model.sqlite` or quarantine outside permissive builds)
- `UD_English-EWT`, `propbank/propbank-frames`, `Schema-Guided Dialogue (SGD)` — **`CC-BY-SA-4.0`**
- `agentsea/wave-ui-25k` — **`license: null`** (mixed unverified upstream sources)
- `clinc/clinc_oos` — **`CC-BY-3.0`** (permissive attribution, but outside strict `4.0` allowlist unless user explicitly approves)

### Safe Mining of FluxIQ's Own Flow Recordings (Zero PII, Zero Self-Poisoning)
1. **Structural Anonymization Before Mining:** Run every recorded `EnvironmentView` + `ViewStateDiff` + `ActionCall` through `environmentViewWithoutSecrets` + `domain/src/sensitivity/` redaction, then replace literal user values with type tokens (`<EMAIL>`, `<PHONE>`, `<ADDRESS>`, `<DATE>`, `<CURRENCY>`, `<INT>`, `<UUID>`, `<PERSON_NAME>`, `<FREE_TEXT>`), strip hostnames/URLs/IDs, and retain only exposed structural attributes (`kind`, `role`, `concept`, `actions`, template hash, diff event kind).
2. **Quarantine & Anti-Self-Poisoning Gates:**
   - **Source hygiene:** Never mine from runs with `environment_fault`, unverified/incomplete endings, or user-aborted runs. Separate bot-explored runs from teacher-assisted runs (`evidenceGrade: "hypothesis"` only).
   - **Layer isolation:** Own-run induction writes **only** to `l2_5_workspace` — never mutating `l1_global` or `l2_environment` directly.
   - **Quorum & Replay Gate:** Require `>= 3` distinct `contextKey`s across `>= 2` distinct Flows/hosts (and k-anonymity `>= 5` distinct workspaces before any opt-in global aggregation), zero logical counterexamples, **full offline replay via `evaluateAndPromoteRule`**, static verifier pass, and hard observability-gate pass.
   - **Drift / Poison Decay:** Track rolling precision on subsequent held-out runs; auto-demote to `needs_refinement` on any logical counterexample instead of blindly accumulating support counts.

---

## 4. Honest Audit of "Cheating / Brittleness" in the Current Symbolic Stack

| # | Severity | File & Location | Brittle Crutch / Bug / Bottleneck | Root-Cause Fix |
| --- | --- | --- | --- | --- |
| 1 | **Critical** | `tools/knowledge-trainer/full-global/verbnet-frames.ts:133-138, 224-239` | Regexes legacy `start(E)/during(E)/end(E)` & strips `bool="!"` — parses **0/4,502** real VerbNet 3.4 preconditions/effects! Test uses synthetic 3.2 XML. `ë` diaeresis left unnormalized. | Parse `e1/e2/e3/e4` event ordering + `bool` polarity + NFD normalization; add real VerbNet 3.4 XML fixture test. |
| 2 | **Critical** | `packages/fluxiq/src/runtime/connections/planner/resolve.ts:190-217, 276` | **Greedy 1-step reactive planner:** breaks on first `MethodRule` step (no recursive HTN/subgoal expansion), zero `rule.expect` goal-relevance check, ignores conjunctive `goal.facts` atoms beyond first match. | Add bounded backward-chaining / HTN expansion over `MethodRule`s and `rule.expect`→`goal` relevance filtering/regression. |
| 3 | **Critical** | `domain/src/connections/web/rules/transition-rules.ts` (multiple lines) | **Fake provenance integers as priority hacks:** `supportCount: 30/28/24/20/18/10/4` and `specificity: 12/11/10/9/8/5/3` are hand-engineered to steer `SCORE_DIMENSION_WEIGHTS` instead of real empirical support! | Replace fake weights with declarative priority tiers / preference relations (`prefers(ruleA, ruleB)`) + empirical Mind2Web/recording support counts. |
| 4 | **Critical** | `domain/src/connections/web/rules/transition-rules.ts` (`add-to-cart-*`, `delete-permanent-*`, `publish-content-*`, `open-matching-target`) | **Goal-blind triggers:** fire on ANY `active_goal_kind == "achieve_facts"` without matching `goal.facts`! On a form page with an "Add to Cart" or "Delete" button, `add-to-cart-targeted` (fake `support=28, spec=12`) outranks `submit-form` (`10, 5`). | Bind transition rules to explicit `goal.facts` / VerbNet effect atoms (`rule.expect` matches goal or enables precondition). |
| 5 | **Critical** | `domain/src/connections/mind2web-trainer.ts:185, 318-323, 529, 670-676` | Throws away ~419 `neg_candidates`/step, `cleaned_html`, 1,009 task texts, 9.7% unmapped tags, 10.1% >32-char phrases, caps bigrams at 40, induces only 7 `kind::action` facts. | Implement contrastive hard-negative ILP, `cleaned_html` step-diff PrefixSpan, distributional synonym clustering, and task-value alignment. |
| 6 | **Critical** | `packages/fluxiq/src/runtime/connections/planner/session.ts:154-161` → `ground-text.ts:192` | Calls `matchLexicon(text, lexicon)` with **no `LexiconMatchContext`**, completely bypassing all 771 lines of WSD disambiguation in `lexicon-match.ts`! | Pass `{ role: kind, offeredActions: node.actions, coOccurringConcepts }` into `groundAttributeText` → `matchLexicon`. |
| 7 | **High** | `packages/fluxiq/src/runtime/connections/goal-compiler/grammar.ts` + `web/rules/method-rules.ts:52` + `planner/constraints.ts:36-39` | **Schema mismatch triangle:** `grammar.ts` emits `node_attr(banner, status, confirmed)` for forms, `web.method.submit-completed-form` asserts `view_state("form_submitted")`, `grammar.ts` emits `constraint(field: "item")` and `orderBy: "rating"`, but `DEFAULT_FIELD_PROJECTIONS` only knows `"available"` and `"price"`! | Unify canonical goal predicates across L1, L2, `grammar.ts`, and `field_projection` facts (add `rating`, `item`/`text`, `discount`, `quantity`). |
| 8 | **High** | `domain/src/connections/web/rules/fact-rules.ts:163, 148-193, 200-209` & `transition-rules.ts:51-77` | Hardcoded case-sensitive `text == "Submitted"`; **depth-2 modal recursion hardcode** (`d1/d2` breaks on 3+-level React/MUI dialogs!); fragile `offers_action(click) == "unknown"` (breaks on clickable status banners/toasts!). | Emit bounded `ancestor_of(node, anc, depth)` in `ingest.ts`, replace `text == "Submitted"` with concept matching, use structural role/landmark checks. |
| 9 | **High** | `domain/src/connections/web/rules/transition-rules.ts` | **13 magic `input_binding` keys** (`searchQuery`, `sortOption`, `categoryFilter`, `filterOption`, `filterLabel`, `applyFilter`, `readyText`, `waitForText`, `targetQuery`, `variantOption`, `maxPrice`, `minRating`, `authPassword`); plus `auth-enter-credential` lacks an empty-value state guard (relies solely on cycle detection!). | Replace ad-hoc keys with typed VerbNet/Schema.org slot bindings + state guards on password field emptiness. |
| 10 | **High** | `domain/src/environment/actions.ts` + `knowledge-gap/safe-prober.ts` | **0 actions set `explorable: true`** in `webEnvironmentActions` (safe probing is dead on real web!). `safe-prober.ts` probes alphabetically with zero structural-class dedup or info-gain scoring. | Declare `explorable: true` on read-only web actions; add template-hash dedup + info-gain ranking + undo verification. |
| 11 | **High** | `tools/knowledge-trainer/full-global/universal-l1-rules.ts:39-615` | Global unscoped `viewStateRule` (a footer link saying "Network error" or "Session expired" blocks the entire view!); **1-hop `child_of` only** (misses badges/prices 2–5 levels deep!); over-broad `destructive_control` (flags "Delete filter"!); split vocabulary (`loading_state` vs web `loading`); STEM rules have zero observation grounders; stale comment says 34 rules (actual: **60**). | Scope `view_state` to landmarks/headings/alerts; use bounded `ancestor_of`; require `offers_action` + non-filter context for `destructive_control`; unify L1/L2 state vocabulary. |
| 12 | **High** | `packages/fluxiq/src/runtime/connections/learning/relational-ilp.ts:352, 451` | Only seeds literals from `posIndices[0]` (brittle to noisy first sample!), brute-force `C(pool, k)` search, `expectedTruth: "true"` only, and passes **empty `new Map()`** as `generalizedVars` (cannot generalize params/expectations!). | Intersect seed pool across ≥2 positives, add mode bias + information-gain beam search, wire `generalizedVars` from `inputBindings`. |
| 13 | **High** | `packages/fluxiq/src/runtime/connections/learning/specialize.ts:214, 219-227` | Picks distinguishing guard alphabetically by `(tier, rank, canonicalKey)` (no precision/info-gain scoring!), checks only 1 counterexample at a time, and emits `expectedTruth: "unknown"` **without checking `SliceManifest` completeness**. | Score guards by joint separation across all positive/negative samples + check `isAtomCompleteInManifest` before emitting `"unknown"`. |
| 14 | **Medium** | `packages/fluxiq/src/runtime/connections/learning/expectation-induction.ts:238` | `deriveCommonAddedNodePattern` hardcodes `attribute === "role"`, which is **`showToModel: false` in `webEnvironment`** — can never induce added-node patterns on web! | Generalize to any environment-exposed role/kind attribute (e.g., `kind` on web via L2 declaration). |
| 15 | **Medium** | `packages/fluxiq/src/runtime/connections/grounding/normalize.ts:305`, `values.ts`, `negation.ts:192` | No camelCase splitting (`firstName` ≠ `"First Name"`); ISO-only dates; runaway negation scope across `and`; `values.ts` ignores negation. | Split camelCase in `analyzeText`, add natural date/time/range/bare-currency parsers, clause-chunk negation scoping. |
| 16 | **Medium** | `packages/fluxiq/src/runtime/connections/working-memory/ingest.ts:276-298` & `state-diff.ts` | `O(k²)` `sibling_of` explosion (`9,900` facts for 100 rows!); no `ancestor_of`/`next_sibling`/`child_index`; `text` identity churn splits toggles into remove+add. | Replace with `O(k)` `next_sibling` + `child_index` + bounded `ancestor_of` + structural node alignment before diffing. |
| 17 | **Medium** | `packages/fluxiq/src/runtime/connections/planner/candidate-eval.ts:241-265` | `goal.select` ranks bindings only *within one rule*, not across competing rules targeting different items. | Apply `goal.select` globally across all valid candidate bindings that bind `select.targetVar`. |
| 18 | **Medium** | `tools/knowledge-trainer/full-global/` + `packages/fluxiq/src/runtime/connections/` | `global-model.sqlite` (253 MB, ConceptNet `CC-BY-SA-4.0`) sits stale beside `global-model.fxkm` (34 MB, permissive); `compileHierarchicalSubgoalChunks` and `extractMdlPredicateAbstractions` have **zero runtime callers**. | Remove/quarantine stale CC-BY-SA-4.0 artifact from active paths; wire MDL + hierarchical chunking into post-run L2.5 consolidation pipeline. |

---

## 5. Ranked, File-Partitioned Execution Roadmap

### Tier A — Immediate High-ROI Wins (Deterministic, Low Risk, Next Wave)
Execute in parallel by disjoint file ownership:

1. **A1 — Fix VerbNet 3.4 parser & expose real preconditions/effects**
   - Owned: `tools/knowledge-trainer/full-global/verbnet-frames.ts`, `.../tests/verbnet-frames.test.ts`
   - Action: Parse `e1/e2/e3/e4` ordering, NFD-normalize `ë`, preserve `bool="!"` negation, add real VerbNet 3.4 XML fixture test, rebuild `global-model.fxkm`.
   - Expected win: `action_frame_precondition` / `action_frame_effect` jumps from **2 → thousands** of real verb transition frames.
2. **A2 — Activate WSD, fix camelCase, expand typed values & bound negation**
   - Owned: `packages/fluxiq/src/runtime/connections/planner/session.ts`, `grounding/{ground-text,normalize,values,negation}.ts` (+ tests)
   - Action: Pass `LexiconMatchContext` (`role`, `offeredActions`, `coOccurringConcepts`) into `matchLexicon`; split camelCase; add natural dates/times/ranges/bare currency/email/phone/zip (injected deterministic `referenceDate`); bound negation to local phrase/clause chunk and tag extracted values with polarity.
3. **A3 — Replace `O(k²)` `sibling_of` & fix modal/card nesting + state-diff node alignment**
   - Owned: `packages/fluxiq/src/runtime/connections/working-memory/{ingest,state-diff}.ts` (+ tests)
   - Action: Emit `child_index`, `next_sibling`, bounded `ancestor_of(node, anc, depth<=5)` (gating `sibling_of` or keeping opt-in for small groups), align removed↔added nodes on same parent slot so text toggles emit `attrsChanged`.
4. **A4 — Unify canonical L1/L2 vocabulary, `field_projection`, global `goal.select`, & remove fake weights**
   - Owned (Core): `tools/knowledge-trainer/full-global/universal-l1-rules.ts`, `packages/fluxiq/src/runtime/connections/planner/{constraints,candidate-eval,resolve}.ts`
   - Owned (Web repo): `domain/src/connections/web/rules/{fact-rules,transition-rules,method-rules}.ts`
   - Action: Add `rating`, `item`, `discount`, `quantity` default projections; unify `loading`/`auth_gate`/`form_submitted`; scope L1 `viewStateRule` to landmarks; add multi-hop `ancestor_of` propagation; apply `goal.select` across competing rules; bind transition rules to `goal.facts` relevance; replace hardcoded depth-2 modal & `"Submitted"`; add empty-field guard on `auth-enter-credential`; fix `specialize.ts` completeness check and `expectation-induction.ts` exposed role check.
5. **A5 — Unlock Safe Probing & Mind2Web v2 Contrastive Trainer**
   - Owned (Web repo): `domain/src/connections/mind2web-trainer.ts`, `domain/src/environment/actions.ts`
   - Owned (Core): `packages/fluxiq/src/runtime/connections/knowledge-gap/safe-prober.ts`
   - Action: Mark read-only web actions `explorable: true`; add template-hash dedup + info-gain ranking to `safe-prober.ts`. Upgrade `mind2web-trainer.ts` to stream full `osunlp/Mind2Web` rows, rescue unmapped tags/roles (`aria_label→name`, `role→kind`, `is_clickable`/`input_value`/`input_checked` audit), remove the 40-bigram cap and 32-char phrase truncation, mine **hard-negative contrast rules** + **PrefixSpan multi-step concept workflows** + **77.7% task→value slot alignments** with real empirical precision/support metrics. Target: **7 → 80–200+ validated rules & workflows** (10–30×!).

### Tier B — Medium-Term Research Bets (Gated by Held-Out Evaluation)
1. **B1 — Compositional VerbNet Goal Compiler + Exact Ambiguity Detector** (`goal-compiler/`): Build Stage 2–5 clause splitter, VerbNet frame slot filler, quantifier/bound binder, entity-salience anaphora resolver, and typed `ambiguous` diagnostic; benchmark against held-out Mind2Web `test_task` / `Mind2Web-Live` / `MASSIVE (CC-BY-4.0)` / `xLAM-60k (CC-BY-4.0)` aiming for **55–70%** zero-LLM hit rate (vs 4.2% today).
2. **B2 — Bounded HTN / Backward-Chaining Planner + Markov Tie-Breaking** (`planner/resolve.ts`, `planner/scoring.ts`): Recursively expand `MethodRule` subgoals, regress `goal.facts` through `rule.expect` (enabling true 2–4 step subgoal planning without fake priority weights!), and use mined Mind2Web transition probabilities strictly as tie-breakers.
3. **B3 — Online Causal State-Diff & Unsupervised Structure Induction** (`working-memory/causal-diff.ts`, `working-memory/structure-induction.ts`): Auto-classify `overlay_opened`, `collection_filtered`, `window_paginated`, `validation_error`, `auth_gate`, `loading_transition`, `collection_accumulated` + Weisfeiler-Lehman repeating-container induction; test cross-env transfer across Web, Desktop/Mobile (`AndroidControl`/`OSWorld`), and CLI.
4. **B4 — Distributional Synonym/Affordance Clustering & Self-Mining Pipeline** (`mind2web-trainer.ts`, `learning/{relational-ilp,specialize,mdl-abstraction}.ts`, `chunking/subgoal-chunk.ts`): Replace regex `PHRASE_CONCEPT_MAP` with distributional clustering; upgrade `relational-ilp.ts` to multi-seed mode-biased beam search + fix empty `generalizedVars`; upgrade `specialize.ts` to joint Gini/info-gain scoring; wire `extractMdlPredicateAbstractions` + `compileHierarchicalSubgoalChunks` into quarantined, anonymized `l2_5_workspace` Flow-recording mining.

### Honest Hard Ceilings (Permanent Architectural Boundaries)
Even with Tier A + B fully shipped, **do not chase 100% zero-LLM coverage** — keep these permanent boundaries:
1. **Pragmatic & world-knowledge NL intent** (aesthetic judgment, sarcasm, indirect hints, open-ended synthesis, ambiguous multi-entity coreference) → **Teacher-LLM-on-gap** + cached `goalHash` templates.
2. **Perceptual/pixel-only UIs** lacking accessible node trees or semantic attributes (canvas/WebGL/unlabeled icons without text/a11y) → out of scope for Core unless client exposes standardized nodes.
3. **Irreversible/lasting external acts** (payment, deletion, public publishing, account changes) → **always** gated by `lastingAct` / `action_risk` + explicit human confirmation, never bypassed by mined confidence.
4. **Single-shot unseen proprietary logic** (arbitrary domain rules never exposed in UI text or observations) → discovered via safe exploration or Teacher-LLM-on-gap + quarantined in `l2_5_workspace`, never guessed into `l1_global`.

---

## Commands Run & Observed Results

- `node "...\scratch\audit.mjs"` → Parsed `structural-sample.json` (`1,009` tasks, `7,775` actions, `73` sites, `3` domains): `unmapped tag actions: 758 (9.7%)`, `dropped long texts: 787 (10.1%)`, `PHRASE_CONCEPT_MAP` matched `1,319 (17.0%)` / multi-site `847 (10.9%)`, `324` unmatched multi-site phrases, `bigrams (sites>=3, count>=4): 101`, `trigrams: 247`, `4-grams: 226`, `grammar.ts` `missRate=95.8%` (`967/1,009`), `TYPE/SELECT valuePresentInTask=981/1,262 (77.7%)`.
- `node "...\scratch\inspect-fxkm.mjs"` → Inspected live `.fxkm` stores via `@fluxiq/fxkm`: `global-model.fxkm` (`34,148,832` B, `179,319` syms, `217,435` facts, `140,513` lexicon, `85` fact rules, `0` transition, `0` method, `action_frame_role: 3,762`, `action_frame_precondition: 2`, `action_frame_effect: 2`); `env-web.fxkm` (`97` L2 rules: `90` manual, `7` Mind2Web); `env-cli-devops.fxkm` (`40` L2 rules); `env-desktop-mobile.fxkm` (`28` L2 rules).
- `python "...\scratch\inspect_sqlite.py"` → Inspected legacy `global-model.sqlite` (`253,292,544` B, `CC-BY-SA-4.0` ConceptNet): `action_frame: 20,108`, `action_frame_semantics: 4,502`, `action_frame_role: 3,762`, `action_frame_precondition: 2`, `action_frame_effect: 2`.
- `node "...\scratch\check-vn.mjs"` → Confirmed VerbNet 3.4 emits `Event:e1`/`e2`/`ë3`/`e4` with `phase="unspecified"` and zero `bool` polarity on `get-13.5.1.frame_01`, `remove-10.1.frame_01`, `search-35.2.frame_01`, `put-9.1.frame_01`; only `purchase.standard` populates `action_frame_precondition`/`effect`.
- `node "...\scratch\deep-probe.mjs"` → Fetched HF `osunlp/Mind2Web` rows 0–4: `58` positive vs `24,321` negative DOM candidates (`187.7`–`761.3` neg/step), all steps include `cleaned_html` + `raw_html`. Confirmed `google-research` (`Apache-2.0`), `MiniWoB++` (`MIT`), `WebArena` (`Apache-2.0`), `AppWorld` (`Apache-2.0`), `WebShop` (`MIT`), `OSWorld` (`Apache-2.0`), `VisualWebArena` (`MIT`).
- `node "...\scratch\verify-licenses.mjs"` → Verified HF API `cardData.license` across 19 datasets (flagged `Multimodal-Mind2Web` as `openrail`, `WebLINX` as `cc-by-nc-sa-4.0`, `wave-ui-25k` as `null`, `smolagents/android-control` as `null`, `clinc_oos` as `cc-by-3.0`, `glaive-function-calling-v2` as `apache-2.0`).
- `Select-String` across `packages/fluxiq/src/runtime/connections/**/*.ts` → Confirmed `0` runtime callers for `action_frame*`, `induceRelationalRule`, `extractMdlPredicateAbstractions`, and `compileHierarchicalSubgoalChunks`.

## Not Verified
- Upstream Mind2Web GitHub download package (whether `test_task` / `test_website` / `test_domain` totals ~2,350 tasks offline) was not downloaded.
- Actual post-fix VerbNet 3.4 XML `bool="!"` attribute coverage across all classes (inferred from standard VerbNet 3.4 schema and duplicate polarity-stripped `e1`/`e3` entries observed in `.fxkm`).
- Exact full-dataset count of `neg_candidates` across all 7,775 Mind2Web steps (measured empirically on rows 0–4 = 58 steps; extrapolated ~2.5–3.3M).
- Upstream legal terms of `rootsautomation/RICO-WidgetCaptioning` vs original Rico academic restrictions, and `glaiveai/glaive-function-calling-v2` HF card (`apache-2.0`) vs conflicting secondary citations (`cc-by-sa-4.0`).
- Quantitative accuracy claims for Tier A/B (projected ranges require held-out benchmark runs after implementation).
- No repository code, tests, or `.fxkm` artifacts were modified; no test suites or builds were run (read-only audit).

## Open Questions & Contradictions Found
1. **Stale `global-model.sqlite` (`CC-BY-SA-4.0`, 253 MB):** Should it be deleted or moved out of `.fluxiq/models/` so no tool accidentally mounts ConceptNet share-alike data alongside permissive `global-model.fxkm`?
2. **Mind2Web hidden attributes:** `aria_label`/`role` are marked `showToModel: false` on `webEnvironment`, yet `mind2web-trainer.ts` checks raw names against `webEnvironment` without folding `aria_label → name` and `role → kind`. Clarify whether `is_clickable` / `input_checked` / `aria_description` should remain unexposed or map to existing shown flags (`checked`, `description`, offered `click`).
3. **`verbnet-frames.ts` license metadata:** GitHub API returns `license: null` for `cu-clear/verbnet` (custom University of Colorado license in `LICENSE.txt` / README); confirm exact redistribution clause before expanding runtime reliance.
4. **Documentation drift:** `universal-l1-rules.ts:614` and `ui-workflow-pack.ts:45` state `34` rules, whereas `global-model.fxkm` contains `60` rules from `fluxiq-ui-workflow-pack`.
