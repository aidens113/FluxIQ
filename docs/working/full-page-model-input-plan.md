# Current Model View Delivery

Status: Active
Status detail: t1103 implements the generic current-view seam and retires diff/part delivery.
Created: 2026-11-28
Last updated: 2026-11-28
Owner: Senior supervisor agent
Scope: Domain-neutral current observation delivery; browser rendering and expansion are downstream.
Paired document: ../!FluxIQWebExtension/docs/working/full-page-model-input-plan.md
Related: downstream implementation brief `docs/working/full-page-model-input-plan/briefs/t1103-current-view.md` in the paired checkout.

## Current State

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
- Source is ready for paired integration after generated output refresh. Live browser acceptance and complete-data capture wiring remain separate pending phases.

## Validation

Run touched-owner tests, package typechecks and the structure audit. No extra full sweep.
Verify exact request projection and stale-reference behavior before paired integration.
Real browser acceptance is downstream and must be reported separately from unit checks.

## Work Ledger

### 2026-11-28 - Current-view unit independently verified
- Changed: latest whole observation delivery, deprecated channel compatibility, neutral action-continuation hook; downstream owns lean rendering and bounded retained ranges. No DOM interpretation added to Core.
- Validation: owning `pnpm.cmd exec vitest run` matrix in downstream report `t1103-current-view.md` -> lead observed 68 passed in 7 files. `pnpm.cmd --filter fluxiq check` -> exit 0, cache-stamped; `node scripts/structure-audit.mjs` -> passed, 587 warnings / 1753 baselined.
- Validation: downstream owning matrix -> 227 passed; source/test typechecks -> exit 0; structure audit -> passed; mirror -> 88 files match; model-text -> ok.
- Limits: estimates are labelled, not actual tokenizer counts. No live browser, paid run, full sweep or dataset-cap-removal acceptance claimed.

### 2026-11-28 - Paired implementation started
- Changed: task brief and paired working document.
- Validation: not validated; implementation in progress.
- Follow-up: worker report, independent checks, paired integration.
