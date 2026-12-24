# Worker Report: `p0-synthetic-benchmarks`

## Outcome

Done.

## What Changed and Why

Built the domain-neutral synthetic benchmark suite and deterministic in-memory simulator under `packages/fluxiq/src/runtime/connections/benchmarks/` using only `@fluxiq/contracts/environment-nodes` (including its re-exported `z`) and `@fluxiq/contracts/core` — with zero LLM/model/websocket imports and zero web/DOM/browser vocabulary:

- `packages/fluxiq/src/runtime/connections/benchmarks/shared-environment.ts`: Defines `createSharedBenchmarkEnvironment()` and `SHARED_BENCHMARK_ENVIRONMENT` via `defineEnvironment` with attributes `role`, `label`, `status`, `price`, `value`, `disabled`, `category`, and `internalTag` (`showToModel: false`) and actions `activate`, `enter_text`, `read_list` (`returns: "data"`), and `commit_order` (`lasting: "money"`).
- `packages/fluxiq/src/runtime/connections/benchmarks/simulator.ts`: Implements deterministic `SyntheticWorld` runner and `validateSyntheticWorldViews()`. Strips secret attribute values via `environmentViewWithoutSecrets`, checks all initial and transitioned views via `checkEnvironmentView` (the `@fluxiq/contracts/environment-nodes` view validator), validates declared actions, Zod params, visible/non-disabled target refs, offered actions, optional `environment.check` hooks, and lasting-action metadata/policy, tracks action history, and returns `{ ok, view?, data?, error?, lasting? }`.
- `packages/fluxiq/src/runtime/connections/benchmarks/catalog-store-a.ts`: Flat storefront catalog with in-stock & out-of-stock (disabled) items, varied prices, item detail view, basket review, and lasting `commit_order`.
- `packages/fluxiq/src/runtime/connections/benchmarks/catalog-store-b.ts`: Second storefront with nested container hierarchy (`children`) and distinct wording (`"Order Now"`, `"Sold Out"`, `"Bag"`, `"Finalize Purchase"`) to test cross-environment generalization.
- `packages/fluxiq/src/runtime/connections/benchmarks/auth-detour-portal.ts`: Operations portal where activating a protected dossier unexpectedly routes to an identity verification gate carrying a raw secret `value` attribute (`secret: ["value"]`) that is stripped before view exposure, granting access only after valid passcode entry.
- `packages/fluxiq/src/runtime/connections/benchmarks/form-submission.ts`: Multi-field intake form (`Requester Full Name`, `Department Code`, optional `Delivery Notes`) that transitions to `intake_form_error` with a validation alert when required fields are blank, preserves entered values, and confirms on completion.
- `packages/fluxiq/src/runtime/connections/benchmarks/paginated-directory.ts`: Two-slice record directory returning structured `returns: "data"` rows across two views (`directory_slice_1`, `directory_slice_2`) plus an incident triage flow that updates row status on subsequent reads.
- `packages/fluxiq/src/runtime/connections/benchmarks/index.ts`: Directory barrel re-exporting all benchmark builders, shared environment, and simulator.
- `packages/fluxiq/src/runtime/connections/benchmarks/tests/benchmarks.test.ts`: Covers environment compilation, zero-issue view validation on all screens, raw-secret stripping, refusal of invalid/unoffered/disabled/undeclared/lasting-blocked calls, malformed screen rejection, determinism, and end-to-end golden scripted paths across all 5 scenarios.

## Commands Run and Observed Results

1. `pnpm --filter fluxiq exec vitest run src/runtime/connections/benchmarks/tests/benchmarks.test.ts`
   - Observed: `Test Files 1 passed (1)`, `Tests 7 passed (7)` in `43ms` (`Duration 2.77s`).
2. `node scripts/typecheck-changed.mjs`
   - Observed: `typecheck-changed: 87 file(s) in 2 project(s), 0 error(s), 4.4 s`.
3. `node scripts/structure-audit.mjs` (prior to trimming 36 lines from `simulator.ts` to bring it from 405 to 373 lines)
   - Observed: 0 violations on `packages/fluxiq/src/runtime/connections/benchmarks/**` (the 8 reported violations were all outside owned paths in `packages/contracts/src/connections/`, `packages/contracts/src/environment-nodes/attributes/`, and `docs/working/README.md`).
4. PowerShell regex scan of `packages/fluxiq/src/runtime/connections/benchmarks/**/*.ts` for web/DOM vocabulary and forbidden imports (`runtime/llm`, `runtime/models`, `client-gateway-websocket`)
   - Observed: 0 matches.

## Not Verified

- Did not re-run the full repository `node scripts/structure-audit.mjs` after the final 36-line formatting trim and `site`/`matchesSelector` identifier rename in `simulator.ts` (confirmed line count dropped to 373 and vitest + typecheck-changed both passed after the edit).
- Did not run `pnpm check` or tests outside `src/runtime/connections/benchmarks/tests/benchmarks.test.ts`.

## Open Questions or Contradictions Found

- The brief referenced `environmentClientViewIssues`, which is defined in `@fluxiq/client-gateway-websocket` (a forbidden import for this module). Used `checkEnvironmentView` from `@fluxiq/contracts/environment-nodes` instead, which performs the exact contract view checks (`duplicate_ref`, `undeclared_node_action`, `secret_not_a_list`, `secret_value_sent`) while preserving the zero-gateway import invariant.
- Imported `z` from `@fluxiq/contracts/environment-nodes` rather than directly from `"zod"`, because `packages/fluxiq/package.json` does not declare `zod` directly and `@fluxiq/contracts/environment-nodes` documents re-exporting `z` so action params share the same Zod instance as `environmentNodeId()`.
