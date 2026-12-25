# Execution Report: `exec-w4-compute-core`

## Outcome

**Done** — Implemented all 3 pure, deterministic, zero-ambient-state computational built-in modules (`unit-convert.ts`, `format-valid.ts`, `compute-builtins.ts`) and comprehensive unit tests (`tests/compute-builtins.test.ts`). All 12 test suites pass and TypeScript checks pass with 0 errors.

## What Changed and Why

1. **`packages/fluxiq/src/runtime/connections/inference/unit-convert.ts`** (new):
   - Implements exact dimensional unit conversion across all 16 specified unit families (`length`, `mass`, `time`, `temperature`, `area`, `volume`, `speed`, `force`, `energy`, `power`, `pressure`, `frequency`, `angle`, `data_size`, `data_rate`, plus dimension-local `percentage`, `quantity`, and same-currency subunits `USD`/`EUR`/`GBP`).
   - Enforces strict SI (`1000^n`) vs IEC (`1024^n`) and case-sensitive `b`/`B`, `mW`/`MW`, `Bps`/`bps`, `MBps`/`mbps` distinctions.
   - Uses exact **affine Kelvin** conversion for `celsius`, `fahrenheit`, and `kelvin` with physical absolute-zero guard (`K < -1e-9` -> `[]`, K3 `"unknown"`).
   - Never hardcodes cross-currency FX rates: converts across currencies only when an explicit `fx_rate(from, to, rate)` fact with `truth: "true"` (and no contradicting `truth: "false"`) exists in `context` (`workingMemory`, `derivedFactsByPredicate`, `extraFacts`, or `kb`); blocks `fx_rate` from overriding physical dimensions.
   - Exports `FLOAT_EPSILON`, `normalizeComputeNumber`, `computeNumbersEqual`, `convertStaticUnitValue`, and `resolveUnitConvert`.

2. **`packages/fluxiq/src/runtime/connections/inference/format-valid.ts`** (new):
   - Implements pure, linear-time, ReDoS-safe validators (zero backtracking regexes, strict length caps `MAX_FORMAT_LEN = 4096` and `MAX_JSON_LEN = 65536`) for `email`, RFC 3986 neutral `uri` (`urn:`, `file:`, `mqtt:`, `grpc:`, `ros:`, etc., zero web-only bias), `uuid`, strict SemVer 2.0.0 `semver`, real Gregorian leap-year `iso_date`, strict UTC/offset `iso_datetime`, RFC 6838 `mime`, and `json`.
   - Exports `parseStrictIsoTimestampMs` using pure Gregorian civil-day arithmetic (zero `Date` / host-timezone dependency) for reuse by `temporal_rel`.
   - Emits `"true"` / `"false"` for known string validations, and `[]` (K3 `"unknown"`) for unknown `kind`, non-string values, or unbound inputs; uses compact FNV-1a hashed `sourceId`s to prevent large-input ID bloat.

3. **`packages/fluxiq/src/runtime/connections/inference/compute-builtins.ts`** (new):
   - Exports `COMPUTE_BUILTIN_PREDICATES` and `resolveComputeBuiltin(atom, context)` dispatching all 5 pure deterministic built-ins (`math_eval`, `unit_convert`, `temporal_rel`, `spatial_distance`, `format_valid`) with `DerivationStep` metadata (`kind: "fact"`, `layer: "l1_global"`, `evidenceGrade: "promoted"`).
   - `math_eval`: supports `abs`, `round` (3-arg and 4-arg integer decimals in `[-10, 10]`), `floor`, `ceil`, `add`, `sub`, `mul`, `div`, `mod`, `pow`, `min`, `max`, `ratio`, `percent_of`, `delta`, `within_tolerance` (4-arg predicate and 5-arg boolean binding/verification), plus 3-arg comparison predicates `gt`, `gte`, `lt`, `lte`. Returns `[]` (`"unknown"`) on division/modulo/ratio by zero, overflow/`NaN`, negative tolerance, non-finite/unbound inputs, or unknown ops.
   - `temporal_rel`: implements all 14 pure clock-free Allen interval relations (`before`, `after`, `meets`, `met_by`, `overlaps`, `overlapped_by`, `during`, `contains_interval`, `starts`, `started_by`, `finishes`, `finished_by`, `equals`, `intersects`) over uniform finite numbers or strict UTC/offset ISO-8601 timestamps; rejects inverted intervals, mixed types, and timezone-less datetimes as `[]` (`"unknown"`).
   - `spatial_distance`: computes 2D (7-arg) and 3D (9-arg) Euclidean distance via `Math.hypot` with strict `frameA === frameB` guard (`frameA !== frameB` -> `[]`, K3 `"unknown"`).
   - Ground output verification emits the pattern's ground output term with `truth: "true"` (within `1e-9` relative tolerance) or `truth: "false"` so `unifyAtomArgs` matches ground verification clauses cleanly.

4. **`packages/fluxiq/src/runtime/connections/inference/tests/compute-builtins.test.ts`** (new):
   - Verifies all 5 built-ins, variable binding vs ground verification (`"true"` / `"false"`), all 16 unit dimensions, affine temperature conversions (`-40 F = -40 C`, `230 F = 110 C`, `-459.67 F = 0 K`, `-300 C -> unknown`), explicit `fx_rate` across `extraFacts`/`kb`/`observations`, all 14 Allen relations, 2D/3D spatial distance + frame-mismatch `"unknown"`, Gregorian leap years (`2024-02-29` true, `2025-02-29` false, `2000-02-29` true, `1900-02-29` false), neutral URIs, ReDoS length bounds, and all K3 `"unknown"` edge cases.

## Commands Run and Observed Results

- `pnpm --filter fluxiq exec vitest run src/runtime/connections/inference/tests/compute-builtins.test.ts`
  -> `Test Files 1 passed (1)`, `Tests 12 passed (12)` (22ms test runtime, 2.67s total).
- `node scripts/typecheck-changed.mjs -- packages/fluxiq/src/runtime/connections/inference/unit-convert.ts packages/fluxiq/src/runtime/connections/inference/format-valid.ts packages/fluxiq/src/runtime/connections/inference/compute-builtins.ts packages/fluxiq/src/runtime/connections/inference/tests/compute-builtins.test.ts`
  -> `typecheck-changed: 4 file(s) in 1 project(s), 0 error(s), 2.2 s`.
- `node scripts/structure-audit.mjs` (inspected filtered output for all 4 owned files)
  -> `0` `web-vocabulary`, `0` `import-boundary`, `0` `export-count`, and `0` `file-lines` failures across all 4 files (all <= 636 lines); `unit-convert.ts`, `compute-builtins.ts`, and `compute-builtins.test.ts` have **0** violations total; `format-valid.ts` has 3 `[bounds-register]` items (`MAX_FORMAT_LEN`, `MAX_JSON_LEN`, `isValidEmail:length:63`) that require Lead registration in `scripts/structure-audit/bounds-register.json` (outside worker owned paths).

## Not Verified

- End-to-end wiring through `inference/builtins.ts` and `inference/index.ts` (explicitly reserved for Lead integration after W4-1 and W4-2 complete).
- Registration of the 3 intentional safety/RFC bounds in `scripts/structure-audit/bounds-register.json` (outside worker owned paths).

## Open Questions or Contradictions Found

- **Lead action during integration (`scripts/structure-audit/bounds-register.json`):** Register the 3 intentional format-validation bounds under `"packages/fluxiq/src/runtime/connections/inference/format-valid.ts"`:
  - `MAX_FORMAT_LEN` (`class: "safety"` — ReDoS/CPU length guard for linear-time format validation per Wave 4 spec Section 3.5)
  - `MAX_JSON_LEN` (`class: "safety"` — CPU/memory length guard for `JSON.parse` validation per Wave 4 spec Section 3.5)
  - `isValidEmail:length:63` (`class: "rule"` — RFC 1035 / RFC 5321 maximum DNS label length of 63 octets)
- No contradictions found in the Wave 4 specification or existing `inference/` contracts.
