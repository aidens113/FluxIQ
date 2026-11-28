# Current Model View Delivery

Status: Active
Status detail: t1103 current-view delivery integrated; t1104 ordered action batches independently verified for paired integration.
Created: 2026-11-28
Last updated: 2026-11-28
Owner: Senior supervisor agent
Scope: Domain-neutral current observation delivery and ordered action batches; browser rendering, identity and expansion are downstream.
Paired document: ../!FluxIQWebExtension/docs/working/full-page-model-input-plan.md
Related: downstream implementation brief `docs/working/full-page-model-input-plan/briefs/t1103-current-view.md` in the paired checkout.

## Current State

- t1107 prepares phase 6: central human-message envelope, legacy summary compatibility, model text precedence and deterministic no-model fallbacks. Lead owns integration; transport owner will take the written downstream brief after t1106 freeze. No message code is changed yet. The concurrent t1106 source-capture unit remains separate.

- User authorized execution with workers. t1103 is paired with the downstream branch.
- Worker implementation_map owns phases 2 and 3 under the downstream written brief.
- Reuse observedStateKeys and core.current_view for the latest whole domain-supplied view.
- Historical results retain immutable references; old page copies do not accumulate.
- Deprecated pageChannel declarations contribute their member to generic observed-state keys only.
- No new URL, DOM, handle or list interpretation belongs in Core.
- Browser capture, rendering, list expansion and identity stay downstream.
- Existing internal capture and saved Flow replay remain executable; look tools leave model admission.
- Batch actions, hierarchy datasets and human messages follow as separate units.
- Lead independently verified 68 owning Core tests and 227 downstream tests, both package typechecks, both structure audits and mirror/model-text checks. Fluxiq 0.57.0 carries the additive continuation hook and compatible current-view delivery.
- Live browser acceptance and complete-data capture wiring remain separate pending phases.
- Current-view delivery is now integrated. t1104 adds ordered batches using existing execution/settlement with backend admission, trusted continuation and isolated preflight capability; lead independently passed 90 owning tests and 78 prior-call replay tests, current package typecheck and both audits. No live acceptance claimed.

## Validation

Run touched-owner tests, package typechecks and the structure audit. No extra full sweep.
Verify exact request projection and stale-reference behavior before paired integration.
Real browser acceptance is downstream and must be reported separately from unit checks.

## Work Ledger

### 2026-11-28 - Ordered actions verified
- Changed: action_batch grammar/coordinator, existing action/permission/loop gates, trusted host-scope constructor forwarding, provider preflight isolation and explicit partial receipts. Fluxiq 0.58.0 is the additive feature version.
- Validation: lead exact owning matrix in downstream `reports/t1104-action-batches.md` -> 90 passed / 11 files; prior-node owner -> 78 passed / 5 files. `pnpm.cmd --filter fluxiq check` -> exit 0 with current stamp; `node scripts/structure-audit.mjs` -> passed, 587 warnings / 1753 baselined.
- Validation: `pnpm.cmd exec vitest run src/runtime/llm/repeat-guard/loop-detection/tests/ladder.test.ts --maxWorkers 3 --minWorkers 1` -> 35 passed; 203 lead-verified tests total.
- Follow-up: paired integration, then t1106 verified source receipts and complete-data processing. No full sweep or live run.

### 2026-11-28 - Current-view unit independently verified
- Changed: latest whole observation delivery, deprecated channel compatibility, neutral action-continuation hook; downstream owns lean rendering and bounded retained ranges. No DOM interpretation added to Core.
- Validation: owning `pnpm.cmd exec vitest run` matrix in downstream report `t1103-current-view.md` -> lead observed 68 passed in 7 files. `pnpm.cmd --filter fluxiq check` -> exit 0, cache-stamped; `node scripts/structure-audit.mjs` -> passed, 587 warnings / 1753 baselined.
- Validation: downstream owning matrix -> 227 passed; source/test typechecks -> exit 0; structure audit -> passed; mirror -> 88 files match; model-text -> ok.
- Limits: estimates are labelled, not actual tokenizer counts. No live browser, paid run, full sweep or dataset-cap-removal acceptance claimed.

### 2026-11-28 - Paired implementation started
- Changed: task brief and paired working document.
- Validation: not validated; implementation in progress.
- Follow-up: worker report, independent checks, paired integration.
