# Wave 4 Architecture Blueprint: Expanded Logical/Relational Operators + Permissive Math, Coding & Science L1 Knowledge

**Brief:** `plan-w4-stem-operators`  
**Status:** Design complete — ready to dispatch immediately after Wave 3  
**Scope:** Strictly domain-neutral Core inference/KB extensions (`packages/fluxiq/src/runtime/connections/{knowledge-base,inference}/`, `model-db/slice-builder.ts`) + strictly permissive commercial L1 STEM ontologies (`tools/knowledge-trainer/full-global/`, `build-global-db-cli.ts`) + Wave 4 Acceptance Benchmarks 11–13.  
**Hard Constraints Verified:** Zero `CC BY-SA` / `CC BY-NC` / proprietary datasets in default permissive L1; zero web/DOM/pixel/browser/LLM vocabulary in Core; zero backwards-compat shims; `structure-audit` compliant (`<=800` lines/file, `<=25` files/dir, barrels, no banned names, no 3-file shared prefix).

---

## 1. Architectural Constraint Discovered in Current Code

Inspecting `packages/fluxiq/src/runtime/connections/knowledge-base/verifier.ts` (`checkFactRuleStratificationAndCycles`, lines 173–269) reveals a binding structural invariant:

- The Static Knowledge Verifier enforces **strict acyclicity and strictly increasing strata** (`producer.stratum < consumer.stratum`) across all `FactRule` predicate dependencies.
- Therefore, **no transitive, symmetric, or inverse-pair closure can be written as a `FactRule`**:
  - `part_of(a, c) <- part_of(a, b) ∧ part_of(b, c)` fails with `invalid_stratum` and `fact_rule_cycle`.
  - `part_of(a, b) <-> contains(b, a)` fails with `fact_rule_cycle`.
  - `disjoint_with(a, b) <- disjoint_with(b, a)` fails with `fact_rule_cycle`.
- Furthermore, in `packages/fluxiq/src/runtime/connections/inference/unify.ts` (`evaluateClauseForMatch`, lines 84–149):
  - `effectiveTruthForBucket` resolves `"false"` dominating `"true"` dominating `"unknown"`.
  - `collectCandidateAssertions` does **not** receive `expectedTruth`, so negative (`truth: "false"`) assertions emitted by a built-in on an **unbound variable** would pollute `branchTruths` or explode quadratically. Negative built-in emission (`disjoint_with` -> `is_a(..., "false")`, anti-symmetry -> `"false"`) must therefore be **range-restricted to ground pairs `(a, b)`**.

**Architectural Consequence (4-Layer Split):**
1. **Layer A — Lazy Relation Closures on `CompiledKnowledgeBase`** (`knowledge-base/relation-closures.ts` + `compile.ts`): Pre-index direct/inverse adjacency for KB facts on compile; compute closures lazily with cycle-safe memoized DFS (reusing the proven `inProgress` pattern in `compile.ts:31-53`). Zero upfront memory blowup on 100k+ concepts.
2. **Layer B — Core Built-in Evaluators** (`inference/relational-builtins.ts`, `inference/compute-builtins.ts`, `inference/unit-convert.ts`, `inference/format-valid.ts`, dispatched from `inference/builtins.ts`): Merge static KB closures with dynamic per-step edges from `workingMemory.observationsByPredicate`, `extraFacts`, and `derivedFactsByPredicate`, plus pure deterministic computational built-ins with strict K3 `"unknown"` on invalid/mismatched/unbound inputs.
3. **Layer C — Non-Recursive Stratified L1 Axioms** (`tools/knowledge-trainer/full-global/universal-l1-rules.ts` & STEM modules): Acyclic Stratum 0–2 `FactRule`s consuming the closed built-in predicates (e.g., `prerequisite_unsatisfied`, `action_prevented_by`, `threshold_breached`, `format_violation`, `hazard_incompatibility`). Passes `verifyKnowledgeBase` with 0 errors.
4. **Layer D — `FXKM` Fast-Path (No v1 Binary Format Break Required):**
   - Existing `.fxkm` v1 `[S4]` bidirectional Fact CSR (`queryFacts` / `queryFactsIn`) already serves arbitrary `(pred, arg0)` and `(pred, arg1)` lookups at `~23 µs`.
   - `model-db/slice-builder.ts` fetches bounded k-hop neighborhoods (`maxHops: 4`, `maxEdgesPerPredicate: 256`) for active view/goal concepts across the new relational predicates and sets `completenessByPredicate[pred] = "complete" | "truncated"`, preserving Wave 2's fail-closed K3 soundness guard (`isAtomComplete`).
   - Pure computational built-ins (`math_eval`, `unit_convert`, `temporal_rel`, `spatial_distance`, `format_valid`) depend on **zero** KB facts; `slice-completeness.ts` treats them as unconditionally complete (`true`).
   - *Optional future `.fxkm` v2 optimization (not blocking Wave 4):* generalize `[S7]` Tarjan+Euler+BFL oracle from single `is_a` to a typed oracle table (`is_a`, `part_of`, `subset_of`, `depends_on`) only if any non-`is_a` transitive predicate exceeds ~50k edges.

---

## 2. Extended Logical & Relational Operators Specification

### 2.1 Shared Relational Closure Architecture (`knowledge-base/relation-closures.ts`)

Add a single compact `RelationClosureIndex` property (`kb.relations`) on `CompiledKnowledgeBase`:

```ts
export type ClosedBinaryRelationName =
  | "part_of"
  | "inside"
  | "equivalent_to"
  | "disjoint_with"
  | "opposite_of"
  | "antonym_of"
  | "precedes"
  | "depends_on"
  | "requires"
  | "causes"
  | "enables"
  | "prevents"
  | "subset_of"
  | "member_of";

export type RelationClosureIndex = {
  /** Direct edges from static KB facts (normalized with inverse/sub-relation folds). */
  readonly directEdges: (relation: ClosedBinaryRelationName, source: string) => ReadonlySet<string>;
  readonly reverseEdges: (relation: ClosedBinaryRelationName, target: string) => ReadonlySet<string>;
  /** Cycle-safe lazy transitive reachability (excludes self unless reflexive relation). */
  readonly reachableFrom: (relation: ClosedBinaryRelationName, source: string, maxDepth?: number) => ReadonlySet<string>;
  readonly reachingTo: (relation: ClosedBinaryRelationName, target: string, maxDepth?: number) => ReadonlySet<string>;
  /** Equivalence class lookup (reflexive, symmetric, transitive connected component). */
  readonly equivalenceClassOf: (term: string) => ReadonlySet<string>;
  /** Inherited disjointness check: true iff some ancestor(a) and ancestor(b) are directly disjoint. */
  readonly areDisjoint: (a: string, b: string) => { readonly disjoint: boolean; readonly witness?: readonly [string, string] };
};
```

**Canonicalization Folds at Compile Time (and Dynamic Overlay):**
- `contains(b, a)` folds into `part_of(a, b)` (exact inverse pair).
- `follows(b, a)` folds into `precedes(a, b)` (exact inverse pair).
- `antonym_of(a, b)` populates both `antonym_of` (symmetric) and `opposite_of` (symmetric sub-relation).
- `requires(a, b)` populates both `requires` and `depends_on` (every hard requirement is a dependency).
- `equivalent_to(a, b)` and `disjoint_with(a, b)` and `opposite_of(a, b)` store symmetric bidirectional edges `(a -> b, b -> a)`.
- **Dynamic Runtime Overlay (`inference/relational-builtins.ts`):** For each step, collect dynamic 2-arg assertions of these predicates from `workingMemory.observationsByPredicate`, `extraFacts`, and `derivedFactsByPredicate` (supporting both `literal` strings and `nodeId` serialized with unambiguous internal keys `lit:<str>` vs `node:<id>` so node IDs never collide with concept names!). Cache the merged overlay in a `WeakMap<WorkingMemoryState, { derivedCount: number; overlay: DynamicRelationOverlay }>` for O(1) reuse across all clauses in the same step.

### 2.2 Complete Operator Truth & Binding Matrix

All outputs are sorted deterministically by `compareCodeUnits` and emit `DerivationStep` with `kind: "fact"` (or `"observation"` when backed by working-memory edges) and deterministic `sourceId` (e.g., `relation:part_of:a:b`, `axiom:disjoint_with:A:B`).

| Predicate(s) | Algebraic Properties | Inverse / Composition Rules | K3 `"true"` Semantics | K3 `"false"` Semantics (Ground `(a, b)` Only) | K3 `"unknown"` Semantics | Binding Modes & Bounds |
| --- | --- | --- | --- | --- | --- | --- |
| `part_of(a, b)` / `contains(b, a)` | Transitive, irreflexive, anti-symmetric | Exact inverse: `part_of(a, b) <=> contains(b, a)`. (`child_of` stays separate UI-tree predicate unless explicitly bridged by an L2/L1 rule.) | `a != b` and `b` reachable from `a` along `part_of` (`maxDepth = 16`). | `a === b` -> `"false"`; or if `part_of(b, a)` holds and `!(part_of(a, b))` (acyclic) -> `"false"`. | No path in either direction, or cycle conflict in noisy data. | `(g,g)`, `(g,v)`, `(v,g)`; `(v,v)` capped at `maxPairs = 512`. |
| `inside(a, b)` | Transitive, irreflexive, anti-symmetric | Accepts both `nodeId` and concept literals. Compatible with M2 `spatial` containment observations. | `a != b` and `b` reachable from `a` along `inside` (`maxDepth = 16`). | `a === b` -> `"false"`; or acyclic `inside(b, a)` holds -> `"false"`. | No containment path or cycle conflict. | `(g,g)`, `(g,v)`, `(v,g)`; `(v,v)` capped at `512`. |
| `equivalent_to(a, b)` | Reflexive, symmetric, transitive | Connected component over undirected `equivalent_to` edges. | `a === b` (any ground literal/`nodeId`) OR same connected component. | If `disjoint_with(a, b)` or `opposite_of(a, b)` holds for ground `a != b` -> `"false"`. | Distinct components with no disjoint/opposite witness. | `(g,g)`, `(g,v)`, `(v,g)`; `(v,v)` iterates non-trivial components only. |
| `disjoint_with(a, b)` | Irreflexive, symmetric, downward-inherited along `is_a` and `subset_of` | `disjoint_with(A, B) ∧ is_a(a, A) ∧ is_a(b, B) => disjoint_with(a, b)`. Same for `subset_of`. | `∃ A ∈ super(a), B ∈ super(b)` with direct symmetric `disjoint_with(A, B)`. | `a === b` -> `"false"`; or `is_a(a, b)` / `is_a(b, a)` / `equivalent_to(a, b)` holds (without contradiction) -> `"false"`. | No disjoint witness and no subtype/equivalence link. | `(g,g)` O(\|anc(a)\| + \|anc(b)\|); `(g,v)` / `(v,g)` enumerates direct + descendant disjoint partners capped at `512`. |
| **K3 Mutual Exclusion inside `is_a(x, B)`** | Extends existing `resolveTransitiveIsA` | `is_a(x, A) ∧ disjoint_with(A, B') ∧ is_a(B, B') => is_a(x, B) = "false"`. | Existing `kb.isSubtypeOf(x, B)` (checked first; verifier rejects static `is_a` + `disjoint_with` contradictions). | **Ground `(x, B)` only:** `x !== B`, `!kb.isSubtypeOf(x, B)`, and `kb.relations.areDisjoint(x, B).disjoint === true` -> emits `truth: "false"`, `sourceId: "axiom:disjoint_with:A:B'"`. | Neither subtype nor disjoint; unbound `(x, ?B)` never emits negative pairs. | Same as existing `is_a` + O(\|anc(x)\| + \|anc(B)\|) negative check on ground `(x, B)`. |
| `opposite_of(a, b)` / `antonym_of(a, b)` | Irreflexive, symmetric | `antonym_of(a, b) => opposite_of(a, b)`. | Direct symmetric edge (plus `antonym_of` fold into `opposite_of`). | `a === b` -> `"false"`; or `equivalent_to(a, b)` -> `"false"`. | Unrelated terms. | `(g,g)`, `(g,v)`, `(v,g)`, `(v,v)` (direct edges only, O(deg)). |
| `precedes(a, b)` / `follows(b, a)` | Transitive, irreflexive, anti-symmetric (strict partial order) | Exact inverse: `precedes(a, b) <=> follows(b, a)`. | `a != b` and `b` reachable along `precedes` (`maxDepth = 16`). | `a === b` -> `"false"`; or acyclic `precedes(b, a)` holds -> `"false"`. | Incomparable elements or cyclic order. | `(g,g)`, `(g,v)`, `(v,g)`; `(v,v)` capped at `512`. |
| `depends_on(a, b)` / `requires(a, b)` | Transitive, irreflexive (cycle-safe DFS) | `requires(a, b) => depends_on(a, b)`. Both close transitively (`maxDepth = 16`). | `b` reachable from `a` along `requires` (for `requires`) or `requires ∪ depends_on` (for `depends_on`). | Not anti-symmetric (mutual dependencies exist in real software); no false emission unless explicit `truth: "false"` fact exists. | No dependency path. | `(g,g)`, `(g,v)`, `(v,g)`; `(v,v)` capped at `512`. |
| `causes(a, b)` | Transitive (`maxDepth = 8`), irreflexive | Direct + multi-hop causal chain. | `b` reachable from `a` via `causes` (`<= 8` hops). | Explicit `truth: "false"` fact only. | No causal path within 8 hops. | `(g,g)`, `(g,v)`, `(v,g)`; `(v,v)` capped at `512`. |
| `enables(a, b)` | Transitive (`maxDepth = 8`) + causal lift | `enables(a, b) ∧ enables(b, c) => enables(a, c)`; `causes(a, b) ∧ enables(b, c) => enables(a, c)`. | `b` reachable from `a` along `causes* · enables+` (`<= 8` hops). | Explicit `truth: "false"` fact only. | No enablement path. | `(g,g)`, `(g,v)`, `(v,g)`; `(v,v)` capped at `512`. |
| `prevents(a, b)` | **Non-transitive** inhibition with causal + prerequisite propagation | (1) Direct `prevents(a, b)`; (2) `causes*(x, a) ∧ prevents(a, b) => prevents(x, b)`; (3) `prevents(a, p) ∧ requires+(b, p) => prevents(a, b)` (blocking a required prerequisite prevents the dependent!). Never chains `prevents · prevents`. | Any of (1)–(3) holds within `maxDepth = 8`. | Explicit `truth: "false"` fact only. | No inhibition path. | `(g,g)`, `(g,v)`, `(v,g)`; `(v,v)` capped at `512`. |
| `subset_of(a, b)` | Reflexive, transitive | Downward-inherits `disjoint_with`. | `a === b` (ground) OR `b` reachable via `subset_of` (`maxDepth = 16`). | Ground `(a, b)` with `disjoint_with(a, b)` -> `"false"`. | No inclusion or disjoint witness. | `(g,g)`, `(g,v)`, `(v,g)`; `(v,v)` capped at `512`. |
| `member_of(x, set)` | Upward-closed under `subset_of` + K3 set exclusion | `member_of(x, A) ∧ subset_of(A, B) => member_of(x, B)`. | `∃ A: directMember(x, A) ∧ subset_of(A, set)`. | **Ground `(x, set)` only:** `∃ A: directMember(x, A) ∧ disjoint_with(A, set)` -> emits `truth: "false"`, `sourceId: "axiom:set_disjoint:A:set"`. | Not a known member and not in any disjoint set. | `(g,g)`, `(g,v)`, `(v,g)`; `(v,v)` capped at `512`. |

**Static Verifier Addition (Optional Hardening in `knowledge-base/verifier.ts` or Trainer Test):**
Verify zero direct contradictions where both `is_a(A, B)` and `disjoint_with(A, B)` appear in L1 packs (checked directly in `stem-ontologies.test.ts` and `relation-closures.test.ts`).

---

## 3. Pure Deterministic Computational Built-ins Specification

All 5 computational built-ins are **100% pure, deterministic, zero-ambient-state** (no `Date.now()`, no `Math.random()`, no host timezone, no locale, no network/fs), bounded in CPU/memory, and emit `DerivationStep` with `kind: "fact"`, `layer: "l1_global"`, `evidenceGrade: "promoted"`.

**Universal Numeric Normalization & Equality:**
```ts
const FLOAT_EPSILON = 1e-9;
function normalizeNumber(value: number): number | undefined {
  if (!Number.isFinite(value)) return undefined;
  const rounded = Number(value.toPrecision(12));
  return Object.is(rounded, -0) ? 0 : rounded;
}
function numbersEqual(actual: number, expected: number): boolean {
  if (actual === expected) return true;
  const scale = Math.max(1, Math.abs(actual), Math.abs(expected));
  return Math.abs(actual - expected) <= FLOAT_EPSILON * scale;
}
```

**Universal K3 Output Contract:**
- **Required input unbound, wrong JS type, non-finite, domain error (div-by-zero, negative tolerance, `K < 0`, incompatible unit dimensions, mismatched spatial reference frames, inverted temporal interval, unknown `op`/`kind`):** return `[]` (**K3 `"unknown"`**).
- **Functional built-in (`math_eval`, `unit_convert`, `spatial_distance`) with variable output term:** emit grounded atom with computed normalized literal and `truth: "true"`.
- **Functional built-in with ground output term:** emit grounded atom with `truth: "true"` if `numbersEqual(computed, expected)` (or exact boolean equality), else `truth: "false"`.
- **Predicate built-in (`temporal_rel`, `format_valid`, 4-arg `within_tolerance`):** emit grounded atom with `truth: "true"` or `truth: "false"`.

### 3.1 `math_eval(op, a, b?, result)` (`inference/compute-builtins.ts`)

| `op` | Arity | Signature | Formula | K3 `"unknown"` Guards |
| --- | --- | --- | --- | --- |
| `abs` | 3 | `math_eval("abs", a, res)` | `Math.abs(a)` | non-number / non-finite `a` |
| `round` | 3 or 4 | `math_eval("round", a, res)` or `math_eval("round", a, decimals, res)` | `Math.round(a)` or `Math.round(a * 10^d) / 10^d` | `decimals` not integer in `[-10, 10]` |
| `floor` | 3 | `math_eval("floor", a, res)` | `Math.floor(a)` | non-finite `a` |
| `ceil` | 3 | `math_eval("ceil", a, res)` | `Math.ceil(a)` | non-finite `a` |
| `add` | 4 | `math_eval("add", a, b, res)` | `a + b` | non-finite result |
| `sub` | 4 | `math_eval("sub", a, b, res)` | `a - b` | non-finite result |
| `mul` | 4 | `math_eval("mul", a, b, res)` | `a * b` | non-finite result |
| `div` | 4 | `math_eval("div", a, b, res)` | `a / b` | **`b === 0`** or non-finite |
| `mod` | 4 | `math_eval("mod", a, b, res)` | `a % b` | **`b === 0`** or non-finite |
| `pow` | 4 | `math_eval("pow", a, b, res)` | `Math.pow(a, b)` | `\|b\| > 1000` (if overflows) or `NaN` (e.g. `(-2)^0.5`) or non-finite |
| `min` | 4 | `math_eval("min", a, b, res)` | `Math.min(a, b)` | non-finite `a` or `b` |
| `max` | 4 | `math_eval("max", a, b, res)` | `Math.max(a, b)` | non-finite `a` or `b` |
| `ratio` | 4 | `math_eval("ratio", a, b, res)` | `a / b` | **`b === 0`** or non-finite |
| `percent_of` | 4 | `math_eval("percent_of", pct, base, res)` | `(pct / 100) * base` | non-finite inputs/result |
| `delta` | 4 | `math_eval("delta", a, b, res)` | `a - b` (signed change from `b` to `a`) | non-finite inputs/result |
| `within_tolerance` | 4 or 5 | `math_eval("within_tolerance", actual, target, tol)` (predicate) OR `math_eval("within_tolerance", actual, target, tol, boolRes)` | `Math.abs(actual - target) <= tol` | **`tol < 0`** or non-finite inputs |

*(Note: `gt`/`gte`/`lt`/`lte` comparison predicates can also be added cleanly as optional ops in `math_eval` or handled via `delta` + sign, e.g. 4-arg predicate `math_eval("gt", a, b)` -> `"true" | "false"` — including `gt`, `gte`, `lt`, `lte` as bonus 3-arg predicate ops `math_eval("gt", a, b)` makes L1 threshold rules like `actual > boiling_point` dramatically cleaner! Let's include `gt`, `gte`, `lt`, `lte` as 3-arg boolean predicate ops alongside the 16 required ops!)*

### 3.2 `unit_convert(value, fromUnit, toUnit, result)` (`inference/unit-convert.ts`)

Pure affine dimensional table mapping every unit to `{ dimension: UnitDimension, toBase: (v) => number, fromBase: (b) => number }` (or linear `{ dimension, factorToBase }` + affine `{ dimension: "temperature", scale, offset }`):

| # | Dimension | Canonical Base | Supported Canonical Units & Aliases | Notes |
| --- | --- | --- | --- | --- |
| 1 | `length` | `m` | `nm`, `um`, `mm`, `cm`, `dm`, `m`, `km`, `inch`, `foot`, `yard`, `mile`, `nautical_mile` (+ `in`, `ft`, `yd`, `mi`, `nmi`, `meter`, `metre`) | Exact SI & international yard (`0.9144 m`) |
| 2 | `mass` | `kg` | `ug`, `mg`, `g`, `kg`, `metric_ton`, `oz`, `lb`, `stone`, `short_ton` (+ `tonne`, `gram`, `kilogram`, `lbs`, `pound`) | Exact international avoirdupois pound (`0.45359237 kg`) |
| 3 | `time` | `second` | `ns`, `us`, `ms`, `second`, `minute`, `hour`, `day`, `week`, `month` (30d), `year` (365d) (+ `s`, `sec`, `min`, `hr`, `h`, `d`, `wk`) | Exact SI up to `week`; nominal `month`/`year` matching `units-measurements.ts` |
| 4 | `temperature` | `kelvin` | `kelvin` (`K`), `celsius` (`C`, `degC`), `fahrenheit` (`F`, `degF`) | **Affine via Kelvin:** `C -> K: v + 273.15`; `F -> K: (v - 32) * 5/9 + 273.15`. **Physical guard:** if `K < -1e-9` (below absolute zero), return `[]` (`"unknown"`). Fixes `units-measurements.ts:253` linear-delta bug! |
| 5 | `area` | `m2` | `mm2`, `cm2`, `m2`, `hectare`, `km2`, `sq_in`, `sq_ft`, `sq_yd`, `acre`, `sq_mi` (+ `ha`) | Exact derived `length^2` |
| 6 | `volume` | `l` | `ml`, `cl`, `dl`, `l`, `cubic_cm`, `cubic_meter`, `tsp`, `tbsp`, `fl_oz`, `cup`, `pint`, `quart`, `gallon` (+ `cm3`, `m3`, `gal`) | Exact US customary + SI (`1 m3 = 1000 l`) |
| 7 | `speed` | `m_per_s` | `m_per_s`, `km_per_h`, `mph`, `ft_per_s`, `knot` (+ `m/s`, `km/h`, `kph`, `ft/s`, `kn`) | Exact (`1 knot = 1852/3600 m/s`) |
| 8 | `force` | `newton` | `mN`, `newton`, `kN`, `lbf`, `dyne` (+ `N`) | Exact (`1 lbf = 4.4482216152605 N`) |
| 9 | `energy` | `joule` | `joule`, `kJ`, `MJ`, `cal`, `kcal`, `wh`, `kwh`, `ev`, `btu` (+ `J`, `Wh`, `kWh`, `eV`) | Exact thermochemical cal (`4.184 J`), `1 kWh = 3.6e6 J` |
| 10 | `power` | `watt` | `mW`, `watt`, `kW`, `MW`, `hp` (+ `W`) | Mechanical `hp = 745.6998715822702 W` |
| 11 | `pressure` | `pascal` | `pascal`, `kPa`, `MPa`, `bar`, `mbar`, `atm`, `psi`, `mmHg`, `torr` (+ `Pa`) | Exact (`1 atm = 101325 Pa`, `1 bar = 1e5 Pa`) |
| 12 | `frequency` | `hz` | `hz`, `kHz`, `MHz`, `GHz`, `rpm` (+ `Hz`) | Exact (`1 rpm = 1/60 Hz`) |
| 13 | `angle` | `radian` | `radian`, `degree`, `arcminute`, `arcsecond`, `gradian`, `turn` (+ `rad`, `deg`, `grad`) | Exact (`1 deg = pi / 180 rad`) |
| 14 | `data_size` | `byte` | `bit`, `byte`, `kb`, `mb`, `gb`, `tb`, `pb`, `kib`, `mib`, `gib`, `tib`, `pib` (aliases `digital_storage`) | Preserves strict SI (`1000^n`) vs IEC (`1024^n`) distinction! Case-sensitive `b` (bit) vs `B` (byte). |
| 15 | `data_rate` | `bps` | `bps`, `kbps`, `mbps`, `gbps`, `Bps`, `kBps`, `MBps`, `GBps`, `KiBps`, `MiBps`, `GiBps` | Case-sensitive `b` vs `B`! |
| 16 | `percentage` / `quantity` / `currency_subunit` | dimension-local | `ratio_unit`, `percent`, `permille`, `basis_point`; `piece`, `pair`, `dozen`, `gross`; same-currency `USD <-> usd_cent`, `EUR <-> eur_cent`, `GBP <-> gbp_pence` | **Cross-currency FX is NEVER static:** `unit_convert(10, "USD", "EUR", ?x)` returns `[]` (`"unknown"`) unless an explicit `fx_rate("USD", "EUR", rate)` fact is present in `context`! |

- **Incompatible dimensions** (e.g., `unit_convert(5, "kg", "m", ?r)`, `unit_convert(10, "celsius", "second", ?r)`): returns `[]` (**K3 `"unknown"`**).
- **Unknown unit string**: returns `[]` (**K3 `"unknown"`**).

### 3.3 `temporal_rel(op, aStart, aEnd, bStart, bEnd)` (`inference/compute-builtins.ts`)

Pure clock-free Allen interval algebra:
- **Accepted timestamp encodings:** Either all 4 endpoints are finite numbers (epoch ms / monotonic ticks), OR all 4 are strict ISO-8601 UTC/offset strings (`YYYY-MM-DD` parsed as UTC midnight, or `YYYY-MM-DDTHH:MM:SS(.sss)?(Z|[+-]HH:MM)`). Mixing numbers and strings, or timezone-less datetimes (`2026-01-01T12:00:00` without `Z`/offset — which would depend on host OS timezone!), returns `[]` (**K3 `"unknown"`**).
- **Interval validity guard:** Requires `aStart <= aEnd` and `bStart <= bEnd`; inverted intervals return `[]` (**K3 `"unknown"`**).
- **Core 6 Required Ops (+ 7 Complete Allen Algebra Complements):**
  - `before`: `aEnd < bStart`
  - `after`: `aStart > bEnd`
  - `meets`: `aEnd === bStart`
  - `overlaps`: `aStart < bStart && bStart < aEnd && aEnd < bEnd`
  - `during`: `bStart < aStart && aEnd < bEnd`
  - `equals`: `aStart === bStart && aEnd === bEnd`
  - *Complete Allen complements (zero extra complexity):* `met_by` (`bEnd === aStart`), `overlapped_by` (`bStart < aStart && aStart < bEnd && bEnd < aEnd`), `contains_interval` (`aStart < bStart && bEnd < aEnd`), `starts` (`aStart === bStart && aEnd < bEnd`), `started_by` (`aStart === bStart && bEnd < aEnd`), `finishes` (`aEnd === bEnd && bStart < aStart`), `finished_by` (`aEnd === bEnd && aStart < bStart`), plus practical non-strict `intersects` (`aStart <= bEnd && bStart <= aEnd`).

### 3.4 `spatial_distance(ax, ay, az?, bx, by, bz?, frameA, frameB, dist)` (`inference/compute-builtins.ts`)

- **Arity:**
  - **2D (7 args):** `spatial_distance(ax, ay, bx, by, frameA, frameB, dist)`
  - **3D (9 args):** `spatial_distance(ax, ay, az, bx, by, bz, frameA, frameB, dist)`
- **Strict Reference-Frame Guard (Aligned with M2 `packages/contracts/src/connections/spatial/reference-frame.ts`):**
  - `frameA` and `frameB` must both be non-empty string literals.
  - **If `frameA !== frameB` -> return `[]` (K3 `"unknown"`!)** Never compute Euclidean distance across `observer_relative` vs `world_stationary` or distinct `attached_to_node` frames.
- **Computation:** `Math.hypot(bx - ax, by - ay)` (2D) or `Math.hypot(bx - ax, by - ay, bz - az)` (3D), normalized via `normalizeNumber`.
- Non-finite coordinates or wrong arity -> `[]` (K3 `"unknown"`).

### 3.5 `format_valid(kind, value)` (`inference/format-valid.ts`)

Pure, linear-time, ReDoS-safe validators with strict input length caps (`MAX_FORMAT_LEN = 4096`, `MAX_JSON_LEN = 65536` — oversized strings return `"false"` cleanly without backtracking):

| `kind` | Validation Rules | `"true"` / `"false"` / `"unknown"` |
| --- | --- | --- |
| `email` | Linear scan: single `@`, non-empty local part (`<=64` chars, RFC 5322 practical atom/dot-atom, no leading/trailing/consecutive `.`), domain (`<=253` chars, `>=2` DNS labels of `[A-Za-z0-9-]`, no leading/trailing `-`, TLD `>=2` alpha chars). | Valid -> `"true"`; invalid string -> `"false"`; non-string/unbound -> `[]` (`"unknown"`). |
| `uri` | RFC 3986 neutral structural check: `^[A-Za-z][A-Za-z0-9+.-]*:` scheme followed by valid hier-part/opaque characters (no unencoded whitespace or control chars); if authority `//host` present, validate non-empty host & optional numeric port `0–65535`. Zero web-only assumptions (`urn:`, `file:`, `mqtt:`, `grpc:`, `ros:` all valid!). | Valid -> `"true"`; malformed -> `"false"`. |
| `uuid` | Canonical RFC 4122 / 9562 hex format `^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`. | Valid -> `"true"`; malformed -> `"false"`. |
| `semver` | Strict SemVer 2.0.0: `^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$` (validated with linear token split to eliminate any regex backtracking). | Valid -> `"true"`; malformed -> `"false"`. |
| `iso_date` | Strict `YYYY-MM-DD` with real Gregorian calendar validation (month `01..12`, day within actual month length including leap years: `(y % 4 === 0 && y % 100 !== 0) || y % 400 === 0`). *(Also accept `iso_datetime` as optional companion kind for full UTC/offset timestamps.)* | Valid -> `"true"`; e.g. `"2025-02-29"` -> `"false"`. |
| `mime` | RFC 6838 `type/subtype` (optional `; param=val`): linear token check over `[A-Za-z0-9!#$&^_.+-]{1,127}` for both type and subtype. | Valid -> `"true"`; malformed -> `"false"`. |
| `json` | Length `<= 65536` + `try { JSON.parse(value); return true; } catch { return false; }`. | Parseable JSON -> `"true"`; syntax error / oversized -> `"false"`. |

Unknown `kind` (not in the 7 supported kinds) -> returns `[]` (**K3 `"unknown"`**).

---

## 4. Strictly Permissive L1 STEM Knowledge Modules (`tools/knowledge-trainer/full-global/`)

Every module passes through `filterDomainNeutralFacts` / `filterDomainNeutralLexicon` and `filterCyclicIsAFacts`, emits strict Zod-validated `KnowledgeFact` / `ConceptLexiconEntry` / `FactRule` contracts, and contains **zero** web/browser/DOM/pixel vocabulary and **zero** encyclopedia trivia.

### 4.1 `math-ontology.ts` (`source: "fluxiq-math-ontology"`, `license: "Apache-2.0"`)
- **Budget:** ~200 concepts, ~520 facts, ~180 lexicon entries, ~10 stratified `FactRule`s (Strata 0–2).
- **Procedural / Automation Coverage:**
  1. **Number Systems & Arithmetic:** `number_set` hierarchy (`natural_number` `subset_of` `integer` `subset_of` `rational_number` `subset_of` `real_number` `subset_of` `complex_number`); `disjoint_with` pairs (`even_number`/`odd_number`, `positive_number`/`negative_number`, `prime_number`/`composite_number`, `finite_number`/`infinite_value`); `opposite_of` pairs (`addition`/`subtraction`, `multiplication`/`division`, `increment`/`decrement`, `minimum`/`maximum`, `ascending`/`descending`, `floor_op`/`ceil_op`).
  2. **Algebra & Constraints:** `equation`, `inequality`, `expression`, `variable`, `constant`, `coefficient`, `exponent`, `logarithm`, `monotonic_increasing` ↔ `monotonic_decreasing`, `lower_bound` ↔ `upper_bound`, `tolerance_band`, `threshold`, `feasible_region`, `constraint_satisfied` ↔ `constraint_violated` (`disjoint_with`, `opposite_of`).
  3. **Set Theory & Propositional/K3 Logic:** `set`, `subset`, `superset`, `empty_set`, `union`, `intersection`, `complement`, `cardinality`, `truth_value` (`true_value`, `false_value`, `unknown_value` mutually `disjoint_with`), `conjunction`, `disjunction`, `negation`, `implication`, `equivalence`, `xor_op`, `universal_quantifier`, `existential_quantifier`, `tautology` ↔ `contradiction` (`disjoint_with`).
  4. **Probability & Statistics:** `sample`, `population` (`part_of(sample, population)`), `probability`, `distribution`, `mean`, `median`, `mode`, `variance`, `standard_deviation`, `quantile`, `percentile`, `interquartile_range`, `baseline`, `moving_average`, `outlier`, `anomaly`, `correlation`, `causation` (`disjoint_with(correlation, causation)` — foundational epistemic guard!), `confidence_interval`, `p_value`, `rate_of_change`.
  5. **Geometry, Vectors & Angles:** `point`, `line`, `segment`, `plane`, `polygon`, `circle`, `sphere`, `bounding_box`, `vector`, `scalar` (`disjoint_with(vector, scalar)`), `magnitude`, `direction`, `angle` (`acute_angle`, `right_angle`, `obtuse_angle`, `straight_angle` mutually `disjoint_with`), `parallel` ↔ `perpendicular` (`disjoint_with`), `distance`, `area`, `volume`, `perimeter`, `centroid`, `coordinate_frame`.
- **High-Leverage Stratified L1 Rules:**
  - Stratum 0: `metric_exceeds_threshold` (using `math_eval("gt", actual, limit)`), `metric_below_threshold` (`math_eval("lt", actual, limit)`), `metric_within_tolerance` (`math_eval("within_tolerance", actual, target, tol)`).
  - Stratum 1: `metric_tolerance_breach` (when `within_tolerance` is `"false"`), `metric_percent_deviation` (computing relative delta via `math_eval("delta", ...)` + `math_eval("ratio", ...)`).

### 4.2 `coding-ontology.ts` (`source: "fluxiq-coding-ontology"`, `license: "Apache-2.0"`)
- **Budget:** ~260 concepts, ~760 facts, ~240 lexicon entries, ~14 stratified `FactRule`s (Strata 0–2).
- **Zero-Web-Vocabulary Discipline:** Strictly neutral terms (`uri`, `endpoint`, `service_call`, `payload`, `transport`, `client_process`, `server_process` — NEVER `webpage`, `browser`, `dom`, `selector`, `xpath`, `css`, `html`, `tab`, `click`, `scroll`).
- **Procedural / Automation Coverage:**
  1. **Data Structures:** `collection`, `array`, `list`, `map_structure`, `hash_table`, `set_structure`, `tree_structure`, `graph_structure`, `directed_acyclic_graph`, `queue`, `priority_queue`, `stack`, `ring_buffer`, `stream`, `record`, `tuple`, `schema`, `index_structure`; mereology (`part_of(field, record)`, `part_of(node_item, tree_structure)`, `part_of(edge, graph_structure)`); `opposite_of(push_op, pop_op)`, `opposite_of(enqueue_op, dequeue_op)`.
  2. **Data Types & Serialization:** `primitive_type` (`string_type`, `integer_type`, `float_type`, `boolean_type`, `null_type`, `byte_sequence` — mutually `disjoint_with`!), `enum_type`, `struct_type`, `union_type`, `json_format`, `csv_format`, `yaml_format`, `xml_format`, `toml_format`, `binary_format`; validated identifier kinds (`uuid_value`, `semver_value`, `iso_date_value`, `mime_type_value`, `uri_value`, `email_value`) linked via `validated_by_format_kind(concept, kind)` directly to `format_valid`!
  3. **Software Operations & Duals/Prerequisites:**
     - Data transforms: `parse` ↔ `serialize`, `encode` ↔ `decode`, `compress` ↔ `decompress`, `encrypt` ↔ `decrypt`, `filter_op`, `map_transform`, `reduce_aggregate`, `sort_op`, `merge_op` ↔ `split_op`, `diff_op`, `patch_op`, `hash_op`, `validate_op`, `normalize_op`.
     - Access & State: `authenticate` (`enables` `authorize`, `requires` `valid_credential`), `authorize`, `grant_permission` ↔ `revoke_permission` (`prevents` `authorize`), `paginate`, `retry_op`, `backoff`, `cache_store` ↔ `invalidate_cache`, `acquire_lock` ↔ `release_lock`, `commit_transaction` ↔ `rollback_transaction`.
     - Build/Release Chain: `lint`, `typecheck`, `compile`, `test_run`, `package_artifact`, `deploy` ↔ `rollback`, with explicit `requires` chain (`deploy` `requires` `test_run` `requires` `compile` `requires` `install_dependencies`) and `precedes` stage order (`development_stage` `precedes` `staging_stage` `precedes` `production_stage`).
  4. **Failure, Status & Retry-Safety Families (Aligned with M2 `FailureKind`):**
     - `syntax_error`, `type_error`, `parse_error`, `schema_validation_error`, `runtime_error`, `null_reference_error`, `out_of_bounds_error`, `auth_error`, `permission_denied_error`, `rate_limit_error`, `timeout_error`, `conflict_error`, `deadlock_error`, `resource_exhausted_error`, `dependency_missing_error`.
     - Causal/inhibition axioms: `prevents(syntax_error, compile)`, `prevents(type_error, compile)`, `prevents(merge_conflict, merge_op)`, `prevents(dependency_missing_error, compile)`, `causes(expired_credential, auth_error)`, `causes(rate_limit_error, throttled_state)`.
     - Idempotency & Retry Safety: `disjoint_with(idempotent_operation, non_idempotent_operation)`, `is_a(read_operation, idempotent_operation)`, `is_a(fetch_artifact, idempotent_operation)`, `is_a(deploy, non_idempotent_operation)`, `is_a(mutate_state_operation, non_idempotent_operation)`.
  5. **VCS & CI/CD:** `repository`, `branch`, `commit_ref`, `tag_ref`, `merge_conflict`, `change_request`, `ci_pipeline`, `build_job`, `test_suite`, `build_artifact`, `release_package`, `version_tag` (`part_of(commit_ref, branch)`, `part_of(branch, repository)`, `part_of(build_job, ci_pipeline)`).
- **High-Leverage Stratified L1 Rules:**
  - Stratum 0: `input_format_invalid` (when `node_attr` value fails `format_valid(kind, val)` with `expectedTruth: "false"`).
  - Stratum 1: `operation_blocked_by_failure` (when `active_failure(F)` and `prevents(F, Op)` — automatically fires across multi-hop `requires` chains because `prevents` propagates through `requires`!).
  - Stratum 1: `unsafe_auto_retry` (when `active_failure("timeout_error")` and `is_a(Op, "idempotent_operation")` is `"false"` via `disjoint_with`!).
  - Stratum 1: `safe_auto_retry` (when `active_failure("rate_limit_error")` or `active_failure("timeout_error")` and `is_a(Op, "idempotent_operation")` is `"true"`).

### 4.3 `science-ontology.ts` (`source: "fluxiq-science-ontology"` / `"nist-codata-2022"` / `"pubchem-periodic-table"`, `license: "Apache-2.0"` / `"CC0-1.0"`)
- **Budget:** ~320 concepts, ~1,150 facts (incl. 118-element compact table + 20 NIST constants), ~280 lexicon entries, ~12 stratified `FactRule`s (Strata 0–2).
- **Procedural / Automation Coverage:**
  1. **Physics & Metrology:** Kinematics (`position`, `displacement`, `velocity`, `acceleration`), Mechanics (`mass`, `momentum`, `force`, `torque`, `friction`, `gravity`, `pressure`, `density`, `work`, `kinetic_energy`, `potential_energy`, `power`, `efficiency`), Thermodynamics (`temperature`, `heat`, `entropy`, `thermal_conductivity`, `melting_point`, `boiling_point`, `freezing_point`, `state_of_matter` with `solid`/`liquid`/`gas`/`plasma` mutually `disjoint_with`, phase-change `opposite_of` pairs `melting`/`freezing`, `evaporation`/`condensation`, `sublimation`/`deposition`), Electromagnetism & Waves (`electric_charge`, `voltage`, `electric_current`, `resistance`, `capacitance`, `magnetic_field`, `frequency`, `wavelength`, `amplitude`, `signal_to_noise_ratio`, `attenuation`, `conductor` `disjoint_with` `insulator`), and all 7 SI base quantities + derived dimensions mapped onto `units-measurements.ts`.
  2. **NIST CODATA 2022 Public-Domain Constants (~20 exact facts `physical_constant(name, value, unit)`):**
     `speed_of_light_vacuum` (`299792458`, `m_per_s`), `standard_gravity` (`9.80665`, `m_per_s2`), `planck_constant` (`6.62607015e-34`, `J_s`), `boltzmann_constant` (`1.380649e-23`, `J_per_K`), `avogadro_constant` (`6.02214076e23`, `per_mol`), `molar_gas_constant` (`8.314462618`, `J_per_mol_K`), `elementary_charge` (`1.602176634e-19`, `coulomb`), `standard_atmosphere` (`101325`, `pascal`), `absolute_zero_celsius` (`-273.15`, `celsius`), `water_freezing_celsius` (`0`, `celsius`), `water_boiling_celsius` (`100`, `celsius`), `water_freezing_kelvin` (`273.15`, `kelvin`), `water_boiling_kelvin` (`373.15`, `kelvin`), `standard_temp_kelvin` (`273.15`, `kelvin`), `vacuum_permittivity`, `vacuum_permeability`, `faraday_constant`, `stefan_boltzmann_constant`, `electron_mass`, `proton_mass`.
  3. **Chemistry & GHS Safety:**
     - Compact 118-element table (`PubChem/IUPAC` Public Domain): `is_a(element, chemical_element)`, `element_symbol(el, sym)`, `atomic_number(el, z)`, `is_a(el, metal | nonmetal | metalloid | noble_gas)` (`disjoint_with` categories!), `standard_state(el, solid | liquid | gas)` (~472 facts total, zero bloat!).
     - Practical compounds & aqueous chemistry: `water`, `oxygen_gas`, `nitrogen_gas`, `carbon_dioxide`, `hydrogen_gas`, `methane`, `ammonia`, `ethanol`, `sodium_chloride`, `hydrochloric_acid`, `sulfuric_acid`, `sodium_hydroxide`, `hydrogen_peroxide`, `acid` / `neutral_solution` / `base_alkali` (mutually `disjoint_with`), `ph_scale`, `concentration`, `molarity`, `ppm`, `solubility`, `catalyst`, `oxidation` ↔ `reduction`, `exothermic` ↔ `endothermic` (`disjoint_with`, `opposite_of`).
     - GHS Hazard & Incompatibility Axioms: `flammable`, `oxidizer`, `corrosive`, `toxic`, `compressed_gas`, `explosive`, `biohazard`, `radioactive`, `environmental_hazard`; `incompatible_with` / `causes` / `prevents` safety rules (`flammable` + `ignition_source` `causes` `fire_hazard`, `acid` + `base_alkali` `causes` `exothermic_reaction`, `corrosive` `requires` `chemical_ppe`).
  4. **Biology, Earth/Environment, Sensors & Scientific Method:**
     - Hierarchy (`part_of` chain): `molecule -> organelle -> cell -> tissue -> organ -> organism -> population -> ecosystem`.
     - Environmental telemetry: `ambient_temperature`, `relative_humidity`, `barometric_pressure`, `wind_speed`, `precipitation`, `air_quality_index`.
     - Instrumentation: `sensor`, `actuator`, `instrument`, `calibration`, `sensor_drift`, `measurement_error`, `sampling_rate`, `resolution`, `signal`, `noise`, `saturation` (`enables(calibration, accurate_measurement)`, `causes(sensor_drift, measurement_error)`, `requires(accurate_measurement, calibration)`).
     - Scientific method: `hypothesis`, `prediction`, `experiment`, `observation`, `measurement`, `control_group` `disjoint_with` `treatment_group`, `independent_variable`, `dependent_variable`, `confounding_variable`, `reproducibility`, `falsifiability`, `statistically_significant`, `correlation` `disjoint_with` `causation`.
- **High-Leverage Stratified L1 Rules:**
  - Stratum 0: `sensor_reading_converted` (normalizes `sensor_reading(node, val, unit)` to target SI unit via `unit_convert`), `ph_acidic` / `ph_alkaline` (`math_eval("lt", ph, 7)` / `math_eval("gt", ph, 7)`).
  - Stratum 1: `thermal_limit_exceeded` (converts reading to `celsius` via `unit_convert` and compares to `boiling_point`/`safe_limit` via `math_eval("gt", ...)`), `hazard_mix_blocked` (when two reagents in the same container belong to `acid` and `base_alkali` or `flammable` and `oxidizer`, asserts `action_blocked("mix_reagents", "hazard_incompatibility")`).

### 4.4 Permissive Open Dataset Audit (Zero ShareAlike, Zero NC, Zero Trivia Bloat)

| Source / Dataset | License | Verdict | Scope & Anti-Bloat Cap |
| --- | --- | --- | --- |
| **FluxIQ Curated Math, Coding, Science & 16-Dim Units** | `Apache-2.0` | **INCLUDE (Built-in)** | ~780 concepts, ~2,430 facts, ~700 lexicon entries, ~36 stratified rules. |
| **NIST CODATA 2022 Fundamental Physical Constants** | **US Gov Public Domain** (`CC0-1.0` eq., 17 U.S.C. § 105) | **INCLUDE (Embedded static table)** | Top 20 practical constants (`~60` facts). Zero network flake. |
| **PubChem / IUPAC Periodic Table of Elements (118 elements)** | **Public Domain / `CC0-1.0`** (NIH/NLM) | **INCLUDE (Embedded compact table)** | 118 elements × 4 core facts (`~472` facts); zero isotope/trivia bloat. |
| **UN GHS Hazard Classes & BIPM SI Definitions** | **Public International Standard** (curated under `Apache-2.0`) | **INCLUDE (Embedded)** | ~15 hazard classes + exact SI/affine conversion parameters. |
| **Wikidata Practical STEM Extension** (`wikidata-practical-entities.ts`) | **`CC0-1.0`** | **INCLUDE (Strictly Capped Offline Fetch)** | Optional 4 compact STEM families (`programming_language`, `physical_quantity`, `chemical_compound_common`, `mathematical_concept`) gated by `sitelinks >= 25` and hard-capped at **`<= 1,500` total entities** (prevents asteroid/protein/trivia bloat). |
| **ConceptNet 5.7 / Wikipedia / DBpedia** | `CC BY-SA 4.0` (ShareAlike) | **EXCLUDE from default permissive L1** | Violates strictly permissive commercial default; remains opt-in only via `--include-conceptnet-cc-by-sa`. |
| **Wolfram MathWorld / OpenMath / WebLINX** | Proprietary / `CC BY-NC-SA` | **EXCLUDE permanently** | Commercial restriction / NonCommercial license. |
| **ChEBI / Gene Ontology / Raw PubChem (118M)** | `CC BY 4.0` / PD | **EXCLUDE from L1 Global** | Extreme encyclopedia bloat; degrades WSD precision with ~0 general-automation ROI (domain-specific L2 pack only if ever needed). |

**Combined Permissive SPDX Expression (Unchanged, Still Clean!):**  
`Apache-2.0 AND CC-BY-4.0 AND CC0-1.0 AND VerbNet-3.x` (NIST CODATA and PubChem Public Domain data are `CC0-1.0` compatible and documented in `buildGlobalModelLicense()`).

### 4.5 Anti-Bloat & Polysemy Guardrails
- **Total L1 Growth Budget:** `~2,500–3,000` curated facts + `~700–850` lexicon entries + `~36` stratified rules (**<1.5% growth** over current 202,955 facts / 112,434 lexicon; **<0.6 MiB** added to the 40.6 MiB `.fxkm` file).
- **Polysemy Weight Rule:**
  - Unambiguous multi-word STEM terms (`"merge conflict"`, `"standard deviation"`, `"boiling point"`, `"type error"`, `"rate limit"`, `"control group"`) use `matchWeight: 0.95`.
  - Polysemous single-word STEM terms that overlap existing UI/workflow concepts (`order`, `set`, `map`, `field`, `key`, `value`, `run`, `branch`, `tag`, `merge`, `build`, `test`, `charge`, `cell`, `base`, `power`, `work`, `state`, `mode`, `mean`, `range`, `scale`, `root`, `log`, `filter`, `sort`, `patch`) MUST either use a contextual multi-word surface form or cap `matchWeight <= 0.78` so UI workflow concepts (`0.95`) win under WSD when UI cues dominate.
  - **Zero 1-character bare lexicon forms** (`c`, `k`, `m`, `s`, `g`, `l`, `v`, `a`, `w`, `n`, `p`, `f`, `h`, `o`) — unit symbols stay inside typed measurement parsing, never uncontextualized phrase grounding.

---

## 5. File-Partitioned Wave 4 Execution Plan (3 Parallel Workers + Lead Integration)

All 3 workers have **100% disjoint file ownership** and compile/test independently against the already-stable `BuiltinAssertion`, `UnificationContext`, `CompiledKnowledgeBase`, and `@fluxiq/contracts/connections` contracts.

### Worker Brief W4-1: `exec-w4-relational-core`
- **Track/Model/Effort:** Gemini track, `worker-heavy` (Gemini 4 Neon, high effort)
- **Goal:** Implement lazy relation closures on `CompiledKnowledgeBase`, all 14 extended relational & logical built-in operators (including K3 `disjoint_with` mutual exclusion into `is_a` and `member_of`, `prevents` causal/prerequisite propagation, and dynamic working-memory overlay), plus bounded k-hop relational slice fetching in `model-db/slice-builder.ts`.
- **Owns (may edit):**
  - `packages/fluxiq/src/runtime/connections/knowledge-base/relation-closures.ts` *(new)*
  - `packages/fluxiq/src/runtime/connections/knowledge-base/types.ts`
  - `packages/fluxiq/src/runtime/connections/knowledge-base/compile.ts`
  - `packages/fluxiq/src/runtime/connections/knowledge-base/slice-completeness.ts` *(mark pure compute built-ins complete)*
  - `packages/fluxiq/src/runtime/connections/knowledge-base/index.ts`
  - `packages/fluxiq/src/runtime/connections/knowledge-base/tests/relation-closures.test.ts` *(new)*
  - `packages/fluxiq/src/runtime/connections/inference/relational-builtins.ts` *(new — exports `resolveRelationalBuiltin` + `resolveDisjointExclusionForIsA`)*
  - `packages/fluxiq/src/runtime/connections/inference/tests/relational-builtins.test.ts` *(new)*
  - `packages/fluxiq/src/framework/persistence/automation/connections/model-db/slice-builder.ts`
- **Must not touch:** `inference/builtins.ts`, `inference/index.ts`, `inference/compute-builtins.ts`, `inference/unit-convert.ts`, `inference/format-valid.ts`, `tools/`, `packages/fxkm/`, `packages/contracts/`, `benchmarks/`, git.
- **Acceptance checks:**
  - `pnpm --filter fluxiq exec vitest run src/runtime/connections/knowledge-base/tests/ src/runtime/connections/inference/tests/relational-builtins.test.ts src/framework/persistence/automation/connections/model-db/tests/`
  - `node scripts/typecheck-changed.mjs` (0 errors) & `node scripts/structure-audit.mjs` (0 violations).
- **Report to:** `docs/working/connections-scale-and-intelligence-plan/reports/exec-w4-relational-core.md`

### Worker Brief W4-2: `exec-w4-compute-core`
- **Track/Model/Effort:** Gemini track, `worker` (Gemini 4 Neon, medium effort)
- **Goal:** Implement all 5 pure deterministic computational built-ins (`math_eval`, `unit_convert` across 16 dimensions with affine temperature + `K < 0` guard, `temporal_rel` Allen interval algebra, frame-checked 2D/3D `spatial_distance`, and ReDoS-safe `format_valid` across 7 formats) exposing `resolveComputeBuiltin(atom, context): readonly BuiltinAssertion[]`.
- **Owns (may edit):**
  - `packages/fluxiq/src/runtime/connections/inference/unit-convert.ts` *(new)*
  - `packages/fluxiq/src/runtime/connections/inference/format-valid.ts` *(new)*
  - `packages/fluxiq/src/runtime/connections/inference/compute-builtins.ts` *(new — exports `resolveComputeBuiltin`)*
  - `packages/fluxiq/src/runtime/connections/inference/tests/compute-builtins.test.ts` *(new)*
- **Must not touch:** `inference/builtins.ts`, `inference/index.ts`, `inference/relational-builtins.ts`, `knowledge-base/`, `model-db/`, `tools/`, `packages/fxkm/`, `packages/contracts/`, `benchmarks/`, git.
- **Acceptance checks:**
  - `pnpm --filter fluxiq exec vitest run src/runtime/connections/inference/tests/compute-builtins.test.ts` (covers all 16+ math ops, div-by-zero `"unknown"`, all 16 unit dimensions, affine C/F/K conversions, incompatible dimension `"unknown"`, Allen 6+ ops + inverted/TZ-less `"unknown"`, 2D/3D `spatial_distance` + frame-mismatch `"unknown"`, all 7 `format_valid` kinds + leap-year & ReDoS length bounds)
  - `node scripts/typecheck-changed.mjs` (0 errors) & `node scripts/structure-audit.mjs` (0 violations, 0 web vocabulary).
- **Report to:** `docs/working/connections-scale-and-intelligence-plan/reports/exec-w4-compute-core.md`

### Worker Brief W4-3: `exec-w4-stem-ontologies`
- **Track/Model/Effort:** Gemini track, `worker` (Gemini 4 Neon, medium effort)
- **Goal:** Build strictly permissive L1 STEM ontology modules (`math-ontology.ts`, `coding-ontology.ts`, `science-ontology.ts` with NIST CODATA 2022 constants + compact 118-element PubChem/IUPAC periodic table + GHS hazards), expand `units-measurements.ts` to 16 dimensions (fixing temperature delta vs affine documentation), add strictly stratified non-recursive STEM L1 `FactRule`s in `universal-l1-rules.ts`, add strictly capped (`sitelinks >= 25`, `<= 1,500`) practical STEM families in `wikidata-practical-entities.ts`, and wire into `build-global-db-cli.ts` without running the full multi-minute archive download unless cached.
- **Owns (may edit):**
  - `tools/knowledge-trainer/full-global/math-ontology.ts` *(new)*
  - `tools/knowledge-trainer/full-global/coding-ontology.ts` *(new)*
  - `tools/knowledge-trainer/full-global/science-ontology.ts` *(new)*
  - `tools/knowledge-trainer/full-global/units-measurements.ts`
  - `tools/knowledge-trainer/full-global/universal-l1-rules.ts`
  - `tools/knowledge-trainer/full-global/wikidata-practical-entities.ts`
  - `tools/knowledge-trainer/full-global/index.ts`
  - `tools/knowledge-trainer/full-global/tests/stem-ontologies.test.ts` *(new)*
  - `tools/knowledge-trainer/build-global-db-cli.ts`
- **Must not touch:** `packages/`, `.fluxiq/models/`, `docs/working/connections-scale-and-intelligence-plan.md`, git.
- **Acceptance checks:**
  - `pnpm exec vitest run tools/knowledge-trainer/full-global/tests/` (verifies `verifyKnowledgeBase` `ok: true`, 0 `is_a` cycles, 0 `is_a`/`disjoint_with` contradictions, 0 `CC BY-SA`/`NC` licenses, 0 web vocabulary, polysemy `matchWeight` guard, 0 single-letter bare lexicon entries)
  - `node scripts/typecheck-changed.mjs` (0 errors) & `node scripts/structure-audit.mjs` (0 violations).
- **Report to:** `docs/working/connections-scale-and-intelligence-plan/reports/exec-w4-stem-ontologies.md`

### Lead Integration Step (Serial, Post-W4-1/2/3 — ~15 min)
1. Wire `resolveRelationalBuiltin`, `resolveDisjointExclusionForIsA`, and `resolveComputeBuiltin` into `packages/fluxiq/src/runtime/connections/inference/builtins.ts` and export from `inference/index.ts` (~20 lines).
2. Add **Acceptance Benchmarks 11–13** (`packages/fluxiq/src/runtime/connections/benchmarks/stem-benchmarks.ts` + `benchmarks/tests/stem-benchmarks.test.ts`, exported from `benchmarks/index.ts`).
3. Rebuild `.fluxiq/models/global-model.fxkm` via `build-global-db-cli.ts`, confirming permissive SPDX license, 0 `is_a` cycles, file size `~41 MiB`, and full regression pass over Benchmarks 1–13 + polysemy/swamping gate!

---

## 6. Wave 4 Acceptance Benchmarks (Benchmarks 11–13)

Every benchmark runs purely symbolically at **0 LLM calls**, asserts **sub-millisecond (`<1.0 ms`) warm step median**, and validates both positive multi-hop derivation and fail-closed K3 `"false"` / `"unknown"` behavior:

1. **Benchmark 11 — `stem_math_budget_and_tolerance` (Math, Mereology, Set Exclusion & Unit-Normalized Arithmetic):**
   - **Scenario:** Multi-part container hierarchy (`part_of` / `contains` 3 hops), items classified via `member_of` + `subset_of` + `disjoint_with(positive_number, negative_number)` / `disjoint_with(approved_tier, restricted_tier)`, mixed-unit quantities (`lb -> kg`, `fl_oz -> ml` via `unit_convert`), pricing/tolerance verification via `math_eval` (`mul`, `percent_of`, `delta`, `within_tolerance`).
   - **Required Assertions:**
     - `is_a(restricted_item_type, approved_tier)` and `member_of(item_bad, approved_set)` evaluate to exact K3 **`"false"`** (via `disjoint_with`), not `"unknown"`.
     - `math_eval("div", 10, 0, ?x)` and `unit_convert(5, "kg", "meter", ?y)` evaluate to exact K3 **`"unknown"`** (never throwing, never fabricating `0`/`Infinity`/`NaN`).
     - Correct candidate selected in `<1.0 ms` warm median, `0` LLM calls.

2. **Benchmark 12 — `stem_coding_ci_troubleshooting` (Dependency Chains, Causal Inhibition, Format & Temporal Checks):**
   - **Scenario:** Release pipeline with 3-hop `requires` chain (`deploy_release -> test_run -> compile -> install_dependencies`), `syntax_error` `prevents` `compile`, `precedes(staging_stage, production_stage)`, input metadata validated with `format_valid` (`semver`, `uuid`, `json`, `iso_date`), maintenance window checked with `temporal_rel("during", ...)` & `temporal_rel("before", ...)`, and retry safety checked via `disjoint_with(idempotent_operation, non_idempotent_operation)` on `timeout_error`.
   - **Required Assertions:**
     - Multi-hop `prevents("syntax_error", "deploy_release")` derives `"true"` via `prevents` + `requires+`, blocking `deploy_release` and diagnosing `syntax_error` as root cause.
     - Invalid `semver` (`"1.02.3"`), invalid leap-day `iso_date` (`"2025-02-29"`), and malformed `json` evaluate `format_valid` to exact K3 **`"false"`**.
     - Timezone-less datetime in `temporal_rel` evaluates to K3 **`"unknown"`**; valid UTC ISO-8601 intervals evaluate Allen `before`/`during`/`overlaps` accurately.
     - Auto-retry of `deploy_release` (`non_idempotent_operation`) on `timeout_error` is **blocked** (`is_a("deploy_release", "idempotent_operation") === "false"`), while `fetch_artifact` (`idempotent_operation`) is allowed.
     - Solved in `<1.0 ms` warm median, `0` LLM calls.

3. **Benchmark 13 — `stem_science_lab_threshold_and_safety` (Affine Temperature, Frame-Checked Spatial Distance & GHS Hazard Prevention):**
   - **Scenario:** Lab bay telemetry (`part_of` 3 hops: `sensor_t1 -> reactor_loop_a -> lab_bay_2`), reading `230 fahrenheit` converted via affine `unit_convert` (`110 celsius`) and compared against `water_boiling_celsius` (`100 celsius`) via `math_eval("gt", ...)`, pressure `30 psi` converted to `kPa`, two spatial nodes checked via `spatial_distance` in same frame (`world_stationary`) vs mismatched frames (`observer_relative` vs `world_stationary`), and reagent mix checked against `disjoint_with(acid, base_alkali)` + GHS incompatibility (`sulfuric_acid` + `sodium_hydroxide` -> `exothermic_reaction` hazard).
   - **Required Assertions:**
     - Affine temperature conversions exact (`230 F -> 110 C`, `-40 F -> -40 C`, `0 C -> 273.15 K`); physically impossible `-300 C` (`K < 0`) returns K3 **`"unknown"`**.
     - `spatial_distance` computes exact 2D/3D Euclidean distance on matching `world_stationary` frame and returns K3 **`"unknown"`** on mismatched frames (`observer_relative` vs `world_stationary`).
     - GHS hazard prevention blocks unsafe reagent mixing before any action is dispatched, and thermal threshold alert triggers via 0 LLM calls in `<1.0 ms` warm median.

---

## 7. Open Questions & Contradictions Found

1. **Temperature conversion bug in existing `tools/knowledge-trainer/full-global/units-measurements.ts:253`:** `EXACT_CONVERSIONS` currently emits linear `unit_conversion("celsius", "fahrenheit", 1.8)` and `unit_conversion("celsius", "kelvin", 1)`, which are valid only for temperature *differences* (deltas), not absolute temperatures. **Resolution in Wave 4:** `unit_convert` built-in uses exact affine Kelvin conversion (`scale + offset`) and ignores linear `unit_conversion` factors for `temperature`; `units-measurements.ts` should explicitly separate `temperature_delta` or document those factors as delta-only so no rule multiplies `20 C * 1.8 = 36 F`.
2. **`FXKM` v1 compatibility:** No breaking binary format change is needed for Wave 4; `[S4]` CSR + bounded k-hop slice materialization suffices cleanly. Only promote additional transitive relations into `[S7]` Euler/BFL oracles in a future `.fxkm` v2 if L1/L2 grows past ~50k edges on `part_of`/`depends_on`/`subset_of`.

---

## Report Metadata

- **Outcome:** Done
- **What changed and why:** Created `docs/working/connections-scale-and-intelligence-plan/reports/plan-w4-stem-operators.md` with the complete Wave 4 architecture blueprint (14 logical/relational operators + K3 mutual exclusion, 5 pure deterministic computational built-ins, 3 strictly permissive L1 STEM ontology modules + permissive dataset audit + polysemy/anti-bloat guardrails, 3 file-disjoint parallel worker briefs, and Acceptance Benchmarks 11–13). No source, test, config, or working-doc files were modified.
- **Commands run and observed results:** None (strictly read-only architecture design brief; inspected `connections-scale-and-intelligence-plan.md`, `inference/{builtins,assertions,text-match,unify,terms,types,index}.ts`, `knowledge-base/{compile,types,verifier,index}.ts`, `contracts/connections/{spatial,temporal}/`, `tools/knowledge-trainer/{build-global-db-cli.ts,full-global/{index,units-measurements,universal-l1-rules,wikidata-practical-entities,ui-workflow-pack}.ts}`, and `scripts/structure-audit/config.mjs`).
- **Not verified:** Runtime execution/benchmarks (design phase only; verification belongs to Wave 4 execution briefs W4-1, W4-2, W4-3 and Lead integration).
- **Open questions or contradictions found:** Noted `units-measurements.ts:253` linear temperature scale factor vs affine temperature conversion, and verified `verifier.ts` strict acyclicity requiring relation closures to live in Core built-ins rather than recursive `FactRule`s.
