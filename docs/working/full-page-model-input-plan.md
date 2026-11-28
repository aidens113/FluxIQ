# Current Model View Delivery

Status: Active
Status detail: t1103 implements the generic current-view seam and retires diff/part delivery.
Created: 2026-11-28
Last updated: 2026-11-28
Owner: Senior supervisor agent
Scope: Domain-neutral current observation delivery; browser rendering and expansion are downstream.
Paired document: ../!FluxIQWebExtension/docs/working/full-page-model-input-plan.md
Related: [downstream implementation brief](../!FluxIQWebExtension/docs/working/full-page-model-input-plan/briefs/t1103-current-view.md)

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
- No implementation validation has completed; package versions and integration belong to the lead.

## Validation

Run touched-owner tests, package typechecks and the structure audit. No extra full sweep.
Verify exact request projection and stale-reference behavior before paired integration.
Real browser acceptance is downstream and must be reported separately from unit checks.

## Work Ledger

### 2026-11-28 - Paired implementation started
- Changed: task brief and paired working document.
- Validation: not validated; implementation in progress.
- Follow-up: worker report, independent checks, paired integration.
