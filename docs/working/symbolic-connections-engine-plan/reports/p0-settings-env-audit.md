# Worker Report: `p0-settings-env-audit`

## Outcome

Done (with one brief-induced `structure-audit` `[naming]` prefix-group contradiction documented below for supervisor resolution).

## What Changed and Why

1. **Settings option values, entries, behaviour registry, and FluxNode options (`reasoner`, `teacherOnGap`)**
   - Added `packages/contracts/src/settings/registry/option-values/reasoner-modes.ts` (`FLUXNODE_REASONER_MODES = ["llm", "symbolic"]`, `FluxNodeReasonerMode`, `fluxNodeReasonerModeSchema`) and `teacher-on-gap-modes.ts` (`FLUXNODE_TEACHER_ON_GAP_MODES = ["auto", "off"]`, `FluxNodeTeacherOnGapMode`, `fluxNodeTeacherOnGapModeSchema`), re-exported from `option-values/index.ts`, with unit tests in `option-values/tests/{reasoner-modes.test.ts,teacher-on-gap-modes.test.ts}`.
   - Added `packages/contracts/src/settings/registry/entries/reasoner.ts` (default `"llm"`, `kind: "behaviour"`, `carrier: "options"`, all 7 `SETTING_LAYERS`) and `teacher-on-gap.ts` (default `"auto"`, `kind: "behaviour"`, `carrier: "options"`, all 7 `SETTING_LAYERS`), re-exported from `entries/index.ts`.
   - Registered both entries in `packages/contracts/src/settings/registry/behaviour-registry.ts` and added default assertions in `packages/contracts/src/settings/tests/registry.test.ts`.
   - Wired both entries into `fluxNodeOptionsSchema`, re-exported their mode constants/schemas/types, and propagated optional `reasoner` / `teacherOnGap` through `resolveFluxNodeOptions` in `packages/contracts/src/fluxnode/spec/options.ts` (kept optional when unset so `options.test.ts` default shape stays intact). Added validation coverage in `packages/contracts/src/fluxnode/spec/tests/options-registry.test.ts`.

2. **`defineEnvironment` flags (`exposeToReasoner`, `explorable`)**
   - Added `exposeToReasoner?: boolean` on `EnvironmentNodeAttributeDeclaration` (`packages/contracts/src/environment-nodes/attributes/declaration.ts`).
   - Added `isAttributeExposedToReasoner(decl)` defaulting to `true` (`packages/contracts/src/environment-nodes/attributes/is-attribute-exposed-to-reasoner.ts`), re-exported from `attributes/index.ts`, with unit test `attributes/tests/is-attribute-exposed-to-reasoner.test.ts`.
   - Added boolean validation for `exposeToReasoner` in `packages/contracts/src/environment-nodes/definition/validate/attributes.ts`.
   - Added `explorable?: boolean` on `EnvironmentAction` (`packages/contracts/src/environment-nodes/definition/action/type.ts`).
   - Added boolean validation and fail-closed `action.explorable === true && action.lasting !== undefined` guard throwing `EnvironmentDefinitionError("environment.invalid_action", ...)` in `packages/contracts/src/environment-nodes/definition/validate/actions.ts`.
   - Added end-to-end validation tests in `packages/contracts/src/environment-nodes/definition/tests/reasoner-flags.test.ts`.

3. **Connections runtime stub & `connections-zero-llm` audit boundary**
   - Created minimal stub `packages/fluxiq/src/runtime/connections/index.ts` exporting `CONNECTIONS_RUNTIME_VERSION = "0.1.0-exp"` so `reachBoundaries` sees an audited script.
   - Updated `scripts/structure-audit/config.mjs`:
     - Added `"packages/contracts/src/connections.ts"` to `browserBundles.entries`.
     - Added `"connections-zero-llm"` to `reachBoundaries` forbidding `packages/fluxiq/src/runtime/connections/` and `packages/contracts/src/connections/` from reaching `packages/fluxiq/src/runtime/llm/` and `packages/fluxiq/src/runtime/models/`.

## Commands Run and Observed Results

- `pnpm --filter @fluxiq/contracts exec tsc --noEmit` -> exited 0 (no errors).
- `pnpm --filter @fluxiq/contracts exec vitest run src/settings src/fluxnode/spec/tests/options-registry.test.ts src/environment-nodes` -> exited 0; `Test Files 26 passed (26)`, `Tests 164 passed (164)`.
- `pnpm --filter @fluxiq/contracts exec vitest run src/fluxnode/spec/tests/options.test.ts` -> exited 0; `Test Files 1 passed (1)`, `Tests 5 passed (5)`.
- `node --check scripts/structure-audit/config.mjs; node --input-type=module -e "import { CONFIG } from './scripts/structure-audit/config.mjs'; ..."` -> exited 0; printed `reachBoundaries: [ 'program-independent execution capabilities', 'trace-free model guidance', 'connections-zero-llm' ]` and `has connections.ts: true`.
- `node scripts/structure-audit.mjs` -> exited 1 with 8 violations:
  - 6 `[bounds-register]` findings in parallel-owned `packages/contracts/src/connections/**` (untouched by this worker).
  - 1 `[working-docs]` finding for `docs/working/README.md` (lead-owned).
  - 1 `[naming]` finding: `packages/contracts/src/environment-nodes/attributes/: 3 files share the prefix "is-". Create attributes/is/ and strip the prefix from their names.` (caused by adding brief-named `is-attribute-exposed-to-reasoner.ts` beside existing `is-attribute-shown.ts` and `is-node-reference.ts`).
  - Zero violations for `module-reach` (`connections-zero-llm`), `browser-imports` (`packages/contracts/src/connections.ts`), `web-vocabulary`, `imports`, `import-cycles`, and `test-placement`.

## Not Verified

- Full workspace `pnpm check` / `pnpm test` across downstream packages (`packages/fluxiq`, `packages/sdk`, `apps/web`).
- `packages/fluxiq` TypeScript check for `packages/fluxiq/src/runtime/connections/index.ts`.

## Open Questions or Contradictions Found

1. **`naming` prefix-group collision in `packages/contracts/src/environment-nodes/attributes/`:** Creating `is-attribute-exposed-to-reasoner.ts` (as named in the brief) brings the `is-` prefix count in `attributes/` to 3 alongside existing `is-attribute-shown.ts` and `is-node-reference.ts`, which trips `structure-audit`'s `naming` rule. Fix options for the supervisor: (a) rename `is-attribute-exposed-to-reasoner.ts` to e.g. `reasoner-exposure.ts` (keeping the exported `isAttributeExposedToReasoner` function and barrel export identical), or (b) group all three `is-*` files into `attributes/is/`.
2. **`environmentNodeAttributesSchema` (`packages/contracts/src/environment-nodes/attributes/schema.ts`, not owned):** `schema.ts` was outside this brief's owned paths and still only lists `showToModel`, not `exposeToReasoner`. Zod's default `z.object(...)` strips undeclared keys on parse, so `environmentNodeAttributesSchema` should also add `exposeToReasoner: z.boolean().optional()` if attribute declarations are round-tripped through that schema.
3. **`packages/contracts/src/index.ts` (not owned):** Unlike `FLUXNODE_PREDICTION_MODES`, the new `FLUXNODE_REASONER_MODES` and `FLUXNODE_TEACHER_ON_GAP_MODES` are re-exported from `@fluxiq/contracts/fluxnode` (via `fluxnode/spec/options.ts`) and not yet added to the top-level `packages/contracts/src/index.ts` barrel.
