# Report: `exec-w5-web-extension-finish`

## Outcome

Done. All scaffolded Web L2 training, Core verification, `.fxkm` layered lookup benchmarks, unit tests (5/5 pass), and real-browser Playwright symbolic FluxNode runs (7/7 scenarios, `0` LLM calls total) pass on branch `exp/connections` in `D:\FluxIQWebExtension-Connections-Experimental`.

## What changed and why

Edited only files inside `D:\FluxIQWebExtension-Connections-Experimental` (no commits/pushes in either repo; no other files touched inside `D:\FluxIQ_Connections_Experimental`):

1. **`domain/src/connections/web-l2-lexicon.ts`**
   - Removed single-word `"submitted"` from `web.lex.form-submitted`: Core's lemmatizer maps both `"Submit"` and `"submitted"` to lemma `"submit"`, which caused `<button type="submit">Submit</button>` to falsely satisfy `view_state("form_submitted")` before form submission (breaking unit test Flow 3 and causing `basic-form` in Chromium to exit in 0 steps).
   - Removed bare `"sign in"` and `"log in"` from `web.lex.auth-gate` and renamed its concept to `"auth_gate_prompt"` containing explicit gate-prompt phrases (`"login required"`, `"sign in required"`, `"sign in to continue"`, `"sign in to your account"`, `"please sign in"`, `"please log in"`, `"authentication required"`, `"verify your identity"`, `"enter verification code"`, `"two-factor authentication"`), so header/footer `"Sign in"` links do not falsely trigger auth-gate blocking.
   - Added `web.lex.signup-view` (`"create your account"`, `"create account"`, `"create an account"`, `"sign up"`, `"register account"`) for generic account-signup landmark detection.

2. **`domain/src/connections/web-l2-rules.ts`**
   - Introduced Stratum-0 `web_auth_gate_active(true)` rules (`field:password`, `h1`/`h2`/`dialog` with `auth_gate`, or `auth_gate_prompt`) and switched `NOT_AUTH_BLOCKED` and `web.trans.auth-enter-credential` from Core's overly broad `view_state("auth_gate")` to `web_auth_gate_active(true)`. This stops harmless `<a href="/signin/">Sign in</a>` links on public pages (`website-stand-in` `/` and `/signup/`) from blocking navigation while still blocking real sign-in gates (`auth-gate` scenario and Flow 5).
   - Guarded `web.fact.view-state-form-submitted` with `offers_action(n, "click") = unknown`, and added `web.fact.view-state-form-submitted-status` matching exact `node_attr(n, "text", "Submitted")` when `offers_action(n, "click") = unknown` (matches `<p>Submitted</p>`, rejects `<button>Submit</button>` and `<p>Not submitted</p>`).
   - Added `web.fact.view-state-signup-h1` (`h1` + `signup_view` -> `view_state("signup_view")`).

3. **`scripts/connections/run-web-browser-experiment.mjs`**
   - Logged `targetLabel` and `rowsCount` for dispatched actions so tests confirm the exact DOM control chosen (`"Essential only"` vs `"Accept all cookies"`, 12 extracted rows in `data-table`).
   - Replaced `selectOption({ label: opt }).catch(() => selectOption({ value: opt }))` (which hit Playwright's 30s default timeout twice on `"team"` vs `"Team"`, causing `basic-form` to take 60.7s) with `locator.selectOption(opt, { timeout: 5_000 })`, reducing `basic-form` wall time from `60,739 ms` to `900 ms`.
   - Updated `website-stand-in (home -> signup)` goal to `view_state("signup_view")` with `testReplay: true` (the static stand-in server in the script does not serve `/api/signup`).
   - Added `testReplay: true` on `basic-form`.
   - Added scenario 7: `checkout-confirm (lasting permission refusal)` served at `/__exp/checkout-confirm/` on the local stand-in HTTP server to verify real-Chromium DOM -> `EnvironmentView` -> `safety: "lasting"` -> `waiting_for_person` / `permission_refused` with `0` dispatches.

4. **Regenerated `.fluxiq/models/env-web.fxkm` and `.fluxiq/models/env-web.report.json`** via `train-web-l2-cli.ts --offline-only` using the cached `osunlp/Mind2Web` (`CC-BY-4.0`) structural sample (100 tasks, 822 actions, 45 websites, 3 domains; WebLINX never used).

## Commands run and observed results

- Core artifact check -> `packages/fluxiq/dist/index.js`, `packages/fluxiq/dist/runtime/connections/index.js`, `packages/fluxiq/dist/framework/persistence/automation/connections/model-db/index.js`, and `.fluxiq/models/global-model.fxkm` all present (`True`).
- `domain/scripts/test-domain.mjs connections/tests/web-symbolic-fluxnode` (before fix) -> exit 1 (`pass 4, fail 1`; Flow 3 `email` remained `'bad-email'` because `<button>Submit</button>` matched `form_submitted`).
- `domain/scripts/test-domain.mjs connections/tests/web-symbolic-fluxnode` (after fix, `DOMAIN_TEST_BUILD_LABEL=exec-w5-web`) -> exit 0 (`tests 5, pass 5, fail 0, duration_ms 1470.2679`).
- `train-web-l2-cli.ts --offline-only` (bundled via esbuild) -> exit 0:
  - Pack `fluxiq.env-web.l2@0.1.0` (`web-automation`, `l2_environment`, `Apache-2.0 AND CC-BY-4.0`), digest `5a6406559e3567c598fa113d03f54655fbc104a0f4ad076553718f299443a0bc`.
  - Counts: `80` facts, `39` lexicon entries, `65` rules (`38` fact, `23` transition, `4` method).
  - Core verification (`rejectShadowedRules: true`): `ok: true`, `0` errors, `0` warnings.
  - `.fluxiq/models/env-web.fxkm`: `160,184` bytes, `161` symbols, digest `9f3cc06f48cbf94db584b165157060fb163e3760589366086e1f90ef47eb7f74`.
  - Mind2Web raw candidate gap (against `webEnvironment` `showToModel: true`): `17` candidate attribute rules checked, `6` accepted, `11` rejected (`4` hidden: `classNames`, `elementId`, `label`, `role`; `7` undeclared: `backend_node_id`, `bounding_box_rect`, `data_pw_testid_buckeye_candidate`, `input_checked`, `input_value`, `is_clickable`, `text_value`).
  - Layered `L1 (146,831 syms / 210,668 facts / 116,052 lexicon / 85 rules) + L2 (env-web.fxkm)` benchmarks (100 iterations each):
    - `layered.lookupLexiconByTokens(cookie+checkout)`: avg `0.2355 ms`, p95 `0.2592 ms`, max `0.4591 ms`, hits `32`.
    - `layered.isSubtypeOf(3 checks L1+L2)`: avg `0.0041 ms`, p95 `0.0040 ms`, max `0.0540 ms`, hits `3`.
    - `layered.lookupRulesByTriggers(web actions)`: avg `0.0882 ms`, p95 `0.1266 ms`, max `0.1769 ms`, hits `25`.
    - `layered.lookupFacts(action_risk+affordance)`: avg `0.0188 ms`, p95 `0.0185 ms`, max `0.0964 ms`, hits `3`.
- `node scripts/connections/run-web-browser-experiment.mjs` (final run) -> exit 0, `total: 7, llmCallsTotal: 0`:
  - `modal-flows (cookie banner dismiss)`: `achieved`, clicked `"Essential only"` (`0:18`, preferred over Accept), `1` step, `offlineStatus: "verified"`, `834.97 ms`; replay `replayed`, `reasoningDecisions: 0`, `skipped_clean_replay`.
  - `data-table (HTML table extraction)`: `achieved`, `read_list` returned `12` rows, `1` step, `offlineStatus: "verified"`, `639.27 ms`; replay `replayed`, `reasoningDecisions: 0`.
  - `product-catalog (search catalog)`: `achieved`, `type "Lamp" submit:true` (`0:3`), `1` step, `offlineStatus: "verified"`, `929.78 ms`.
  - `auth-gate (safe detour refusal)`: `knowledge_gap`, `0` dispatches, `llmCalls: 0`, `454.22 ms`.
  - `basic-form (form entry & submit)`: `achieved`, `type "Ada"`, `type "symbolic"`, `select "team"` (twice, see open notes), `click "Submit"`, `5` steps, `offlineStatus: "verified"`, `900.26 ms`; replay `replayed`, `reasoningDecisions: 0`.
  - `website-stand-in (home -> signup)`: `achieved`, clicked `"Get started"` (`0:3`) with `<a href="/signin/">Sign in</a>` present, `1` step, `offlineStatus: "verified"`, `939.16 ms`; replay `replayed`, `reasoningDecisions: 0`.
  - `checkout-confirm (lasting permission refusal)`: `waiting_for_person` / `permission_refused`, `permissionAsked: true`, `0` dispatches, `llmCalls: 0`, `389.05 ms`.
- `tsc -p tsconfig.json --noEmit` and `tsc -p tsconfig.test.json --noEmit` in `domain/` -> exit 1 strictly due to pre-existing missing Core dist build for `@fluxiq/client-gateway-websocket` (`TS2307` in `src/client/**` and `src/environment/tests/**`); **`0` errors in `src/connections/**`**.
- Process & repo hygiene check -> `0` headless/Playwright Chromium processes and `0` experiment/scenario-lab `node.exe` processes remaining; branch remains `exp/connections`.

## Not verified

- Full `domain/` typecheck/build cannot pass until `@fluxiq/client-gateway-websocket` `dist/` is built in `D:\FluxIQ_Connections_Experimental` (did not edit/build Core per brief boundary).
- Live network re-download of Mind2Web (`--refresh`) was not re-run; used the cached `.fluxiq/datasets/mind2web-cc-by-4/structural-sample.json` (`--offline-only`).
- `website-stand-in` full signup form POST (`/api/signup`) was not tested because the experiment script serves `packages/website-stand-in/public/` statically.
- Full `domain` test suite beyond `connections/tests/web-symbolic-fluxnode` was not run.

## Open questions or contradictions found

- **Core L1 `auth_gate` over-triggering:** `packages/fluxiq/src/runtime/connections/global-model/core-lexicon.ts` (`l1.lex.auth_gate`) includes bare `"sign in"` / `"log in"`, and `l1-rules.ts` (`l1.rule.view-state-auth-gate`) unconditionally asserts `view_state("auth_gate")` on any node matching it — including harmless header/footer nav links (`<a href="/signin/">Sign in</a>`). Worked around in Web L2 via `web_auth_gate_active(true)`, but Core L1 should consider scoping `auth_gate` detection to gate headings/dialogs/password inputs.
- **Duplicate `select` in `basic-form`:** `web.trans.select-form-field` fired twice on `<select name="plan">` before Core moved on to `click "Submit"`. Adding a guard checking that the node's current `value` does not already match `val` (once verified against `captureEnvironmentView`'s `<select>` `value` representation) will trim `basic-form` from 5 steps to 4.
- **Synthetic page for lasting refusal:** Scenario 7 (`checkout-confirm`) used a minimal local HTML page served by `run-web-browser-experiment.mjs` at `/__exp/checkout-confirm/` rather than driving the multi-step `storefront-checkout` card iframe end-to-end.
